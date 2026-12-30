const { app, shell, ipcMain, dialog } = require('electron');
let benchmarkDirectory = process.argv.includes('--provider-benchmark') && process.env.CONTEXTHALO_BENCHMARK_DIR;
function recordBenchmarkProgress(stage) {
    if (!benchmarkDirectory) return;
    const fs = require('node:fs');
    const path = require('node:path');
    try {
        fs.mkdirSync(benchmarkDirectory, { recursive: true });
        fs.appendFileSync(path.join(benchmarkDirectory, 'startup.jsonl'), JSON.stringify({ stage, at: new Date().toISOString() }) + '\n');
    } catch {}
}
recordBenchmarkProgress('boot');
const benchmarkStartupGuard = process.argv.includes('--provider-benchmark') ? setTimeout(() => {
    recordBenchmarkProgress('startup-timeout'); app.exit(1);
}, 60000) : null;
const { OFFLINE_MESSAGE, offlineSelected, isOfflineMode, setOfflineMode, installOfflineNetworkBoundary } = require('./utils/offlineMode');
const { installIpcHandlerHardening } = require('./utils/runtimeHardeningMain');
const {
    installWindowsProviderTransport,
    abortProviderSession,
} = require('./utils/windowsProviderTransport');
const {
    installWindowsIpcHardening,
} = require('./utils/windowsRuntimeMain');
const { installWindowsLocalAiRuntime } = require('./utils/windowsLocalAiRuntime');
const { setupContextCaptureMain } = require('./utils/contextCaptureMain');
const { setupPhase4Main } = require('./utils/phase4Main');
const { normalizeExternalUrl } = require('./utils/electronSecurity');

const WINDOWS_SMOKE_MODE = process.argv.includes('--ci-smoke-test');
const RELIABILITY_ACCEPTANCE_MODE = process.argv.includes('--reliability-acceptance');
if (WINDOWS_SMOKE_MODE) {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const smokeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'context-halo-smoke-'));
    os.homedir = () => smokeHome;
    app.setPath('userData', path.join(smokeHome, 'electron'));
    app.on('will-quit', () => { try { fs.rmSync(smokeHome, { recursive: true, force: true }); } catch {} });
}

// Provider networking, Local AI compatibility and context observers must be installed
// before gemini.js/localai.js capture their dependencies.
installOfflineNetworkBoundary();
installWindowsProviderTransport(() => require('./utils/gemini').getActiveSessionId());
installWindowsLocalAiRuntime();

const { createWindow, getShortcutState, saveGlobalShortcuts } = require('./utils/window');
const { setupGeminiIpcHandlers, sendToRenderer, stopProviderForDataErase, isProviderBusy, recheckFreeAiVision, isLocalProviderBusy } = require('./utils/gemini');
const storage = require('./storage');
const { listProviderModels, clearProviderModelCache } = require('./utils/providerModelRegistry');
const { createPortableUpdateController } = require('./utils/updateMain');

const { createDataDeletionController } = require('./utils/dataDeletionMain');
const { createApplicationCloseController } = require('./utils/applicationClose');

const geminiSessionRef = { current: null };
const updateController = createPortableUpdateController({ app, smokeMode: WINDOWS_SMOKE_MODE, isOffline: isOfflineMode });
let mainWindow = null;
let reliabilityAcceptance = null;


const dataDeletion = createDataDeletionController({
    getWindow: () => mainWindow,
    async stopActivity(scope, signal) {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('stop-capture-for-erase');
        reliabilityAcceptance?.stop('data-deletion');
        abortProviderSession('Local data deletion');
        if (scope !== 'downloads') clearProviderModelCache();
        await stopProviderForDataErase(geminiSessionRef, signal);
        if (scope !== 'downloads' && mainWindow && !mainWindow.isDestroyed()) {
            const browserSession = mainWindow.webContents.session;
            await Promise.all([browserSession.clearStorageData(), browserSession.clearCache()]);
        }
    },
    quit: () => setImmediate(() => closeController.approveQuit()),
});
const closeController = createApplicationCloseController({ app, getWindow: () => mainWindow, blocksQuit: () => dataDeletion.blocksQuit() });

async function emergencyErase() {
    if (!mainWindow || mainWindow.isDestroyed() || dataDeletion.isErasing()) return;
    mainWindow.hide();
    const result = await dataDeletion.emergencyErase();
    if (!result.success && !mainWindow.isDestroyed()) {
        await dialog.showMessageBox({ type: 'error', message: 'Emergency Erase did not complete', detail: result.error });
    }
}

function createMainWindow() {
    mainWindow = createWindow(sendToRenderer, {
        emergencyErase, isErasing: dataDeletion.isErasing,
        quitForProtectionFailure: () => setImmediate(() => closeController.approveQuit()),
    });
    mainWindow.on('close', event => closeController.request(event));
    setupContextCaptureMain(mainWindow, ipcMain, dataDeletion.isErasing);
    setupPhase4Main(mainWindow, ipcMain, dataDeletion.isErasing);
    if (WINDOWS_SMOKE_MODE && process.argv.includes('--capture-exclusion-test')) {
        require('./utils/captureExclusionAcceptance').installCaptureExclusionCheck(mainWindow);
    } else if (WINDOWS_SMOKE_MODE) require('../scripts/renderer-behavior-smoke').installWindowsSmokeCheck(mainWindow);
    return mainWindow;
}

function isTrustedEvent(event) {
    return Boolean(event?.sender && mainWindow && !mainWindow.isDestroyed() && event.sender.id === mainWindow.webContents.id && event.senderFrame === mainWindow.webContents.mainFrame);
}

function validateString(value, maxLength = 200000) {
    return typeof value === 'string' && value.length <= maxLength;
}

function validateObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value);
}

app.whenReady().then(async () => {
    recordBenchmarkProgress('app-ready');
    storage.initializeStorage();
    recordBenchmarkProgress('storage-ready');
    setOfflineMode(offlineSelected(storage.getPreferences()));
    await storage.initializeCredentialStorage();
    recordBenchmarkProgress('credentials-ready');
    if (process.argv.includes('--provider-benchmark')) {
        const fixtureOnly = WINDOWS_SMOKE_MODE && process.argv.includes('--benchmark-fixture-test');
        if (WINDOWS_SMOKE_MODE && !fixtureOnly || isOfflineMode()) { console.error('Live benchmark requires an explicit online run outside the smoke profile.'); app.exit(1); return; }
        const path = require('node:path');
        const directory = path.resolve(process.env.CONTEXTHALO_BENCHMARK_DIR || path.join(storage.getConfigDir(), 'benchmarks', String(Date.now())));
        benchmarkDirectory = directory;
        const freeaiOnly = process.argv.includes('--freeai-only');
        let usageGuard;
        try { if (freeaiOnly) usageGuard = storage.getPreferences(true).usageGuard === true; }
        catch { recordBenchmarkProgress('preferences-failed'); clearTimeout(benchmarkStartupGuard); app.exit(1); return; }
        let image;
        try { image = await require('./utils/providerBenchmarkFixture').createSyntheticScreenshot({ onStage: recordBenchmarkProgress }); }
        catch { recordBenchmarkProgress('fixture-failed'); clearTimeout(benchmarkStartupGuard); app.exit(1); return; }
        recordBenchmarkProgress('fixture-ready');
        const worker = require('electron').utilityProcess.fork(path.join(__dirname, 'utils/providerBenchmarkWorker.js'));
        let finished = false;
        const guard = setTimeout(() => { worker.kill(); app.exit(1); }, 30 * 60 * 1000);
        const payload = freeaiOnly ? {
            freeaiOnly, usageGuard, image, directory,
            key: fixtureOnly ? '' : storage.getFreeAiApiKey(),
        } : { config: storage.getConfig(), keys: fixtureOnly ? {} : { gemini: storage.getApiKey(), groq: storage.getGroqApiKey(), mistral: storage.getMistralApiKey() }, image, directory,
            localEnv: fixtureOnly ? {} : Object.fromEntries(['LOCAL_OPENAI_BASE_URL', 'LOCAL_API_KEY', 'LOCAL_MODEL'].map(key => [key, process.env[key]])) };
        worker.on('message', message => {
            if (message.type === 'ready') {
                clearTimeout(benchmarkStartupGuard); recordBenchmarkProgress('worker-ready'); worker.postMessage({ ...payload, fixtureOnly }); return;
            }
            recordBenchmarkProgress('worker-result');
            finished = true; clearTimeout(guard);
            console.log(JSON.stringify(message));
            app.exit(message.success ? 0 : 1);
        });
        worker.on('exit', () => { clearTimeout(guard); clearTimeout(benchmarkStartupGuard); if (!finished) { recordBenchmarkProgress('worker-exit'); app.exit(1); } });
        return;
    }
    createMainWindow();

    if (RELIABILITY_ACCEPTANCE_MODE) {
        const { powerMonitor, screen } = require('electron');
        const { createReliabilityAcceptance } = require('./utils/reliabilityAcceptanceMain');
        const path = require('node:path');
        const outputDir = path.resolve(process.env.CONTEXTHALO_ACCEPTANCE_DIR || path.join(process.cwd(), 'reliability-acceptance'));
        const rendererState = async () => {
            if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return { available: false };
            return mainWindow.webContents.executeJavaScript(`(() => {
                const app = document.querySelector('context-halo-app');
                const capture = window.contextHalo?.getCaptureState?.() || app?.captureState || {};
                return {
                    available: Boolean(app),
                    sessionActive: Boolean(app?._sessionStarted),
                    lifecycleState: String(app?.lifecycleState || ''),
                    providerState: String(app?.providerState || ''),
                    captureState: String(capture?.state || ''),
                    audioReady: capture?.audioReady === true,
                    screen: capture?.screen === true,
                    microphone: capture?.microphone === true,
                    system: capture?.system === true,
                    screenDiagnostic: window.contextHalo?.getScreenDiagnostic?.(),
                };
            })()`, true);
        };
        reliabilityAcceptance = createReliabilityAcceptance({
            app,
            powerMonitor,
            mainWindow,
            configDir: storage.getConfigDir(),
            outputDir,
            release: updateController.current(),
            displayScales: screen.getAllDisplays().map(display => display.scaleFactor),
            rendererState,
            getMainMemory: () => process.getProcessMemoryInfo(),
            sampleMs: process.env.CONTEXTHALO_ACCEPTANCE_SAMPLE_MS,
        });
        mainWindow.webContents.once('did-finish-load', () => { void reliabilityAcceptance?.sample(); });
    }

    // Install the Windows wrapper first, then the shared runtime wrapper. The
    // resulting registered handler is Windows -> shared hardening -> provider,
    // which gives the Windows layer authority to impose a single overall request
    // deadline and to mix loopback/microphone PCM before provider routing.
    const restoreWindowsIpc = installWindowsIpcHardening();
    const restoreIpcHandle = installIpcHandlerHardening();
    try {
        setupGeminiIpcHandlers(geminiSessionRef, dataDeletion.isErasing);
    } finally {
        restoreIpcHandle();
        restoreWindowsIpc();
    }

    setupStorageIpcHandlers();
    setupGeneralIpcHandlers();
});

app.on('window-all-closed', () => { if (!process.argv.includes('--provider-benchmark')) app.quit(); });

app.on('before-quit', event => {
    if (!closeController.request(event)) return;
    reliabilityAcceptance?.stop('before-quit');
    abortProviderSession('Application is closing');
    require('./utils/localai').closeLocalSession();
});

function setupStorageIpcHandlers() {
    const saved = result => { if (result !== true) throw new Error('Could not save data. Check available disk space and folder permissions.'); };
    const handle = (channel, handler) => ipcMain.handle(channel, async (event, ...args) => {
        if (!isTrustedEvent(event)) return { success: false, error: 'Untrusted renderer' };
        if (dataDeletion.isErasing()) return { success: false, error: 'Local data deletion is in progress.' };
        try { return await handler(...args); } catch (error) { console.warn(`${channel} failed`, { code: error.code || 'STORAGE_FAILURE' }); return { success: false, error: error.message, code: error.code || 'STORAGE_FAILURE' }; }
    });

    handle('storage:get-config', () => ({ success: true, data: storage.getConfig(true) }));
    handle('storage:set-gemini-models', models => {
        if (isProviderBusy()) throw new Error('End the current session before changing models.');
        saved(storage.setGeminiModels(models)); return { success: true };
    });
    handle('storage:update-config', (key, value) => {
        if (!validateString(key, 100)) throw new Error('Invalid config key');
        saved(storage.updateConfig(key, value)); return { success: true };
    });

    handle('usage:groq-limits', () => ({ success: true, data: require('./utils/usageGuard').runtimeGroqBudget.snapshot() }));
    handle('storage:credential-status', () => ({ success: true, data: {
        gemini: Boolean(storage.getApiKey()), groq: Boolean(storage.getGroqApiKey()), mistral: Boolean(storage.getMistralApiKey()), freeai: Boolean(storage.getFreeAiApiKey()),
    } }));
    handle('storage:set-api-key', async apiKey => {
        if (!validateString(apiKey, 10000)) throw new Error('Invalid API key');
        saved(await storage.setApiKey(apiKey));
        clearProviderModelCache('gemini');
        return { success: true };
    });
    handle('storage:set-groq-api-key', async groqApiKey => {
        if (!validateString(groqApiKey, 10000)) throw new Error('Invalid Groq API key');
        saved(await storage.setGroqApiKey(groqApiKey));
        clearProviderModelCache('groq');
        return { success: true };
    });
    handle('storage:set-freeai-api-key', async key => {
        if (!validateString(key, 10000) || /[^\x21-\x7e]/.test(key)) throw new Error('Invalid FreeAI API key');
        if (isProviderBusy()) throw new Error('Change the FreeAI key between sessions.');
        saved(await storage.setFreeAiApiKey(key));
        clearProviderModelCache('freeai');
        return { success: true };
    });
    handle('storage:set-mistral-api-key', async mistralApiKey => {
        if (!validateString(mistralApiKey, 10000)) throw new Error('Invalid Mistral API key');
        saved(await storage.setMistralApiKey(mistralApiKey)); return { success: true };
    });

    handle('storage:get-preferences', () => ({ success: true, data: storage.getPreferences(true) }));
    handle('storage:update-preference', (key, value) => {
        if (!validateString(key, 100)) throw new Error('Invalid preference key');
        if (key.startsWith('freeai')) {
            if (isProviderBusy()) throw new Error('Change FreeAI settings between sessions.');
            if (!require('./utils/freeaiRouting').validFreeAiSetting(key, value)) throw new Error('Invalid FreeAI setting.');
        }
        if (key === 'responseMode' && (isProviderBusy() || !['instant', 'balanced', 'detailed'].includes(value))) {
            throw new Error('Choose a valid response style between sessions.');
        }
        if (key === 'usageGuard' && (typeof value !== 'boolean' || isProviderBusy())) {
            throw new Error('Change usage limits between sessions.');
        }
        if (key === 'audioMode') {
            if (!['off', 'speaker_only', 'mic_only', 'both'].includes(value)) throw new Error('Choose a supported audio mode.');
            if (isLocalProviderBusy() && value !== (storage.getPreferences(true).audioMode || 'speaker_only')) {
                throw new Error('End the Local AI session before changing audio mode.');
            }
        }
        if (key === 'localOffline' && typeof value !== 'boolean') throw new Error('Choose whether to enable Offline.');
        if (key === 'localBackend' && !['auto', 'cpu'].includes(value)) throw new Error('Choose a Local AI runner.');
        const networkSetting = key === 'providerMode' || key === 'localOffline';
        const nextOffline = networkSetting && offlineSelected({ ...storage.getPreferences(true), [key]: value });
        const changesNetwork = networkSetting && nextOffline !== isOfflineMode();
        if (changesNetwork && isProviderBusy()) throw new Error('End the current session before changing Offline.');
        saved(storage.updatePreference(key, value));
        if (changesNetwork) {
            setOfflineMode(nextOffline);
            if (nextOffline) clearProviderModelCache();
        }
        return { success: true };
    });

    handle('storage:get-keybinds', () => getShortcutState());
    handle('storage:set-keybinds', keybinds => {
        if (keybinds !== null && !validateObject(keybinds)) throw new Error('Invalid keybinds');
        return saveGlobalShortcuts(keybinds);
    });

    handle('storage:get-all-sessions', () => ({ success: true, data: storage.getAllSessions() }));
    handle('storage:get-session', sessionId => {
        if (!validateString(sessionId, 100) || !/^\d+$/.test(sessionId)) throw new Error('Invalid session ID');
        return { success: true, data: storage.getSession(sessionId) };
    });
    handle('storage:save-session', (sessionId, data) => {
        if (!validateString(sessionId, 100) || !/^\d+$/.test(sessionId) || !validateObject(data)) throw new Error('Invalid session data');
        saved(storage.saveSession(sessionId, data)); return { success: true };
    });
    handle('storage:delete-session', sessionId => {
        if (!validateString(sessionId, 100) || !/^\d+$/.test(sessionId)) throw new Error('Invalid session ID');
        saved(storage.deleteSession(sessionId)); return { success: true };
    });
    handle('storage:delete-all-sessions', () => ({ success: storage.deleteAllSessions() }));
    ipcMain.handle('storage:clear-data', (event, scope) => dataDeletion.request(scope, () => isTrustedEvent(event)));
}

function setupGeneralIpcHandlers() {
    ipcMain.handle('provider-models:list', async (event, provider, forceRefresh = false) => {
        if (!isTrustedEvent(event) || !['gemini', 'groq', 'freeai'].includes(provider)) {
            return { success: false, error: 'Invalid provider model request' };
        }
        if (dataDeletion.isErasing()) return { success: false, error: 'Local data deletion is in progress.' };
        if (isOfflineMode()) return { success: false, error: OFFLINE_MESSAGE, code: 'OFFLINE_MODE' };
        try {
            if (provider === 'freeai' && forceRefresh === true && isProviderBusy()) {
                return { success: true, data: await recheckFreeAiVision() };
            }
            if (provider === 'freeai' && (isProviderBusy() || typeof forceRefresh !== 'boolean')) {
                return { success: false, error: 'Choose FreeAI models between sessions.' };
            }
            const apiKey = provider === 'gemini' ? storage.getApiKey() : provider === 'freeai' ? storage.getFreeAiApiKey() : storage.getGroqApiKey();
            const data = await listProviderModels(provider, apiKey, { forceRefresh: forceRefresh === true });
            return { success: true, data };
        } catch (error) {
            const httpStatus = Number.isInteger(error?.status) ? error.status : null;
            return { success: false, httpStatus, error: 'The provider model list could not be refreshed.' };
        }
    });

    ipcMain.handle('get-app-version', event => {
        if (!isTrustedEvent(event)) return { success: false, error: 'Untrusted renderer' };
        return { success: true, data: app.getVersion() };
    });

    ipcMain.handle('updates:check', async event => {
        if (!isTrustedEvent(event)) return { success: false, error: 'Untrusted renderer' };
        return { success: true, data: await updateController.check() };
    });

    ipcMain.handle('quit-application', event => {
        if (!isTrustedEvent(event)) return { success: false, error: 'Untrusted renderer' };
        return closeController.approveQuit();
    });

    ipcMain.handle('open-external', async (event, rawUrl) => {
        if (!isTrustedEvent(event)) return { success: false, error: 'Untrusted renderer' };
        const externalUrl = normalizeExternalUrl(rawUrl);
        if (!externalUrl) return { success: false, error: 'Unsupported external URL' };
        await shell.openExternal(externalUrl);
        return { success: true };
    });
}
