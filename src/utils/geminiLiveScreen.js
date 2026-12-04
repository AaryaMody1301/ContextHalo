const { groundingFragmentFromResponse, mergeGrounding, publicGrounding } = require('./geminiGrounding');

// One fresh connection per screenshot keeps images and cancellation independent
// of the voice session, and prevents an earlier screen from becoming hidden context.
async function analyzeLiveScreen({ connect, model, image, prompt, config, signal, onText, onUsage }) {
    let session;
    let settled = false;
    let sent = false;
    let modelText = '';
    let transcript = '';
    let visible = '';
    let grounding;
    let resolve;
    let reject;
    const completed = new Promise((done, fail) => { resolve = done; reject = fail; });
    // A socket may fail while connect() is still resolving.
    void completed.catch(() => {});
    const fail = error => {
        if (settled) return;
        settled = true;
        if (visible && error && typeof error === 'object') error.noRetryAfterPartial = true;
        reject(error);
    };
    const socketFailure = event => Object.assign(new Error(event?.reason || event?.message || 'Gemini Live screen connection ended before the answer completed'), {
        code: event?.code, status: event?.status, cause: event?.error || event?.cause,
    });
    const onAbort = () => {
        fail(signal.reason);
        try { session?.close(); } catch {}
    };
    signal.throwIfAborted();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
        session = await connect({ model, config, callbacks: {
            onerror(event) { fail(socketFailure(event)); },
            onclose(event) { fail(socketFailure(event)); },
            onmessage(message) {
                if (settled || !sent || signal.aborted) return;
                try {
                    if (message.usageMetadata) onUsage?.(message.usageMetadata);
                    const content = message.serverContent || {};
                    if (content.interrupted) {
                        throw Object.assign(new Error('Gemini interrupted the screen answer'), { code: 'GEMINI_GENERATION_FAILED' });
                    }
                    for (const part of content.modelTurn?.parts || []) {
                        if (typeof part.text === 'string' && !part.thought) modelText += part.text;
                    }
                    if (typeof content.outputTranscription?.text === 'string') transcript += content.outputTranscription.text;
                    grounding = mergeGrounding(grounding, groundingFragmentFromResponse(message));
                    const next = transcript || modelText;
                    if (next.length > 256000) throw Object.assign(new Error('Gemini screen answer exceeded the application limit'), { code: 'GEMINI_OUTPUT_LIMIT' });
                    if (next && next !== visible) {
                        visible = next;
                        onText?.(visible, publicGrounding(grounding));
                    }
                    if (content.turnComplete) {
                        if (!visible.trim()) throw Object.assign(new Error('Gemini returned no screen answer'), { code: 'GEMINI_GENERATION_FAILED' });
                        settled = true;
                        resolve({ text: visible.trim(), grounding: publicGrounding(grounding) });
                    }
                } catch (error) { fail(error); }
            },
        } });
        signal.throwIfAborted();
        if (!settled) {
            sent = true;
            // Ordered Content binds this exact image and question into one turn.
            // Realtime video and text streams have no cross-stream ordering guarantee.
            session.sendClientContent({ turns: [{ role: 'user', parts: [
                { inlineData: { mimeType: 'image/jpeg', data: image } }, { text: prompt },
            ] }], turnComplete: true });
        }
        return await completed;
    } finally {
        settled = true;
        signal.removeEventListener('abort', onAbort);
        try { session?.close(); } catch {}
    }
}

module.exports = { analyzeLiveScreen };
