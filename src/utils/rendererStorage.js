(function initializeRendererStorage(global) {
    function createRendererStorage(ipcRenderer) {
        let persistenceQueue = Promise.resolve();
        const failedSessions = new Map();
        let queuedBatch;

        function enqueue(work) {
            queuedBatch = null;
            const pending = persistenceQueue.then(work);
            persistenceQueue = pending.catch(() => {});
            return pending;
        }

        async function write(channel, ...args) {
            const result = await ipcRenderer.invoke(channel, ...args);
            if (result?.success !== true) {
                throw Object.assign(new Error(result?.error || 'Could not save data. Your edit is retained; retry.'), { result });
            }
            return result;
        }

        function persistStorage(channel, ...args) {
            const snapshot = structuredClone(args);
            return enqueue(() => write(channel, ...snapshot));
        }

        async function commitSession(id, patch) {
            // Merge retries only after the preceding write has settled. Successful
            // indexes never need to cross IPC again, even during a burst.
            const failed = failedSessions.get(id);
            const data = { ...failed, ...patch };
            if (failed?.historyEntries && patch?.historyEntries) {
                data.historyEntries = failed.historyEntries.concat(patch.historyEntries);
            }
            failedSessions.set(id, data);
            const result = await write('storage:save-session', id, data);
            failedSessions.delete(id);
            return result;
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
                const patch = structuredClone(data);
                // Only adjacent deltas can share a write. A deletion, context edit
                // or another session must retain its position in the queue.
                const delta = Array.isArray(patch.historyEntries) && Object.keys(patch).length === 1;
                if (delta && queuedBatch && queuedBatch.id === sessionId) {
                    for (const entry of patch.historyEntries) queuedBatch.entries.push(entry);
                    return queuedBatch.pending;
                }
                const pending = enqueue(() => {
                    if (queuedBatch?.pending === pending) queuedBatch = null;
                    return commitSession(sessionId, patch);
                });
                if (delta) queuedBatch = { id: sessionId, entries: patch.historyEntries, pending };
                return pending;
            },
            flushPendingSessions() {
                return enqueue(async () => {
                    for (const id of failedSessions.keys()) await commitSession(id);
                });
            },
            deleteSession(sessionId) {
                return enqueue(async () => {
                    const result = await write('storage:delete-session', sessionId);
                    if (!result.cancelled) failedSessions.delete(sessionId);
                    return result;
                });
            },
            deleteAllSessions() {
                return enqueue(async () => {
                    const result = await write('storage:delete-all-sessions');
                    if (!result.cancelled) failedSessions.clear();
                    return result;
                });
            },
            clearLocalData(scope) {
                return enqueue(async () => {
                    const result = await write('storage:clear-data', scope);
                    if (!result.cancelled && scope !== 'downloads') failedSessions.clear();
                    return result;
                });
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
