const { readSseJson } = require('./sse');
const { abortable, deadlineSignal, parseRetryAfterMs } = require('./requestDeadline');
const { assertChatCompletionOutcome } = require('./chatCompletionOutcome');
const { recordRequestUsage } = require('./sessionRequests');
const { setTimeout: sleep } = require('node:timers/promises');

const MISTRAL_MODELS = require('./mistralModels.json');
const MISTRAL_MODEL = MISTRAL_MODELS.find(model => model.legacyDefault).id;
const { createMistralBudget, readLimits, HEADERS: RATE_LIMIT_HEADERS } = require('./mistralBudget');
const budget = createMistralBudget();
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const BILLING_MESSAGES = Object.freeze({
    2300: 'The monthly overage spending cap was reached. Ask an admin to raise the cap or wait until next month.',
    2301: 'The workspace reached its monthly spending limit. Check the workspace limit and reset date in Mistral Admin.',
    2302: 'Mistral reported a payment failure. Ask the organization administrator to review the billing status.',
    2303: 'The API budget is exhausted. Check available API usage for this workspace in Mistral Admin.',
    2304: 'The Vibe budget is exhausted. For third-party apps, use a Studio API key with available API usage.',
    2308: 'The API wallet has no remaining credits. Check the workspace balance in Mistral Admin.',
    2309: 'The organization spending limit was reached. Wait for it to reset or ask an admin to raise it.',
    2310: 'The workspace spending limit was reached. Wait for it to reset or ask an admin to raise it.',
    2311: 'The user group spending limit was reached. Wait for it to reset or ask an admin to raise it.',
    2312: 'The user spending limit was reached. Wait for it to reset or ask an admin to raise it.',
    2313: 'The API key spending limit was reached. Wait for it to reset or ask an admin to raise it.',
    2314: 'Your plan includes no API usage. Enable pay-as-you-go with a positive credit balance, or choose a paid plan that includes API usage.',
});
const ACCOUNT_MESSAGES = Object.freeze({
    2305: 'The Mistral organization is inactive. Contact Mistral support to restore access.',
    2306: 'API access is pending activation. Contact Mistral support about the organization activation.',
    2307: 'Organization access is on billing hold. Contact Mistral support to resolve the hold.',
});
const SAFE_ERROR_CODES = new Set(['1300', '1500', '3505', '3801', 'rate_limit_exceeded', 'quota_exceeded', 'insufficient_quota', ...Object.keys(BILLING_MESSAGES), ...Object.keys(ACCOUNT_MESSAGES)]);
const SAFE_ERROR_TYPES = new Set(['rate_limited', 'rate_limit_error', 'invalid_request_error', 'invalid_model', 'backend_out_of_capacity', 'authentication_error', 'server_error']);


function classifyMistralFailure(error, operation, model = MISTRAL_MODEL) {
    const httpStatus = Number(error?.status) || null;
    const outOfCapacity = ['3505', '3801'].includes(error?.providerCode) && [429, 503].includes(httpStatus);
    const cancelled = error?.name === 'AbortError' && !/timeout|timed out/i.test(error.message || '');
    const category = cancelled ? 'cancelled' : httpStatus === 401 ? 'authentication' : httpStatus === 403 ? 'permission'
        : httpStatus === 402 ? 'billing' : outOfCapacity ? 'service-unavailable' : httpStatus === 429 ? 'rate-or-quota' : httpStatus === 400 ? (error?.providerCode === '1500' ? 'model-unavailable' : 'invalid-configuration')
        : httpStatus === 404 ? 'model-unavailable' : error?.completionFailure ? 'generation-failed' : 'request-failed';
    const messages = {
        cancelled: 'Request cancelled.',
        authentication: 'Mistral rejected the credential or project permissions. Check your Mistral API key in provider settings.',
        permission: ACCOUNT_MESSAGES[error?.providerCode] || 'Mistral denied access. Check the selected model, organization activation and workspace permissions in Mistral Admin.',
        'service-unavailable': 'The selected Mistral model is temporarily out of capacity. Retry after the cooldown, or explicitly choose another model.',
        billing: Object.hasOwn(BILLING_MESSAGES, error?.providerCode) ? BILLING_MESSAGES[error.providerCode]
            : 'Mistral declined this request for billing. Check your organization’s API access and available workspace usage in Mistral Admin.',
        'rate-or-quota': 'Mistral rejected this request under an organization rate or usage limit. Check this model\'s limits and included monthly usage in Mistral Admin. A 429 alone does not identify the limit. If a small request still fails with unused allowance and positive limits, contact Mistral support.',
        'invalid-configuration': 'Mistral rejected the request configuration. Review the question and image input.',
        'model-unavailable': 'The selected Mistral model is unavailable to this account. Check model access in Mistral Studio.',
        'generation-failed': 'Mistral did not complete this answer. Try a narrower question or smaller screen region. The incomplete answer was not saved.',
        'request-failed': 'Mistral could not complete this request. Check connectivity or retry later; your draft is retained.',
    };
    const rateLimits = {};
    for (const name of Object.keys(RATE_LIMIT_HEADERS)) {
        const value = error?.rateLimits?.[name];
        if (Number.isSafeInteger(value) && value >= 0) rateLimits[name] = value;
    }
    const zeroRequestLimit = httpStatus === 429 && rateLimits.requestsPerMinute === 0;
    if (zeroRequestLimit) messages['rate-or-quota'] = 'Mistral currently allows zero requests per minute for this model and key. End this session and explicitly choose another Mistral model, or check model access in Mistral Admin. More retries cannot increase a zero allowance.';
    if (error?.localWait && !zeroRequestLimit) messages['rate-or-quota'] = 'Mistral request paused. Try again in ' + Math.ceil(error.retryAfterMs / 1000) + ' seconds. Your draft is kept.';
    const retryable = !cancelled && !zeroRequestLimit && (RETRYABLE_STATUS.has(httpStatus) || !httpStatus && !error?.completionFailure);
    const retryAfterMs = Number.isFinite(error?.retryAfterMs) ? error.retryAfterMs : null;
    return { operation, model: MISTRAL_MODELS.some(item => item.id === model) ? model : MISTRAL_MODEL, category, httpStatus, retryAfterMs,
        ...(Object.keys(rateLimits).length ? { rateLimits } : {}),
        ...(SAFE_ERROR_CODES.has(error?.providerCode) ? { providerCode: error.providerCode } : {}),
        ...(SAFE_ERROR_TYPES.has(error?.providerType) ? { providerType: error.providerType } : {}),
        retryAt: retryable && retryAfterMs !== null ? Date.now() + retryAfterMs : null, retryable,
        message: messages[category] + (httpStatus ? ` (HTTP ${httpStatus})` : '') };
}

async function httpFailure(response, signal) {
    const failure = Object.assign(new Error('Mistral HTTP request failed'), { status: response.status, retryAfterMs: parseRetryAfterMs(response.headers) });
    failure.rateLimits = readLimits(response.headers);
    const deadline = deadlineSignal(signal, 1000);
    const reader = response.body?.getReader();
    const chunks = [];
    let size = 0;
    try {
        while (reader) {
            const { value, done } = await abortable(() => reader.read(), deadline.signal);
            if (done) break;
            size += value.byteLength;
            if (size > 16384) throw new Error('Mistral error body is too large');
            chunks.push(Buffer.from(value));
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const error = body?.error || body;
        const code = String(error?.code ?? '');
        if (SAFE_ERROR_CODES.has(code)) failure.providerCode = code;
        if (SAFE_ERROR_TYPES.has(error?.type)) failure.providerType = error.type;
    } catch {
        // HTTP status and Retry-After remain authoritative if the error body cannot be read.
    } finally {
        try { void reader?.cancel().catch(() => {}); } catch {}
        reader?.releaseLock();
        deadline.close();
    }
    signal.throwIfAborted();
    return failure;
}

function textDelta(content) {
    if (typeof content === 'string') return content;
    return Array.isArray(content) ? content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('') : '';
}

async function streamMistral({ apiKey, messages, operation, signal, onText, model = MISTRAL_MODEL }) {
    const policy = MISTRAL_MODELS.find(item => item.id === model);
    if (!policy) throw Object.assign(new Error('Unsupported Mistral model selection'), { status: 400 });
    if (!apiKey) throw Object.assign(new Error('Missing Mistral credential'), { status: 401 });
    const totalMs = operation === 'screen' ? 52000 : 60000;
    const started = Date.now();
    const deadline = deadlineSignal(signal, totalMs);
    let text = '';
    try {
        for (let attempt = 0; attempt < 2; attempt++) {
            let response;
            let failure;
            const remaining = () => totalMs - (Date.now() - started);
            for (;;) {
                deadline.signal.throwIfAborted();
                const slot = budget.reserve(apiKey, policy, Date.now());
                if (slot.allowed) break;
                if (slot.blocked || slot.wait > 2500 || slot.wait >= remaining()) {
                    throw Object.assign(new Error('Mistral request paused'), { status: 429, rateLimits: slot.rateLimits,
                        retryAfterMs: slot.wait, localWait: true, ...slot.failure });
                }
                await sleep(slot.wait, undefined, { signal: deadline.signal });
            }
            const request = deadlineSignal(deadline.signal, Math.min(remaining(), operation === 'screen' ? 24000 : 28000));
            try {
                const pending = Promise.resolve(fetch('https://api.mistral.ai/v1/chat/completions', {
                    method: 'POST', signal: request.signal, redirect: 'error',
                    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ model, messages, stream: true, max_tokens: policy.maxOutputTokens || 2048,
                        ...(policy.reasoningEffort ? { reasoning_effort: policy.reasoningEffort } : {}) }),
                }));
                // Cancellation may win before abortable installs its promise handlers.
                void pending.catch(() => {});
                response = await abortable(() => pending, request.signal);
                const state = budget.observe(apiKey, model, response, Date.now());
                if (!response.ok) {
                    const error = await httpFailure(response, request.signal);
                    if (error.status === 429 && error.retryAfterMs > 0) state.failure = { providerCode: error.providerCode, providerType: error.providerType };
                    throw error;
                }
                let finishReason = null;
                for await (const event of readSseJson(response.body, request.signal)) {
                    request.signal.throwIfAborted();
                    const choice = event.choices?.[0];
                    if (finishReason && textDelta(choice?.delta?.content)) throw Object.assign(new Error('Unexpected data after stop'), { completionFailure: true });
                    finishReason = choice?.finish_reason || finishReason;
                    try { assertChatCompletionOutcome(finishReason, 'mistral'); }
                    catch { throw Object.assign(new Error('Incomplete Mistral answer'), { completionFailure: true }); }
                    recordRequestUsage({ inputTokens: event.usage?.prompt_tokens, outputTokens: event.usage?.completion_tokens, totalTokens: event.usage?.total_tokens });
                    const delta = textDelta(choice?.delta?.content);
                    if (delta) { text += delta; if (text.trim()) onText(text); }
                }
                request.signal.throwIfAborted();
                if (finishReason !== 'stop' || !text.trim()) throw Object.assign(new Error('Incomplete Mistral answer'), { completionFailure: true });
                return { text: text.trim(), model };
            } catch (error) {
                failure = error;
            } finally {
                try { void response?.body?.cancel().catch(() => {}); } catch {}
                request.close();
            }
            deadline.signal.throwIfAborted();
            const networkFailure = !failure.status && !failure.completionFailure
                && (failure.name === 'TimeoutError' || /fetch failed|network|socket|econn|etimedout|timed out/i.test(failure.message || ''));
            const waitMs = Math.max(1000 + Math.floor(Math.random() * 250), failure.retryAfterMs || 0);
            if (attempt || text || failure.status === 429
                || !(RETRYABLE_STATUS.has(failure.status) || networkFailure) || waitMs >= remaining()) throw failure;
            await sleep(waitMs, undefined, { signal: deadline.signal });
        }
    } finally {
        deadline.close();
    }
}

module.exports = { MISTRAL_MODEL, MISTRAL_MODELS, streamMistral, classifyMistralFailure };
