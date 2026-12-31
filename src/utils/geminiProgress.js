const { abortable } = require('./requestDeadline');

// Bound SDK startup and quiet gaps separately from the overall request.
// A stalled operation may already have consumed quota. Do not replay it.
async function* observeGeminiStream(open, parent, { openMs = 25000, idleMs = 20000 } = {}) {
    const controller = new AbortController();
    const signal = AbortSignal.any([parent, controller.signal]);
    let timer;
    function watch(stage, ms) {
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(Object.assign(new Error('Gemini request timed out'), {
            name: 'TimeoutError', stage, noRetryAfterStall: true,
        })), ms);
    }
    try {
        watch('response', openMs);
        const stream = await abortable(() => open(signal), signal);
        const iterator = stream[Symbol.asyncIterator]();
        watch('stream', idleMs);
        while (true) {
            const { value, done } = await abortable(() => iterator.next(), signal);
            if (done) return;
            if (value?.text?.trim() || value?.candidates?.[0]?.finishReason) watch('stream', idleMs);
            yield value;
        }
    } finally {
        clearTimeout(timer);
        controller.abort();
    }
}

module.exports = { observeGeminiStream };
