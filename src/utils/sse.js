// Shared SSE reader for FreeAI, Groq, Mistral and llama.cpp. Handles split UTF-8, data
// without a space, multiline events, and the final event without a newline.
async function* readSseJson(body, signal, errorForCode) {
    if (!body) throw new Error('Provider returned no response body');
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let previousCR = false;
    let data = [];
    let dataSize = 0;
    let ended = false;
    const parse = () => {
        const value = data.join('\n');
        data = []; dataSize = 0;
        if (value === '[DONE]') { ended = true; return null; }
        if (!value) return null;
        let event;
        try { event = JSON.parse(value); }
        catch { throw new SyntaxError('The provider sent an invalid JSON stream event.'); }
        if (!event || typeof event !== 'object' || Array.isArray(event)) throw new SyntaxError('The provider sent an invalid stream event.');
        if (event.error) throw errorForCode?.(event.error.code, event.error.reason) ?? new Error('The provider reported an error while streaming the answer.');
        return event;
    };
    const line = value => {
        if (value === '') return parse();
        if (value.startsWith('data:')) {
            dataSize += value.length;
            if (dataSize > 2 * 1024 * 1024) throw new Error('Provider SSE event is too large');
            data.push(value.slice(5).replace(/^ /, ''));
        }
        return null;
    };
    const cancel = () => { void reader.cancel(signal.reason).catch(() => {}); };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
        while (true) {
            signal?.throwIfAborted();
            const { value, done } = await reader.read();
            signal?.throwIfAborted();
            let chunk = done ? decoder.decode() : decoder.decode(value, { stream: true });
            // A lone CR terminates a line immediately. Swallow its optional LF
            // even when it arrives in a later packet.
            if (chunk) {
                if (previousCR && chunk.startsWith('\n')) chunk = chunk.slice(1);
                previousCR = chunk.endsWith('\r');
                pending += chunk.replace(/\r\n?/g, '\n');
            }
            if (pending.length > 2 * 1024 * 1024) throw new Error('Provider SSE event is too large');
            let index;
            while ((index = pending.indexOf('\n')) >= 0) {
                const event = line(pending.slice(0, index));
                pending = pending.slice(index + 1);
                if (event) {
                    yield event;
                    signal?.throwIfAborted();
                }
                if (ended) return;
            }
            if (done) {
                if (pending) line(pending);
                const event = parse();
                if (event) yield event;
                break;
            }
        }
        signal?.throwIfAborted();
    } finally {
        signal?.removeEventListener('abort', cancel);
        // Closing the underlying socket can stall after [DONE]. Initiate
        // cancellation without blocking the final answer or the next turn.
        void reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}
module.exports = { readSseJson };
