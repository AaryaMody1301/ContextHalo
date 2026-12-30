const ipcRenderer = window.electronAPI;
let sessionPack = { title: '', goal: '', notes: '', clipboardText: '' };
let cloudContext = { cloudKnowledgeEnabled: false, cloudClipboardEnabled: false };
let cloudConsentSaving = false;
let captureState = { kind: 'active-display', sourceId: null, displayId: null, label: 'Display hosting ContextHalo' };
let captureSources = [];
let packSaveTimer = null;
let loaded = false;
let packDirty = false;
let loadPromise = null;
let sourcePromise = null;
let sourceRevision = 0;
let sourceRefreshRevision = 0;
let error = '';
const QUICK_COMMANDS = new Map([
    ['/say', 'Draft exactly what I should say next. Use concise, natural spoken language and give me only the words I can say unless a tiny note is essential.'],
    ['/shorter', 'Make your previous answer shorter. Return at most three concise bullets and keep only the actionable answer.'],
    ['/explain', 'Explain your previous answer more simply. Use plain language and one compact example if it helps.'],
    ['/recap', 'Give a concise recap of the conversation so far: key points, decisions, risks, and what matters next.'],
    ['/actions', 'Extract the concrete action items from the conversation so far. Use a short checklist and include an owner only when it is known.'],
    ['/decisions', 'List the decisions that have been made in this conversation so far. Keep them concise and do not invent decisions.'],
    ['/questions', 'List the important open questions from the conversation so far. Do not include questions that have already been resolved.'],
]);

function sanitizePack(value) {
    const source = value && typeof value === 'object' ? value : {};
    const clean = (field, max) => typeof field === 'string' ? field.slice(0, max) : '';
    return {
        title: clean(source.title, 160),
        goal: clean(source.goal, 1600),
        notes: clean(source.notes, 6000),
        clipboardText: clean(source.clipboardText, 12000),
    };
}

function selectionKey(selection) {
    if (!selection) return 'active-display';
    if (selection.kind === 'screen') return `screen:${selection.displayId || selection.sourceId || ''}`;
    if (selection.kind === 'window') return `window:${selection.sourceId || ''}`;
    return selection.kind || 'active-display';
}

function changed() { window.dispatchEvent(new CustomEvent('session-context-changed')); }
export function getContextState() {
    const captureSourceUnavailable = captureSources.length > 0 && ['screen', 'window'].includes(captureState.kind)
        && !captureSources.some(source => source.key === selectionKey(captureState));
    return { loaded, sessionPack, cloudContext, cloudConsentSaving, captureState, captureSources, captureSourceUnavailable, error };
}
export function loadContextState() {
    if (loaded) return Promise.resolve();
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
        const preferences = await contextHalo.storage.getPreferences();
        sessionPack = sanitizePack(preferences.sessionPack);
        cloudContext = {
            cloudKnowledgeEnabled: preferences.cloudKnowledgeEnabled === true,
            cloudClipboardEnabled: preferences.cloudClipboardEnabled === true,
        };
        await refreshCaptureSources(); loaded = true; changed();
    })().finally(() => { loadPromise = null; });
    return loadPromise;
}
export async function refreshCaptureSources() {
    const refresh = ++sourceRefreshRevision;
    const selection = sourceRevision;
    const updateSelection = !sourcePromise;
    const result = await ipcRenderer.invoke('context-capture:list-sources').catch(() => ({ success: false }));
    if (refresh !== sourceRefreshRevision) return;

    if (result?.success) captureSources = Array.isArray(result.data?.sources) ? result.data.sources : [];
    if (updateSelection && selection === sourceRevision) {
        if (result?.success) {
            captureState = result.data?.selected || captureState;
            error = '';
        } else {
            error = 'Screen sources are unavailable. Check screen-sharing permissions and refresh.';
        }
    }
    changed();
}
export async function setCloudContextSharing(key, value) {
    if (!loaded || cloudConsentSaving || !Object.hasOwn(cloudContext, key)) return;
    cloudConsentSaving = true;
    changed();
    try {
        const result = await contextHalo.storage.updatePreference(key, value === true);
        if (!result?.success) throw new Error('Could not save cloud sharing preferences.');
        cloudContext = { ...cloudContext, [key]: value === true };
    } finally {
        cloudConsentSaving = false;
        changed();
    }
}
export async function saveSessionPack() {
    clearTimeout(packSaveTimer);
    await loadContextState();
    if (!packDirty) return;
    const snapshot = sessionPack;
    const result = await contextHalo.storage.updatePreference('sessionPack', sanitizePack(snapshot));
    if (result?.success === false) throw new Error('Could not save session context.');
    if (sessionPack === snapshot) packDirty = false;
    error = ''; changed();
}
export function setPackField(field, value) {
    if (!loaded) return;
    if (!['title', 'goal', 'notes'].includes(field)) return;
    sessionPack = sanitizePack({ ...sessionPack, [field]: value });
    packDirty = true;
    clearTimeout(packSaveTimer);
    packSaveTimer = setTimeout(() => saveSessionPack().catch(() => {
        error = 'Context could not be saved. Your edits are still here; try starting again.'; changed();
    }), 150);
}
export async function persistPackToCurrentSession() {
    await loadContextState();
    const result = await ipcRenderer.invoke('get-current-session');
    const id = result?.success ? result.data?.sessionId : null;
    if (id) {
        const saved = await contextHalo.storage.saveSession(id, { sessionPack: sanitizePack(sessionPack) });
        if (saved?.success === false) throw new Error('Could not save session context to history.');
    }
}
export function setCaptureSource(key) {
    const source = captureSources.find(item => item.key === key);
    if (!source) return Promise.resolve({ success: false });

    const revision = ++sourceRevision;
    const select = async () => {
        if (revision !== sourceRevision) return { success: false, cancelled: true };
        let result;
        try {
            result = await ipcRenderer.invoke('context-capture:set-source', source);
        } catch {
            result = { success: false };
        }
        // Main may have saved this source before a newer selection was queued.
        if (result?.success) captureState = result.data;
        if (revision !== sourceRevision) return { success: false, cancelled: true };

        error = result?.success ? '' : 'Could not select this screen source. Refresh and try again.';
        changed();
        if (result?.success) window.dispatchEvent(new CustomEvent('capture-source-changed'));
        return result;
    };

    const operation = (sourcePromise ? sourcePromise.then(select, select) : select()).finally(() => {
        if (sourcePromise === operation) sourcePromise = null;
    });
    sourcePromise = operation;
    return operation;
}
export async function captureClipboardText() {
    await loadContextState();
    const result = await ipcRenderer.invoke('context-capture:read-clipboard');
    if (!result?.success) { error = 'The clipboard does not contain readable text.'; changed(); return; }
    sessionPack = sanitizePack({ ...sessionPack, clipboardText: result.text });
    packDirty = true;
    await saveSessionPack();
}
export async function clearClipboardContext() {
    await loadContextState();
    sessionPack = { ...sessionPack, clipboardText: '' };
    packDirty = true;
    await saveSessionPack();
}
export async function selectAndAnalyzeRegion(assistant) {
    if (!assistant || assistant.captureBlocked || assistant.screenBlocked || assistant.isAnalyzing || assistant.regionSelecting) return { success: false, cancelled: true };
    const generation = window.contextHalo?.captureIdentity?.();
    assistant.regionSelecting = true; assistant.analysisError = '';
    try {
        const result = await ipcRenderer.invoke('context-capture:select-region');
        if (!result?.success) {
            if (!result?.cancelled) assistant.analysisError = result?.error || 'Region selection failed.';
            return result;
        }
        if (!assistant.isConnected || generation !== window.contextHalo?.captureIdentity?.()) return { success: false, cancelled: true };
        return await assistant.handleScreenAnswer({ region: result.region });
    } catch {
        assistant.analysisError = 'Region selection failed. Retry or choose a different screen in Home.';
        return { success: false, error: assistant.analysisError };
    } finally { assistant.regionSelecting = false; }
}
export function expandQuickCommand(raw) {
    const text = String(raw || '').trim();
    const space = text.search(/\s/);
    const command = (space >= 0 ? text.slice(0, space) : text).toLowerCase();
    const argument = space >= 0 ? text.slice(space + 1).trim() : '';

    if (QUICK_COMMANDS.has(command)) {
        const prompt = QUICK_COMMANDS.get(command);
        return argument ? `${prompt}\nAdditional instruction: ${argument}` : prompt;
    }
    if (command === '/translate') {
        const language = argument || 'English';
        return `Translate the latest relevant spoken content into ${language}. Preserve meaning and tone, and output only the translation unless clarification is necessary.`;
    }
    return null;
}

export { selectionKey };
