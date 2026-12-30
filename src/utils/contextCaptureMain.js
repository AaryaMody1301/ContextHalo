const path = require('node:path');
const {
    BrowserWindow,
    clipboard,
    desktopCapturer,
    screen,
    session,
} = require('electron');
const storage = require('../storage');

const DEFAULT_SELECTION = Object.freeze({
    kind: 'active-display',
    sourceId: null,
    displayId: null,
    label: 'Display hosting ContextHalo',
});

let selectorWindow = null;

function sanitizeText(value, maxLength) {
    return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function sanitizeSelection(value) {
    if (!value || typeof value !== 'object') return { ...DEFAULT_SELECTION };
    const allowedKinds = new Set(['active-display', 'primary-display', 'screen', 'window']);
    if (!allowedKinds.has(value.kind)) return { ...DEFAULT_SELECTION };

    return {
        kind: value.kind,
        sourceId: sanitizeText(value.sourceId, 256) || null,
        displayId: sanitizeText(value.displayId, 128) || null,
        label: sanitizeText(value.label, 240) || DEFAULT_SELECTION.label,
    };
}

function getStoredSelection() {
    return sanitizeSelection(storage.getPreferences()?.captureSource);
}

function saveSelection(selection) {
    const normalized = sanitizeSelection(selection);
    if (!storage.updatePreference('captureSource', normalized)) throw new Error('Could not save capture source');
    return normalized;
}

function getDisplayForSelection(mainWindow, selection = getStoredSelection()) {
    if (selection.kind === 'primary-display') return screen.getPrimaryDisplay();
    if (selection.kind === 'screen') {
        return selection.displayId
            ? screen.getAllDisplays().find(display => String(display.id) === selection.displayId)
            : null;
    }
    return screen.getDisplayMatching(mainWindow.getBounds());
}

async function getDesktopSources() {
    return desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
    });
}

function sourceType(source) {
    return String(source?.id || '').startsWith('screen:') ? 'screen' : 'window';
}

async function listCaptureSources(mainWindow) {
    const sources = await getDesktopSources();
    const selected = getStoredSelection();
    const displayIds = new Set(screen.getAllDisplays().map(display => String(display.id)));
    const ownSourceId = typeof mainWindow.getMediaSourceId === 'function' ? mainWindow.getMediaSourceId() : null;
    const items = [
        { ...DEFAULT_SELECTION, key: 'active-display' },
        {
            kind: 'primary-display',
            sourceId: null,
            displayId: String(screen.getPrimaryDisplay().id),
            label: 'Primary display',
            key: 'primary-display',
        },
    ];

    const screens = sources
        .filter(source => sourceType(source) === 'screen' && (!source.display_id || displayIds.has(String(source.display_id))))
        .map(source => ({
            kind: 'screen',
            sourceId: source.id,
            displayId: String(source.display_id || ''),
            label: source.name || 'Display',
            key: `screen:${source.display_id || source.id}`,
        }));

    const windowSources = sources.filter(source => sourceType(source) === 'window' && source.id !== ownSourceId);
    const windows = windowSources.filter(source => sanitizeText(source.name, 240)).slice(0, 50);
    const savedWindow = selected.kind === 'window' && windowSources.find(source => source.id === selected.sourceId);
    if (savedWindow && !windows.includes(savedWindow)) windows.push(savedWindow);

    return {
        selected,
        sources: [...items, ...screens, ...windows.map(source => ({
            kind: 'window',
            sourceId: source.id,
            displayId: null,
            label: sanitizeText(source.name, 240) || selected.label,
            key: `window:${source.id}`,
        }))],
    };
}

async function resolveVideoSource(mainWindow) {
    const selection = getStoredSelection();
    const sources = (await getDesktopSources()).filter(source => source.id !== mainWindow.getMediaSourceId?.());

    if (selection.kind === 'window') {
        const windowSource = sources.find(source => sourceType(source) === 'window' && source.id === selection.sourceId);
        if (windowSource) return { source: windowSource, selection };
        throw new Error('The selected window is unavailable. Choose a capture source in session settings.');
    }

    if (selection.kind === 'screen') {
        const screenSource = sources.find(source => sourceType(source) === 'screen' &&
            (selection.displayId ? String(source.display_id) === String(selection.displayId) : source.id === selection.sourceId));
        if (screenSource && (!selection.displayId || getDisplayForSelection(mainWindow, selection))) {
            return { source: screenSource, selection };
        }
        throw new Error('The selected display is unavailable. Choose a capture source in session settings.');
    }

    const display = selection.kind === 'primary-display'
        ? screen.getPrimaryDisplay()
        : screen.getDisplayMatching(mainWindow.getBounds());
    const source = sources.find(candidate => sourceType(candidate) === 'screen' && String(candidate.display_id) === String(display.id));
    if (!source) throw new Error('The requested display cannot be captured. Choose a source again.');

    return { source, selection };
}

function isTrustedDisplayMediaRequest(request, mainWindow) {
    return Boolean(request?.frame && mainWindow && !mainWindow.isDestroyed()
        && request.frame === mainWindow.webContents.mainFrame);
}

function installDisplayCaptureHandler(mainWindow, isErasing) {
    session.defaultSession.setDisplayMediaRequestHandler(
        async (request, callback) => {
            if (isErasing() || !isTrustedDisplayMediaRequest(request, mainWindow)) { callback({}); return; }
            try {
                const { source } = await resolveVideoSource(mainWindow);
                if (isErasing() || !isTrustedDisplayMediaRequest(request, mainWindow)) { callback({}); return; }
                callback(source ? { video: source, ...(request.audioRequested ? { audio: 'loopback' } : {}) } : {});
            } catch (error) {
                console.warn('Context capture source selection unavailable; capture denied.');
                callback({});
            }
        },
        { useSystemPicker: false }
    );
}

function normalizeRegion(region) {
    if (!region || typeof region !== 'object') return null;
    const x = Number(region.x);
    const y = Number(region.y);
    const width = Number(region.width);
    const height = Number(region.height);
    if (![x, y, width, height].every(Number.isFinite)) return null;
    if (width < 0.01 || height < 0.01) return null;

    const left = Math.max(0, Math.min(1, x));
    const top = Math.max(0, Math.min(1, y));
    const right = Math.max(0, Math.min(1, x + width));
    const bottom = Math.max(0, Math.min(1, y + height));
    if (right - left < 0.01 || bottom - top < 0.01) return null;
    return { x: left, y: top, width: right - left, height: bottom - top };
}

function isTrustedSelectorEvent(event, selector) {
    return Boolean(event?.senderFrame && selector && !selector.isDestroyed()
        && event.senderFrame === selector.webContents.mainFrame);
}

function selectRegion(mainWindow) {
    const selection = getStoredSelection();
    if (selection.kind === 'window') {
        return Promise.resolve({ success: false, error: 'Region capture requires a display source. Choose a display before starting the session.' });
    }
    if (selectorWindow && !selectorWindow.isDestroyed()) {
        return Promise.resolve({ success: false, error: 'A region selector is already open.' });
    }

    const display = getDisplayForSelection(mainWindow, selection);
    if (!display) {
        return Promise.resolve({ success: false, error: 'Choose a connected display in Home before selecting a region.' });
    }
    const selector = new BrowserWindow({
        ...display.bounds,
        frame: false,
        transparent: true,
        resizable: false,
        movable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        show: false,
        backgroundColor: '#00000000',
        webPreferences: {
            preload: path.join(__dirname, 'regionSelectorPreload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webSecurity: true,
            backgroundThrottling: false,
        },
    });
    selectorWindow = selector;
    const unavailable = { success: false, error: 'Cannot confirm capture protection. Region selection was cancelled.' };
    try {
        selector.setContentProtection(true);
        if (!selector.isContentProtected()) throw new Error('Protection unavailable');
    } catch {
        selectorWindow = null;
        selector.destroy();
        return Promise.resolve(unavailable);
    }
    selector.setAlwaysOnTop(true, 'screen-saver', 2);
    selector.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    selector.webContents.on('will-navigate', event => event.preventDefault());

    return new Promise(resolve => {
        let settled = false;
        const finish = result => {
            if (settled) return;
            settled = true;
            if (selectorWindow === selector) selectorWindow = null;
            if (!selector.isDestroyed()) selector.close();
            resolve(result);
        };

        selector.webContents.on('ipc-message', (event, channel, payload) => {
            if (!isTrustedSelectorEvent(event, selector)) return;
            if (channel === 'region-selector-cancel') {
                finish({ success: false, cancelled: true });
                return;
            }
            if (channel !== 'region-selector-complete') return;
            const region = normalizeRegion(payload);
            if (!region) {
                finish({ success: false, error: 'The selected region was too small.' });
                return;
            }
            finish({
                success: true,
                region,
                displayId: String(display.id),
                displayLabel: selection.label || 'Display',
            });
        });

        selector.once('closed', () => {
            if (selectorWindow === selector) selectorWindow = null;
            if (!settled) {
                settled = true;
                resolve({ success: false, cancelled: true });
            }
        });
        selector.once('ready-to-show', () => {
            if (settled || selector.isDestroyed()) return;
            try {
                if (!selector.isContentProtected()) return finish(unavailable);
            } catch { return finish(unavailable); }
            selector.show();
            selector.focus();
        });
        selector.loadFile(path.join(__dirname, '../region-selector.html')).catch(error => {
            finish({ success: false, error: error.message });
        });
    });
}

function installCaptureDisplayWatcher(mainWindow) {
    let lastDisplayId = null;
    let lastGeometry = null;
    let timer = null;
    const evaluate = (reset = false) => {
        clearTimeout(timer);
        timer = null;
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const selection = getStoredSelection();
        const display = selection.kind === 'window' ? null : getDisplayForSelection(mainWindow, selection);
        const displayId = display ? String(display.id) : null;
        const geometry = display && JSON.stringify([display.bounds, display.scaleFactor, display.rotation]);
        const metricsChanged = display && displayId === lastDisplayId && geometry !== lastGeometry;
        const changed = lastDisplayId !== displayId || metricsChanged;
        lastGeometry = geometry;
        lastDisplayId = displayId;
        if (reset || !changed) return;

        const reason = metricsChanged ? 'display-geometry-changed' : selection.kind === 'screen'
            ? (displayId ? 'selected-display-restored' : 'selected-display-unavailable')
            : selection.kind === 'primary-display' ? 'primary-display-changed' : 'active-display-changed';
        cancelRegionSelection();
        mainWindow.webContents.send('capture-source-invalidated', { reason, displayId });
    };
    const schedule = () => {
        clearTimeout(timer);
        timer = setTimeout(evaluate, 180);
    };
    evaluate(true);
    const displayEvents = ['display-metrics-changed', 'display-added', 'display-removed'];
    if (typeof mainWindow.on === 'function') mainWindow.on('moved', schedule);
    if (typeof screen.on === 'function') for (const event of displayEvents) screen.on(event, schedule);
    if (typeof mainWindow.once === 'function') mainWindow.once('closed', () => {
        clearTimeout(timer);
        if (typeof mainWindow.removeListener === 'function') mainWindow.removeListener('moved', schedule);
        if (typeof screen.removeListener === 'function') for (const event of displayEvents) screen.removeListener(event, schedule);
    });
    return () => evaluate(true);
}

function setupContextCaptureMain(mainWindow, ipcMain, isErasing = () => false) {
    if (process.platform !== 'win32' || !mainWindow || mainWindow.isDestroyed()) return;
    installDisplayCaptureHandler(mainWindow, isErasing);
    const resetDisplayWatcher = installCaptureDisplayWatcher(mainWindow);

    const isTrusted = event => Boolean(event?.sender && !mainWindow.isDestroyed() && event.sender.id === mainWindow.webContents.id && event.senderFrame === mainWindow.webContents.mainFrame);
    const installHandler = (channel, handler) => {
        try { ipcMain.removeHandler(channel); } catch {}
        ipcMain.handle(channel, async (event, ...args) => {
            if (!isTrusted(event)) return { success: false, error: 'Untrusted renderer' };
            if (isErasing()) return { success: false, error: 'Local data deletion is in progress.' };
            try {
                return await handler(...args);
            } catch (error) {
                return { success: false, error: error?.message || String(error) };
            }
        });
    };

    installHandler('context-capture:list-sources', async () => ({ success: true, data: await listCaptureSources(mainWindow) }));
    installHandler('context-capture:get-state', () => ({ success: true, data: getStoredSelection() }));
    installHandler('context-capture:set-source', selection => {
        const previous = getStoredSelection();
        const data = saveSelection(selection);
        resetDisplayWatcher();
        if (JSON.stringify(previous) !== JSON.stringify(data)) {
            cancelRegionSelection();
            mainWindow.webContents.send('capture-source-invalidated', { reason: 'selection-changed' });
        }
        return { success: true, data };
    });
    installHandler('context-capture:read-clipboard', async () => {
        const text = sanitizeText(await Promise.resolve(clipboard.readText()), 20000);
        return text ? { success: true, text } : { success: false, error: 'Clipboard does not contain plain text.' };
    });
    installHandler('context-capture:select-region', async options => {
        const result = await selectRegion(mainWindow);
        if (!result.success || options === undefined) return result;
        if (isErasing() || mainWindow.isDestroyed() || !mainWindow.isContentProtected()) {
            return { success: false, error: 'The protected preview is unavailable.' };
        }
        const { issueScreenPreview } = require('./sessionRequests');
        return { ...result, ticket: issueScreenPreview(options?.provider) };
    });
}

function cancelRegionSelection() {
    if (selectorWindow && !selectorWindow.isDestroyed()) selectorWindow.close();
}

module.exports = {
    cancelRegionSelection,
    DEFAULT_SELECTION,
    sanitizeSelection,
    normalizeRegion,
    isTrustedSelectorEvent,
    isTrustedDisplayMediaRequest,
    listCaptureSources,
    setupContextCaptureMain,
};
