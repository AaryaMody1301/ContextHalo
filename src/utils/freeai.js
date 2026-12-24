const { readSseJson } = require('./sse');
const { parseRetryAfterMs } = require('./requestDeadline');
const { assertChatCompletionOutcome } = require('./chatCompletionOutcome');
const { recordRequestUsage } = require('./sessionRequests');

const FREEAI_MODEL = 'auto/coding:free';
const ENDPOINT = 'https://www.freeai.com/api/v1/chat/completions';

class FreeAiError extends Error {
    constructor(message, category, details = {}) {
        super(message);
        this.details = { message, category, ...details };
    }
}

// A cooldown covers the same route across text, voice and screen requests.
let retryAt = 0;
function freeAiCooldown() {
    const retryAfterMs = retryAt - Date.now();
    if (retryAfterMs <= 0) return null;
    return new FreeAiError('FreeAI paused requests. Retry in ' + Math.ceil(retryAfterMs / 1000) + 's.',
        'rate-or-quota', { httpStatus: 429, retryAfterMs, retryAt });
}

function httpError(response, image) {
    // Error bodies can include prompts or fragments of credentials.
    void response.body?.cancel().catch(() => {});
    const httpStatus = response.status;
    const retryAfterMs = parseRetryAfterMs(response.headers) ?? (httpStatus === 429 ? 30000 : null);
    if (httpStatus === 429) retryAt = Math.max(retryAt, Date.now() + retryAfterMs);
    const known = {
        400: ['invalid-configuration', image ? 'FreeAI could not process this image. Try a smaller region or check vision availability.' : 'FreeAI rejected the request. Try a shorter question.'],
        401: ['authentication', 'Check the saved FreeAI API key.'],
        402: ['rate-or-quota', 'FreeAI free capacity is unavailable. Check account limits.'],
        403: ['permission', 'Check FreeAI access for this key and model.'],
        404: ['model-unavailable', 'The FreeAI route is unavailable. Check model availability.'],
        413: ['request-too-large', 'FreeAI request too large. Shorten the question or reduce the image area.'],
        429: ['rate-or-quota', 'FreeAI reached a temporary usage limit.'],
    };
    const [category, advice] = known[httpStatus] || ['service-unavailable', 'FreeAI could not complete the request. Try again later.'];
    const message = retryAfterMs === null ? advice : advice + ' Retry in ' + Math.ceil(retryAfterMs / 1000) + 's.';
    return new FreeAiError(message, category, { httpStatus, retryAfterMs, retryAt: retryAfterMs === null ? null : Date.now() + retryAfterMs });
}

function classifyFreeAiFailure(error, operation) {
    const timeout = error?.name === 'TimeoutError' || /timed? out|timeout/i.test(error?.message || '');
    const cancelled = error?.name === 'AbortError' && !timeout;
    const details = error instanceof FreeAiError ? error.details : {
        category: timeout ? 'timeout' : cancelled ? 'cancelled' : 'request-failed',
        message: timeout ? 'FreeAI timed out. Try a shorter request.' : cancelled ? 'Request cancelled.' : 'FreeAI could not complete the request. Check your connection and retry.',
    };
    return { operation, model: FREEAI_MODEL, ...details };
}

async function streamFreeAi({ apiKey, messages, signal, image, onText, fetchImpl }) {
    if (!apiKey) throw new FreeAiError('Save a FreeAI key before asking a question.', 'authentication');
    const cooling = freeAiCooldown();
    if (cooling) throw cooling;
    const response = await fetchImpl(ENDPOINT, {
        method: 'POST', signal, redirect: 'error',
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: FREEAI_MODEL, messages, stream: true, max_tokens: 1024 }),
    });
    if (!response.ok) throw httpError(response, image);
    let text = '';
    let model = FREEAI_MODEL;
    let finish;
    for await (const event of readSseJson(response.body, signal)) {
        if (typeof event.model === 'string' && /^[a-zA-Z0-9./:_-]{1,150}$/.test(event.model)) model = event.model;
        const choice = event.choices?.[0];
        if (choice?.finish_reason != null) finish = choice.finish_reason;
        if (event.usage) recordRequestUsage({ inputTokens: event.usage.prompt_tokens, outputTokens: event.usage.completion_tokens, totalTokens: event.usage.total_tokens });
        const delta = choice?.delta?.content;
        if (typeof delta !== 'string' || !delta) continue;
        text += delta;
        if (text.length > 65536) throw new FreeAiError('FreeAI exceeded the answer size limit.', 'request-failed');
        onText(text, model);
    }
    signal?.throwIfAborted();
    try { assertChatCompletionOutcome(finish, 'freeai', true); }
    catch (error) { throw new FreeAiError(error.message, 'incomplete'); }
    if (!text.trim()) throw new FreeAiError('FreeAI returned an empty answer. Try a narrower question.', 'empty-response');
    return { text: text.trim(), model };
}

module.exports = { FREEAI_MODEL, freeAiCooldown, streamFreeAi, classifyFreeAiFailure };
