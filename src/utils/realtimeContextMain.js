const { mainRenderer } = require('./mainWindowIpc');
const { isRecentContext, RECENT_CONTEXT_CHARS } = require('./screenFollowUp');
const { requestIsCurrent } = require('./sessionRequests');
const { whisperTranscriptText } = require('./whisperTranscript');
const {
    applyResponseModeInstruction,
    normalizeTranscriptEvent,
} = require('./realtimeContextCore');

let recentTranscript = { sessionId: null, entries: [] };

function emitLiveTranscript(payload) {
    if (!payload?.sessionId || !requestIsCurrent()) return;
    const event = normalizeTranscriptEvent(payload);
    if (!event) return;
    if (event.final) {
        if (recentTranscript.sessionId !== payload.sessionId) recentTranscript = { sessionId: payload.sessionId, entries: [] };
        recentTranscript.entries = [...recentTranscript.entries.slice(-11), event];
    }

    mainRenderer()?.send('live-transcript', { ...event, sessionId: payload.sessionId });
}

function getRecentTranscript(sessionId, now = Date.now()) {
    if (!sessionId || recentTranscript.sessionId !== sessionId) return '';
    return recentTranscript.entries.filter(entry => isRecentContext(entry.timestamp, now))
        .map(entry => entry.text).join(' ').slice(-RECENT_CONTEXT_CHARS);
}

function observeTranscriptResponse(response, provider, sessionId, getActiveSessionId) {
    if (!sessionId || sessionId !== getActiveSessionId() || !response?.ok || typeof response.clone !== 'function') return;

    try {
        const copy = response.clone();
        void copy.json().then(result => {
            if (sessionId !== getActiveSessionId()) return;
            const text = whisperTranscriptText(result);
            emitLiveTranscript({ provider, text, final: true, timestamp: Date.now(), sessionId });
        }).catch(() => {});
    } catch {}
}

function extractGeminiTranscript(message, field) {
    const transcription = message?.serverContent?.[field];
    if (!transcription) return '';
    if (typeof transcription.text === 'string') return transcription.text.trim();
    if (!Array.isArray(transcription.results)) return '';
    return transcription.results
        .map(result => result?.transcript || result?.text || '')
        .filter(Boolean)
        .join(' ')
        .trim();
}

function tuneLiveSystemInstruction(systemInstruction, mode) {
    if (typeof systemInstruction === 'string') {
        return applyResponseModeInstruction(systemInstruction, mode);
    }

    if (systemInstruction && typeof systemInstruction === 'object') {
        const parts = Array.isArray(systemInstruction.parts) ? systemInstruction.parts.map(part => ({ ...part })) : [];
        const textIndex = parts.findIndex(part => typeof part?.text === 'string');
        if (textIndex >= 0) {
            parts[textIndex].text = applyResponseModeInstruction(parts[textIndex].text, mode);
        } else {
            parts.push({ text: applyResponseModeInstruction('', mode) });
        }
        return { ...systemInstruction, parts };
    }

    return { parts: [{ text: applyResponseModeInstruction('', mode) }] };
}

const { sanitizeTranscriptHistory, sanitizeMarkers } = require('./sessionData');

module.exports = {
    observeTranscriptResponse,
    emitLiveTranscript,
    getRecentTranscript,
    extractGeminiTranscript,
    tuneLiveSystemInstruction,
    sanitizeTranscriptHistory,
    sanitizeMarkers,
};
