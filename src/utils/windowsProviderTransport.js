const { AsyncLocalStorage } = require('node:async_hooks');
const { setTimeout: delay } = require('node:timers/promises');

const { getRequestSignal } = require('./sessionRequests');
const { abortable, deadlineSignal, parseRetryAfterMs } = require('./requestDeadline');
const { classifyProviderRequest, createProviderFetch } = require('./providerRequestMain');
const { guardGeminiStream } = require('./geminiStreamGuard');

const providerScope = new AsyncLocalStorage();
const activeControllers = new Set();

let installed = false;
let originalFetch = null;
let sessionController = new AbortController();

const GROQ_RETRYABLE_STATUS_CODES = new Set([422, 429, 498, 500, 502, 503]);

const POLICIES = {
    'groq-transcription': { totalMs: 30000, attemptMs: 14000, idleMs: 10000, attempts: 2 },
    'groq-image': { totalMs: 52000, attemptMs: 24000, idleMs: 12000, attempts: 2 },
    'groq-text': { totalMs: 60000, attemptMs: 28000, idleMs: 15000, attempts: 2 },
    'freeai-image': { totalMs: 52000, attemptMs: 52000, idleMs: 25000, attempts: 1 },
    'freeai-text': { totalMs: 60000, attemptMs: 60000, idleMs: 25000, attempts: 1 },
    // Mistral owns its single retry; transport only bounds and cancels its work.
    'mistral-image': { totalMs: 52000, attemptMs: 52000, idleMs: 12000, attempts: 1 },
    'mistral-text': { totalMs: 60000, attemptMs: 60000, idleMs: 15000, attempts: 1 },
    'local-image': { totalMs: 55000, attemptMs: 54000, idleMs: 45000, attempts: 1 },
    'local-text': { totalMs: 180000, attemptMs: 179000, idleMs: 60000, attempts: 1 },
    'local-whisper': { totalMs: 60000, attemptMs: 59000, idleMs: 30000, attempts: 1 },
    'local-tokenize': { totalMs: 10000, attemptMs: 10000, idleMs: 5000, attempts: 1 },
    'local-health': { totalMs: 10000, attemptMs: 9000, idleMs: 5000, attempts: 1 },
};

function createAbortError(message) {
    const error = new Error(message);
    error.name = 'AbortError';
    return error;
}

function getRetryDelayMs(response, attempt, random = Math.random) {
    const localBackoff = 500 * 2 ** attempt + Math.floor(random() * 250);
    const providerDelay = parseRetryAfterMs(response?.headers);
    return providerDelay === null ? localBackoff : Math.max(localBackoff, providerDelay);
}

function isRetryableFetchError(error) {
    if (!error) return false;
    const text = String(error.message || error).toLowerCase();
    if (error.name === 'AbortError') return text.includes('timed out') || text.includes('timeout');
    return (
        text.includes('fetch failed') ||
        text.includes('network') ||
        text.includes('socket') ||
        text.includes('econnreset') ||
        text.includes('etimedout')
    );
}

function makeSignal(controller, extraSignals) {
    const signals = [controller.signal, ...extraSignals.filter(Boolean)];
    return signals.length === 1 ? controller.signal : AbortSignal.any(signals);
}

function remainingScopeMs() {
    const scope = providerScope.getStore();
    if (!scope?.deadline) return Number.POSITIVE_INFINITY;
    return Math.max(0, scope.deadline - Date.now());
}

function cleanupResponseController(controller, timer) {
    clearTimeout(timer);
    activeControllers.delete(controller);
}

function wrapResponseBody(response, controller, timer, idleMs, requestLabel) {
    if (!response.body) {
        cleanupResponseController(controller, timer);
        return response;
    }

    const reader = response.body.getReader();
    let closed = false;

    const finish = () => {
        if (closed) return;
        closed = true;
        cleanupResponseController(controller, timer);
    };

    const wrappedBody = new ReadableStream({
        async pull(streamController) {
            let idleTimer = null;
            try {
                const readPromise = reader.read();
                const idlePromise = new Promise((_, reject) => {
                    idleTimer = setTimeout(() => {
                        const error = createAbortError(`${requestLabel} stream idle timed out after ${idleMs} ms`);
                        if (!controller.signal.aborted) controller.abort(error);
                        reject(error);
                    }, idleMs);
                });

                const result = await Promise.race([readPromise, idlePromise]);
                clearTimeout(idleTimer);

                if (result.done) {
                    finish();
                    streamController.close();
                    return;
                }
                streamController.enqueue(result.value);
            } catch (error) {
                if (idleTimer) clearTimeout(idleTimer);
                finish();
                streamController.error(error);
            }
        },
        cancel(reason) {
            try {
                void reader.cancel(reason).catch(() => {});
            } finally {
                if (!controller.signal.aborted) controller.abort(reason || createAbortError(`${requestLabel} cancelled`));
                finish();
            }
        },
    });

    return new Response(wrappedBody, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
    });
}

// SDK ApiError drops HTTP headers. Preserve Retry-After at the transport
// boundary without adding another retry owner or changing a successful response.
async function geminiHttpResponse(input, init) {
    const response = await originalFetch(input, init);
    if (response.ok) return guardGeminiStream(response);
    const reader = response.body?.getReader();
    const chunks = [];
    let bytes = 0;
    // Status/Retry-After are already authoritative. A stalled error body must
    // not consume the generation deadline or hide a known 503 behind a timeout.
    const deadline = deadlineSignal(init.signal, 1000);
    try {
        while (reader) {
            const result = await abortable(() => reader.read(), deadline.signal);
            if (result.done) break;
            bytes += result.value.byteLength;
            if (bytes > 65536) { chunks.length = 0; break; }
            chunks.push(Buffer.from(result.value));
        }
    } catch (error) {
        if (init.signal?.aborted) throw init.signal.reason;
        // The server already supplied authoritative status/Retry-After headers.
        // A truncated error body must not turn a 503 or a 403 into an unknown
        // network failure or discard a provider-mandated cooldown.
        chunks.length = 0;
    } finally {
        try { void reader?.cancel().catch(() => {}); } catch {}
        reader?.releaseLock();
        deadline.close();
    }
    throw Object.assign(new Error(Buffer.concat(chunks).toString('utf8') || 'Gemini HTTP request failed'), {
        status: response.status, headers: { 'retry-after': response.headers.get('retry-after') },
    });
}

async function boundedFetch(input, requestInit = {}, kind = classifyProviderRequest(input, requestInit), singleAttempt = false) {
    if (kind === 'gemini-http') return geminiHttpResponse(input, requestInit);
    if (!kind || !POLICIES[kind]) return originalFetch(input, requestInit);
    const policy = singleAttempt ? { ...POLICIES[kind], attempts: 1 } : POLICIES[kind];
    const startedAt = Date.now();
    let lastError = null;

    for (let attempt = 0; attempt < policy.attempts; attempt++) {
        const totalRemaining = policy.totalMs - (Date.now() - startedAt);
        const scopeRemaining = remainingScopeMs();
        const availableMs = Math.min(totalRemaining, scopeRemaining, policy.attemptMs);
        if (availableMs <= 0) {
            throw createAbortError(`${kind} request timed out`);
        }

        const controller = new AbortController();
        activeControllers.add(controller);
        const timeoutError = createAbortError(`${kind} request timed out after ${Math.ceil(availableMs / 1000)} seconds`);
        const timer = setTimeout(() => {
            if (!controller.signal.aborted) controller.abort(timeoutError);
        }, availableMs);

        const scopeSignal = providerScope.getStore()?.signal || null;
        const signals = [sessionController.signal, scopeSignal, requestInit.signal, getRequestSignal()].filter(Boolean);
        const signal = makeSignal(controller, signals);

        try {
            const response = await originalFetch(input, { ...requestInit, signal });
            const retryableStatus = kind.startsWith('groq-') && GROQ_RETRYABLE_STATUS_CODES.has(response.status);

            if (retryableStatus && attempt < policy.attempts - 1) {
                const waitMs = getRetryDelayMs(response, attempt);
                const remainingAfterResponse = Math.min(
                    policy.totalMs - (Date.now() - startedAt),
                    remainingScopeMs()
                );

                // If Retry-After is larger than the remaining request budget, return
                // the real provider response so the normal UI can display the quota error.
                if (waitMs < remainingAfterResponse) {
                    try { void response.body?.cancel().catch(() => {}); } catch {}
                    cleanupResponseController(controller, timer);
                    await delay(waitMs, undefined, { signal });
                    continue;
                }
            }

            // Health checks only need the status code and are not streamed by callers.
            if (kind === 'local-health') {
                try { void response.body?.cancel().catch(() => {}); } catch {}
                cleanupResponseController(controller, timer);
                return new Response(null, { status: response.status, statusText: response.statusText, headers: response.headers });
            }

            return wrapResponseBody(response, controller, timer, policy.idleMs, kind);
        } catch (error) {
            cleanupResponseController(controller, timer);
            lastError = error;

            const scopeAborted = providerScope.getStore()?.signal?.aborted;
            if (sessionController.signal.aborted || scopeAborted || requestInit.signal?.aborted || getRequestSignal()?.aborted) throw error;
            if (!isRetryableFetchError(error) || attempt >= policy.attempts - 1) throw error;

            const backoff = 500 * 2 ** attempt + Math.floor(Math.random() * 250);
            const remaining = Math.min(policy.totalMs - (Date.now() - startedAt), remainingScopeMs());
            if (backoff >= remaining) throw error;
            await delay(backoff);
        }
    }

    throw lastError || createAbortError(`${kind} request failed`);
}

function installWindowsProviderTransport(getActiveSessionId) {
    if (installed) return;
    if (typeof global.fetch !== 'function') throw new Error('Global fetch is unavailable');
    originalFetch = global.fetch.bind(global);
    const send = process.platform === 'win32' ? boundedFetch : originalFetch;
    global.fetch = createProviderFetch(send, getActiveSessionId, require('./usageGuard').runtimeGroqBudget);
    installed = true;
}

async function runWithProviderScope(label, timeoutMs, fn) {
    const parent = providerScope.getStore();
    const controller = new AbortController();
    const parentSignal = parent?.signal || null;
    const signal = parentSignal ? AbortSignal.any([controller.signal, parentSignal]) : controller.signal;
    const deadline = Math.min(parent?.deadline || Number.POSITIVE_INFINITY, Date.now() + timeoutMs);
    const timeoutError = createAbortError(`${label} timed out after ${Math.ceil(timeoutMs / 1000)} seconds`);
    let timer = null;

    const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
            if (!controller.signal.aborted) controller.abort(timeoutError);
            reject(timeoutError);
        }, timeoutMs);
    });

    try {
        const workPromise = providerScope.run({ label, signal, deadline }, () => Promise.resolve().then(fn));
        return await Promise.race([workPromise, timeoutPromise]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

function abortProviderSession(reason = 'Provider session closed') {
    const error = createAbortError(reason);
    if (!sessionController.signal.aborted) sessionController.abort(error);
    for (const controller of activeControllers) {
        if (!controller.signal.aborted) controller.abort(error);
    }
    activeControllers.clear();
}

function resetProviderSession() {
    abortProviderSession('Starting a new provider session');
    sessionController = new AbortController();
}

function setFetchImplementationForTests(fetchImplementation) {
    originalFetch = fetchImplementation;
}

module.exports = {
    installWindowsProviderTransport,
    runWithProviderScope,
    abortProviderSession,
    resetProviderSession,
    parseRetryAfterMs,
    getRetryDelayMs,
    boundedFetch,
    setFetchImplementationForTests,
    POLICIES,
};
