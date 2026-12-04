const { groundingFragmentFromResponse, mergeGrounding, publicGrounding } = require('./geminiGrounding');

// Request-owned sockets keep typed/screen context and cancellation independent
// of voice. Only the explicitly supplied turns become conversation context.
async function generateLiveAnswer({ connect, model, turns, config, signal, onText, onUsage, requiresInteractionStatus = false }) {
    let session;
    let settled = false;
    let sent = false;
    let modelText = '';
    let transcript = '';
    let completedUtterances = '';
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
    const socketFailure = event => Object.assign(new Error(event?.reason || event?.message || 'Gemini Live connection ended before the answer completed'), {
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
                        throw Object.assign(new Error('Gemini interrupted the answer'), { code: 'GEMINI_GENERATION_FAILED' });
                    }
                    for (const part of content.modelTurn?.parts || []) {
                        if (typeof part.text === 'string' && !part.thought) modelText += part.text;
                    }
                    if (typeof content.outputTranscription?.text === 'string') transcript += content.outputTranscription.text;
                    grounding = mergeGrounding(grounding, groundingFragmentFromResponse(message));
                    const utterance = transcript || modelText;
                    const next = [completedUtterances, utterance].filter(Boolean).join('\n');
                    if (next.length > 256000) throw Object.assign(new Error('Gemini answer exceeded the application limit'), { code: 'GEMINI_OUTPUT_LIMIT' });
                    if (next && next !== visible) {
                        visible = next;
                        onText?.(visible, publicGrounding(grounding));
                    }
                    const idle = (content.interactionStatus || message.interactionStatus) === 'IDLE';
                    if (requiresInteractionStatus ? idle : content.turnComplete) {
                        if (!visible.trim()) throw Object.assign(new Error('Gemini returned no answer'), { code: 'GEMINI_GENERATION_FAILED' });
                        settled = true;
                        resolve({ text: visible.trim(), grounding: publicGrounding(grounding) });
                    } else if (requiresInteractionStatus && content.turnComplete && utterance) {
                        completedUtterances = next;
                        transcript = '';
                        modelText = '';
                    }
                } catch (error) { fail(error); }
            },
        } });
        signal.throwIfAborted();
        if (!settled) {
            if (turns.length > 1) session.sendClientContent({ turns: turns.slice(0, -1), turnComplete: false });
            sent = true;
            // Ordered Content binds images/questions and preserves history roles.
            session.sendClientContent({ turns: turns.slice(-1), turnComplete: true });
        }
        return await completed;
    } finally {
        settled = true;
        signal.removeEventListener('abort', onAbort);
        try { session?.close(); } catch {}
    }
}

module.exports = { generateLiveAnswer };
