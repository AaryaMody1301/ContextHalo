const ipcRenderer = window.electronAPI;

const RESPONSE_MODES = [
    { id: 'instant', label: 'Instant', description: 'Fast answers, shorter speech pauses' },
    { id: 'balanced', label: 'Balanced', description: 'Concise but complete' },
    { id: 'detailed', label: 'Detailed', description: 'More reasoning and detail' },
];
const MARKER_TYPES = [
    { id: 'important', label: 'Important', symbol: '★' },
    { id: 'decision', label: 'Decision', symbol: '◆' },
    { id: 'action', label: 'Action', symbol: '✓' },
    { id: 'question', label: 'Question', symbol: '?' },
];

let responseMode = 'balanced';
let transcriptEntries = [];
let interimTranscript = null;
let markers = [];
let currentSessionId = null;
let acknowledged = null;
let generation = 0;
let persistTimer = null;
let resolvingSession = null;
let error = '';
let notice = '';

function changed() { window.dispatchEvent(new CustomEvent('realtime-context-changed')); }
export function getRealtimeState() { return { responseMode, transcriptEntries, interimTranscript, markers, error, notice }; }
export async function refreshPreferences() {
    const preferences = await contextHalo.storage.getPreferences();
    responseMode = RESPONSE_MODES.some(mode => mode.id === preferences.responseMode) ? preferences.responseMode : 'balanced';
    changed();
}
export async function setResponseMode(mode) {
    if (!RESPONSE_MODES.some(item => item.id === mode)) return;
    const result = await contextHalo.storage.updatePreference('responseMode', mode);
    if (result?.success === false) throw new Error('Could not save response style.');
    responseMode = mode;
    changed();
}

function mergeByTimestamp(existing, incoming) {
    // Keep the acknowledged snapshot immutable. A normal, in-order final
    // needs only the last entry for deduplication, even hours into a session.
    const entry = incoming.length === 1 && incoming[0];
    const last = existing.at(-1);
    if (entry && Number.isFinite(entry.timestamp) && typeof entry.text === 'string' && entry.text.trim() && (!last || entry.timestamp >= last.timestamp)) {
        if (last && last.provider === entry.provider && last.text === entry.text && entry.timestamp - last.timestamp < 2500) return existing;
        return [...existing.slice(-999), entry];
    }
    const merged = [...existing, ...incoming]
        .filter(item => item && typeof item.text === 'string' && item.text.trim())
        .sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
    const output = [];
    for (const item of merged) {
        const previous = output[output.length - 1];
        if (previous && previous.provider === item.provider && previous.text === item.text && Math.abs(Number(previous.timestamp) - Number(item.timestamp)) < 2500) {
            continue;
        }
        output.push(item);
    }
    return output.slice(-1000);
}

export function resolveSessionId() {
    if (resolvingSession) return resolvingSession;
    if (currentSessionId) return Promise.resolve(currentSessionId);
    const pending = loadSessionContext().finally(() => {
        if (resolvingSession === pending) resolvingSession = null;
    });
    resolvingSession = pending;
    return pending;
}

async function loadSessionContext() {
    const epoch = generation;
    const result = await ipcRenderer.invoke('get-current-session');
    if (epoch !== generation) return null;
    const id = result?.success ? result.data?.sessionId : null;
    if (!id || id === currentSessionId) return id;
    clearTimeout(persistTimer);
    currentSessionId = id;
    acknowledged = null;
    const session = await contextHalo.storage.getSession(id);
    if (epoch !== generation || currentSessionId !== id) return null;
    transcriptEntries = mergeByTimestamp(session?.liveTranscript || [], transcriptEntries);
    markers = Array.isArray(session?.markers) ? session.markers.slice(-500) : markers;
    changed();
    return id;
}

// Entries are immutable. Only skip the prefix confirmed by the last successful
// write. An out-of-order event or an equal timestamp must replay the whole group.
function changedSuffix(previous, items) {
    if (!previous?.length || !items.length) return items;
    const start = previous.indexOf(items[0]);
    if (start === -1) return items;
    let index = 0;
    while (index < items.length && previous[start + index] === items[index]) index++;
    if (index === items.length && start + index < previous.length) return items;
    while (index > 0 && items[index] && items[index - 1].timestamp >= items[index].timestamp) index--;
    return items.slice(index);
}

export async function flushSessionContext({ finalize = false } = {}) {
    clearTimeout(persistTimer);
    const epoch = generation;
    await contextHalo.storage.flushPendingSessions?.();
    if (epoch !== generation) return;
    const id = await resolveSessionId();
    if (!id || epoch !== generation || id !== currentSessionId) return;

    const window = { liveTranscript: transcriptEntries, markers };
    const snapshot = { rollingContext: true, ...(finalize ? { finalize: true } : {}),
        liveTranscript: changedSuffix(acknowledged?.liveTranscript, window.liveTranscript),
        markers: changedSuffix(acknowledged?.markers, window.markers) };
    const result = await contextHalo.storage.saveSession(id, snapshot);
    if (result?.success === false) throw new Error('Could not save transcript and markers.');
    if (epoch === generation && id === currentSessionId && !result?.cancelled) acknowledged = window;
    if (epoch === generation && error) {
        error = '';
        changed();
    }
}
function schedulePersist() {
    clearTimeout(persistTimer);
    const epoch = generation;
    persistTimer = setTimeout(() => {
        if (epoch !== generation) return;
        flushSessionContext().catch(() => {
            if (epoch !== generation) return;
            error = 'Transcript could not be saved. End the session to retry saving.';
            changed();
        });
    }, 450);
}
function handleTranscript(_event, payload) {
    if (!currentSessionId || payload?.sessionId !== currentSessionId || typeof payload.text !== 'string' || !payload.text.trim()) return;
    const entry = {
        provider: ['gemini', 'groq', 'local'].includes(payload.provider) ? payload.provider : 'local',
        text: payload.text.trim().slice(0, 8000), final: payload.final !== false,
        timestamp: Number(payload.timestamp) || Date.now(),
    };
    if (entry.final) {
        const merged = mergeByTimestamp(transcriptEntries, [entry]);
        if (merged === transcriptEntries && !interimTranscript) return;
        transcriptEntries = merged;
        if (!interimTranscript || entry.timestamp >= interimTranscript.timestamp) interimTranscript = null;
        schedulePersist();
    } else if ((!interimTranscript || entry.timestamp >= interimTranscript.timestamp)
        && (!transcriptEntries.length || entry.timestamp >= transcriptEntries.at(-1).timestamp)) {
        interimTranscript = entry;
    }
    changed();
}
export async function addMarker(type) {
    if (!MARKER_TYPES.some(marker => marker.id === type)) return;
    const epoch = generation;
    const id = await resolveSessionId();
    if (!id || epoch !== generation || id !== currentSessionId) return;
    const completed = transcriptEntries.at(-1);
    const latest = interimTranscript && (!completed || interimTranscript.timestamp >= completed.timestamp)
        ? interimTranscript : completed;
    markers = [...markers, { type, timestamp: Date.now(), transcript: latest?.text || '' }]
        .sort((a, b) => a.timestamp - b.timestamp).slice(-500);
    notice = `Marked ${MARKER_TYPES.find(marker => marker.id === type).label}`;
    schedulePersist(); changed();
}
export function initRealtimeContext() {
    const reset = (_event, data) => {
        generation++; clearTimeout(persistTimer);
        acknowledged = null;
        resolvingSession = null;
        currentSessionId = data?.sessionId || null;
        transcriptEntries = []; markers = []; interimTranscript = null; error = ''; notice = '';
        changed();
    };
    ipcRenderer.on('live-transcript', handleTranscript);
    ipcRenderer.on('save-session-context', reset);
    return () => {
        generation++; clearTimeout(persistTimer);
        acknowledged = null;
        resolvingSession = null;
        ipcRenderer.removeListener('live-transcript', handleTranscript);
        ipcRenderer.removeListener('save-session-context', reset);
    };
}
export { RESPONSE_MODES, MARKER_TYPES };
