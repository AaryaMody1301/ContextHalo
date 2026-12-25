(function initializeRendererStorage(global) {
    function createRendererStorage(ipcRenderer) {
        let persistenceQueue = Promise.resolve();
        const pendingSessions = new Map();

        function persistStorage(channel, ...args) {
            const snapshot = structuredClone(args);
            const pending = persistenceQueue.then(async () => {
                // A successful deletion may have overtaken a queued retry.
                if (channel === 'storage:save-session' && !pendingSessions.has(snapshot[0])) return { success: true, cancelled: true };
                const result = await ipcRenderer.invoke(channel, ...snapshot);
                if (result?.success !== true) {
                    throw Object.assign(new Error(result?.error || 'Could not save data. Your edit is retained; retry.'), { result });
                }
                return result;
            });
            persistenceQueue = pending.catch(() => {});
            return pending;
        }

        const storage = {
            async getConfig() {
                await persistenceQueue;
                const result = await ipcRenderer.invoke('storage:get-config');
                if (!result?.success) throw new Error('Configuration could not be loaded. Retry before editing.');
                return result.data;
            },
            async setGeminiModels(models) { return persistStorage('storage:set-gemini-models', models); },
            async updateConfig(key, value) { return persistStorage('storage:update-config', key, value); },
            async getCredentialStatus() {
                await persistenceQueue;
                const result = await ipcRenderer.invoke('storage:credential-status');
                if (!result?.success) throw new Error('Credential status could not be loaded.');
                return result.data;
            },
            async setApiKey(apiKey) { return persistStorage('storage:set-api-key', apiKey); },
            async setGroqApiKey(groqApiKey) { return persistStorage('storage:set-groq-api-key', groqApiKey); },
            async setMistralApiKey(mistralApiKey) { return persistStorage('storage:set-mistral-api-key', mistralApiKey); },
            async setFreeAiApiKey(freeaiApiKey) { return persistStorage('storage:set-freeai-api-key', freeaiApiKey); },
            async getPreferences() {
                await persistenceQueue;
                const result = await ipcRenderer.invoke('storage:get-preferences');
                if (!result?.success) throw new Error('Preferences could not be loaded. Retry before editing.');
                return result.data;
            },
            async updatePreference(key, value) { return persistStorage('storage:update-preference', key, value); },
            async getShortcutState() {
                await persistenceQueue;
                return ipcRenderer.invoke('storage:get-keybinds');
            },
            async setKeybinds(keybinds) { return persistStorage('storage:set-keybinds', keybinds); },
            async getAllSessions() {
                await persistenceQueue;
                const result = await ipcRenderer.invoke('storage:get-all-sessions');
                if (!result?.success) throw Object.assign(new Error(result?.error || 'History could not be loaded. Retry.'), { code: result?.code });
                return result.data;
            },
            async getSession(sessionId) {
                await persistenceQueue;
                const result = await ipcRenderer.invoke('storage:get-session', sessionId);
                if (!result?.success) throw Object.assign(new Error(result?.error || 'This session could not be read. Retry.'), { code: result?.code });
                return result.data;
            },
            async saveSession(sessionId, data) {
                const previous = pendingSessions.get(sessionId);
                const snapshot = { ...previous, ...structuredClone(data) };
                // Earlier writes can still fail while this snapshot is queued.
                // The main process accepts overlapping indexes exactly once.
                if (data !== previous && previous?.historyEntries && data.historyEntries) {
                    snapshot.historyEntries = previous.historyEntries.concat(snapshot.historyEntries);
                }
                pendingSessions.set(sessionId, snapshot);
                const result = await persistStorage('storage:save-session', sessionId, snapshot);
                if (pendingSessions.get(sessionId) === snapshot) pendingSessions.delete(sessionId);
                return result;
            },
            async flushPendingSessions() {
                await persistenceQueue;
                for (const [id, snapshot] of [...pendingSessions]) {
                    if (pendingSessions.get(id) === snapshot) await storage.saveSession(id, snapshot);
                }
            },
            async deleteSession(sessionId) {
                const result = await persistStorage('storage:delete-session', sessionId);
                pendingSessions.delete(sessionId);
                return result;
            },
            async deleteAllSessions() {
                const result = await persistStorage('storage:delete-all-sessions');
                pendingSessions.clear();
                return result;
            },
            async clearLocalData(scope) {
                const result = await persistStorage('storage:clear-data', scope);
                if (!result.cancelled && scope !== 'downloads') pendingSessions.clear();
                return result;
            },
        };

        let preferencesCache = null;
        async function loadPreferencesCache() {
            preferencesCache = await storage.getPreferences();
            return preferencesCache;
        }

        return {
            storage,
            loadPreferencesCache,
            getPreferencesCache: () => preferencesCache,
        };
    }

    global.ContextHaloRendererStorage = { createRendererStorage };
})(window);
