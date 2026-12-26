const { readSseJson } = require('./sse');
const { deadlineSignal, parseRetryAfterMs, readBoundedJson } = require('./requestDeadline');
const { assertChatCompletionOutcome } = require('./chatCompletionOutcome');
const { recordRequestUsage } = require('./sessionRequests');

const { ROUTES, validModelId } = require('./freeaiRouting');
const FREEAI_MODEL = ROUTES.coding;
const ENDPOINT = 'https://www.freeai.com/api/v1/chat/completions';

class FreeAiError extends Error {
    constructor(message, category, details = {}) {
        super(message);
        this.details = { message, category, ...details };
    }
}

// A cooldown covers the same route across text, voice and screen requests.
let retryAt = 0;
function freeAiRetryAt() {
    return retryAt > Date.now() ? retryAt : 0;
}

function freeAiCooldown() {
    const retryAfterMs = retryAt - Date.now();
    if (retryAfterMs <= 0) return null;
    return new FreeAiError('FreeAI paused requests. Retry in ' + Math.ceil(retryAfterMs / 1000) + 's.',
        'rate-or-quota', { httpStatus: 429, retryAfterMs, retryAt });
}

// FreeAI can fail before the stream starts or inside an HTTP 200 stream.
// Only recognize fixed error codes. Never copy the body, message or parameter into IPC.
const adviceByCode = new Map([
    ['image_input_unsupported', ['invalid-configuration', 'This FreeAI route does not support image input. Type the visible details, use local text review in Preview area or choose a vision provider.']],
    ['context_length_exceeded', ['request-too-large', 'FreeAI reached its context limit. Shorten the question or start a fresh session with fewer notes.']],
    ['output_limit_exceeded', ['invalid-configuration', 'FreeAI rejected the output token limit. Check the selected model’s output limit or choose another compatible model.']],
    ['model_not_free', ['model-unavailable', 'This FreeAI model is unavailable on the free route. Check free model availability.']],
    ['model_access_denied', ['permission', 'Check FreeAI access for this key and model.']],
    ['task_limit', ['rate-or-quota', 'FreeAI allows two active tasks per account. Wait for one to finish.']],
]);

function retryTiming(response, limited) {
    const retryAfterMs = parseRetryAfterMs(response.headers) ?? (limited ? 30000 : null);
    if (retryAfterMs === null) return { retryAfterMs, retryAt: null };
    const now = Date.now();
    const until = now + retryAfterMs;
    if (!limited) return { retryAfterMs, retryAt: until };
    retryAt = Math.max(retryAt, until);
    return { retryAfterMs: retryAt - now, retryAt };
}

function providerError(response, image, code, timing) {
    const httpStatus = response.status;
    const known = {
        400: ['invalid-configuration', image ? 'FreeAI could not process this image. Try a smaller region or check vision availability.' : 'FreeAI rejected the request. Try a shorter question.'],
        401: ['authentication', 'Check the saved FreeAI API key.'],
        402: ['rate-or-quota', 'FreeAI free capacity is unavailable. Check account limits.'],
        403: ['permission', 'Check FreeAI access for this key and model.'],
        404: ['model-unavailable', 'The FreeAI route is unavailable. Check model availability.'],
        413: ['request-too-large', 'FreeAI request too large. Shorten the question or reduce the image area.'],
        429: ['rate-or-quota', 'FreeAI reached a temporary usage limit.'],
        502: ['service-unavailable', 'The upstream model is unavailable. Wait before retrying.'],
        503: ['service-unavailable', 'FreeAI has no capacity for this request right now. Wait before retrying or check the model.'],
        504: ['timeout', 'FreeAI timed out. Try a shorter question or a smaller response.'],
    };
    // A mismatched code cannot turn another HTTP failure into an account limit.
    const specific = response.ok || (code === 'task_limit' ? httpStatus === 429 : httpStatus === 400);
    const [category, advice] = (specific && adviceByCode.get(code)) || known[httpStatus]
        || ['service-unavailable', 'FreeAI could not complete the request. Try again later.'];
    const message = timing.retryAfterMs === null ? advice : advice + ' Retry in ' + Math.ceil(timing.retryAfterMs / 1000) + 's.';
    return new FreeAiError(message, category, { httpStatus, ...timing });
}

async function httpError(response, image, signal) {
    // Pause other lanes immediately, even if the 429 body stalls or the caller cancels.
    const timing = retryTiming(response, response.status === 429);
    let code;
    if (response.body && [400, 429].includes(response.status)) {
        const deadline = deadlineSignal(signal, 1000);
        try {
            const body = await readBoundedJson(response, deadline.signal, 8192, 'FreeAI error');
            code = body?.error?.code;
        } catch {
            // Fall back to the HTTP status for malformed, slow or oversized errors.
        } finally {
            deadline.close();
        }
    } else {
        void response.body?.cancel().catch(() => {});
    }
    signal?.throwIfAborted();
    return providerError(response, image, code, timing);
}

function classifyFreeAiFailure(error, operation) {
    const timeout = error?.name === 'TimeoutError' || /timed? out|timeout/i.test(error?.message || '');
    const cancelled = error?.name === 'AbortError' && !timeout;
    const details = error instanceof FreeAiError ? error.details : {
        category: timeout ? 'timeout' : cancelled ? 'cancelled' : 'request-failed',
        message: timeout ? 'FreeAI timed out. Try a shorter request.' : cancelled ? 'Request cancelled.' : 'FreeAI could not complete the request. Check your connection and retry.',
    };
    return { model: FREEAI_MODEL, ...details, operation };
}

async function streamFreeAi(options) {
    const requestedModel = options.requestedModel ?? FREEAI_MODEL;
    const hasImage = options.image || options.messages?.some(message => Array.isArray(message?.content)
        && message.content.some(part => part?.type === 'image_url' || part?.image_url));
    if (hasImage && requestedModel !== FREEAI_MODEL) {
        throw new FreeAiError('FreeAI screen images require Coding. No image was sent.', 'invalid-configuration');
    }
    if (!validModelId(requestedModel)) throw new FreeAiError('Choose a valid FreeAI route.', 'invalid-configuration');
    try {
        return await requestFreeAi(options, requestedModel);
    } catch (error) {
        const failure = classifyFreeAiFailure(error, options.image ? 'screen' : 'text');
        throw new FreeAiError(failure.message, failure.category, { ...failure, model: requestedModel });
    }
}

async function requestFreeAi({ apiKey, messages, signal, image, onText, fetchImpl, onUsage, modelLimits }, requestedModel) {
    if (!apiKey) throw new FreeAiError('Save a FreeAI key before asking a question.', 'authentication');
    const cooling = freeAiCooldown();
    if (cooling) throw cooling;
    const limit = modelLimits?.id === requestedModel ? modelLimits.maxOutputTokens : null;
    const maxOutput = Number.isSafeInteger(limit) && limit > 0 ? limit : undefined;
    const response = await fetchImpl(ENDPOINT, {
        method: 'POST', signal, redirect: 'error',
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        ...(maxOutput ? { contextHaloOutputLimit: maxOutput } : {}),
        body: JSON.stringify({ model: requestedModel, messages, stream: true, max_tokens: Math.min(1024, maxOutput ?? 1024) }),
    });
    if (!response.ok) throw await httpError(response, image, signal);
    let text = '';
    let reportedModel = null;
    let finish;
    const streamError = code => providerError(response, image, code, retryTiming(response, code === 'task_limit'));
    for await (const event of readSseJson(response.body, signal, streamError)) {
        if (validModelId(event.model) && event.model !== apiKey) reportedModel = event.model;
        if (event.usage) onUsage?.(event.usage);
        const choice = event.choices?.[0];
        if (choice?.finish_reason != null) finish = choice.finish_reason;
        if (event.usage) recordRequestUsage({ inputTokens: event.usage.prompt_tokens, outputTokens: event.usage.completion_tokens, totalTokens: event.usage.total_tokens });
        const delta = choice?.delta?.content;
        if (typeof delta !== 'string' || !delta) continue;
        text += delta;
        if (text.length > 65536) throw new FreeAiError('FreeAI exceeded the answer size limit.', 'request-failed');
        onText(text, reportedModel);
    }
    signal?.throwIfAborted();
    try { assertChatCompletionOutcome(finish, 'freeai', true); }
    catch (error) { throw new FreeAiError(error.message, 'incomplete'); }
    if (!text.trim()) throw new FreeAiError('FreeAI returned an empty answer. Try a narrower question.', 'empty-response');
    return { text: text.trim(), model: reportedModel || requestedModel, requestedModel, reportedModel };
}

module.exports = { FreeAiError, FREEAI_MODEL, freeAiRetryAt, freeAiCooldown, streamFreeAi, classifyFreeAiFailure };
