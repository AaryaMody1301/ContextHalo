function abortable(work, signal) {
    if (signal.aborted) return Promise.reject(signal.reason);
    let onAbort;
    const cancelled = new Promise((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
    });
    return Promise.race([Promise.resolve().then(() => {
        signal.throwIfAborted();
        return work();
    }), cancelled]).finally(() => signal.removeEventListener('abort', onAbort));
}

function deadlineSignal(parent, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(Object.assign(new Error('Provider operation timed out'), {
        name: 'TimeoutError',
    })), Math.max(1, timeoutMs));
    const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
    return {
        signal,
        close() {
            clearTimeout(timer);
            controller.abort(Object.assign(new Error('Operation finished'), { name: 'AbortError' }));
        },
    };
}
function parseRetryAfterMs(headers) {
    const value = headers?.get?.('retry-after')?.trim();
    if (!value || value.length > 128) return null;
    if (/^\d+(?:\.\d+)?$/.test(value)) {
        const ms = Math.ceil(Number(value) * 1000);
        return Number.isSafeInteger(ms) ? ms : null;
    }
    const date = /[a-z]{3}/i.test(value) ? Date.parse(value) : NaN;
    return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

async function readBoundedJson(response, signal, maxBytes, label) {
    const declared = Number(response.headers?.get('content-length'));
    if (declared > maxBytes) {
        void response.body?.cancel().catch(() => {});
        throw new Error(label + ' is too large.');
    }
    if (!response.body) throw new Error(label + ' is empty.');

    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    try {
        while (true) {
            const { value, done } = await abortable(() => reader.read(), signal);
            if (done) break;
            length += value.byteLength;
            if (length > maxBytes) throw new Error(label + ' is too large.');
            chunks.push(value);
        }
    } catch (error) {
        void reader.cancel().catch(() => {});
        throw error;
    } finally {
        reader.releaseLock();
    }
    return JSON.parse(Buffer.concat(chunks, length).toString('utf8'));
}

module.exports = { readBoundedJson, abortable, deadlineSignal, parseRetryAfterMs };
