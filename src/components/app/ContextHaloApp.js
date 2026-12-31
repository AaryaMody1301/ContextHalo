import { PROFILE_LABELS } from '../../utils/workspaceProfilesRenderer.js';
import { initRealtimeContext, refreshPreferences, resolveSessionId, flushSessionContext } from '../../utils/realtimeContextRenderer.js';
import { loadContextState, refreshCaptureSources, saveSessionPack, persistPackToCurrentSession } from '../../utils/contextCaptureRenderer.js';
import { openPanel, closePanel } from '../../utils/phase4Renderer.js';
import { html, LitElement } from '../../assets/lit-core-3.3.3.min.js';
import { contextHaloAppStyles } from './ContextHaloAppStyles.js';
import { addResponseState, updateResponseState } from './responseStateRenderer.js';
import '../views/MainView.js';
import '../views/CustomizeView.js';
import '../views/HelpView.js';
import '../views/HistoryView.js';
import '../views/AssistantView.js';
import '../views/OnboardingView.js';
import '../views/AICustomizeView.js';
import '../views/FeedbackView.js';
import '../WindowResizeHandles.js';

const PROVIDER_NAMES = { byok: 'Gemini', groq: 'Groq', local: 'Local AI', mistral: 'Mistral', freeai: 'FreeAI' };

export class ContextHaloApp extends LitElement {
    static styles = contextHaloAppStyles;

    static properties = {
        workspaceTab: { state: true },
        instructionDraft: { state: true },
        _detailMessage: { state: true },
        _unsavedSession: { state: true },
        currentView: { type: String },
        statusText: { type: String },
        startTime: { type: Number },
        isRecording: { type: Boolean },
        pendingSpeech: { state: true },
        screenFollowUp: { state: true },
        sessionActive: { type: Boolean },
        isInitializing: { type: Boolean },
        lifecycleState: { state: true },
        providerState: { state: true },
        providerMode: { state: true },
        providerError: { state: true },
        requestError: { state: true },
        voiceError: { state: true },
        shortcut: { state: true },
        visibilityShortcut: { state: true },
        shortcutWarning: { state: true },
        captureState: { state: true },
        capturePaused: { state: true },
        searchState: { state: true },
        sessionDraft: { state: true },
        startError: { type: String },
        selectedProfile: { type: String },
        selectedLanguage: { type: String },
        responses: { type: Array },
        currentResponseIndex: { type: Number },
        selectedScreenshotInterval: { type: String },
        selectedImageQuality: { type: String },
        layoutMode: { type: String },

        _isClickThrough: { state: true },

        shouldAnimateResponse: { type: Boolean },
        _storageLoaded: { state: true },
        _updateAvailable: { state: true },
        _updateState: { state: true },
        _whisperDownloading: { state: true },
        _localRuntime: { state: true },
        _localAiDownloadProgress: { state: true },
    };

    constructor() {
        super();
        this.currentView = 'main';
        this.statusText = '';
        this.startTime = null;
        this.isRecording = false;
        this.sessionActive = false;
        this.isInitializing = false;
        this.lifecycleState = 'idle';
        this.providerState = 'disconnected';
        this._localRuntime = null;
        this.providerMode = 'groq';
        this.providerError = null;
        this.captureState = { state: 'stopped', audioReady: false, screen: false, warning: '' };
        this.searchState = { requested: false, liveEffective: false, httpEffective: false, status: 'off', liveReason: '', httpReason: '' };
        this.sessionDraft = '';
        this.requestError = null;
        this.shortcut = '';
        this.visibilityShortcut = 'Ctrl+\\';
        this.shortcutWarning = '';
        this._requestSequence = 0;
        this._requestOwners = {};
        this._voiceTiming = null;
        this._requestErrors = {};
        this._detailMessage = null;
        this._responseGrounding = []; this._responseSources = []; this._responseRoutes = [];
        this._unsavedSession = false;
        this._needsRestart = false;
        this._sessionStarted = false;
        this._uiSessionEpoch = 0;
        this._startPromise = null;
        this._stopPromise = null;
        this._startController = null;
        this._captureStateListener = event => this._captureChanged(event.detail);
        this._captureRestartPromise = null;
        this._captureSourceRevision = 0;
        this.startError = '';
        this.voiceError = null;
        this.selectedProfile = 'interview';
        this.selectedLanguage = 'en-US';
        this.selectedScreenshotInterval = '5';
        this.selectedImageQuality = 'medium';
        this.layoutMode = 'normal';
        this.responses = [];
        this._responseIds = [];
        this._responseRequestIndex = new Map();
        this._incompleteResponses = new Set();
        this.currentResponseIndex = -1;

        this._isClickThrough = false;


        this.shouldAnimateResponse = false;
        this._storageLoaded = false;
        this._timerInterval = null;
        this._ipcSubscriptions = [];
        this._updateAvailable = false;
        this._updateState = { status: 'checking' };
        this._whisperDownloading = false;
        this._localAiDownloadProgress = { active: false, label: '', percentage: null };
        this._localVersion = '';

        this._loadFromStorage();
        this._checkForUpdates();
    }

    async _checkForUpdates() {
        try {
            const state = await contextHalo.checkForUpdates();
            this._updateState = state || { status: 'error' };
            const fallback = state?.currentVersion || await contextHalo.getVersion();
            this._localVersion = String(state?.currentTag || fallback || '').replace(/^v/, '');
            this._updateAvailable = state?.status === 'update-available';
            this.requestUpdate();
        } catch {
            this._updateState = { status: 'error' };
            try { this._localVersion = await contextHalo.getVersion(); } catch {}
            this._updateAvailable = false;
            this.requestUpdate();
        }
    }

    async _loadFromStorage() {
        try {
            const [config, prefs] = await Promise.all([contextHalo.storage.getConfig(), contextHalo.storage.getPreferences()]);

            this.currentView = config.onboarded ? 'main' : 'onboarding';
            const size = Math.min(32, Math.max(12, Number(prefs.fontSize) || 20));
            document.documentElement?.style.setProperty('--response-font-size', `${size}px`);
            this.selectedProfile = prefs.selectedProfile || 'interview';
            this.selectedLanguage = prefs.selectedLanguage || 'en-US';
            this.selectedScreenshotInterval = prefs.selectedScreenshotInterval || '5';
            this.selectedImageQuality = prefs.selectedImageQuality || 'medium';
            this.layoutMode = config.layout || 'normal';

            const shortcuts = await contextHalo.storage.getShortcutState();
            this.refreshShortcuts(shortcuts.data, shortcuts.conflicts);
            this._storageLoaded = true;
            this.requestUpdate();
        } catch (error) {
            console.error('Error loading from storage:', error);
            this._storageLoaded = true;
            this.requestUpdate();
        }
    }

    connectedCallback() {
        super.connectedCallback();
        this._composition = event => { this._composing = event.type === 'compositionstart'; };
        window.addEventListener('compositionstart', this._composition, true);
        window.addEventListener('compositionend', this._composition, true);
        window.addEventListener('blur', this._composition);
        this._disposeRealtime = initRealtimeContext();
        this._captureSourceChanged = () => { if (this.sessionActive) void this.restartCapture(); };
        void Promise.all([loadContextState(), refreshPreferences()]).catch(() => { this.startError = 'Session context could not be loaded.'; });
        this.toggleAttribute('windows', true);
        window.addEventListener('capture-state-changed', this._captureStateListener);

        const ipcRenderer = window.electronAPI;
        const listen = (channel, handler) => { ipcRenderer.on(channel, handler); this._ipcSubscriptions.push([channel, handler]); };
        listen('screen-follow-up', (_, ticket, metadata) => this.setScreenFollowUp(ticket, metadata));
        listen('freeai-transcript-review', (_, data, metadata) => this.holdSpeech(data, metadata));
        listen('new-response', (_, response, metadata) => this.addNewResponse(response, metadata));
        listen('update-response', (_, response, metadata) => this.updateCurrentResponse(response, metadata));
        listen('update-status', (_, status) => this.setStatus(status));
        // Provider setup events must not release the UI's duplicate-start
        // guard while screen/audio permission and capture are still pending.
        listen('provider-state', (_, state) => this.setProviderState(state));
        listen('search-state', (_, state) => { this.searchState = state; });
        listen('provider-request-error', (_, failure, metadata) => this.handleRequestError(failure, metadata));
        listen('groq-rate-limit', (_, data, metadata) => {
            if (this.providerMode !== 'groq' || metadata?.uiEpoch !== this._uiSessionEpoch) return;
            this._groqQuota = data;
            this.requestUpdate();
        });
        listen('voice-state', (_, state) => this.setVoiceState(state));
        listen('window-close-requested', () => this.handleClose());
        listen('shortcut', (_, shortcut) => contextHalo.handleShortcut(shortcut));
        listen('click-through-toggled', (_, isEnabled) => {
            this._isClickThrough = isEnabled;
        });
        listen('capture-source-invalidated', (_, detail) => {
            const reason = detail?.reason;
            const disconnected = reason === 'selected-display-unavailable';
            if (disconnected || reason === 'selected-display-restored') void refreshCaptureSources();
            if (this.lifecycleState === 'stopping' || !['active-display-changed', 'primary-display-changed', 'display-geometry-changed', 'selection-changed',
                'selected-display-unavailable', 'selected-display-restored'].includes(reason)) return;

            this._captureSourceRevision++;
            if (disconnected && this.sessionActive) {
                contextHalo.stopCapture('The selected display disconnected. Reconnect it or choose another capture source.');
            } else if (this.lifecycleState === 'preparing-capture') {
                contextHalo.stopCapture();
            } else if (this.sessionActive) {
                void this.restartCapture();
            }
        });
        listen('reconnect-failed', (_, data) => this.setProviderState({ state: 'failed', error: data?.error || { message: data?.message || 'Provider disconnected' } }));
        listen('whisper-downloading', (_, downloading) => {
            this._whisperDownloading = downloading;
        });
        listen('local-ai-download-progress', (_, progress) => {
            this._localAiDownloadProgress = progress;
        });
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        window.removeEventListener('compositionstart', this._composition, true);
        window.removeEventListener('compositionend', this._composition, true);
        window.removeEventListener('blur', this._composition);
        this._stopTimer();
        clearTimeout(this._recoveryTimer);
        window.removeEventListener('capture-state-changed', this._captureStateListener);
        this._startController?.abort();
        if (this.sessionActive || this.isInitializing) void this.endSession().finally(() => this._disposeRealtime?.());
        else this._disposeRealtime?.();
        const ipcRenderer = window.electronAPI;
        for (const [channel, handler] of this._ipcSubscriptions) ipcRenderer.removeListener(channel, handler);
        this._ipcSubscriptions = [];
    }

    // ── Timer ──

    _startTimer() {
        this._stopTimer();
        if (this.startTime) {
            this._timerInterval = setInterval(() => this.requestUpdate(), 1000);
        }
    }

    _stopTimer() {
        if (this._timerInterval) {
            clearInterval(this._timerInterval);
            this._timerInterval = null;
        }
    }

    getElapsedTime() {
        if (!this.startTime) return '0:00';
        const elapsed = Math.floor((Date.now() - this.startTime) / 1000);
        const h = Math.floor(elapsed / 3600);
        const m = Math.floor((elapsed % 3600) / 60);
        const s = elapsed % 60;
        const pad = n => String(n).padStart(2, '0');
        if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
        return `${m}:${pad(s)}`;
    }

    // ── Status & Responses ──

    setStatus(text) {
        const status = String(text || '').slice(0, 4000);
        this.statusText = /listening/i.test(status) && !this.isRecording ? this._readyStatus() : status;
    }

    _providerStatus() {
        const provider = PROVIDER_NAMES[this.providerMode] || 'Provider';
        if (this.providerState === 'reconnecting') return `${provider} reconnecting`;
        if (this.providerError || this.providerState === 'failed') return `${provider} needs attention`;
        if (this.providerState !== 'ready') return `${provider} ${this.providerState || 'unavailable'}`;
        if (this.providerMode === 'byok') return this._screenOnly || this.captureState.audioMode === 'off' ? 'Gemini ready' : 'Gemini Live connected';
        if (this.providerMode === 'freeai' && this._freeaiSpeech) return 'FreeAI · ' + (this._freeaiSpeech === 'groq' ? 'Groq speech' : this._parakeet ? 'local Parakeet' : 'local Whisper');
        return this.providerMode === 'local' ? 'Local AI ready' : `${provider} session active`;
    }

    _captureStatus() {
        if (this.capturePaused) return 'Capture paused · text available';
        const { state, screen, audioReady, microphone, system } = this.captureState;
        if (state === 'preparing' || state === 'recovering') return 'Capture starting';
        const screenStatus = screen ? 'Screen capture active' : 'Screen capture stopped';
        if (this.providerMode === 'mistral') return `${screenStatus} · audio off`;
        if (this.captureState.stallWarning) return screenStatus + (audioReady ? ' · partial audio' : ' · audio stalled');
        if (!audioReady) return `${screenStatus} · ${this.captureState.audioMode === 'off' ? 'audio off' : 'audio stopped'}`;
        const inputs = [microphone ? 'microphone' : '', system ? 'speaker audio' : ''].filter(Boolean).join(' + ');
        return `${screenStatus} · ${inputs || 'audio'} active`;
    }

    _readyStatus() {
        return `${this._providerStatus()} · ${this._captureStatus()}`;
    }

    _setLifecycle(state, status) {
        this.lifecycleState = state;
        this.isInitializing = ['preparing', 'connecting', 'preparing-capture', 'capture-ready', 'stopping'].includes(state);
        this.sessionActive = Boolean(this._sessionStarted);
        this.isRecording = this.sessionActive && this.providerState === 'ready' && this.captureState.audioReady === true;
        if (status !== undefined) this.setStatus(status);
        this.requestUpdate();
    }

    _captureChanged(state) {
        this.captureState = { ...state };
        this.isRecording = this.sessionActive && this.providerState === 'ready' && state.audioReady === true;
        if (this.sessionActive && !this.isInitializing && this.providerState === 'ready') {
            this._setLifecycle(state.state === 'ready' ? 'active' : 'capture-stopped', state.stallWarning || state.warning || this._readyStatus());
        }
    }

    setProviderState(data) {
        if (!data || typeof data.state !== 'string') return;
        if (data.uiEpoch !== undefined && data.uiEpoch !== this._uiSessionEpoch) return;
        this.providerState = data.state;
        if (data.provider) this.providerMode = data.provider;
        if (Object.hasOwn(data, 'localRuntime')) this._localRuntime = data.localRuntime;
        if (data.search) this.searchState = data.search;
        this.providerError = data.error || null;
        this._scheduleRecoveryRefresh();
        this.isRecording = this.sessionActive && this.providerState === 'ready' && this.captureState.audioReady === true;
        if (this.sessionActive && !this.isInitializing) {
            const state = data.state === 'ready' ? (this.captureState.state === 'ready' ? 'active' : 'capture-stopped')
                : data.state === 'reconnecting' ? 'reconnecting' : 'failed';
            this._setLifecycle(state, data.error?.message || this._readyStatus());
        }
    }

    get requestRetryAt() {
        if (this.providerMode !== 'freeai') return this.requestError?.retryAt || 0;
        // One FreeAI cooldown covers both lanes and speech answers. A Groq
        // transcription limit affects only speech input.
        return Math.max(this._requestErrors.text?.retryAt || 0, this._requestErrors.screen?.retryAt || 0,
            this.voiceError?.operation === 'text' ? this.voiceError.retryAt || 0 : 0);
    }

    retryTime(operation) {
        if (this.providerMode === 'freeai') return this.requestRetryAt;
        return this._requestErrors[operation]?.retryAt || (this.requestError?.operation === operation ? this.requestRetryAt : 0);
    }

    _scheduleRecoveryRefresh() {
        clearTimeout(this._recoveryTimer);
        const retries = [this.providerError?.retryAt, this.retryTime('text'), this.retryTime('screen'), this.voiceError?.retryAt].filter(value => value > Date.now());
        if (retries.length) this._recoveryTimer = setTimeout(() => {
            if (this.voiceError?.retryAt && this.voiceError.retryAt <= Date.now()) this.voiceError = null;
            this._scheduleRecoveryRefresh();
        }, Math.min(2147483647, Math.min(...retries) - Date.now() + 30));
        this.requestUpdate();
    }

    _usesGroqSpeech() {
        return this.providerMode === 'freeai' && this._freeaiSpeech === 'groq';
    }

    setVoiceState(data) {
        const matching = data?.provider === 'freeai' ? this.providerMode === 'freeai' && this._freeaiSpeech
            : data?.provider === 'groq' && (this.providerMode === 'groq' || this._usesGroqSpeech());
        if (!matching || data.uiEpoch !== this._uiSessionEpoch
            || (!this.sessionActive && !this.isInitializing) || !['paused', 'ready', 'transcribing'].includes(data.state)) return;
        if (data.provider === 'groq') this._transcribing = data.state === 'transcribing';
        this.voiceError = data.state === 'paused' ? data.error || null : null;
        this._scheduleRecoveryRefresh();
    }

    refreshShortcuts(bindings = {}, conflicts = {}) {
        this.shortcut = conflicts?.nextStep ? 'Shortcut unavailable' : bindings?.nextStep || 'Ctrl+Enter';
        this.visibilityShortcut = bindings?.toggleVisibility || 'Ctrl+\\';
        this.shortcutWarning = conflicts?.toggleVisibility ? 'Visibility shortcut unavailable. Use the notification-area icon or taskbar.' : '';
    }

    _beginRequest(operation, retry) {
        const owner = {
            operation, uiEpoch: this._uiSessionEpoch || 0,
            requestId: `ui-${this._uiSessionEpoch || 0}-${++this._requestSequence}`,
            submittedAt: Date.now(), sequence: this._requestSequence, retry, priorCount: this.responses.length,
        };
        this._requestOwners[operation] = owner;
        this.requestUpdate();
        if (this._detailMessage?.operation === operation) this._detailMessage = null;
        if (this._requestErrors[operation]) {
            delete this._requestErrors[operation];
            this._refreshRequestError();
        }
        return owner;
    }

    _requestIsCurrent(owner) {
        return owner && owner.uiEpoch === (this._uiSessionEpoch || 0)
            && this._requestOwners[owner.operation]?.requestId === owner.requestId;
    }

    _refreshRequestError() {
        this.requestError = Object.values(this._requestErrors).sort((a, b) => b.sequence - a.sequence)[0] || null;
        this._scheduleRecoveryRefresh();
    }

    handleRequestError(failure, metadata) {
        // A null/legacy broadcast is not evidence that another request succeeded.
        if (!failure || !metadata?.requestId) return;
        const operation = metadata.kind || failure.operation;
        const owner = this._requestOwners[operation];
        if (owner?.outcome === 'success' || owner?.outcome === 'cancelled') return;
        if (!this._requestIsCurrent(owner) || owner.requestId !== metadata.requestId
            || metadata.uiEpoch !== owner.uiEpoch) return;
        this._requestErrors[operation] = { ...failure, operation, requestId: owner.requestId, uiEpoch: owner.uiEpoch, sequence: owner.sequence };
        this._refreshRequestError();
    }

    _finishRequest(owner, result) {
        if (!this._requestIsCurrent(owner)) return;
        owner.outcome = result?.success === true ? 'success' : result?.cancelled || result?.failure?.category === 'cancelled' ? 'cancelled' : 'failed';
        if (owner.outcome === 'success') this._incompleteResponses.delete(owner.requestId);
        owner.metrics = result?.metrics;
        owner.model = result?.model || result?.failure?.model;
        if (result?.success === true || result?.cancelled || result?.failure?.category === 'cancelled') {
            if (this._detailMessage?.operation === owner.operation && this._detailMessage.uiEpoch === owner.uiEpoch) this._detailMessage = null;
            if ((this._requestErrors[owner.operation]?.sequence || 0) <= owner.sequence) delete this._requestErrors[owner.operation];
        } else {
            this._requestErrors[owner.operation] = {
                ...(result?.failure || {}), operation: owner.operation,
                message: result?.failure?.message || result?.error || 'Request failed. Retry or review settings.',
                requestId: owner.requestId, uiEpoch: owner.uiEpoch, sequence: owner.sequence,
            };
        }
        this._refreshRequestError();
    }

    draftChanged(owner) {
        return owner?.retry?.draft !== undefined && owner.retry.draft !== this.sessionDraft;
    }

    async retryRequest(withoutSearch = false, operation = this.requestError?.operation) {
        const failure = this._requestErrors[operation] || (this.requestError?.operation === operation && this.requestError);
        const owner = failure && this._requestOwners[failure.operation];
        if (!this._requestIsCurrent(owner) || failure.requestId !== owner.requestId || this.retryTime(operation) > Date.now() || !this.sessionActive) return;
        if (withoutSearch) {
            if (!failure.canDisableSearch || this._httpSearchRetry || this.draftChanged(owner)) return;
            this._httpSearchRetry = true;
            try {
                const result = await window.electronAPI.invoke('disable-http-search', { uiEpoch: owner.uiEpoch });
                if (!this._requestIsCurrent(owner) || !result.success) return;
                this.searchState = result.search;
            } catch {
                if (this._requestIsCurrent(owner)) this._finishRequest(owner, { success: false, error: 'Could not disable Search. Retry; your draft is retained.' });
                return;
            } finally { this._httpSearchRetry = false; }
        }
        this.navigate('assistant');
        await this.updateComplete;
        if (!this._requestIsCurrent(owner)) return;
        const view = this.shadowRoot.querySelector('assistant-view');
        if (owner.retry?.speech) {
            if (this.pendingSpeech?.requestId === owner.retry.speech) view?.shadowRoot?.querySelector('#held-speech')?.focus();
            return;
        }
        if (owner.operation === 'screen' && this.captureBlocked) return;
        if (owner.operation === 'screen' && this.needsNewArea(owner)) return view?.attachArea();
        if (owner.operation === 'screen') return view?.handleScreenAnswer(owner.retry);
        if (this.draftChanged(owner)) {
            view?.shadowRoot?.querySelector('#textInput')?.focus();
            return;
        }
        return view?.handleSendText({ retryText: owner.retry.text, ...owner.retry });
    }

    _checkStart(epoch) {
        if (epoch !== this._uiSessionEpoch || this._startController?.signal.aborted) {
            throw Object.assign(new Error('Session start cancelled'), { name: 'AbortError' });
        }
    }

    async _awaitStart(work, epoch) {
        const signal = this._startController?.signal;
        let onAbort;
        const cancelled = new Promise((_, reject) => {
            onAbort = () => reject(Object.assign(new Error('Session start cancelled'), { name: 'AbortError' }));
            if (signal?.aborted) onAbort();
            else signal?.addEventListener('abort', onAbort, { once: true });
        });
        try {
            const result = await Promise.race([work, cancelled]);
            this._checkStart(epoch);
            return result;
        } finally { signal?.removeEventListener('abort', onAbort); }
    }

    get isPreviousAnswer() {
        // A later successful card is independent of an earlier failure in the other lane.
        return this.currentResponseIndex >= 0 && Object.values(this._requestOwners).some(owner =>
            owner.outcome !== 'success' && this.currentResponseIndex < owner.priorCount);
    }

    get currentResponseIncomplete() {
        return this._incompleteResponses.has(this._responseIds[this.currentResponseIndex]);
    }

    setScreenFollowUp(ticket, metadata) {
        if (metadata?.uiEpoch !== this._uiSessionEpoch) return;
        clearTimeout(this._screenFollowUpTimer);
        this.screenFollowUp = null;
        if (!ticket?.id || ticket.expiresAt <= Date.now()) return;
        this.screenFollowUp = ticket;
        this._screenFollowUpTimer = setTimeout(() => {
            if (this.screenFollowUp === ticket) this.screenFollowUp = null;
        }, ticket.expiresAt - Date.now());
    }

    async dismissScreenFollowUp() {
        const ticket = this.screenFollowUp;
        if (!ticket) return;
        const uiEpoch = this._uiSessionEpoch;
        try {
            const result = await window.electronAPI.invoke('clear-screen-follow-up', { requestId: ticket.id, uiEpoch });
            if (!result?.success) throw new Error();
            if (this.screenFollowUp === ticket) this.setScreenFollowUp(null, { uiEpoch });
        } catch {
            if (this.screenFollowUp === ticket) this.setStatus('Could not clear the screen answer. Try again or end the session.');
        }
    }

    holdSpeech(data, metadata) {
        if ((!this.sessionActive && this.lifecycleState !== 'preparing-capture') || this.providerMode !== 'freeai' || !this._freeaiReviewSpeech
            || metadata?.uiEpoch !== this._uiSessionEpoch || typeof data?.text !== 'string' || !data.text.trim()) return;
        // Hold one editable utterance without replacing an edit or queuing private speech.
        if (this.pendingSpeech || !metadata.requestId) return;
        this.pendingSpeech = { text: data.text.slice(0, 32000), requestId: metadata.requestId, uiEpoch: metadata.uiEpoch };
    }

    async dismissSpeech(held) {
        if (!held || this.pendingSpeech !== held) return;
        this.pendingSpeech = null;
        const owner = this._requestOwners.text;
        if (held.requestId && owner?.retry?.speech === held.requestId) {
            delete this._requestOwners.text;
            delete this._requestErrors.text;
            if (this._detailMessage?.operation === 'text') this._detailMessage = null;
            this._refreshRequestError();
        }
        const { requestId, uiEpoch } = held;
        try {
            const result = await window.electronAPI.invoke('clear-speech-review', { requestId, uiEpoch });
            if (!result?.success) throw new Error();
        } catch {
            if (uiEpoch === this._uiSessionEpoch && this.sessionActive) this.setStatus('Speech review could not resume. Restart the session.');
        }
    }

    recordTurnStage(metadata, stage) {
        const id = metadata?.requestId;
        if (!id || metadata.uiEpoch !== this._uiSessionEpoch) return;
        const owner = Object.values(this._requestOwners).find(item => item.requestId === id)
            || (this._voiceTiming?.requestId === id ? this._voiceTiming : null);
        if (!owner || owner[stage] !== undefined) return;
        const elapsed = Date.now() - owner.submittedAt;
        if (elapsed < 0 || elapsed > 600000) return;
        owner[stage] = Math.round(elapsed);
        this.requestUpdate();
    }

    addNewResponse(response, metadata) {
        if (metadata?.kind === 'voice' && metadata.uiEpoch === this._uiSessionEpoch
            && metadata.requestId && Number.isFinite(metadata.speechEndAt)) {
            this._voiceTiming = { submittedAt: metadata.speechEndAt, requestId: metadata.requestId, stages: metadata.stages };
        }
        return addResponseState(this, response, metadata);
    }

    updateCurrentResponse(response, metadata) {
        return updateResponseState(this, response, metadata);
    }

    // ── Navigation ──

    navigate(view) {
        this.currentView = view;
        this.requestUpdate();
        // Home, Settings and the other normal pages share .content-inner as
        // their only vertical scroller. Always enter a page at its real top.
        this.updateComplete.then(() => this._resetContentScroll());
    }

    _resetContentScroll() {
        const content = this.shadowRoot?.querySelector('.content-inner');
        if (!content || this._isLiveMode()) return;
        content.scrollTop = 0;
        content.scrollLeft = 0;
    }

    async handleClose() {
        if (this.sessionActive) return this.confirmEndSession();
        if (this.isInitializing || this.currentView === 'assistant') return this.endSession();
        if (this._unsavedSession && !(await this.retrySave()).success) return;
        try { await contextHalo.storage.flushPendingSessions?.(); }
        catch {
            this._unsavedSession = true;
            this.startError = 'Unsaved session history is retained in memory. Retry saving before closing.';
            return;
        }
        await window.electronAPI.invoke('quit-application');
    }

    confirmEndSession() {
        if (!this.sessionActive || this.lifecycleState === 'stopping') return;
        const dialog = this.shadowRoot.querySelector('.end-confirmation');
        if (dialog && !dialog.open) dialog.showModal();
    }

    async _finishConfirmedSession() {
        await this.endSession();
        await this.updateComplete;
        const home = this.shadowRoot.querySelector('main-view');
        await home?.updateComplete;
        home?.shadowRoot.querySelector('.page-title')?.focus();
    }

    endSession() {
        if (this._stopPromise) return this._stopPromise;
        this.shadowRoot?.querySelector('.end-confirmation')?.close();
        this.closeSessionDetails();
        this.shadowRoot?.querySelector('.phase4-overlay')?.close();
        this.workspaceTab = null;
        this._detailMessage = null;
        this._uiSessionEpoch += 1;
        clearTimeout(this._screenFollowUpTimer);
        this.screenFollowUp = null;
        this.pendingSpeech = null;
        this.capturePaused = false;
        this.voiceError = null;
        this._requestOwners = {};
        this._voiceTiming = null;
        this._requestErrors = {};
        this.requestError = null;
        this._startController?.abort();
        this._setLifecycle('stopping', 'Stopping capture and closing the provider...');
        contextHalo.stopCapture();
        const operation = (async () => {
            const results = await Promise.allSettled([
                Promise.resolve().then(() => flushSessionContext({ finalize: true })),
                window.electronAPI.invoke('cancel-local-initialization'),
                window.electronAPI.invoke('close-session'),
            ]);
            const failedSave = results[0].status === 'rejected';
            const failedClose = results[2].status === 'rejected' || results[2].value?.success === false;
            this._unsavedSession = failedSave;
            this._needsRestart = failedClose;
            this._sessionStarted = false;
            this._screenOnly = false;
            this.providerState = 'disconnected';
            this._stopTimer();
            clearTimeout(this._recoveryTimer);
            this.startTime = null;
            this.currentView = 'main';
            this.startError = failedSave ? 'Unsaved session history is retained in memory. Retry saving before closing or starting another session.' : failedClose ? 'Capture stopped, but provider cleanup failed. Restart ContextHalo before another session.' : '';
            this.requestError = null;
            this._setLifecycle(failedClose ? 'failed' : 'idle', this.startError || 'Session ended');
            return { success: !failedSave && !failedClose };
        })().finally(() => { if (this._stopPromise === operation) this._stopPromise = null; });
        this._stopPromise = operation;
        return operation;
    }

    async retrySave() {
        try {
            await flushSessionContext({ finalize: true });
            this._unsavedSession = false;
            this.startError = this._needsRestart ? 'Provider cleanup failed. Restart ContextHalo before another session.' : '';
            this.requestUpdate();
            return { success: true };
        } catch {
            this._unsavedSession = true;
            this.startError = 'Unsaved session history is still retained in memory. Check storage permissions and retry saving.';
            this.requestUpdate();
            return { success: false };
        }
    }

    async _handleMinimize() {
        await window.electronAPI.invoke('window-minimize');
    }

    async _handleMaximize() {
        await window.electronAPI.invoke('window-toggle-maximize');
    }

    async handleHideToggle() {
        await window.electronAPI.invoke('toggle-window-visibility');
    }

    // ── Session start ──

    handleStart(options = {}) {
        if (this._needsRestart) return Promise.resolve({ success: false, error: 'Restart ContextHalo to finish provider cleanup.' });
        if (this._stopPromise) return this._stopPromise.then(() => this.handleStart(options));
        if (this._startPromise && this._startEpoch === this._uiSessionEpoch) return this._startPromise;
        if (this.sessionActive) { this.navigate('assistant'); return Promise.resolve({ success: true }); }
        if (this.providerError?.retryAt > Date.now()) return Promise.resolve({ success: false, error: this.providerError.message });
        const epoch = ++this._uiSessionEpoch;
        this._requestOwners = {};
        this._voiceTiming = null;
        this._requestErrors = {};
        this.requestError = null;
        this._transcribing = false;
        this._screenOnly = options.screenOnly === true;
        this._startEpoch = epoch;
        this._startController = new AbortController();
        const operation = this._prepareSession(epoch, options).finally(() => {
            if (this._startPromise === operation) this._startPromise = null;
        });
        this._startPromise = operation;
        return operation;
    }

    async _prepareSession(epoch, { fromShortcut, ...options }) {
        this.startError = '';
        this.voiceError = null;
        this.providerError = null;
        this.providerState = 'disconnected';
        this._localRuntime = null;
        this._setLifecycle('preparing', 'Loading saved session settings...');
        try {
            if (this._unsavedSession) {
                await this._awaitStart(flushSessionContext({ finalize: true }), epoch);
                this._unsavedSession = false;
            }
            await this._awaitStart(Promise.resolve(saveSessionPack()), epoch);
            const prefs = await this._awaitStart(contextHalo.storage.getPreferences(), epoch);
            this._groqQuota = null;
            this._guardLimits = [];
            this._usageGuard = prefs.usageGuard === true;
            this.providerMode = prefs.providerMode || 'groq';
            if (!Object.hasOwn(PROVIDER_NAMES, this.providerMode)) throw new Error('Choose Gemini, Groq, FreeAI, Mistral or Local AI in provider settings.');
            this._parakeet = prefs.whisperModel === 'parakeet-v3';
            this._freeaiSpeech = this.providerMode === 'freeai' && !this._screenOnly && prefs.audioMode !== 'off' ? prefs.freeaiSpeech || 'local' : null;
            this._freeaiReviewSpeech = prefs.freeaiReviewSpeech === true;
            this._freeaiRoute = prefs.freeaiRoute || 'coding';
            this.pendingSpeech = null;
            this._freeaiShareContext = prefs.freeaiShareContext === true;
            if (this.providerMode !== 'local') {
                const credentials = await this._awaitStart(contextHalo.storage.getCredentialStatus(), epoch);
                const provider = this.providerMode === 'byok' ? 'gemini' : this.providerMode;
                const hasKey = credentials?.[provider] === true;
                if (this._usesGroqSpeech() && !credentials?.groq) throw new Error('Save a Groq API key for speech or select on-device speech.');
                if (!hasKey) throw new Error(`No ${{ gemini: 'Gemini', groq: 'Groq', mistral: 'Mistral', freeai: 'FreeAI' }[provider]} API key configured. Open provider settings.`);
            }
            this.providerState = 'connecting';
            this._setLifecycle('connecting', this.providerMode === 'local' ? 'Preparing local AI and speech models...'
                : this.providerMode === 'byok' && !this._screenOnly && prefs.audioMode !== 'off' ? 'Connecting to Gemini Live...'
                    : `Preparing the ${PROVIDER_NAMES[this.providerMode]} session...`);
            const requestOptions = { ...options, uiEpoch: epoch };
            const profile = this._screenOnly ? 'assistant' : this.selectedProfile;
            const success = await this._awaitStart(this.providerMode === 'local'
                ? contextHalo.initializeLocal(profile, this.selectedLanguage, requestOptions)
                : contextHalo.initializeGemini(profile, this.selectedLanguage, requestOptions), epoch);
            if (!success) throw new Error(this.providerError?.message || this.statusText || 'The provider could not connect.');
            this.providerState = 'ready';
            await this._awaitStart(persistPackToCurrentSession(), epoch);
            await this._awaitStart(resolveSessionId(), epoch);
            this._setLifecycle('preparing-capture', 'Preparing the selected capture source...');
            const captured = await this._awaitStart(this._startSelectedCapture(epoch), epoch);
            if (!captured) throw new Error(contextHalo.getCaptureState?.().warning || this.statusText || 'Capture could not start.');
            this.captureState = contextHalo.getCaptureState?.() || { state: 'ready', audioReady: true, screen: true };
            this._setLifecycle('capture-ready', this._captureStatus());
            this.responses = [];
            this._responseIds = [];
            this._responseGrounding = []; this._responseSources = []; this._responseRoutes = [];
            this.requestError = null;
            this._responseRequestIndex.clear();
            this._incompleteResponses.clear();
            this.currentResponseIndex = -1;
            this.startTime = Date.now();
            this._sessionStarted = true;
            this.currentView = 'assistant';
            this._setLifecycle('active', this._readyStatus());
            this._startTimer();
            if (!fromShortcut) {
                void this.updateComplete.then(async () => {
                    const view = this.shadowRoot.querySelector('assistant-view');
                    await view?.updateComplete;
                    if (view?.isConnected && document.hasFocus?.() && !this.shadowRoot.querySelector('dialog[open]')) {
                        view.shadowRoot.querySelector('#textInput')?.focus({ preventScroll: true });
                    }
                });
            }
            return { success: true };
        } catch (error) {
            if (epoch !== this._uiSessionEpoch) return { success: false, cancelled: true };
            contextHalo.stopCapture();
            await window.electronAPI.invoke('close-session').catch(() => {});
            if (epoch !== this._uiSessionEpoch) return { success: false, cancelled: true };
            this._sessionStarted = false;
            this.providerState = 'failed';
            this.startError = error?.message || 'The session could not start.';
            this._setLifecycle('failed', this.startError);
            return { success: false, error: this.startError };
        }
    }

    async _startSelectedCapture(epoch) {
        while (epoch === this._uiSessionEpoch) {
            const source = this._captureSourceRevision;
            try {
                const captured = await contextHalo.startCapture(this.selectedScreenshotInterval, this.selectedImageQuality, { screenOnly: this._screenOnly });
                if (source === this._captureSourceRevision) return captured;
            } catch (error) {
                if (source === this._captureSourceRevision) throw error;
            }
        }
        return false;
    }

    toggleCapturePause() {
        if (!this.sessionActive || this.isInitializing) return;
        this.capturePaused = !this.capturePaused;
        if (!this.capturePaused) return this.restartCapture();
        contextHalo.stopCapture();
        this._setLifecycle('capture-stopped', 'Capture paused. Typed messages remain available.');
    }

    restartCapture() {
        if (this.capturePaused || !this.sessionActive || this.isInitializing) return Promise.resolve();
        if (this._captureRestartPromise) return this._captureRestartPromise;
        const epoch = this._uiSessionEpoch;
        const operation = (async () => {
            this._setLifecycle('preparing-capture', 'Restarting capture...');
            contextHalo.stopCapture();
            try { await this._startSelectedCapture(epoch); }
            catch { /* The capture owner publishes its recoverable failure state. */ }
            if (epoch !== this._uiSessionEpoch) return;
            this.captureState = contextHalo.getCaptureState();
            this._setLifecycle(this.captureState.state === 'ready' ? 'active' : 'capture-stopped', this.captureState.warning || this._readyStatus());
        })().finally(() => { if (this._captureRestartPromise === operation) this._captureRestartPromise = null; });
        this._captureRestartPromise = operation;
        return operation;
    }

    retryProvider(withoutSearch = false) {
        if (this.providerError?.retryAt > Date.now()) return Promise.resolve({ success: false });
        if (!this.sessionActive) return this.handleStart({
            ...(this._screenOnly ? { screenOnly: true } : {}),
            ...(withoutSearch ? { searchEnabled: false } : {}),
        });
        if (this._retryPromise) return this._retryPromise;
        const epoch = this._uiSessionEpoch;
        this.providerState = 'reconnecting';
        this._setLifecycle('reconnecting', 'Reconnecting the provider. Your draft and session history are retained.');
        const operation = window.electronAPI.invoke('retry-session-connection', { withoutSearch }).then(result => {
            if (epoch === this._uiSessionEpoch) this.setProviderState({ state: result.success ? 'ready' : 'failed', error: result.failure, search: result.search });
            return result;
        }).catch(error => {
            if (epoch === this._uiSessionEpoch) this.setProviderState({ state: 'failed', error: { message: error.message } });
            return { success: false, error: error.message };
        }).finally(() => { if (this._retryPromise === operation) this._retryPromise = null; });
        this._retryPromise = operation;
        return operation;
    }

    async handleCancelLocalDownload() {
        await this.endSession();
    }

    async handleAPIKeyHelp() {
        await window.electronAPI.invoke('open-external', 'https://ai.google.dev/gemini-api/docs/api-key');
    }

    async handleGroqAPIKeyHelp() {
        await window.electronAPI.invoke('open-external', 'https://console.groq.com/keys');
    }

    // ── Settings handlers ──

    async handleProfileChange(profile) {
        this.selectedProfile = profile;
        return await contextHalo.storage.updatePreference('selectedProfile', profile);
    }

    async handleLanguageChange(language) {
        this.selectedLanguage = language;
        return await contextHalo.storage.updatePreference('selectedLanguage', language);
    }

    async handleScreenshotIntervalChange(interval) {
        this.selectedScreenshotInterval = interval;
        return await contextHalo.storage.updatePreference('selectedScreenshotInterval', interval);
    }

    async handleImageQualityChange(quality) {
        this.selectedImageQuality = quality;
        return await contextHalo.storage.updatePreference('selectedImageQuality', quality);
    }

    async handleLayoutModeChange(layoutMode) {
        this.layoutMode = layoutMode;
        await contextHalo.storage.updateConfig('layout', layoutMode);
        this.requestUpdate();
    }

    async handleExternalLinkClick(url) {
        await window.electronAPI.invoke('open-external', url);
    }

    async handleSendText(message, review, { draft, answerId, quick } = {}) {
        if (review && (review !== this.pendingSpeech || !review.requestId || review.uiEpoch !== this._uiSessionEpoch)) {
            return { success: false, cancelled: true, error: 'Speech review expired.' };
        }
        // A failed speech submission must return to the current review. Never retain a replayable text snapshot.
        const owner = this._beginRequest('text', review ? { speech: review.requestId } : { text: message, draft, answerId, quick });
        // Keep the chosen answer in view until the follow-up actually produces a result.
        if (!answerId) this.currentResponseIndex = this.responses.length - 1;
        this.requestUpdate();
        let result;
        try {
            result = await window.contextHalo.sendTextMessage(message, {
                requestId: owner.requestId, uiEpoch: owner.uiEpoch, ...(review ? { speechReviewId: review.requestId } : {}),
                ...(answerId ? { answerId } : {}),
            });
        } catch { result = { success: false, error: 'The request could not be completed. Your draft is retained; retry.' }; }
        if (owner.uiEpoch !== (this._uiSessionEpoch || 0)) return { success: false, cancelled: true, error: 'Session ended' };
        this._finishRequest(owner, result);
        if (this._requestIsCurrent(owner)) this.setStatus(result?.success === true ? 'Response received' : result?.cancelled ? 'Message cancelled. Your draft is kept.' : 'Text request needs attention');
        return result;
    }

    async handleCancelText() {
        const owner = this._requestOwners.text;
        if (!this._requestIsCurrent(owner) || owner.outcome) return { success: false, error: 'No active message' };
        try {
            return await window.electronAPI.invoke('cancel-text-message', { requestId: owner.requestId, uiEpoch: owner.uiEpoch });
        } catch { return { success: false, error: 'Message cancellation failed. Try again.' }; }
    }

    get captureBlocked() {
        return Boolean(this.capturePaused || this.isInitializing || !this.captureState.screen);
    }

    captureIdentity() {
        return `${this._captureSourceRevision}:${contextHalo.captureIdentity?.() || ''}`;
    }

    needsNewArea(owner) {
        const retry = owner?.retry;
        return retry?.reviewed || (retry?.identity !== undefined && retry.identity !== this.captureIdentity());
    }

    async handleAnalyzeScreen(options = {}) {
        if (this.captureBlocked || !this.sessionActive) return { success: false, cancelled: true };
        const retry = options.preview ? { reviewed: true } : options.region ? { region: { ...options.region } } : {};
        retry.identity = this.captureIdentity();
        const owner = this._beginRequest('screen', retry);
        let result;
        try {
            result = await contextHalo.captureManualScreenshot(null, { ...options, request: { requestId: owner.requestId, uiEpoch: owner.uiEpoch } });
        } catch (error) {
            result = { success: false, cancelled: options.signal?.aborted || error?.name === 'AbortError', error: error?.message || 'Screen analysis failed. Retry or review capture settings.' };
        }
        if (owner.uiEpoch !== (this._uiSessionEpoch || 0)) return { success: false, cancelled: true, error: 'Session ended' };
        this._finishRequest(owner, result);
        return result;
    }

    handleResponseIndexChanged(e) {
        this.currentResponseIndex = e.detail.index;
        this.shouldAnimateResponse = false;
        this.requestUpdate();
    }

    handleOnboardingComplete() {
        this.currentView = 'main';
    }

    updated(changedProperties) {
        super.updated(changedProperties);

        if (changedProperties.has('currentView')) {
            this._resetContentScroll();
            // Windows CI exposed an upgraded, connected Settings element whose Lit
            // connection gate had not run after dynamic navigation. Normal custom-element
            // lifecycle is left alone; only recover a connected child with no render root.
            if (this.currentView === 'customize') {
                const settingsView = this.shadowRoot?.querySelector('customize-view');
                if (settingsView?.isConnected && !settingsView.renderRoot && typeof settingsView.connectedCallback === 'function') {
                    settingsView.connectedCallback();
                }
            }
            window.electronAPI.send('view-changed', this.currentView);
        }
    }

    // ── Helpers ──

    _isLiveMode() {
        return this.currentView === 'assistant';
    }

    // ── Render ──

    renderCurrentView() {
        switch (this.currentView) {
            case 'onboarding':
                return html`
                    <onboarding-view .onClose=${() => this.handleClose()} .onComplete=${() => this.handleOnboardingComplete()}></onboarding-view>
                `;

            case 'main':
                return html`
                    <main-view
                        .screenOnly=${this._screenOnly}
                        .sessionActive=${this.sessionActive}
                        .onOpenSettings=${() => this.navigate('customize')}
                        .unsavedSession=${this._unsavedSession}
                        .onRetrySave=${() => this.retrySave()}
                        .selectedProfile=${this.selectedProfile}
                        .onProfileChange=${p => this.handleProfileChange(p)}
                        .onStart=${options => this.handleStart(options)}
                        .selectedLanguage=${this.selectedLanguage}
                        .onExternalLink=${url => this.handleExternalLinkClick(url)}
                        .isInitializing=${this.isInitializing}
                        .onCancelStart=${() => this.endSession()}
                        .shortcut=${this.shortcut}
                        .onRetryWithoutSearch=${() => this.retryProvider(true)}
                        .providerError=${this.providerError}
                        .searchState=${this.searchState}
                        .lifecycleState=${this.lifecycleState}
                        .retryBlocked=${this.providerError?.retryAt > Date.now()}
                        .statusText=${this.statusText}
                        .startError=${this.startError}
                        .whisperDownloading=${this._whisperDownloading}
                        .downloadProgress=${this._localAiDownloadProgress}
                        .onCancelDownload=${() => this.handleCancelLocalDownload()}
                    ></main-view>
                `;

            case 'ai-customize':
                return html`
                    <ai-customize-view
                        .draft=${this.instructionDraft}
                        @instruction-draft=${event => { this.instructionDraft = event.detail; }}
                        .selectedProfile=${this.selectedProfile}
                        .onOpenProfile=${() => this.navigate('main')}
                    ></ai-customize-view>
                `;

            case 'customize':
                return html`
                    <customize-view
                        .sessionActive=${this.sessionActive || this.isInitializing}
                        .selectedProfile=${this.selectedProfile}
                        .selectedLanguage=${this.selectedLanguage}
                        .selectedScreenshotInterval=${this.selectedScreenshotInterval}
                        .selectedImageQuality=${this.selectedImageQuality}
                        .layoutMode=${this.layoutMode}
                        .onProfileChange=${p => this.handleProfileChange(p)}
                        .onLanguageChange=${l => this.handleLanguageChange(l)}
                        .onScreenshotIntervalChange=${i => this.handleScreenshotIntervalChange(i)}
                        .onImageQualityChange=${q => this.handleImageQualityChange(q)}
                        .onLayoutModeChange=${lm => this.handleLayoutModeChange(lm)}
                        .onOpenProviderSettings=${() => this.navigate('main')}
                        .onOpenInstructions=${() => this.navigate('ai-customize')}
                        @shortcuts-changed=${event => this.refreshShortcuts(event.detail, event.currentTarget.shortcutConflicts)}
                    ></customize-view>
                `;

            case 'feedback':
                return html`<feedback-view></feedback-view>`;

            case 'help':
                return html`<help-view .onExternalLinkClick=${url => this.handleExternalLinkClick(url)}></help-view>`;

            case 'history':
                return html`<history-view .unsaved=${this._unsavedSession} .onRetrySave=${() => this.retrySave()}></history-view>`;

            case 'assistant':
                return html`
                    <assistant-view
                        .sources=${this._responseSources[this.currentResponseIndex]}
                        .grounding=${this._responseGrounding[this.currentResponseIndex]}
                        .retryBlocked=${this.retryTime('text') > Date.now()}
                        .screenBlocked=${this.retryTime('screen') > Date.now()}
                        .audioOff=${this._screenOnly || this.providerMode === 'mistral' || this.captureState.audioMode === 'off'}
                        .onAnswerRendered=${id => this.recordTurnStage({ requestId: id, uiEpoch: this._uiSessionEpoch }, 'rendered')}
                        .answerId=${this._responseIds[this.currentResponseIndex]}
                        .draftEdited=${this.draftChanged(this._requestOwners.text)}
                        .textFailure=${this._requestErrors.text}
                        .screenFailure=${this._requestErrors.screen}
                        .shortcut=${this.shortcut}
                        .captureBlocked=${this.captureBlocked}
                        .previousAnswer=${this.isPreviousAnswer}
                        .incomplete=${this.currentResponseIncomplete}
                        .receiving=${this.currentResponseIncomplete && Object.values(this._requestOwners).some(owner =>
                            owner.requestId === this._responseIds[this.currentResponseIndex] && !owner.outcome)}
                        .responses=${this.responses}
                        .currentResponseIndex=${this.currentResponseIndex}
                        .selectedProfile=${this._screenOnly ? 'assistant' : this.selectedProfile}
                        .onSendText=${(msg, review, intent) => this.handleSendText(msg, review, intent)}
                        .onCancelText=${() => this.handleCancelText()}
                        .providerMode=${this.providerMode}
                        .answerRoute=${this._responseRoutes?.[this.currentResponseIndex]}
                        .freeaiRoute=${this._freeaiRoute}
                        .screenFollowUp=${this.screenFollowUp}
                        .onDismissScreen=${() => this.dismissScreenFollowUp()}
                        .pendingSpeech=${this.pendingSpeech}
                        .onDismissSpeech=${held => this.dismissSpeech(held)}
                        .freeaiShareContext=${this._freeaiShareContext}
                        .onAnalyzeScreen=${options => this.handleAnalyzeScreen(options)}
                        .onEndSession=${() => this.confirmEndSession()}
                        .onHideWindow=${() => this.handleHideToggle()}
                        .onShowError=${(message, operation) => this.openSessionDetails(message, operation)}
                        .onOpenKnowledge=${() => openPanel(this, 'knowledge')}
                        .draft=${this.sessionDraft}
                        @draft-changed=${event => { this.sessionDraft = event.detail; }}
                        .shouldAnimateResponse=${this.shouldAnimateResponse}
                        @response-index-changed=${this.handleResponseIndexChanged}
                        @response-animation-complete=${() => {
                            this.shouldAnimateResponse = false;

                            this.requestUpdate();
                        }}
                    ></assistant-view>
                `;

            default:
                return html`<div>Unknown view: ${this.currentView}</div>`;
        }
    }

    renderSidebar() {
        const items = [
            {
                id: 'main',
                label: 'Home',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                        <path
                            d="m19 8.71l-5.333-4.148a2.666 2.666 0 0 0-3.274 0L5.059 8.71a2.67 2.67 0 0 0-1.029 2.105v7.2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.2c0-.823-.38-1.6-1.03-2.105"
                        />
                        <path d="M16 15c-2.21 1.333-5.792 1.333-8 0" />
                    </g>
                </svg>`,
            },
            {
                id: 'ai-customize',
                label: 'AI Customization',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <path
                        fill="none"
                        stroke="currentColor"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                        d="M13 3v7h6l-8 11v-7H5z"
                    />
                </svg>`,
            },
            {
                id: 'history',
                label: 'History',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                        <path
                            d="M10 20.777a9 9 0 0 1-2.48-.969M14 3.223a9.003 9.003 0 0 1 0 17.554m-9.421-3.684a9 9 0 0 1-1.227-2.592M3.124 10.5c.16-.95.468-1.85.9-2.675l.169-.305m2.714-2.941A9 9 0 0 1 10 3.223"
                        />
                        <path d="M12 8v4l3 3" />
                    </g>
                </svg>`,
            },
            {
                id: 'customize',
                label: 'Settings',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                        <path
                            d="M19.875 6.27A2.23 2.23 0 0 1 21 8.218v7.284c0 .809-.443 1.555-1.158 1.948l-6.75 4.27a2.27 2.27 0 0 1-2.184 0l-6.75-4.27A2.23 2.23 0 0 1 3 15.502V8.217c0-.809.443-1.554 1.158-1.947l6.75-3.98a2.33 2.33 0 0 1 2.25 0l6.75 3.98z"
                        />
                        <path d="M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0" />
                    </g>
                </svg>`,
            },
            {
                id: 'feedback',
                label: 'Feedback',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                        <path d="M18 4a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-5l-5 3v-3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM9.5 9h.01m4.99 0h.01" />
                        <path d="M9.5 13a3.5 3.5 0 0 0 5 0" />
                    </g>
                </svg>`,
            },
            {
                id: 'help',
                label: 'Help',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                        <path d="M12 3c7.2 0 9 1.8 9 9s-1.8 9-9 9s-9-1.8-9-9s1.8-9 9-9m0 13v.01" />
                        <path d="M12 13a2 2 0 0 0 .914-3.782a1.98 1.98 0 0 0-2.414.483" />
                    </g>
                </svg>`,
            },
        ];

        return html`
            <div class="sidebar ${this._isLiveMode() ? 'hidden' : ''}">
                <div class="sidebar-brand">
                    <h1>ContextHalo</h1>
                </div>
                <nav class="sidebar-nav" aria-label="Main navigation">
                    ${items.map(
                        item => html`
                            <button
                                class="nav-item ${this.currentView === item.id ? 'active' : ''}"
                                aria-current=${this.currentView === item.id ? 'page' : 'false'}
                                @click=${() => this.navigate(item.id)}
                                title=${item.label}
                            >
                                ${item.icon} ${item.label}
                            </button>
                        `
                    )}
                ${[['knowledge', 'Knowledge'], ['practice', 'Practice Lab'], ['review', 'Session Review']].map(([tab, label]) => html`
                    <button type="button" id=${`phase4-${tab}-nav`} class="nav-item" aria-haspopup="dialog" @click=${() => openPanel(this, tab)} title=${label}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="3" width="16" height="18" rx="2"></rect><path d="M8 8h8M8 12h8M8 16h5"></path></svg><span>${label}</span></button>`)}
                </nav>
                <div class="sidebar-footer">
                    ${
                        this._updateAvailable
                            ? html`
                                  <button class="update-btn" title=${`Open official release ${this._updateState?.latestTag || ''}`} @click=${() => this.handleExternalLinkClick(this._updateState?.releasePageUrl || 'https://github.com/AaryaMody1301/ContextHalo/releases/latest')}>
                                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
                                          <path
                                              fill="none"
                                              stroke="currentColor"
                                              stroke-linecap="round"
                                              stroke-linejoin="round"
                                              stroke-width="2"
                                              d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M7 11l5 5l5-5m-5-7v12"
                                          />
                                      </svg>
                                      Update available
                                  </button>
                              `
                            : html` <div class="version-text">v${this._localVersion}</div> `
                    }
                </div>
            </div>
        `;
    }

    renderLiveBar() {
        return html`
            <header class="live-bar">
                <div class="live-bar-left">
                    <button type="button" aria-haspopup="dialog" @click=${this.confirmEndSession} title="End session and stop capture">End</button>
                </div>
                <div class="live-bar-center">${PROFILE_LABELS[this._screenOnly ? 'assistant' : this.selectedProfile] || 'General assistant'}</div>
                <div class="live-bar-right">
                    <span class="live-bar-text elapsed">${this.getElapsedTime()}</span>
                    <button type="button" @click=${() => this.handleHideToggle()} title=${`Hide without ending capture. Restore with ${this.visibilityShortcut}, the ContextHalo notification-area icon or the taskbar. ${this.shortcutWarning}`}>Hide</button>
                </div>
            </header>
            <div class="session-state">
                <span class="status-detail" role="status" title=${this._readyStatus()}>${this.sessionStatusSummary()}</span>
                <span class="search-state" title="Search availability can differ between Live audio and text/screen requests. Open Session details for each path.">
                    ${this.searchState.liveEffective && !this.searchState.httpEffective ? 'Search: Live only' : this.searchState.httpEffective && !this.searchState.liveEffective ? 'Search: text/screen only' : this.searchState.status === 'pending' ? 'Search pending' : this.searchState.status === 'not-supported' ? 'Search unavailable' : this.searchState.liveEffective ? 'Search on' : this.searchState.requested ? 'Search off (session)' : 'Search off'}
                </span>
                <button type="button" aria-haspopup="dialog" @click=${() => this.openSessionDetails()}>${this.providerError || this.requestError || this.voiceError || this.captureState.stallWarning || this.captureState.warning || (!this.capturePaused && !this.captureState.screen) ? 'Resolve issue' : 'Session details'}</button>
            </div>
        `;
    }

    sessionStatusSummary() {
        if (this.lifecycleState === 'stopping') return 'Ending session...';
        if (this.providerState !== 'ready' || this.providerError) return this._providerStatus();
        if (this._isClickThrough) return 'Click-through on - use visibility shortcut or tray to recover';
        if (this.isInitializing || this.captureState.state !== 'ready' || !this.captureState.screen || this.captureState.stallWarning) return this._captureStatus();
        if (this.capturePaused) return this._captureStatus();
        if (this.pendingSpeech) return 'Review speech · transcription paused until you send or discard';
        if (this.providerMode === 'freeai' && this.requestRetryAt > Date.now()) {
            return `FreeAI paused until ${new Date(this.requestRetryAt).toLocaleTimeString()}`;
        }
        if (this.voiceError?.operation === 'text') return 'Voice answer needs attention';
        if (this.voiceError) return this.voiceError.retryAt > Date.now()
            ? `Voice transcription paused until ${new Date(this.voiceError.retryAt).toLocaleTimeString()}` : 'Voice transcription needs attention';
        const provider = this._providerStatus();
        const { microphone, system, audioReady, audioMode } = this.captureState;
        if (this.providerMode === 'mistral' || audioMode === 'off' || this._screenOnly) return `${provider} · audio off`;
        if (!audioReady) return `${provider} · audio stopped`;
        if (this._transcribing || this.statusText === 'Transcribing...') return `${provider} · transcribing`;
        // A requested mixed input can degrade to a single physical track.
        const sources = [(microphone ?? ['both', 'mic_only'].includes(audioMode)) ? 'mic' : '',
            (system ?? ['both', 'speaker_only'].includes(audioMode)) ? 'speakers' : ''].filter(Boolean);
        return `${provider} · listening to ${sources.join(' + ') || 'audio'}`;
    }

    async openSessionDetails(message, operation) {
        this._detailMessage = message ? { message:String(message).slice(0,4000), operation, uiEpoch:this._uiSessionEpoch } : null;
        this.requestUpdate();
        await this.updateComplete;
        const dialog = this.shadowRoot.querySelector('.session-details');
        if (dialog && !dialog.open) dialog.showModal();
        const recovery = dialog?.querySelector?.('[data-recovery]');
        if (operation && recovery?.dataset.recovery === operation) {
            recovery.focus({ preventScroll: true });
            recovery.scrollIntoView({ block: 'start' });
        } else {
            const body = dialog?.querySelector?.('.details-body');
            if (body) body.scrollTop = 0;
        }
        if (this._usageGuard && (this.providerMode === 'groq' || this._usesGroqSpeech())) {
            const epoch = this._uiSessionEpoch;
            const result = await window.electronAPI.invoke('usage:groq-limits').catch(() => null);
            if (epoch !== this._uiSessionEpoch) return;
            this._guardLimits = result?.success ? result.data : [];
            this.requestUpdate();
        }
    }

    closeSessionDetails() { this.shadowRoot.querySelector('.session-details')?.close(); }

    async openSessionSetting(section) {
        this.closeSessionDetails();
        this.navigate('main');
        await this.updateComplete;
        const home = this.shadowRoot.querySelector('main-view');
        await home?.updateComplete;
        if (home?.isConnected) home.focusSessionSetting(section);
    }

    renderEndConfirmation() {
        return html`<dialog class="end-confirmation" aria-labelledby="end-confirmation-title" aria-describedby="end-confirmation-description">
            <div class="details-header"><h2 id="end-confirmation-title">End session?</h2></div>
            <div class="details-body">
                <p id="end-confirmation-description">Capture will stop and ContextHalo will save the transcript to History.
                    ${this.sessionDraft.trim() ? 'Your unsent draft stays in this window for the next session.' : ''}
                    ${this.pendingSpeech ? 'Unapproved speech will be discarded.' : ''}</p>
                <div class="session-actions">
                    <form method="dialog"><button autofocus>Keep session running</button></form>
                    <button type="button" @click=${this._finishConfirmedSession}>End session</button>
                </div>
            </div>
        </dialog>`;
    }

    renderLocalRuntimeDetails() {
        const runtime = this._localRuntime;
        if (this.providerMode !== 'local' || !runtime) return '';
        return html`<p>${runtime.offline ? 'Offline session.' : 'Online setup enabled.'} ${runtime.runner === 'vulkan' ? 'Vulkan runner.' : 'CPU runner.'}
            ${runtime.runner === 'vulkan' ? (runtime.gpuLayers
                ? `${runtime.gpuLayers.offloaded} of ${runtime.gpuLayers.total} model layers offloaded to the GPU.`
                : 'GPU offload was unreported by the runner.') : ''}
            ${runtime.fallback === 'vulkan-start-failed' ? 'Vulkan startup failed. The selected model started on CPU.'
                : runtime.fallback === 'vulkan-unavailable' ? 'Vulkan was unavailable. The selected model started on CPU.' : ''}</p>`;
    }

    requestFailures() {
        const errors = Object.values(this._requestErrors);
        if (!errors.length && this.requestError) errors.push(this.requestError);
        const selected = this._detailMessage?.operation;
        return errors.sort((a, b) => Number(b.operation === selected) - Number(a.operation === selected));
    }

    renderRequestRecovery(failure) {
        const operation = failure.operation;
        const retryAt = this.retryTime(operation);
        const owner = this._requestOwners[operation];
        const edited = this.draftChanged(owner);
        const reselect = operation === 'screen' && this.needsNewArea(owner);
        const blocked = retryAt > Date.now() || (operation === 'screen' && this.captureBlocked);
        const label = reselect ? 'Select area again' : operation === 'screen' ? 'Retry analysis'
            : owner?.retry?.speech ? 'Review speech' : edited ? 'Return to draft' : owner?.retry?.quick ? 'Retry quick request' : 'Retry original';
        const retry = withoutSearch => { this.closeSessionDetails(); return this.retryRequest(withoutSearch, operation); };
        return html`<h3 tabindex="-1" data-recovery=${operation}>${failure.operation === 'screen' ? 'Screen analysis needs attention' : 'Text request needs attention'}</h3>
            <div class="session-actions" role="group" aria-label="Request recovery">
                <button @click=${() => retry(false)} ?disabled=${blocked}>${label}</button>
                ${failure.canDisableSearch && this.searchState.httpEffective && !edited && !reselect ? html`<button @click=${() => retry(true)} ?disabled=${blocked}>Retry request without Search</button>` : ''}
                <button @click=${() => this.openSessionSetting('provider')}>View provider settings</button>
                ${this.providerMode === 'mistral' ? html`<button @click=${() => this.handleExternalLinkClick('https://admin.mistral.ai/plateforme/limits')}>Open Mistral limits</button>` : ''}
            </div>
            ${retryAt > Date.now() ? html`<p>Retry available after ${new Date(retryAt).toLocaleTimeString()}.</p>` : ''}
            ${failure.model ? html`<p>Model: ${failure.model}</p>` : ''}
            <p class="request-error-message" role="alert">${failure.message}</p>
            <details class="error-details"><summary>Request diagnostics</summary><p>${failure.operation} · ${failure.category}${failure.httpStatus ? ` · HTTP ${failure.httpStatus}` : ''}</p>
                ${failure.streamError ? html`<p>The provider reported an error after opening the stream.</p>` : ''}
                ${failure.providerCode ? html`<p>Provider code: ${failure.providerCode}</p>` : ''}
                ${failure.providerReason ? html`<p>Provider reason: ${failure.providerReason}</p>` : ''}
                ${Number.isSafeInteger(failure.completedScreens) ? html`<p>Screen answers completed this session: ${failure.completedScreens}</p>` : ''}
                ${failure.providerType ? html`<p>Provider type: ${failure.providerType}</p>` : ''}
                ${failure.rateLimits?.requestsPerMinute != null ? html`<p>Effective request limit: ${failure.rateLimits.requestsPerMinute}/min</p>` : ''}
                ${failure.rateLimits?.remainingRequestsPerMinute != null ? html`<p>Remaining requests: ${failure.rateLimits.remainingRequestsPerMinute}/min</p>` : ''}
                ${failure.rateLimits?.tokensPerMinute != null ? html`<p>Effective token limit: ${failure.rateLimits.tokensPerMinute}/min</p>` : ''}
                ${this.providerMode === 'mistral' && failure.httpStatus === 429 && failure.retryAfterMs == null ? html`<p>Mistral did not supply a retry delay. The reset time is unknown.</p>` : ''}</details>
        `;
    }

    formatTokenUsage(usage) {
        if (!usage) return 'unavailable';
        const parts = [];
        const count = n => Number.isSafeInteger(n) && n >= 0;
        const format = n => n.toLocaleString('en-US');
        const { inputTokens, outputTokens, thinkingTokens, totalTokens } = usage;
        if (count(inputTokens)) parts.push(format(inputTokens) + ' input');
        // FreeAI counts reasoning in completion_tokens. Gemini reports it separately.
        const included = this.providerMode === 'freeai' && count(outputTokens) && count(thinkingTokens);
        if (count(outputTokens)) {
            const detail = included ? ' (including ' + format(thinkingTokens) + ' reasoning)' : '';
            parts.push(format(outputTokens) + ' output' + detail);
        }
        if (count(thinkingTokens) && !included) parts.push(format(thinkingTokens) + ' reasoning');
        if (count(totalTokens)) parts.push(format(totalTokens) + ' total');
        return parts.join(', ') || 'unavailable';
    }

    renderSessionDetails() {
        return html`<dialog class="session-details" aria-labelledby="session-details-title">
            <div class="details-header session-actions"><h2 id="session-details-title">Session details</h2>
                <button autofocus type="button" @click=${this.closeSessionDetails} aria-label="Close session details">Close</button>
                <button type="button" @click=${() => { this.closeSessionDetails(); this.handleHideToggle(); }}>Hide</button>
                <button type="button" aria-haspopup="dialog" @click=${this.confirmEndSession}>End session</button></div>
            <div class="details-body" tabindex="0" aria-label="Session details">
                ${this._responseRoutes?.[this.currentResponseIndex] ? html`<p>Current answer · ${this._responseRoutes[this.currentResponseIndex].requestedModel}
                    ${this._responseRoutes[this.currentResponseIndex].reportedModel ? ' · Reported ' + this._responseRoutes[this.currentResponseIndex].reportedModel : ''}</p>` : ''}
                <h3>Provider and capture</h3>
                <p role="status">${this._providerStatus()}</p>
                <p role="status">${this._captureStatus()}</p>
                ${(this.captureState.audioReady || this.captureState.stallWarning) && contextHalo.inputDiagnostics ? html`<p class="channel-status">
                    Microphone · ${contextHalo.inputDiagnostics().microphone} &nbsp; Speakers · ${contextHalo.inputDiagnostics().speakers}
                </p>` : ''}
                ${this._usageGuard && this.providerMode !== 'local' ? html`<p>Cloud usage limits enabled</p>` : ''}
                ${this._usageGuard && this._guardLimits?.length ? html`<details><summary>Groq limits on this PC</summary>
                    <p>Remaining at open. Counts reset on exit. Provider billing and quotas are separate.</p>
                    ${this._guardLimits.map(row => html`<p>${row.model} · ${row.remaining} of ${row.limit} ${row.label} remaining.
                        Next credit ${new Date(row.nextAt).toLocaleString()}.</p>`)}
                </details>` : ''}
                ${this.providerMode === 'groq' && this._groqQuota && (this._groqQuota.remainingRequests || this._groqQuota.remainingTokens) ? html`
                    <p>Groq last reported for ${this._groqQuota.model} · ${this._groqQuota.remainingRequests ?? 'Unknown'} requests and
                    ${this._groqQuota.remainingTokens ?? 'unknown'} tokens remaining.
                    ${this._groqQuota.resetTokens ? 'Token reset in ' + this._groqQuota.resetTokens + ' at time of response.' : ''}</p>` : ''}
                ${this.captureState.stallWarning ? html`<p>${this.captureState.stallWarning}</p>` : ''}
                ${this.captureState.warning ? html`<p>${this.captureState.warning}</p>` : ''}
                ${this.voiceError?.operation === 'text' ? html`<h3>Voice answer</h3>
                    <p role="status">${this.voiceError.message}</p>
                    ${!this.requestError && this.requestRetryAt > Date.now() ? html`<p>Retry available after ${new Date(this.requestRetryAt).toLocaleTimeString()}.</p>` : ''}
                    <p>FreeAI handles spoken questions, typed answers and screenshots. Check FreeAI before repeating your question.</p>`
                    : this.voiceError ? html`<h3>Voice transcription</h3>
                    <p role="status">${this.voiceError.message}</p>
                    <p>${this.voiceError.retryAt > Date.now() ? `Voice resumes after ${new Date(this.voiceError.retryAt).toLocaleTimeString()}. Repeat your question then.` : 'Repeat your question or review the speech provider settings.'} Typed questions and screenshots remain available.</p>` : ''}
                ${this.sessionActive ? html`<div class="session-actions" role="group" aria-label="Capture recovery">
                    <button type="button" ?disabled=${this.isInitializing} @click=${this.toggleCapturePause}>${this.capturePaused ? 'Resume capture' : 'Pause capture'}</button>
                    ${!this.capturePaused ? html`<button type="button" aria-disabled=${this.isInitializing ? 'true' : 'false'} @click=${this.restartCapture}>Restart capture</button>` : ''}
                    <button type="button" @click=${() => this.openSessionSetting('capture')}>Choose capture source</button>
                </div>` : ''}
                ${this._detailMessage?.uiEpoch === this._uiSessionEpoch && this._detailMessage.message !== this._requestErrors[this._detailMessage.operation]?.message ? html`<p>${this._detailMessage.message}</p>` : ''}
                ${this.requestFailures().map(failure => this.renderRequestRecovery(failure))}
                ${this.providerError ? html`<h3>Provider connection needs attention</h3><div class="session-actions" role="group" aria-label="Provider recovery">
                    <button @click=${() => this.retryProvider()} ?disabled=${this.providerError.retryAt > Date.now() || this.providerState === 'reconnecting'}>Retry connection</button>
                    ${this.searchState.requested && this.searchState.liveEffective && this.providerError.canDisableSearch ? html`<button @click=${() => this.retryProvider(true)} ?disabled=${this.providerError.retryAt > Date.now()}>Continue without Search</button>` : ''}
                    <button @click=${() => this.openSessionSetting('provider')}>View provider settings</button></div>
                    ${this.providerError.retryAt > Date.now() ? html`<p>Retry available after ${new Date(this.providerError.retryAt).toLocaleTimeString()}.</p>` : ''}
                    <p class="provider-error-message" role="alert">${this.providerError.message}</p>` : ''}
                ${this._voiceTiming ? html`<h3>Latest voice answer</h3>
                    <p>Estimated speech end to display · ${this._voiceTiming.rendered == null ? 'unavailable' : this._voiceTiming.rendered + ' ms'}
                    · Transcription ${this._voiceTiming.stages?.transcript == null || this._voiceTiming.stages?.transcribing == null ? 'unavailable' : (this._voiceTiming.stages.transcript - this._voiceTiming.stages.transcribing) + ' ms'}</p>` : ''}
                ${['text', 'screen'].map(operation => {
                    const owner = this._requestOwners[operation];
                    const metrics = owner?.metrics;
                    if (!metrics || owner.uiEpoch !== this._uiSessionEpoch) return '';
                    return html`<h3>${operation === 'text' ? 'Latest message' : 'Latest screen analysis'}</h3>
                        <p>${owner.model || 'Selected model'} · ${owner.outcome}. First text: ${metrics.firstTextMs === null ? 'unavailable' : `${(metrics.firstTextMs / 1000).toFixed(2)} s`}. Total: ${(metrics.totalMs / 1000).toFixed(2)} s (including queue and retries).</p>
                        <p>Queue ${metrics.stages?.queue ?? '—'} ms · Dispatch ${metrics.stages?.dispatch ?? '—'} ms after queuing</p>
                        <p>From submit · Display ${owner.rendered ?? '—'} ms · History saved ${owner.saved ?? '—'} ms</p>
                        ${metrics.contextTrimmed ? html`<p role="status">Some optional context did not fit this local model. Shorten the notes or clipboard and ask again.</p>` : ''}
                        <p>Provider-reported tokens: ${this.formatTokenUsage(metrics.usage)}. Token counts are not a billing estimate.</p>`;
                })}
                ${this.renderLocalRuntimeDetails()}
                ${this.searchState.liveReason ? html`<p>Live Search: ${this.searchState.liveReason}</p>` : ''}
                ${this.searchState.httpReason ? html`<p>Text/screen Search: ${this.searchState.httpReason}</p>` : ''}
                ${this.providerMode === 'byok'
                    ? html`<p>Search requested: ${this.searchState.requested ? 'yes' : 'no'}. Live audio Search: ${this.searchState.liveEffective ? 'enabled' : 'off'}. Text and screen Search: ${this.searchState.httpEffective ? 'enabled' : 'off'}. Google decides whether a request needs a search.</p>`
                    : html`<p>Google Search is unavailable for ${PROVIDER_NAMES[this.providerMode] || 'this provider'}.</p>`}
                <h3>Window visibility</h3>
                <p>Restore with ${this.visibilityShortcut} or the ContextHalo notification-area icon. If the icon is unavailable, Hide minimizes to the taskbar. Hiding and minimizing do not stop capture.</p>
                ${this.shortcutWarning ? html`<p>${this.shortcutWarning}</p>` : ''}
            </div>
        </dialog>`;
    }

    renderWorkspace() {
        const titles = { knowledge: 'Knowledge Library', practice: 'Practice Lab', review: 'Session Review' };
        return html`<dialog class="phase4-overlay" aria-label=${titles[this.workspaceTab] || 'Session tools'} @cancel=${event => { event.preventDefault(); closePanel(this); }}>
            <div class="phase4-header"><div class="phase4-title">${titles[this.workspaceTab] || 'Session tools'}</div>
                <button type="button" class="phase4-close" aria-label="Close session tools" @click=${() => closePanel(this)}>Close</button></div>
            <div class="phase4-tabs">${[['knowledge', 'Knowledge'], ['practice', 'Practice'], ['review', 'Review']].map(([tab, label]) => html`
                <button type="button" class=${`phase4-tab ${tab === this.workspaceTab ? 'active' : ''}`} aria-pressed=${tab === this.workspaceTab ? 'true' : 'false'} @click=${() => openPanel(this, tab)}>${label}</button>`)}</div>
            <div class="phase4-body"></div>
        </dialog>`;
    }

    render() {
        if (!this._storageLoaded) {
            return html`
                <div class="startup-shell">
                    <div class="startup-card"><span class="startup-spinner"></span><span>Loading ContextHalo settings…</span></div>
                </div>
            `;
        }

        // Onboarding is fullscreen, no sidebar
        if (this.currentView === 'onboarding') {
            return html`<window-resize-handles></window-resize-handles><div class="fullscreen">${this.renderCurrentView()}</div>`;
        }

        const isLive = this._isLiveMode();

        return html`
            <window-resize-handles></window-resize-handles>
            <div class="app-shell ${isLive ? 'live-hud' : ''} ${this.layoutMode === 'compact' ? 'compact' : ''}">
                <div class="top-drag-bar ${isLive ? 'hidden' : ''}">
                    <div class="traffic-lights">
                        <button class="traffic-light close" @click=${() => this.handleClose()} title="Close"></button>
                        <button class="traffic-light minimize" @click=${() => this._handleMinimize()} title="Minimize"></button>
                        <button class="traffic-light maximize" @click=${() => this._handleMaximize()} title="Fit workspace or restore"></button>
                    </div>
                    <div class="drag-region"></div>
                </div>
                ${this.renderSidebar()}
                <div class="content">
                    ${isLive ? this.renderLiveBar() : this.sessionActive ? html`<div class="session-actions"><button @click=${() => this.navigate('assistant')}>Return to active session</button><button type="button" aria-haspopup="dialog" @click=${this.confirmEndSession}>End session</button></div>` : ''}
                    <div class="content-inner ${isLive ? 'live' : ''}">${this.renderCurrentView()}</div>
                </div>
            </div>
                ${this.renderWorkspace()}
                ${this.renderSessionDetails()}
                ${this.renderEndConfirmation()}
        `;
    }
}

customElements.define('context-halo-app', ContextHaloApp);
