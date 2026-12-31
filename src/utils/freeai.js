const { readSseJson } = require('./sse');
const { deadlineSignal, parseRetryAfterMs, readBoundedJson } = require('./requestDeadline');
const { assertChatCompletionOutcome } = require('./chatCompletionOutcome');
const { recordRequestUsage } = require('./sessionRequests');

const { ROUTES, validModelId, FREEAI_CHAT_URL, applyFreeAiOutputPolicy } = require('./freeaiRouting');
const FREEAI_MODEL = ROUTES.coding;

class FreeAiError extends Error {
    constructor(message, category, details = {}) {
        super(message);
        this.details = { message, category, ...details };
    }
}

// The provider's wait applies across text, voice and screen requests.
const TASK_WAIT_MS = 30000;
let retryAt = 0;
let retryStatus = 0;
function freeAiRetryAt() {
    return retryAt > Date.now() ? retryAt : 0;
}

function freeAiCooldown() {
    const retryAfterMs = retryAt - Date.now();
    if (retryAfterMs <= 0) return null;
    return new FreeAiError('FreeAI paused requests. Retry in ' + Math.ceil(retryAfterMs / 1000) + 's.',
        retryStatus === 429 ? 'rate-or-quota' : 'service-unavailable', { httpStatus: retryStatus, retryAfterMs, retryAt });
}

// FreeAI can fail before the stream starts or inside an HTTP 200 stream.
// Publish only known codes and reasons. Never forward raw provider text to IPC.
const adviceByCode = new Map([
    ['image_input_unsupported', ['invalid-configuration', 'This FreeAI route does not support image input. Type the visible details, use local text review in Preview area or choose a vision provider.']],
    ['context_length_exceeded', ['request-too-large', 'FreeAI reached its context limit. Shorten the question or start a fresh session with fewer notes.']],
    ['output_limit_exceeded', ['invalid-configuration', 'FreeAI rejected the output token limit. Check the selected model’s output limit or choose another compatible model.']],
    ['model_not_free', ['model-unavailable', 'This FreeAI model is unavailable on the free route. Check free model availability.']],
    ['model_access_denied', ['permission', 'Check FreeAI access for this key and model.']],
    ['task_limit', ['rate-or-quota', 'FreeAI allows two active tasks per account. Wait for one to finish.']],
    ['request_too_large', ['request-too-large', 'FreeAI rejected the request size. Reduce the image area or shorten the question.']],
    ['upstream_timeout', ['timeout', 'The FreeAI model timed out. Try a smaller area or a shorter question.']],
    ['upstream_error', ['service-unavailable', 'The upstream model is unavailable. Wait before retrying.']],
    ['no_free_candidates', ['service-unavailable', 'FreeAI has no capacity for this request right now. Wait before retrying.']],
    ['server_error', ['service-unavailable', 'FreeAI reported a server error. Try again later.']],
]);

// A code reported inside a successful SSE response has no matching HTTP
// failure status. For ordinary HTTP errors, only accept codes for that status.
const codesByStatus = new Map([
    [400, ['image_input_unsupported', 'context_length_exceeded', 'output_limit_exceeded', 'model_not_free', 'model_access_denied']],
    [403, ['model_access_denied']],
    [413, ['request_too_large']],
    [429, ['task_limit']],
    [500, ['server_error']],
    [502, ['upstream_error', 'no_free_candidates']],
    [503, ['upstream_error', 'no_free_candidates']],
    [504, ['upstream_timeout']],
]);

const upstreamReasons = new Map([
    ['models_on_cooldown', ['service-unavailable', 'FreeAI models are on cooldown. Wait before retrying.']],
    ['model_catalog_unavailable', ['service-unavailable', 'The FreeAI model catalog is temporarily unavailable. Try again later.']],
    ['model_capability_mismatch', ['invalid-configuration', 'FreeAI could not find a compatible model. For images, try local text review in Preview area or choose a vision provider.']],
]);

function retryTiming(response, limited) {
    const retryAfterMs = parseRetryAfterMs(response.headers) ?? (limited ? TASK_WAIT_MS : null);
    if (retryAfterMs === null) return { retryAfterMs, retryAt: null };
    const now = Date.now();
    const until = now + retryAfterMs;
    if (!limited && ![500, 502, 503, 504].includes(response.status)) return { retryAfterMs, retryAt: until };
    if (until > retryAt) {
        retryAt = until;
        retryStatus = limited ? 429 : response.status;
    }
    return { retryAfterMs: retryAt - now, retryAt };
}

function providerError(response, image, code, reason, timing) {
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
    const upstream = code === 'no_free_candidates' || code === 'upstream_error';
    const matches = response.ok || codesByStatus.get(httpStatus)?.includes(code);
    const providerCode = matches && adviceByCode.has(code) ? code : null;
    const providerReason = providerCode && upstream && upstreamReasons.has(reason) ? reason : null;
    const [category, advice] = upstreamReasons.get(providerReason) || adviceByCode.get(providerCode) || known[httpStatus]
        || ['service-unavailable', response.ok ? 'FreeAI reported an error during the stream. Try again later.' : 'FreeAI could not complete the request. Try again later.'];
    const message = timing.retryAfterMs === null ? advice : advice + ' Retry in ' + Math.ceil(timing.retryAfterMs / 1000) + 's.';
    return new FreeAiError(message, category, { httpStatus, ...timing,
        ...(providerCode ? { providerCode } : {}), ...(providerReason ? { providerReason } : {}),
        ...(response.ok ? { streamError: true } : {}) });
}

async function httpError(response, image, signal) {
    // Pause other lanes immediately, even if the 429 body stalls or the caller cancels.
    const timing = retryTiming(response, response.status === 429);
    let code, reason;
    if (response.body && codesByStatus.has(response.status)) {
        const deadline = deadlineSignal(signal, 1000);
        try {
            const body = await readBoundedJson(response, deadline.signal, 8192, 'FreeAI error');
            code = body?.error?.code;
            reason = body?.error?.reason;
        } catch {
            // Fall back to the HTTP status for malformed, slow or oversized errors.
        } finally {
            deadline.close();
        }
    } else {
        void response.body?.cancel().catch(() => {});
    }
    signal?.throwIfAborted();
    return providerError(response, image, code, reason, timing);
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

async function requestFreeAi({ apiKey, messages, signal, image, onText, fetchImpl, onUsage, modelLimits, usageGuard }, requestedModel) {
    if (!apiKey) throw new FreeAiError('Save a FreeAI key before asking a question.', 'authentication');
    const cooling = freeAiCooldown();
    if (cooling) throw cooling;
    const limit = modelLimits?.id === requestedModel ? modelLimits.maxOutputTokens : null;
    const maxOutput = Number.isSafeInteger(limit) && limit > 0 ? limit : undefined;
    const response = await fetchImpl(FREEAI_CHAT_URL, {
        method: 'POST', signal, redirect: 'error',
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        ...(maxOutput ? { contextHaloOutputLimit: maxOutput } : {}),
        body: JSON.stringify(applyFreeAiOutputPolicy({ model: requestedModel, messages, stream: true }, usageGuard, maxOutput)),
    });
    if (!response.ok) throw await httpError(response, image, signal);
    let text = '';
    let reportedModel = null;
    let finish;
    let reasoningOnly = 0;
    const streamError = (code, reason) => providerError(response, image, code, reason, retryTiming(response, code === 'task_limit'));
    for await (const event of readSseJson(response.body, signal, streamError)) {
        if (validModelId(event.model) && event.model !== apiKey) reportedModel = event.model;
        if (event.usage) {
            onUsage?.(event.usage);
            const { prompt_tokens: inputTokens, completion_tokens: outputTokens, total_tokens: totalTokens } = event.usage;
            const count = event.usage.completion_tokens_details?.reasoning_tokens;
            const thinkingTokens = Number.isSafeInteger(count) && count >= 0 && Number.isSafeInteger(outputTokens) && count <= outputTokens
                ? count : undefined;
            reasoningOnly = thinkingTokens > 0 && thinkingTokens === outputTokens ? thinkingTokens : 0;
            recordRequestUsage({ inputTokens, outputTokens, thinkingTokens, totalTokens });
        }
        const choice = event.choices?.[0];
        if (finish && choice?.delta?.content) throw new FreeAiError('Unexpected FreeAI text after completion. The answer was not saved.', 'incomplete');
        if (choice?.finish_reason != null) {
            if (finish != null && finish !== choice.finish_reason) {
                throw new FreeAiError('FreeAI sent conflicting completion signals. The answer was not saved.', 'incomplete');
            }
            finish = choice.finish_reason;
        }
        const delta = choice?.delta?.content;
        if (typeof delta !== 'string' || !delta) continue;
        text += delta;
        if (text.trim()) onText(text, reportedModel);
    }
    signal?.throwIfAborted();
    if (finish === 'length' && !text.trim()) {
        const detail = reasoningOnly ? ' Reasoning used all ' + reasoningOnly.toLocaleString('en-US') + ' output tokens.' : '';
        const message = 'FreeAI reached its output limit before returning visible text.' + detail
            + ' Ask for just the result. If “Limit cloud usage” is on, check that setting on Home before the next session. No answer was saved.';
        throw new FreeAiError(message, 'incomplete', { httpStatus: response.status, streamError: true });
    }
    try { assertChatCompletionOutcome(finish, 'freeai', true); }
    catch (error) { throw new FreeAiError(error.message, 'incomplete'); }
    if (!text.trim()) throw new FreeAiError('FreeAI returned an empty answer. Try a narrower question.', 'empty-response');
    return { text: text.trim(), model: reportedModel || requestedModel, requestedModel, reportedModel };
}

module.exports = { FreeAiError, FREEAI_MODEL, freeAiRetryAt, freeAiCooldown, streamFreeAi, classifyFreeAiFailure };
