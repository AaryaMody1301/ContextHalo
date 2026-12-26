const { contextBridge, ipcRenderer } = require('electron');

const allowedChannels = {
    invoke: [
        'storage:get-config',
        'storage:update-config',
        'storage:set-gemini-models',
        'storage:credential-status',
        'usage:groq-limits',
        'storage:set-api-key',
        'storage:set-groq-api-key',
        'storage:set-mistral-api-key',
        'storage:set-freeai-api-key',
        'storage:get-preferences',
        'storage:update-preference',
        'storage:get-keybinds',
        'storage:set-keybinds',
        'storage:get-all-sessions',
        'storage:get-session',
        'storage:save-session',
        'storage:delete-session',
        'storage:delete-all-sessions',
        'storage:clear-data',
        'provider-models:list',
        'context-capture:list-sources',
        'context-capture:get-state',
        'context-capture:set-source',
        'context-capture:read-clipboard',
        'context-capture:select-region',
        'knowledge:list',
        'knowledge:import',
        'knowledge:add-text',
        'knowledge:set-enabled',
        'knowledge:delete',
        'knowledge:search',
        'knowledge:excerpt',
        'practice:generate',
        'practice:grade',
        'practice:history',
        'review:list',
        'review:get',
        'get-app-version',
        'updates:check',
        'quit-application',
        'open-external',
        'window-minimize',
        'window-toggle-maximize',
        'window-resize',
        'toggle-window-visibility',
        'initialize-gemini',
        'initialize-local',
        'cancel-local-initialization',
        'send-audio-content',
        'send-mic-audio-content',
        'audio-stream-end',
        'clear-screen-follow-up',
        'clear-speech-review',
        'read-preview-text',
        'cancel-preview-text',
        'send-image-content',
        'cancel-screen-analysis',
        'retry-session-connection',
        'disable-http-search',
        'send-text-message',
        'cancel-text-message',
        'close-session',
        'get-current-session',
        'start-new-session',
    ],
    send: [ 'view-changed'],
    on: [
        'update-status',
        'provider-state',
        'search-state',
        'provider-request-error',
        'voice-state',
        'screen-follow-up',
        'freeai-transcript-review',
        'window-close-requested',
        'new-response',
        'update-response',
        'session-initializing',
        'save-session-context',
        'save-conversation-turn',
        'save-screen-analysis',
        'screen-analysis-started',
        'screen-analysis-complete',
        'reconnect-failed',
        'stop-capture-for-erase',
        'click-through-toggled',
        'navigate-previous-response',
        'navigate-next-response',
        'scroll-response-up',
        'scroll-response-down',
        'shortcut',
        'whisper-downloading',
        'local-ai-download-progress',
        'groq-rate-limit',
        'live-transcript',
        'capture-source-invalidated',
    ],
};

function assertAllowed(list, channel) {
    if (!list.includes(channel)) {
        throw new Error(`IPC channel not allowed: ${channel}`);
    }
}

const subscriptions = new Map();
function subscribe(channel, listener, once = false) {
    assertAllowed(allowedChannels.on, channel);
    if (typeof listener !== 'function') throw new TypeError('Listener must be a function');
    const records = subscriptions.get(channel) || [];
    const wrapped = (_event, ...args) => {
        if (once) removeSubscription(channel, listener, wrapped);
        listener(undefined, ...args);
    };
    records.push({ listener, wrapped });
    subscriptions.set(channel, records);
    ipcRenderer.on(channel, wrapped);
}
function removeSubscription(channel, listener, exact) {
    const records = subscriptions.get(channel) || [];
    const index = records.findLastIndex(record => record.listener === listener && (!exact || record.wrapped === exact));
    if (index < 0) return;
    ipcRenderer.removeListener(channel, records[index].wrapped);
    records.splice(index, 1);
    if (!records.length) subscriptions.delete(channel);
}

const safeIpcRenderer = {
    invoke(channel, ...args) {
        assertAllowed(allowedChannels.invoke, channel);
        return ipcRenderer.invoke(channel, ...args);
    },
    send(channel, ...args) {
        assertAllowed(allowedChannels.send, channel);
        return ipcRenderer.send(channel, ...args);
    },
    on(channel, listener) {
        assertAllowed(allowedChannels.on, channel);
        subscribe(channel, listener);
        return safeIpcRenderer;
    },
    once(channel, listener) {
        assertAllowed(allowedChannels.on, channel);
        subscribe(channel, listener, true);
        return safeIpcRenderer;
    },
    removeListener(channel, listener) {
        assertAllowed(allowedChannels.on, channel);
        removeSubscription(channel, listener);
        return safeIpcRenderer;
    },
    removeAllListeners(channel) {
        assertAllowed(allowedChannels.on, channel);
        for (const record of subscriptions.get(channel) || []) ipcRenderer.removeListener(channel, record.wrapped);
        subscriptions.delete(channel);
        return safeIpcRenderer;
    },
};

contextBridge.exposeInMainWorld('electronAPI', safeIpcRenderer);
