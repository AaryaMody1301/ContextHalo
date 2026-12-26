const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createRequire } = require('node:module');
const { loadMain, mainPageFixture } = require('./native-boundary');

// Execute the real owning module. Only platform/account boundaries are mocked;
// request epochs, history, configuration, retry policy and IPC handlers are real.
function geminiFixture(options = {}) {
    const filename = path.resolve('src/utils/gemini.js');
    const actual = createRequire(filename);
    const liveRuntimeModule = actual('./geminiLiveRuntime');
    const handlers = new Map();
    const events = [];
    const generated = [];
    const connections = [];
    const clients = [];
    const realtime = [];
    const clientContent = [];
    const diagnostics = [];
    const preparations = [];
    const frame = {};
    const { ipc: mainIpc, webContents } = mainPageFixture({ id: 1, mainFrame: frame, send: (...args) => events.push(args) });
    const electron = { nativeImage: require('./screen-image').nativeImage, BrowserWindow: { getAllWindows: () => [...(options.extraWindows || []), { isDestroyed: () => false, webContents }] },
        ipcMain: { handle: (key, fn) => handlers.set(key, fn) } };
    const freeai = loadMain('src/utils/freeai.js', { './sessionRequests': actual('./sessionRequests') });
    const preferences = { googleSearchEnabled: options.search === true, responseMode: 'balanced', ...options.preferences };
    const config = { geminiLiveModel: 'gemini-3.8-live', groqModel: 'test-chat', ...options.config };
    const savedTranscript = options.savedTranscript || [{ text: 'We discussed data pipelines', timestamp: Date.now() }];
    const storage = {
        getConfig: () => config, getPreferences: () => preferences,
        getAvailableModel: () => options.model || 'selected-http-model',
        getApiKey: options.getApiKey || (() => 'test-key-not-a-real-credential'), getGroqApiKey: options.getGroqApiKey || (() => 'groq-test-key'),
        getFreeAiApiKey: options.getFreeAiApiKey || (() => 'freeai-test-key'),
        getMistralApiKey: options.getMistralApiKey || (() => 'mistral-test-key'),
        incrementLimitCount() {}, incrementCharUsage() {},
        getSession: () => ({ liveTranscript: savedTranscript }),
    };
    const readySession = { close() {}, sendRealtimeInput: data => realtime.push(data), sendClientContent: data => clientContent.push(data) };
    class AI {
        constructor(params) { clients.push(params); }
        models = {
            generateContent: async params => {
                generated.push(params);
                return options.generate ? options.generate(params, generated.length) : { text: 'The answer' };
            },
            generateContentStream: async params => {
                generated.push(params);
                const response = options.generate ? await options.generate(params, generated.length) : { text: 'The answer', candidates: [{ finishReason: 'STOP' }] };
                if (response && typeof response[Symbol.asyncIterator] === 'function') return response;
                async function* chunks() {
                    if (Array.isArray(response?.chunks)) { for (const chunk of response.chunks) yield chunk; }
                    else yield response;
                }
                return chunks();
            },
        };
        live = { connect: async params => {
            connections.push(params);
            return options.live ? options.live(params, connections.length) : readySession;
        } };
    }
    let api;
    const local = {
        initializeLocalSession: async () => { api.initializeNewSession('interview', ''); return true; },
        cancelLocalInitialization: async () => true, closeLocalSession() {}, resetLocalAudio() {}, processLocalAudio() {},
        sendLocalText: async () => ({ success: true, text: 'Local answer' }),
        sendLocalImage: async () => ({ success: true, text: 'Local screen answer' }),
        ...options.local,
    };
    // The production runtime intentionally backs off before reconnecting. Unit tests
    // flush those timers on the next microtask so recovery assertions stay fast and
    // deterministic without weakening production retry behavior.
    const liveRuntimeOverrides = {
        setTimer(fn) {
            const timer = { cancelled: false };
            queueMicrotask(() => { if (!timer.cancelled) void fn(); });
            return timer;
        },
        clearTimer(timer) {
            if (timer) timer.cancelled = true;
        },
    };
    const scope = {
        module: { exports: {} }, console: { log() {}, warn() {}, error() {} }, process: options.process || process, Buffer, URL, Date,
        AbortController, AbortSignal, setTimeout, clearTimeout, global: {},
        fetch: options.fetch || (async () => new Response('data:{"choices":[{"delta":{"content":"Groq answer"},"finish_reason":"stop"}]}\n\n')),
        require: name => {
            if (name === 'electron') return electron;
            if (name === './mainWindowIpc') return mainIpc;
            if (name === '@google/genai') return options.sdk || { GoogleGenAI: AI, Modality: { AUDIO: 'AUDIO' } };
            if (name === '../storage') return storage;
            if (name === './knowledgeStore' && options.knowledgeStore) return options.knowledgeStore;
            if (name === './freeai') return freeai;
            if (name === './windowsOcr' && options.ocr) return { readPreviewText: options.ocr };
            if (name === './localai') return local;
            if (name === './mistral') return loadMain('src/utils/mistral.js', {
                './sessionRequests': actual('./sessionRequests'),
            }, { fetch: scope.fetch });
            if (name === './providerModelRegistry') return { listProviderModels: options.catalog || (async () => ({ live: [{ id: 'gemini-3.8-live' }] })) };
            if (name === './transportLogger') return { startTransportLog() {}, logTransportEvent: (...args) => diagnostics.push(args), closeTransportLog() {} };
            if (name === './sessionPackMain') return { appendSessionPack: text => text + '\nSession pack: mock goal' };
            if (name === './realtimeContextMain') return {
                emitLiveTranscript: data => events.push(['live-transcript', data]),
                getRecentTranscript: () => options.transcript || '',
                extractGeminiTranscript: (message, field) => message.serverContent?.[field]?.text?.trim() || '',
                tuneLiveSystemInstruction: text => text,
            };
            if (name === './knowledgeRagMain' && options.knowledgeDocuments) return loadMain('src/utils/knowledgeRagMain.js', requestMocks);
            if (name === './knowledgeRagMain') return {
                augmentGenerateParams: params => params,
                augmentLiveTextPayload: params => params,
                retrieveContext: () => null, appendContextToInstruction: text => text,
            };
            if (name === './windowsRuntimeMain') return { prepareWindowsProvider: (mode, epoch) => preparations.push(['windows', mode, epoch]) };
            if (name === './runtimeHardeningMain') return audioRuntime || { prepareRuntimeProvider: mode => preparations.push(['runtime', mode]) };
            if (name === './contextCaptureMain') return { cancelRegionSelection() {} };
            if (name === './geminiLiveRuntime') return {
                ...liveRuntimeModule,
                createGeminiLiveRuntime: runtimeOptions => liveRuntimeModule.createGeminiLiveRuntime({
                    ...runtimeOptions,
                    ...liveRuntimeOverrides,
                    ...(options.runtime || {}),
                }),
            };
            return actual(name);
        },
    };
    // Use the same request composition as the installed application.
    const requestMocks = {
        './sessionRequests': actual('./sessionRequests'),
        '../storage': storage,
        electron: { BrowserWindow: { getAllWindows: () => [] } },
        './knowledgeStore': { getEnabledDocuments: () => options.knowledgeDocuments || [] },
    };
    const { createProviderFetch } = loadMain('src/utils/providerRequestMain.js', requestMocks);
    scope.fetch = createProviderFetch(scope.fetch, () => api?.getActiveSessionId());
    const audioRuntime = options.audio ? loadMain('src/utils/runtimeHardeningMain.js', {
        electron, '../storage': storage, './freeai': freeai, './sessionRequests': actual('./sessionRequests'), './mainWindowIpc': mainIpc,
    }, { fetch: (...args) => scope.fetch(...args) }) : null;
    if (audioRuntime) audioRuntime.installIpcHandlerHardening();
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), scope, { filename });
    api = scope.module.exports;
    api.setupGeminiIpcHandlers({ current: null });
    const event = { sender: webContents, senderFrame: frame };
    return {
        api, handlers, event, events, generated, connections, clients, realtime, clientContent, preparations, diagnostics, preferences, config,
        get callbacks() { return connections.at(-1)?.callbacks; },
        call: (name, ...args) => handlers.get(name)(event, ...args),
        start: (provider = 'byok', settings = {}) => provider === 'local'
            ? handlers.get('initialize-local')(event, 'existing-model', 'tiny.en', 'meeting', '', 'en-US', settings)
            : handlers.get('initialize-gemini')(event, '', 'meeting', 'en-US', provider, settings),
        close: () => handlers.get('close-session')(event),
    };
}
module.exports = { geminiFixture };
