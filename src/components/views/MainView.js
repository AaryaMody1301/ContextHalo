import { PROFILE_LABELS } from '../../utils/workspaceProfilesRenderer.js';
import { displayModelId } from '../app/responseStateRenderer.js';
import { RESPONSE_MODES, getRealtimeState, setResponseMode } from '../../utils/realtimeContextRenderer.js';
import { loadContextState, getContextState, selectionKey, refreshCaptureSources, setCaptureSource, setPackField, captureClipboardText, clearClipboardContext, setCloudContextSharing } from '../../utils/contextCaptureRenderer.js';
import { GEMINI_DEFAULTS, GROQ_DEFAULTS, renderModelPicker } from '../../utils/dynamicModelRegistryRenderer.js';
import { html, css, LitElement } from '../../assets/lit-core-3.3.3.min.js';
import PARAKEET from '../../utils/parakeetModel.json' with { type: 'json' };
import MISTRAL_MODELS from '../../utils/mistralModels.json' with { type: 'json' };

const LOCAL_LLM_PRESETS = [
    { value: 'unsloth/Qwen3.5-0.8B-GGUF:Q4_K_M', label: 'Qwen 3.5 0.8B Q4 — 0.74 GB · Fastest' },
    { value: 'unsloth/Qwen3.5-0.8B-GGUF:Q8_0', label: 'Qwen 3.5 0.8B Q8 — 1.02 GB' },
    { value: 'unsloth/Qwen3.5-2B-GGUF:Q4_K_M', label: 'Qwen 3.5 2B Q4 — 1.95 GB · Recommended' },
    { value: 'unsloth/Qwen3.5-2B-GGUF:Q8_0', label: 'Qwen 3.5 2B Q8 — 2.68 GB' },
    { value: 'unsloth/Qwen3.5-4B-GGUF:Q4_K_M', label: 'Qwen 3.5 4B Q4 — 3.42 GB · Higher quality, slower' },
    { value: 'unsloth/Qwen3.5-4B-GGUF:Q8_0', label: 'Qwen 3.5 4B Q8 — 5.16 GB' },
    { value: 'unsloth/Qwen3.5-9B-GGUF:Q4_K_M', label: 'Qwen 3.5 9B Q4 — 6.60 GB' },
    { value: 'unsloth/Qwen3.5-9B-GGUF:Q8_0', label: 'Qwen 3.5 9B Q8 — 10.45 GB' },
    { value: 'unsloth/Qwen3.5-27B-GGUF:Q4_K_M', label: 'Qwen 3.5 27B Q4 — 17.67 GB' },
    { value: 'unsloth/Qwen3.5-35B-A3B-GGUF:Q4_K_M', label: 'Qwen 3.5 35B-A3B Q4 — 22.92 GB · Largest' },
];

export class MainView extends LitElement {
    static styles = css`
        .preparation { margin: 16px 0; border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
        .preparation summary { cursor: pointer; font-weight: 600; }
        .preparation label { display: block; margin: 12px 0 4px; color: var(--text-secondary); }
        .preparation textarea, .preparation select, .preparation input { width: 100%; font: inherit; }
        .preparation input[type=checkbox] { width: auto; }
        .cloud-context, .usage-guard { margin-top: 12px; padding: 8px 12px; border: 1px solid var(--border); }
        .usage-guard { background: var(--bg-app); border-radius: var(--radius-md); }
        .preparation textarea { min-height: 72px; padding: 8px; resize: vertical; background: var(--bg-elevated); color: var(--text-primary); border: 1px solid var(--border); border-radius: 6px; }
        .preparation-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
        .preparation button { background: var(--bg-elevated); color: var(--text-primary); border: 1px solid var(--border); padding: 7px 10px; border-radius: 6px; cursor: pointer; }
        .preparation :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

        * {
            font-family: var(--font);
            cursor: default;
            user-select: none;
            box-sizing: border-box;
        }

        :host {
            display: block;
            width: 100%;
            min-height: 100%;
            height: auto;
            overflow: visible;
            box-sizing: border-box;
            padding: 58px clamp(24px, 6vw, 72px) 44px;
        }

        .form-wrapper {
            width: min(760px, 100%);
            margin: 0 auto;
            display: flex;
            flex-direction: column;
            gap: var(--space-md);
        }

        .page-title {
            font-size: var(--font-size-xl);
            font-weight: var(--font-weight-semibold);
            color: var(--text-primary);
            margin-bottom: var(--space-xs);
        }

        .page-title .mode-suffix {
            opacity: 0.5;
        }

        .page-subtitle {
            font-size: var(--font-size-sm);
            color: var(--text-muted);
            margin-bottom: var(--space-md);
        }

        /* ── Cloud promo card ── */

        /* ── Form controls ── */

        fieldset.form-group { min-width:0; padding:0; margin:0; border:0; }
        .form-group {
            display: flex;
            flex-direction: column;
            gap: var(--space-xs);
        }

        .config-section {
            border: 1px solid var(--border);
            border-radius: var(--radius-md);
            background: var(--bg-surface);
            overflow: hidden;
        }

        .config-summary {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: var(--space-md);
            padding: 12px 14px;
            cursor: pointer;
            list-style: none;
        }

        .config-summary::-webkit-details-marker {
            display: none;
        }

        .config-summary-text {
            display: flex;
            flex-direction: column;
            gap: 2px;
        }

        .config-summary-title {
            font-size: var(--font-size-sm);
            font-weight: var(--font-weight-medium);
            color: var(--text-primary);
        }

        .config-summary-description {
            font-size: var(--font-size-xs);
            color: var(--text-muted);
        }

        .config-chevron {
            width: 16px;
            height: 16px;
            color: var(--text-muted);
            transition: transform var(--transition);
        }

        .config-section[open] .config-chevron {
            transform: rotate(180deg);
        }

        .config-content {
            display: flex;
            flex-direction: column;
            gap: var(--space-md);
            padding: 14px;
            border-top: 1px solid var(--border);
        }

        .config-note {
            padding: 10px 12px;
            border: 1px solid rgba(212, 160, 23, 0.28);
            border-radius: var(--radius-sm);
            background: rgba(212, 160, 23, 0.08);
            color: var(--text-secondary);
            font-size: var(--font-size-xs);
            line-height: var(--line-height);
        }

        .config-checkbox {
            display: flex;
            align-items: flex-start;
            gap: var(--space-sm);
            cursor: pointer;
        }

        .config-checkbox input {
            width: 16px;
            height: 16px;
            margin-top: 2px;
            padding: 0;
            accent-color: var(--accent);
            cursor: pointer;
        }

        .config-checkbox-text {
            display: flex;
            flex-direction: column;
            gap: 2px;
        }

        input[type=checkbox] { width: auto; flex: none; margin: 0 6px 0 0; vertical-align: middle; }
        label[for=local-offline], .usage-guard label { display: flex; align-items: center; gap: 4px; }

        .form-label {
            font-size: var(--font-size-xs);
            font-weight: var(--font-weight-medium);
            color: var(--text-secondary);
            text-transform: uppercase;
            letter-spacing: 0.5px;
        }

        input,
        select,
        textarea {
            background: var(--bg-elevated);
            color: var(--text-primary);
            border: 1px solid var(--border);
            padding: 10px 12px;
            width: 100%;
            border-radius: var(--radius-sm);
            font-size: var(--font-size-sm);
            font-family: var(--font);
            transition:
                border-color var(--transition),
                box-shadow var(--transition);
        }

        input:hover:not(:focus),
        select:hover:not(:focus),
        textarea:hover:not(:focus) {
            border-color: var(--text-muted);
        }

        input:focus,
        select:focus,
        textarea:focus {
            outline: none;
            border-color: var(--accent);
            box-shadow: 0 0 0 1px var(--accent);
        }

        input::placeholder,
        textarea::placeholder {
            color: var(--text-muted);
        }

        input.error {
            border-color: var(--danger, #ef4444);
        }

        select {
            cursor: pointer;
            appearance: auto;
            color-scheme: var(--control-color-scheme, dark);
            background-position: right 8px center;
            background-repeat: no-repeat;
            background-size: 14px;
            padding-right: 28px;
        }

        select option,
        select optgroup {
            background: var(--bg-elevated);
            color: var(--text-primary);
        }

        textarea {
            resize: vertical;
            min-height: 80px;
            line-height: var(--line-height);
        }

        .form-hint {
            font-size: var(--font-size-xs);
            color: var(--text-muted);
        }

        .form-hint a,
        .form-hint span.link {
            color: var(--accent);
            text-decoration: none;
            cursor: pointer;
        }

        .form-hint span.link:hover {
            text-decoration: underline;
        }

        .whisper-label-row {
            display: flex;
            align-items: center;
            gap: 6px;
        }

        .whisper-spinner {
            width: 12px;
            height: 12px;
            border: 2px solid var(--border);
            border-top-color: var(--accent);
            border-radius: 50%;
            animation: whisper-spin 0.8s linear infinite;
        }

        @keyframes whisper-spin {
            to {
                transform: rotate(360deg);
            }
        }

        .session-status {
            display: flex;
            align-items: flex-start;
            gap: 8px;
            padding: 10px 12px;
            border: 1px solid var(--border);
            border-radius: var(--radius-sm);
            background: var(--bg-elevated);
            color: var(--text-secondary);
            font-size: var(--font-size-xs);
            line-height: 1.45;
        }

        .session-status.error {
            border-color: rgba(239, 68, 68, 0.55);
            background: rgba(239, 68, 68, 0.08);
            color: #fca5a5;
        }

        .session-status-dot {
            width: 7px;
            height: 7px;
            flex: none;
            margin-top: 5px;
            border-radius: 50%;
            background: currentColor;
        }

        /* ── Start button ── */

        .start-button {
            position: relative;
            overflow: hidden;
            background: #e8e8e8;
            color: #111111;
            border: none;
            padding: 12px var(--space-md);
            border-radius: var(--radius-sm);
            font-size: var(--font-size-base);
            font-weight: var(--font-weight-semibold);
            cursor: pointer;
            width: 100%;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: var(--space-sm);
        }

        .start-button:hover {
            opacity: 0.9;
        }

        .start-button.disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }

        .start-button.disabled:hover {
            opacity: 0.5;
        }

        .download-progress-fill {
            position: absolute;
            inset: 0 auto 0 0;
            z-index: 2;
            width: 0;
            background: rgba(17, 17, 17, 0.16);
            transition: width 0.2s ease;
            pointer-events: none;
        }

        .download-progress-fill.indeterminate {
            width: 38%;
            animation: download-progress-slide 1.2s ease-in-out infinite;
        }

        .download-controls {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: var(--space-md);
            margin-top: var(--space-xs);
            font-size: var(--font-size-xs);
            color: var(--text-muted);
        }

        .download-cancel {
            flex: none;
            padding: 0;
            border: none;
            background: none;
            color: var(--danger, #ef4444);
            font: inherit;
            cursor: pointer;
        }

        .download-cancel:hover {
            text-decoration: underline;
        }

        @keyframes download-progress-slide {
            from {
                transform: translateX(-105%);
            }
            to {
                transform: translateX(270%);
            }
        }

        .shortcut-hint {
            display: inline-flex;
            align-items: center;
            gap: 2px;
            opacity: 0.5;
            font-family: var(--font-mono);
        }

        /* ── Divider ── */

        .divider {
            display: flex;
            align-items: center;
            gap: var(--space-md);
            margin: var(--space-sm) 0;
        }

        .divider-line {
            flex: 1;
            height: 1px;
            background: var(--border);
        }

        .divider-text {
            font-size: var(--font-size-xs);
            color: var(--text-muted);
            text-transform: lowercase;
        }

        /* ── Mode switch links ── */

        .mode-links {
            display: flex;
            justify-content: center;
            gap: var(--space-lg);
        }

        .mode-link {
            font-size: var(--font-size-sm);
            color: var(--text-secondary);
            cursor: pointer;
            background: none;
            border: none;
            padding: 0;
        }

        .mode-link:hover {
            color: var(--text-primary);
        }

        /* ── Mode option cards ── */

        .mode-cards {
            display: flex;
            gap: var(--space-sm);
        }

        .mode-card {
            flex: 1;
            display: flex;
            flex-direction: column;
            gap: 4px;
            padding: 12px 14px;
            border-radius: var(--radius-md);
            border: 1px solid var(--border);
            background: var(--bg-elevated);
            cursor: pointer;
            transition: border-color 0.2s;
        }

        .mode-card:hover {
            border-color: var(--text-muted);
            background: var(--bg-hover);
        }

        .mode-card-title {
            font-size: var(--font-size-sm);
            font-weight: var(--font-weight-semibold);
            color: var(--text-primary);
        }

        .mode-card-desc {
            font-size: var(--font-size-xs);
            color: var(--text-muted);
            line-height: var(--line-height);
        }

        /* ── Title row with help ── */

        .title-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: var(--space-xs);
        }

        .title-row .page-title {
            margin-bottom: 0;
        }

        .help-btn {
            background: none;
            border: none;
            color: var(--text-muted);
            cursor: pointer;
            padding: 4px;
            border-radius: var(--radius-sm);
            display: flex;
            align-items: center;
        }

        .help-btn:hover {
            color: var(--text-secondary);
        }

        .help-btn * {
            pointer-events: none;
        }

        .help-dialog {
            width: min(680px, 100%);
            max-height: calc(100vh - 48px);
            display: flex;
            flex-direction: column;
            gap: var(--space-md);
            padding: var(--space-lg);
            overflow: hidden;
            background: var(--bg-surface);
            border: 1px solid var(--border-strong);
            border-radius: var(--radius-lg);
            color: var(--text-primary);
        }

        .help-dialog-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: var(--space-md);
        }

        .help-dialog-title {
            font-size: var(--font-size-lg);
            font-weight: var(--font-weight-semibold);
        }

        /* ── Help content ── */

        .help-content {
            display: flex;
            flex-direction: column;
            gap: var(--space-md);
            overflow-y: auto;
        }

        .help-section {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .help-section-title {
            font-size: var(--font-size-xs);
            font-weight: var(--font-weight-semibold);
            color: var(--text-primary);
        }

        .help-section-text {
            font-size: var(--font-size-xs);
            color: var(--text-secondary);
            line-height: var(--line-height);
        }

        .help-code {
            font-family: var(--font-mono);
            font-size: 13px;
            background: var(--bg-hover);
            padding: 6px 8px;
            border-radius: var(--radius-sm);
            color: var(--text-primary);
            display: block;
        }

        .help-link {
            color: var(--accent);
            cursor: pointer;
            text-decoration: none;
        }

        .help-link:hover {
            text-decoration: underline;
        }

        .help-models {
            display: flex;
            flex-direction: column;
            gap: 2px;
        }

        .help-model {
            font-size: var(--font-size-xs);
            color: var(--text-secondary);
            display: flex;
            justify-content: space-between;
        }

        .help-model-name {
            font-family: var(--font-mono);
            font-size: 13px;
            color: var(--text-primary);
        }

        .help-divider {
            border: none;
            border-top: 1px solid var(--border);
            margin: 0;
        }

        .help-cloud-btn {
            background: #e8e8e8;
            color: #111111;
            border: none;
            padding: 10px var(--space-md);
            border-radius: var(--radius-sm);
            font-size: var(--font-size-sm);
            font-family: var(--font);
            font-weight: var(--font-weight-semibold);
            cursor: pointer;
            width: 100%;
            transition: opacity 0.15s;
        }

        .help-cloud-btn:hover {
            opacity: 0.9;
        }

        .help-warn {
            font-size: var(--font-size-xs);
            color: var(--warning);
            line-height: var(--line-height);
        }
        .launch-card { padding:20px; border:1px solid var(--border-strong); border-radius:12px; background:var(--bg-surface); display:grid; gap:12px; }
        .launch-actions { display:flex; align-items:flex-start; flex-wrap:wrap; gap:10px; }
        .session-summary { margin:0; text-wrap:balance; color:var(--text-primary); font-size:13px; line-height:1.55; overflow-wrap:anywhere; }
        .launch-card .launch-actions .launch-option { min-height:44px; color:var(--text-primary); }
        .launch-heading h2 { font-size:20px; line-height:1.35; margin:0; color:var(--text-primary); }
        .primary-action { flex-shrink:0; min-width:172px; text-align:center; }
        .start-button { background:var(--accent); color:var(--bg-app); min-height:44px; }
        .launch-card .launch-option {
            justify-self:start; min-height:34px; padding:7px 12px; font-weight:600;
            border:1px solid var(--border-strong); border-radius:8px; background:var(--bg-elevated);
        }
        .launch-card .launch-option:hover { border-color:var(--accent); }
        .readiness, .launch-summary { margin:0; font-size:14px; line-height:1.6; color:var(--text-secondary); }
        .setup-choices { display:grid; grid-template-columns:1fr 1fr; gap:20px; }
        .provider-fields { border:0; padding:0; margin:0; min-width:0; }
        .key-actions { display:flex; flex-wrap:wrap; align-items:center; gap:12px 24px; margin-top:12px; }
        .key-actions button { min-height:32px; padding:6px 10px; border:1px solid var(--border); border-radius:6px; }
        .advanced-models { padding:12px 0; }
        .advanced-models > summary { cursor:pointer; padding:8px 0; font-size:14px; font-weight:600; }
        .advanced-models .form-group { margin-top:16px; }
        button, summary, a { cursor:pointer; }
        :focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
        input, textarea { cursor:text; user-select:text; }
        .session-status { flex-wrap:wrap; max-height:none; overflow:visible; }
        .session-status > span:not(.session-status-dot) { flex:1 1 250px; overflow-wrap:anywhere; }
        .help-dialog:not([open]) { display:none; }
        .help-dialog::backdrop { background:rgb(0 0 0 / .4); }
        .help-dialog { max-height:calc(100vh - 32px); max-width:calc(100vw - 32px); }
        @media (max-width:800px) {
            :host { padding:48px 20px 28px; }
            .launch-card { padding:16px; }
            .launch-actions .primary-action { min-width:136px; }
            .launch-card .launch-actions .launch-option { padding-inline:8px; }
            .setup-choices { grid-template-columns:1fr; gap:16px; }
        }
        @media (min-width:620px) and (max-width:700px) {
            .launch-actions { flex-wrap:nowrap; }
            .launch-card .launch-actions .launch-option { min-width:0; white-space:normal; line-height:1.35; }
        }
        @media (max-height:430px) {
            :host { padding-top:42px; }
            .form-wrapper { gap:8px; }
            .page-title { position:absolute; clip-path:inset(50%); width:1px; height:1px; overflow:hidden; }
            .launch-summary, .readiness, .session-summary { font-size:13px; line-height:1.35; overflow-wrap:anywhere; }
            .readiness { color:var(--text-primary); }
            .launch-card { padding:10px; gap:5px; }
            .launch-heading h2 { font-size:16px; }
            .launch-card .form-hint { margin:0; }
        }
        @media (prefers-reduced-motion:reduce) { *, *::before, *::after { animation:none !important; transition:none !important; } }
    `;

    static properties = {
        unsavedSession: { type: Boolean }, sessionActive: { type: Boolean }, screenOnly: { type: Boolean },
        onOpenSettings: { type: Function },
        _configurationLoading: { state: true }, _setupOpen: { state: true },
        _startPending: { state: true },
        _usageGuard: { state: true },
        _deviceCheck: { state: true },
        _deviceReport: { state: true },
        _saveState: { state: true }, _saveError: { state: true },
        onRetrySave: { attribute: false },
        onStart: { type: Function },
        onExternalLink: { type: Function },
        selectedProfile: { type: String },
        onProfileChange: { type: Function },
        isInitializing: { type: Boolean },
        statusText: { type: String },
        startError: { type: String },
        whisperDownloading: { type: Boolean },
        downloadProgress: { type: Object },
        onCancelDownload: { type: Function },
        onCancelStart: { type: Function },
        onRetryWithoutSearch: { type: Function },
        providerError: { type: Object },
        searchState: { type: Object },
        lifecycleState: { type: String },
        retryBlocked: { type: Boolean },
        shortcut: { type: String },
        // Internal state
        _mode: { state: true },
        _savedKeys: { state: true },
        _geminiKey: { state: true },
        _groqKey: { state: true },
        _freeaiKey: { state: true },
        _freeaiRoute: { state: true },
        _freeaiReviewSpeech: { state: true },
        _freeaiVision: { state: true },
        _checkingVision: { state: true },
        _visionError: { state: true },
        _freeaiSpeech: { state: true },
        _freeaiShareContext: { state: true },
        _mistralKey: { state: true },
        _mistralModel: { state: true },
        _geminiLiveModel: { state: true },
        _geminiHttpModel: { state: true },
        _groqTranscriptionModel: { state: true },
        _geminiScreenModel: { state: true },
        _groqModel: { state: true },
        _groqImageModel: { state: true },
        _disableGroqThinking: { state: true },
        _keyError: { state: true },
        // Local AI state
        _localLlmModel: { state: true },
        _localOffline: { state: true },
        _localBackend: { state: true },
        _useCustomLocalLlmModel: { state: true },
        _whisperModel: { state: true },
        selectedLanguage: { type: String },
        _showLocalHelp: { state: true },
    };

    constructor() {
        super();
        this.onStart = () => {};
        this.onOpenSettings = () => {};
        this.sessionActive = false;
        this._configurationLoading = true;
        this._setupOpen = true;
        this._saveState = '';
        this._saveError = '';
        this._configurationWrites = Promise.resolve();
        this._configurationVersion = 0;
        this._startPending = false;
        this._failedConfigurationWrites = new Map();
        this._audioMode = 'speaker_only';
        this._searchRequested = false;
        this.onExternalLink = () => {};
        this.selectedProfile = 'interview';
        this.onProfileChange = () => {};
        this.isInitializing = false;
        this.statusText = '';
        this.startError = '';
        this.whisperDownloading = false;
        this.downloadProgress = { active: false, label: '', percentage: null };
        this.onCancelDownload = () => {};

        this._mode = 'groq';
        this._savedKeys = { gemini: false, groq: false, mistral: false, freeai: false };
        this._geminiKey = '';
        this._groqKey = '';
        this._freeaiKey = '';
        this._freeaiRoute = 'coding';
        this._freeaiReviewSpeech = false;
        this._freeaiVision = null;
        this._freeaiSpeech = 'local';
        this._freeaiShareContext = false;
        this._mistralKey = '';
        this._mistralModel = MISTRAL_MODELS.find(model => model.recommended).id;
        this._geminiLiveModel = GEMINI_DEFAULTS.live;
        this._geminiScreenModel = 'same-as-text';
        this._groqModel = GROQ_DEFAULTS.chat;
        this._groqImageModel = GROQ_DEFAULTS.vision;
        this._disableGroqThinking = true;
        this._keyError = false;
        this._showLocalHelp = false;
        this._localLlmModel = 'unsloth/Qwen3.5-2B-GGUF:Q4_K_M';
        this._localOffline = false;
        this._localBackend = 'auto';
        this._useCustomLocalLlmModel = false;
        this._whisperModel = 'tiny.en';
        this.selectedLanguage = 'en-US';

        this._catalogEpochs = { gemini: 0, groq: 0, mistral: 0, freeai: 0 };
        this._catalogTimers = {};
        this._keySavePromise = Promise.resolve();
        this._geminiHttpModel = GEMINI_DEFAULTS.screen;
        this._groqTranscriptionModel = GROQ_DEFAULTS.transcription;

        this.boundKeydownHandler = this._handleKeydown.bind(this);
        this._loadFromStorage();
    }

    async _loadFromStorage() {
        try {
            const [config, prefs, credentialStatus] = await Promise.all([
                contextHalo.storage.getConfig(),
                contextHalo.storage.getPreferences(),
                contextHalo.storage.getCredentialStatus(),
            ]);

            this._usageGuard = prefs.usageGuard === true;
            this._audioMode = prefs.audioMode || 'speaker_only';
            this._searchRequested = prefs.googleSearchEnabled === true;
            const storedMode = prefs.providerMode || 'groq';
            this._mode = storedMode === 'cloud' ? 'byok' : storedMode;

            if (storedMode === 'cloud') {
                await contextHalo.storage.updatePreference('providerMode', this._mode);
            }

            this._savedKeys = { gemini: credentialStatus.gemini === true, groq: credentialStatus.groq === true, mistral: credentialStatus.mistral === true, freeai: credentialStatus.freeai === true };
            this._freeaiRoute = prefs.freeaiRoute || 'coding';
            this._freeaiReviewSpeech = prefs.freeaiReviewSpeech === true;
            this._freeaiSpeech = prefs.freeaiSpeech === 'groq' ? 'groq' : 'local';
            this._freeaiShareContext = prefs.freeaiShareContext === true;
            this._geminiLiveModel = config.geminiLiveModel || GEMINI_DEFAULTS.live;
            this._geminiHttpModel = config.geminiHttpModel || GEMINI_DEFAULTS.screen;
            this._geminiScreenModel = config.geminiScreenModel || 'same-as-text';
            this._groqTranscriptionModel = config.groqTranscriptionModel || GROQ_DEFAULTS.transcription;
            this._groqModel = config.groqModel || GROQ_DEFAULTS.chat;
            this._groqImageModel = config.groqImageModel || GROQ_DEFAULTS.vision;
            this._mistralModel = config.mistralModel || MISTRAL_MODELS.find(model => model.legacyDefault).id;
            this._disableGroqThinking = config.disableGroqThinking === true;

            // Load local AI settings
            this._localLlmModel = prefs.localLlmModel || 'unsloth/Qwen3.5-2B-GGUF:Q4_K_M';
            this._useCustomLocalLlmModel = !LOCAL_LLM_PRESETS.some(preset => preset.value === this._localLlmModel);
            this._localOffline = prefs.localOffline === true;
            this._localBackend = prefs.localBackend === 'cpu' ? 'cpu' : 'auto';
            this._whisperModel = prefs.whisperModel || 'tiny.en';
            this.selectedLanguage = prefs.selectedLanguage || 'en-US';
            if (this._mode !== 'freeai' && this._savedKeys?.gemini) void this._refreshProviderModels('gemini');
            if (this._mode !== 'freeai' && this._savedKeys?.groq) void this._refreshProviderModels('groq');

            this._setupOpen = !this._hasConfiguredProvider();
            this.requestUpdate();
        } catch {
            this._saveError = 'Configuration could not be loaded. Retry loading before starting.';
        } finally { this._configurationLoading = false; }
        await this.updateComplete;
        if (this.isConnected && document.hasFocus?.() && document.activeElement === document.body) {
            this.shadowRoot.querySelector('.start-button')?.focus({ preventScroll: true });
        }
    }

    connectedCallback() {
        super.connectedCallback();
        this._contextChanged = () => this.requestUpdate();
        window.addEventListener('session-context-changed', this._contextChanged);
        window.addEventListener('realtime-context-changed', this._contextChanged);
        void loadContextState().catch(() => { this.startError = 'Session context could not be loaded.'; });
        document.addEventListener('keydown', this.boundKeydownHandler);
    }

    disconnectedCallback() {
        this._deviceCheck?.abort();
        super.disconnectedCallback();
        window.removeEventListener('session-context-changed', this._contextChanged);
        window.removeEventListener('realtime-context-changed', this._contextChanged);
        document.removeEventListener('keydown', this.boundKeydownHandler);
        this.shadowRoot.querySelector('.help-dialog')?.close();
        for (const timer of Object.values(this._catalogTimers)) clearTimeout(timer);
        this._catalogEpochs.freeai++;
        this._catalogEpochs.gemini++;
        this._catalogEpochs.groq++;
    }

    _handleKeydown(e) {
        if (e.key === 'Escape' && this._showLocalHelp) {
            this._closeLocalHelp();
            return;
        }


    }

    // ── Persistence ──

    async _saveMode(mode) {
        if (this.sessionActive || this.isInitializing || !['byok', 'groq', 'local', 'mistral', 'freeai'].includes(mode)) return;
        this._mode = mode;
        this._keyError = false;
        this._setupOpen = !this._hasConfiguredProvider();
        const saved = await this._persistConfiguration('preference', 'providerMode', mode);
        const provider = mode === 'byok' ? 'gemini' : mode;
        if (saved && this._mode === mode && ['gemini', 'groq'].includes(provider) && this._savedKeys?.[provider]) {
            void this._refreshProviderModels(provider);
        }
        return saved;
    }

    _persistConfiguration(kind, key, value) {
        const version = ++this._configurationVersion;
        this._saveState = 'saving';
        this._saveError = '';
        const write = () => kind === 'response' ? setResponseMode(value)
            : kind === 'profile' ? this.onProfileChange(value)
            : kind === 'gemini-models' ? contextHalo.storage.setGeminiModels(value)
            : kind === 'config' ? contextHalo.storage.updateConfig(key, value) : contextHalo.storage.updatePreference(key, value);
        const pending = this._configurationWrites.catch(() => {}).then(async () => {
            try {
                const result = await write();
                if (result?.success === false) throw new Error(result.error || 'Configuration could not be saved.');
                this._failedConfigurationWrites.delete(key);
                return true;
            } catch (error) {
                this._configurationFailureMessage = error?.message || '';
                this._failedConfigurationWrites.set(key, { kind, key, value });
                return false;
            } finally {
                if (version === this._configurationVersion) {
                    this._saveState = this._failedConfigurationWrites.size ? 'failed' : 'saved';
                    this._saveError = this._failedConfigurationWrites.size ? (this._configurationFailureMessage || 'Configuration changes were not saved. Your edits are retained; retry before starting.') : '';
                }
            }
        });
        this._configurationWrites = pending;
        return pending;
    }

    _retryConfiguration() {
        if (this._failedConfigurationWrites.size) return Promise.all([...this._failedConfigurationWrites.values()].map(({ kind, key, value }) => this._persistConfiguration(kind, key, value)));
        this._configurationLoading = true;
        return this._loadFromStorage();
    }

    _saveGeminiKey(value) { return this._saveProviderKey('gemini', value); }
    _saveGroqKey(value) { return this._saveProviderKey('groq', value); }

    _saveProviderKey(provider, value) {
        if (this.sessionActive || this.isInitializing) return Promise.resolve();
        this._keyDraftDirty = false;
        value = String(value || '').trim();
        const gemini = provider === 'gemini';
        const keyField = { gemini: '_geminiKey', groq: '_groqKey', mistral: '_mistralKey', freeai: '_freeaiKey' }[provider];
        if (!keyField) return Promise.resolve();
        this[keyField] = value;
        this._keyError = false;
        this._catalogEpochs[provider]++;
        if (provider === 'freeai') {
            this._checkingVision = false;
            this._freeaiVision = null;
            this._visionError = '';
        }
        if (gemini || provider === 'groq') this[gemini ? '_geminiCatalogLoading' : '_groqCatalogLoading'] = false;
        clearTimeout(this._catalogTimers[provider]);
        // Serialize key writes; Start awaits the latest write. No key is logged.
        this._keySavePromise = this._keySavePromise.catch(() => {}).then(async () => {
            const result = await (gemini ? contextHalo.storage.setApiKey(value)
                : provider === 'freeai' ? contextHalo.storage.setFreeAiApiKey(value)
                : provider === 'mistral' ? contextHalo.storage.setMistralApiKey(value) : contextHalo.storage.setGroqApiKey(value));
            if (result?.success === false) throw new Error('Credential storage rejected the update.');
        }).then(() => {
            if (this[keyField] !== value) return;
            this._savedKeys = { ...this._savedKeys, [provider]: Boolean(value) };
            this[keyField] = '';
            this._keyError = false;
            this.startError = '';
            if ((gemini || provider === 'groq') && value.length >= 20) this._catalogTimers[provider] = setTimeout(() => this._refreshProviderModels(provider, true), 1200);
        }).catch(() => {
            if (this[keyField] !== value) return;
            this._keyError = true;
            this.startError = 'The key could not be saved securely. The entered value remains in this form; retry before starting.';
        });
        this.requestUpdate();
        return this._keySavePromise.finally(() => this.requestUpdate());
    }

    async _refreshProviderModels(provider, forceRefresh = false) {
        if (!['gemini', 'groq'].includes(provider) || ['local', 'freeai'].includes(this._mode)) return;
        const gemini = provider === 'gemini';
        const loading = gemini ? '_geminiCatalogLoading' : '_groqCatalogLoading';
        const errorKey = gemini ? '_geminiCatalogError' : '_groqCatalogError';
        if (this[loading]) return;
        const epoch = ++this._catalogEpochs[provider];
        this[loading] = true;
        this[errorKey] = '';
        this.requestUpdate();
        try {
            await this._keySavePromise;
            if (this._mode === 'local') return;
            const result = await window.electronAPI.invoke('provider-models:list', provider, forceRefresh === true);
            if (!this.isConnected || this._mode === 'local' || epoch !== this._catalogEpochs[provider]) return;
            if (!result?.success && [401, 403].includes(result?.httpStatus)) {
                this[gemini ? '_geminiCatalog' : '_groqCatalog'] = null;
                this[errorKey] = `Model discovery returned HTTP ${result.httpStatus}. Check the saved key and its model-list permission.`;
                return;
            }
            if (!result?.success) throw new Error('Model discovery failed. Check the provider key or retry.');
            this[gemini ? '_geminiCatalog' : '_groqCatalog'] = result.data;
            const selections = gemini ? [this._geminiLiveModel, this._geminiHttpModel,
                ...(this._geminiScreenModel && this._geminiScreenModel !== 'same-as-text' ? [this._geminiScreenModel] : [])]
                : [this._groqModel, this._groqImageModel, this._groqTranscriptionModel];
            const missing = selections.filter(id => id && !result.data?.all?.some(model =>
                model.id === (gemini ? id.trim().toLowerCase().replace(/^models\//, '') : id)));
            if (missing.length) {
                this[errorKey] = 'Some saved models are absent from this account catalog. Review the selection or refresh to check access.';
            }
            if (result.data?.stale) this[errorKey] = 'The provider catalog is cached. Saved and manual model IDs are preserved.';
        } catch {
            if (epoch === this._catalogEpochs[provider]) this[errorKey] = 'Model discovery is unavailable. Saved and manual model IDs remain usable.';
        } finally {
            if (epoch === this._catalogEpochs[provider]) { this[loading] = false; this.requestUpdate(); }
        }
    }

    _useGeminiLiveModels() {
        if (this.sessionActive || this.isInitializing) return false;
        this._geminiLiveModel = 'gemini-4-live';
        this._geminiHttpModel = 'gemini-4-live';
        this._geminiScreenModel = 'same-as-text';
        return this._persistGeminiModels();
    }

    _persistGeminiModels() {
        return this._persistConfiguration('gemini-models', 'gemini-models', {
            geminiLiveModel: this._geminiLiveModel,
            geminiHttpModel: this._geminiHttpModel,
            geminiScreenModel: this._geminiScreenModel,
        });
    }

    _saveGeminiHttpModel(value) {
        if (this.sessionActive || this.isInitializing) return false;
        this._geminiHttpModel = value;
        this.requestUpdate();
        return this._persistGeminiModels();
    }

    _saveGeminiScreenModel(value) {
        if (this.sessionActive || this.isInitializing) return false;
        this._geminiScreenModel = value;
        this.requestUpdate();
        return this._persistGeminiModels();
    }

    _saveGroqTranscriptionModel(value) {
        this._groqTranscriptionModel = value;
        this.requestUpdate();
        return this._persistConfiguration('config', 'groqTranscriptionModel', value);
    }

    _saveMistralModel(value) {
        if (this.sessionActive || this.isInitializing || !MISTRAL_MODELS.some(model => model.id === value)) return;
        this._mistralModel = value;
        this.requestUpdate();
        return this._persistConfiguration('config', 'mistralModel', value);
    }

    _saveGeminiLiveModel(value) {
        if (this.sessionActive || this.isInitializing) return false;
        this._geminiLiveModel = value;
        this.requestUpdate();
        return this._persistGeminiModels();
    }

    _saveGroqModel(value) {
        this._groqModel = value;
        this.requestUpdate();
        return this._persistConfiguration('config', 'groqModel', value);
    }

    _saveGroqImageModel(value) {
        this._groqImageModel = value;
        this.requestUpdate();
        return this._persistConfiguration('config', 'groqImageModel', value);
    }

    _saveDisableGroqThinking(value) {
        this._disableGroqThinking = value;
        this.requestUpdate();
        return this._persistConfiguration('config', 'disableGroqThinking', value);
    }

    _saveLocalLlmModel(value) {
        this._localLlmModel = value;
        this.requestUpdate();
        return this._persistConfiguration('preference', 'localLlmModel', value);
    }

    async _selectLocalLlmModel(value) {
        if (value === 'custom') {
            this._useCustomLocalLlmModel = true;
            this.requestUpdate();
            return;
        }

        this._useCustomLocalLlmModel = false;
        await this._saveLocalLlmModel(value);
    }

    _saveLocalOffline(value) {
        this._localOffline = value;
        return this._persistConfiguration('preference', 'localOffline', value);
    }

    _saveLocalBackend(value) {
        this._localBackend = value;
        return this._persistConfiguration('preference', 'localBackend', value);
    }

    _saveWhisperModel(value) {
        this._whisperModel = value;
        this.requestUpdate();
        return this._persistConfiguration('preference', 'whisperModel', value);
    }

    _handleProfileChange(e) {
        this.selectedProfile = e.target.value;
        return this._persistConfiguration('profile', 'selectedProfile', this.selectedProfile);
    }

    async _openLocalHelp() {
        this._showLocalHelp = true;
        await this.updateComplete;
        const dialog = this.shadowRoot.querySelector('.help-dialog');
        if (this.isConnected && dialog && !dialog.open) dialog.showModal();
    }

    _closeLocalHelp() {
        this.shadowRoot.querySelector('.help-dialog')?.close();
        this._showLocalHelp = false;
    }

    // ── Start ──

    _handleStart(event) {
        return this._startWithMode(false, event?.fromShortcut === true);
    }

    _startScreenHelp() {
        return this._startWithMode(true);
    }

    async _checkInputs() {
        if (this._deviceCheck) return this._deviceCheck.abort();
        if (this.sessionActive || this.isInitializing || this._startPending) return;
        const check = new AbortController();
        this._deviceCheck = check;
        this._deviceReport = 'Testing locally for 4 seconds. Speak or play audio now.';
        try {
            this._deviceReport = await contextHalo.checkInputs(this._audioMode, check.signal);
        } finally {
            this._deviceCheck = null;
        }
    }

    async _startWithMode(screenOnly, fromShortcut = false) {
        this._deviceCheck?.abort();
        if (this.sessionActive) return screenOnly ? false : this.onStart();
        if (this._configurationLoading || this.isInitializing || this._startPending || this.downloadProgress?.active || this.retryBlocked
            || getContextState().cloudConsentSaving) return false;
        this._startPending = true;
        try {
            return await this._validateAndStart(screenOnly, fromShortcut);
        } finally {
            this._startPending = false;
        }
    }

    async _validateAndStart(screenOnly, fromShortcut) {
        const provider = this._mode === 'byok' ? 'gemini' : this._mode;
        const draft = this[{ gemini: '_geminiKey', groq: '_groqKey', mistral: '_mistralKey', freeai: '_freeaiKey' }[provider]] || '';
        if (this._mode !== 'local' && this._keyDraftDirty && !this._keyError && draft.trim()) await this._saveProviderKey(provider, draft);
        await Promise.all([this._keySavePromise, this._configurationWrites]);
        if (this._saveError || this._keyError || this.isInitializing) { this._setupOpen = true; return; }
        if (this._missingSpeechKey(screenOnly)) {
            this.startError = 'Save a key under Groq API or choose on-device speech.';
            this._setupOpen = true;
            return;
        }
        if (!this._hasConfiguredProvider(screenOnly)) {
            this.startError = this._mode === 'local'
                ? (screenOnly || this._audioMode === 'off') ? 'Choose a local language model before starting.' : 'Choose a local language model and transcription model before starting.'
                : `Enter a ${{ gemini: 'Gemini', groq: 'Groq', mistral: 'Mistral', freeai: 'FreeAI' }[provider]} API key and review model settings before starting.`;
            this._setupOpen = true;
            this._keyError = this._mode !== 'local';
            await this.updateComplete;
            this.shadowRoot.querySelector('#provider-api-key')?.focus();
            return;
        }
        const languageError = screenOnly ? '' : this._localLanguageError();
        if (languageError) { this.startError = languageError; this._setupOpen = true; return; }
        if (getContextState().captureSourceUnavailable) {
            await refreshCaptureSources();
            if (getContextState().captureSourceUnavailable) {
                this.focusSessionSetting('capture');
                return;
            }
        }
        if (this._saveError || this._keyError || this.isInitializing || getContextState().cloudConsentSaving || this.isConnected === false) return false;
        if (fromShortcut) return this.onStart({ fromShortcut: true });
        return screenOnly ? this.onStart({ screenOnly: true }) : this.onStart();
    }

    _localLanguageError() {
        const local = this._mode === 'local' || (this._mode === 'freeai' && this._freeaiSpeech === 'local');
        if (!local || this._audioMode === 'off') return '';
        const language = (this.selectedLanguage || 'en-US').split('-')[0].toLowerCase();
        if (this._whisperModel === PARAKEET.id && !PARAKEET.languages.includes(language)) {
            return 'Parakeet v3 does not support this language. Change the language in Settings or select another speech model.';
        }
        return /\.en$/.test(this._whisperModel) && language !== 'en'
            ? 'The selected local Whisper model is English-only. Select English in Settings or use a compatible speech model.' : '';
    }

    _missingSpeechKey(screenOnly = false) {
        return this._mode === 'freeai' && this._freeaiSpeech === 'groq' && !screenOnly && this._audioMode !== 'off' && !this._savedKeys?.groq;
    }

    _hasConfiguredProvider(screenOnly = false) {
        if (this._mode === 'freeai') return Boolean(this._savedKeys?.freeai || this._freeaiKey.trim()) && !this._missingSpeechKey(screenOnly);
        if (this._mode === 'local') return Boolean(this._localLlmModel.trim() && (screenOnly || this._audioMode === 'off' || this._whisperModel.trim()));
        if (this._mode === 'mistral') return Boolean(this._savedKeys?.mistral || this._mistralKey.trim()) && MISTRAL_MODELS.some(model => model.id === this._mistralModel);
        return this._mode === 'groq' ? Boolean((this._savedKeys?.groq || this._groqKey.trim()) && this._groqModel.trim() && this._groqImageModel.trim() && this._groqTranscriptionModel.trim())
            : Boolean((this._savedKeys?.gemini || this._geminiKey.trim()) && this._geminiLiveModel.trim() && this._geminiHttpModel.trim());
    }

    _readinessSummary() {
        if (this.sessionActive) return 'Return to Session to use the answer workspace or view live status.';
        if (this._configurationLoading) return 'Loading your saved configuration...';
        if (this._saveState === 'saving') return 'Saving configuration. Start will wait for it to finish.';
        if (this._saveError || this._keyError) return 'Resolve the unsaved configuration below before starting.';
        if (getContextState().captureSourceUnavailable) return 'Selected screen unavailable. Choose a connected source under Session setup.';
        if (this._localLanguageError()) return this._localLanguageError();
        if (this._missingSpeechKey()) return 'Groq speech needs a saved Groq key. You can still ask about your screen with audio off.';
        if (!this._hasConfiguredProvider()) return 'First-time setup: add a provider key below, or choose Local AI.';
        if (this._audioMode === 'off' && this._mode !== 'mistral') {
            return 'Meeting audio is off. To capture other participants, choose Speaker Only under Settings → Audio Input.';
        }
        if (this._mode === 'freeai') {
            const speech = this._freeaiSpeech === 'groq' ? 'Groq receives speech clips.' : this._whisperModel === PARAKEET.id ? 'Parakeet runs on this PC.' : 'Whisper runs on this PC.';
            const transcripts = this._freeaiReviewSpeech ? 'transcripts you approve' : 'transcripts';
            return speech + ' FreeAI receives ' + transcripts + ', questions and requested screenshots.';
        }
        if (this._mode === 'local' && this._localOffline) return 'Offline is selected. Start checks the cached runners and models.';
        if (this._mode === 'local') return 'Start checks your local runners and models. First use may require downloads.';
        return this._mode === 'byok' ? 'Gemini Live checks access when connecting. Text and screen access are checked on use.'
            : 'Start opens the session. Your provider checks key and model access on each request.';
    }

    _sessionSummary() {
        const style = { instant: 'Instant', detailed: 'Detailed' }[getRealtimeState().responseMode] || 'Balanced';
        const silent = this._mode === 'mistral' || this._audioMode === 'off' || (this.sessionActive && this.screenOnly);
        let speech = { byok: 'Gemini Live', local: 'Local Whisper', groq: 'Groq Whisper' }[this._mode];
        if (this._mode === 'freeai') {
            const route = { smart: 'Smart', chat: 'Chat', reasoning: 'Reasoning' }[this._freeaiRoute] || 'Coding';
            speech = this._freeaiSpeech === 'groq' ? 'Groq Whisper' : this._whisperModel === PARAKEET.id ? 'Local Parakeet v3' : 'Local Whisper';
            if (this._freeaiReviewSpeech) speech += ' with review';
            return `FreeAI ${route} · ${style} · ${silent ? 'Audio off' : speech} · Screens use Coding`;
        }
        const provider = { byok: 'Gemini', local: 'Local AI', groq: 'Groq', mistral: 'Mistral' }[this._mode];
        let text = this._mistralModel;
        let screen;
        if (this._mode === 'byok') {
            text = this._geminiHttpModel;
            screen = this._geminiScreenModel === 'same-as-text' ? text : this._geminiScreenModel;
            speech = displayModelId(this._geminiLiveModel) || speech;
        } else if (this._mode === 'groq') {
            text = this._groqModel;
            screen = this._groqImageModel;
            speech = displayModelId(this._groqTranscriptionModel) || speech;
        } else if (this._mode === 'local') {
            const preset = LOCAL_LLM_PRESETS.find(item => item.value === this._localLlmModel);
            const label = preset?.label.split(' — ')[0] || 'Custom model';
            return [provider, label, style, silent ? 'Audio off' : this._whisperModel === PARAKEET.id ? 'Parakeet v3' : 'Whisper ' + (this._whisperModel || '')].join(' · ');
        }
        const models = [displayModelId(text), screen && screen !== text && displayModelId(screen) && 'Screen ' + screen];
        return [provider, ...models, style, silent ? 'Audio off' : 'Voice ' + speech].filter(Boolean).join(' · ');
    }

    _renderLaunch() {
        const provider = { byok: 'Gemini', groq: 'Groq', local: 'Local AI', mistral: 'Mistral', freeai: 'FreeAI' }[this._mode] || 'Provider';
        const audio = this._mode === 'mistral' || (this.sessionActive && this.screenOnly) ? 'Audio off'
            : { off: 'Audio off', speaker_only: 'Speaker audio', mic_only: 'Microphone', both: 'Microphone and speaker audio' }[this._audioMode] || 'Audio input';
        const { captureState, captureSourceUnavailable, sessionPack } = getContextState();
        const profile = PROFILE_LABELS[this.sessionActive && this.screenOnly ? 'assistant' : this.selectedProfile] || 'General assistant';
        const notes = !sessionPack?.notes?.trim() ? 'No session notes'
            : this._mode === 'local' || (this._mode === 'freeai' && !this._freeaiShareContext)
                ? 'Notes stay on this PC' : 'Notes shared with ' + provider;
        return html`<section class="launch-card" aria-label="Start or return to session">
            <div class="launch-heading"><h2>${profile}${this.sessionActive ? ' · In session' : ''}</h2></div>
            <p class="session-summary">${this._configurationLoading ? 'Loading your settings…' : this._sessionSummary()}</p>
            <p class="launch-summary">${audio} · ${notes} · ${captureState?.label || 'Display hosting ContextHalo'}${captureSourceUnavailable ? ' (unavailable)' : ''}${this._mode !== 'byok' ? '' : this._searchRequested ? ' · Google Search requested' : ' · Google Search off'}</p>
            <p class="readiness" id="launch-readiness" role="status">${this._readinessSummary()}</p>
            <div class="launch-actions">
                ${this._renderStartButton()}
                ${!this.sessionActive ? html`<button type="button" id="start-screen-help" class="mode-link launch-option"
                ?disabled=${this.isInitializing || this._configurationLoading || this._startPending || this.downloadProgress?.active || this.retryBlocked || getContextState().cloudConsentSaving}
                    @click=${() => this._startScreenHelp()}>Ask about my screen · audio off</button>` : ''}
            </div>
            ${!this.sessionActive ? html`<p class="form-hint">Screen help uses General assistant with audio off for this session only. Your saved settings stay the same.</p>` : ''}
            ${!this.sessionActive && this._mode !== 'mistral' && this._audioMode !== 'off' ? html`
                <button type="button" class="mode-link launch-option" ?disabled=${this.isInitializing || this._configurationLoading || this._startPending}
                    @click=${this._checkInputs}>${this._deviceCheck ? 'Stop test' : 'Test audio locally'}</button>
                <span class="form-hint" role="status">${this._deviceReport || (this._audioMode === 'mic_only' ? 'Checks your microphone without uploading audio.'
                    : 'Windows briefly opens display capture for speaker audio. No recording or upload.')}</span>
            ` : ''}
            <button type="button" class="mode-link" @click=${this.onOpenSettings}>Change audio, appearance or Search in Settings</button>
        </section>`;
    }

    triggerApiKeyError() {
        this._keyError = this._mode !== 'local';
        this.requestUpdate();
        setTimeout(() => {
            this._keyError = false;
            this.requestUpdate();
        }, 2000);
    }

    // ── Render helpers ──

    _renderProfileSelector() {
        const profiles = Object.entries(PROFILE_LABELS);
        return html`<div class="form-group profile-choice">
            <label class="form-label" for="session-profile">Session profile</label>
            <select id="session-profile" .value=${this.selectedProfile} ?disabled=${this.sessionActive || this.isInitializing || this._configurationLoading} @change=${this._handleProfileChange}>
                ${profiles.map(([value, label]) => html`<option value=${value} .selected=${value === this.selectedProfile}>${label}</option>`)}
            </select>
            <span class="form-hint">Applied when the next session connects.</span>
        </div>`;
    }

    _renderSessionStatus() {
        const error = String(this.startError || '').trim();
        const text = error || (this.isInitializing ? (this.statusText || 'Starting session…') : '');
        if (!text) return '';
        return html`
            <div class="session-status ${error ? 'error' : ''}" role=${error ? 'alert' : 'status'}>
                <span class="session-status-dot"></span>
                <span>${text}</span>
                ${this.isInitializing ? html`<button type="button" class="download-cancel" @click=${() => this.onCancelStart?.()}>Cancel start</button>` : ''}
                ${error && this.searchState?.liveEffective && this.providerError?.canDisableSearch ? html`<button type="button" class="download-cancel" ?disabled=${this.retryBlocked} @click=${() => this.onRetryWithoutSearch?.()}>Continue without Search</button>` : ''}
            </div>
        `;
    }

    async _contextAction(action) {
        try { await action(); } catch { this.startError = 'The setting could not be saved. Your current draft is retained.'; }
    }

    focusSessionSetting(section) {
        if (section === 'capture') {
            this.shadowRoot.querySelector('.preparation').open = true;
            this.shadowRoot.querySelector('#captureSource').focus();
        } else {
            this.shadowRoot.querySelector('label[for="provider-choice"]').focus();
        }
    }

    async _changeResponseMode(select) {
        if (!this.sessionActive && !this.isInitializing && !this._startPending && !this._configurationLoading) {
            await this._persistConfiguration('response', 'responseMode', select.value);
        }
        select.value = getRealtimeState().responseMode;
        this.requestUpdate();
    }

    async _changeCaptureSource(select) {
        const result = await setCaptureSource(select.value);
        if (!result?.success && !result?.cancelled) select.value = selectionKey(getContextState().captureState);
    }

    async _changeCloudContext(input) {
        await this._contextAction(() => setCloudContextSharing(input.name, input.checked));
        input.checked = getContextState().cloudContext[input.name];
    }

    renderPreparation() {
        const { loaded: contextLoaded, sessionPack: pack, cloudContext, cloudConsentSaving, captureState, captureSources, captureSourceUnavailable, error } = getContextState();
        const captureKey = selectionKey(captureState);
        const { responseMode } = getRealtimeState();
        const sharingLocked = this.sessionActive || this.isInitializing || this._configurationLoading || cloudConsentSaving;
        return html`<details class="preparation" @toggle=${event => {
            if (event.currentTarget.open) void this._contextAction(refreshCaptureSources);
        }}><summary>Screen, context &amp; response style</summary>
            <label for="responseMode">Response style${this.sessionActive ? ' · end the session to change' : ''}</label>
            <select id="responseMode" .value=${responseMode} ?disabled=${sharingLocked || this._startPending}
                @change=${event => this._changeResponseMode(event.target)}>
                ${RESPONSE_MODES.map(mode => html`<option value=${mode.id} .selected=${mode.id === responseMode}>${mode.label} - ${mode.description}</option>`)}
            </select>
            <label for="captureSource">Screen or window to analyze</label>
            <select id="captureSource" .value=${captureKey} aria-describedby="capture-source-status"
                @change=${event => this._contextAction(() => this._changeCaptureSource(event.currentTarget))}>
                ${captureSourceUnavailable ? html`<option value=${captureKey} .selected=${true} disabled>${captureState.label} (unavailable)</option>` : ''}
                ${captureSources.map(source => html`<option value=${source.key} .selected=${source.key === captureKey}>${source.label}</option>`)}
            </select>
            <p id="capture-source-status" class="form-hint" role="status" ?hidden=${!captureSourceUnavailable}>${captureSourceUnavailable
                ? 'Reconnect or reopen the saved source and refresh, or choose another screen or window.' : ''}</p>
            <div class="preparation-actions"><button type="button" @click=${() => this._contextAction(refreshCaptureSources)}>Refresh screens and windows</button></div>
            <label for="contextTitle">Session title</label><input id="contextTitle" maxlength="160" ?disabled=${!contextLoaded} .value=${pack.title} @input=${event => setPackField('title', event.target.value)} />
            <label for="contextGoal">Goal</label><input id="contextGoal" maxlength="1600" ?disabled=${!contextLoaded} .value=${pack.goal} @input=${event => setPackField('goal', event.target.value)} />
            <label for="contextNotes">Context notes</label><textarea id="contextNotes" maxlength="6000" ?disabled=${!contextLoaded} .value=${pack.notes} @input=${event => setPackField('notes', event.target.value)}></textarea>
            <div class="preparation-actions"><button type="button" ?disabled=${!contextLoaded} @click=${() => this._contextAction(captureClipboardText)}>Add clipboard text</button>
                <button type="button" ?disabled=${!contextLoaded || !pack.clipboardText} @click=${() => this._contextAction(clearClipboardContext)}>Clear clipboard context</button>
                <span>${pack.clipboardText ? `${pack.clipboardText.length} characters saved` : 'No clipboard text saved'}</span></div>
            <fieldset class="cloud-context" ?disabled=${sharingLocked}>
                <legend>Cloud context sharing</legend>
                <label><input type="checkbox" name="cloudKnowledgeEnabled" .checked=${cloudContext.cloudKnowledgeEnabled}
                    @change=${event => this._changeCloudContext(event.currentTarget)} /> Share relevant excerpts from enabled knowledge sources</label>
                <label><input type="checkbox" name="cloudClipboardEnabled" .checked=${cloudContext.cloudClipboardEnabled}
                    @change=${event => this._changeCloudContext(event.currentTarget)} /> Share clipboard text added to the session</label>
                <p class="form-hint">These choices apply to Gemini, Groq and Mistral. They also receive the session title, goal and notes.
                    FreeAI requires separate permission under provider setup. Local AI uses context on this device.</p>
            </fieldset>
            ${error ? html`<p role="alert">${error}</p>` : ''}
        </details>`;
    }

    _renderStartButton() {
        const downloading = (this._mode === 'local' || this._mode === 'freeai') && this.downloadProgress.active;
        return html`<div class="primary-action">
            <button type="button" class="start-button" aria-describedby="start-shortcut launch-readiness"
                ?disabled=${!this.sessionActive && (this._configurationLoading || this.isInitializing || this._startPending || downloading || this.retryBlocked || getContextState().cloudConsentSaving)}
                @click=${this._handleStart}>${this.sessionActive ? 'Return to Session' : downloading ? (this._mode === 'freeai' ? 'Preparing local speech...' : 'Preparing local AI...') : this.isInitializing ? 'Starting...' : 'Start Session'}</button>
            <span id="start-shortcut" class="form-hint">${this.shortcut || 'Ctrl+Enter'}</span>
            ${downloading ? html`<div class="download-controls"><span>${this.downloadProgress.label || 'Downloading local AI files'}${Number.isFinite(this.downloadProgress.percentage) ? `: ${this.downloadProgress.percentage}%` : ''}</span>
                <button type="button" class="download-cancel" @click=${this.onCancelDownload}>Cancel download</button></div>` : ''}
        </div>`;
    }

    // ── Provider setup ──
    // Gemini and Groq share one editor; the retired Cloud provider has been removed.

    // ── BYOK mode ──

    _renderConfigChevron() {
        return html`
            <svg class="config-chevron" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="m5 7.5 5 5 5-5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
        `;
    }


    _renderWhisperPicker() {
        return html`
            <div class="whisper-label-row">
                <label class="form-label" for="whisper-model">On-device speech model</label>
                ${this.whisperDownloading ? html`<div class="whisper-spinner"></div>` : ''}
            </div>
            <select id="whisper-model" .value=${this._whisperModel} @change=${e => this._saveWhisperModel(e.target.value)}>
                <option value="tiny.en" ?selected=${this._whisperModel === 'tiny.en'}>Whisper Tiny · English (75 MB)</option>
                <option value="base.en" ?selected=${this._whisperModel === 'base.en'}>Whisper Base · English (142 MB)</option>
                <option value="small.en" ?selected=${this._whisperModel === 'small.en'}>Whisper Small · English (466 MB)</option>
                <option value="parakeet-v3" ?selected=${this._whisperModel === PARAKEET.id}>Parakeet v3 · 25 languages (672 MB)</option>
            </select>
            ${this._whisperModel === 'tiny.en' ? html`<div class="form-hint">Tiny has the smallest download. Check names and numbers. Base or Small can improve accuracy.</div>` : ''}
            ${this._whisperModel === 'small.en' ? html`<div class="form-hint">Small can be slow on CPU. Try Instant for short questions or compare Base and Parakeet on this PC.</div>` : ''}
            ${this._whisperModel === PARAKEET.id ? html`<p class="form-hint">Parakeet detects the spoken language automatically. It uses the CPU and needs about 1 GB of available memory.</p>` : ''}
            <div class="form-hint">${this.whisperDownloading ? 'Downloading model...' : this._mode === 'local' && this._localOffline ? 'Uses the verified cached model' : 'Downloaded on the first online start'}</div>`;
    }

    async _checkFreeAiVision() {
        if (this._checkingVision || this.isInitializing) return;
        const epoch = ++this._catalogEpochs.freeai;
        this._checkingVision = true;
        this._visionError = '';
        this._freeaiVision = null;
        try {
            await this._keySavePromise;
            if (!this.isConnected || this._mode !== 'freeai' || epoch !== this._catalogEpochs.freeai) return;
            if (!this._savedKeys.freeai || this._keyError || this._keyDraftDirty) {
                this._visionError = 'Save your FreeAI key before checking limits.';
                return;
            }
            const result = await window.electronAPI.invoke('provider-models:list', 'freeai', true);
            if (!this.isConnected || epoch !== this._catalogEpochs.freeai) return;
            if (!result?.success || !Array.isArray(result.data?.vision)) throw new Error();
            this._visionExpiresAt = Number(result.data.expiresAt);
            this._freeaiVision = result.data.vision.find(entry => entry.id === 'auto/coding:free') || false;
        } catch {
            if (epoch === this._catalogEpochs.freeai) this._visionError = 'Could not check Coding limits. Check the key or try again later.';
        } finally {
            if (epoch === this._catalogEpochs.freeai) this._checkingVision = false;
        }
    }

    _renderVisionCheck() {
        const limit = this._freeaiVision?.maxOutputTokens;
        const until = Number.isFinite(this._visionExpiresAt) ? new Date(this._visionExpiresAt).toLocaleString() : '';
        const budget = this._usageGuard ? 'Limit cloud usage caps output at 1,024 tokens or a lower verified limit.'
            : 'FreeAI sets the output limit, including reasoning.';
        const status = this._freeaiVision == null ? 'Optional. Checks the FreeAI catalog without sending a screenshot.'
            : !limit ? 'No additional Coding limit was listed.'
                : `Coding lists up to ${limit} output tokens. Check expires ${until}.`;
        return html`<button id="freeai-refresh" class="mode-link" type="button" ?disabled=${this._checkingVision || this.isInitializing || this._configurationLoading}
            @click=${this._checkFreeAiVision}>${this._checkingVision ? 'Checking…' : 'Check Coding limits'}</button>
            <p class="form-hint" role="status">${budget} ${this._visionError || status}</p>`;
    }

    _renderFreeAiSettings() {
        const route = this._freeaiRoute || 'coding';
        const groq = this._freeaiSpeech === 'groq';
        return html`<fieldset class="form-group" ?disabled=${this.sessionActive || this.isInitializing}>
            <label class="form-label" for="freeai-route">Answer routing</label>
            <select id="freeai-route" .value=${route} @change=${event => {
                this._freeaiRoute = event.target.value;
                void this._persistConfiguration('preference', 'freeaiRoute', this._freeaiRoute);
            }}>
                <option value="coding" ?selected=${route === 'coding'}>Coding · auto/coding:free</option>
                <option value="smart" ?selected=${route === 'smart'}>Smart · choose by question</option>
                <option value="chat" ?selected=${route === 'chat'}>Chat · auto/chat:free</option>
                <option value="reasoning" ?selected=${route === 'reasoning'}>Reasoning · auto/reasoning:free</option>
            </select>
            ${route === 'smart' ? html`<p class="form-hint">Smart uses Chat for conversation and Coding for programming. Start a typed question with /chat, /code or /reason to choose its route once.</p>` : ''}
            <p class="form-hint">${route === 'reasoning' ? 'Reasoning can take longer before the first word. Choose Chat or Smart for quick replies.' : 'Instant and Balanced request fast replies for short questions. For complex tasks, use Detailed or Reasoning.'}</p>
            <p class="form-hint">Screenshots always use Coding (auto/coding:free). Text, speech and reviewed OCR text use your answer setting.</p>
            ${this.sessionActive ? '' : this._renderVisionCheck()}
            <label class="form-label" for="freeai-speech">Transcribe audio with</label>
            <select id="freeai-speech" .value=${this._freeaiSpeech} @change=${event => {
                this._freeaiSpeech = event.target.value;
                this.startError = '';
                void this._persistConfiguration('preference', 'freeaiSpeech', this._freeaiSpeech);
            }}>
                <option value="local" ?selected=${!groq}>On this PC · Whisper or Parakeet</option>
                <option value="groq" ?selected=${groq}>Groq Whisper (cloud)</option>
            </select>
            ${groq ? html`<p class="form-hint">Groq receives speech clips using ${this._groqTranscriptionModel}. Its own usage limits apply.
                ${this._savedKeys.groq ? 'Groq key saved.' : 'Select Groq API above to save its key, then return to FreeAI.'}</p>`
                : html`<p class="form-hint">Audio stays on this PC. The first voice session downloads the selected model if needed.</p>${this._renderWhisperPicker()}`}
            <label><input id="freeai-review" type="checkbox" .checked=${this._freeaiReviewSpeech} @change=${event => {
                this._freeaiReviewSpeech = event.target.checked;
                void this._persistConfiguration('preference', 'freeaiReviewSpeech', this._freeaiReviewSpeech);
            }} /> Review speech before sending text to FreeAI</label>
            <p class="form-hint">FreeAI receives ${this._freeaiReviewSpeech ? 'approved transcripts' : 'transcripts'}, questions, recent turns and requested screenshots.
                Upstream providers may use requests for training. Avoid sensitive material.</p>
            <label><input type="checkbox" .checked=${this._freeaiShareContext} @change=${event => {
                this._freeaiShareContext = event.target.checked;
                void this._persistConfiguration('preference', 'freeaiShareContext', this._freeaiShareContext);
            }} /> Share custom instructions and session notes with FreeAI</label>
            <p class="form-hint">Also allows library excerpts and clipboard text when enabled under Cloud context sharing.</p>
        </fieldset>`;
    }

    _renderHostedProvider(provider) {
        const gemini = provider === 'gemini';
        const mistral = provider === 'mistral';
        const freeai = provider === 'freeai';
        const label = freeai ? 'FreeAI' : gemini ? 'Gemini' : mistral ? 'Mistral' : 'Groq';
        const keyField = freeai ? '_freeaiKey' : gemini ? '_geminiKey' : mistral ? '_mistralKey' : '_groqKey';
        const catalog = gemini ? this._geminiCatalog : this._groqCatalog;
        const all = catalog?.all || [];
        const compatible = (list, role) => (list || []).filter(model => !this._usageGuard
            || (gemini ? model.guardAllowed : model.guardedRoles?.includes(role)));
        const screens = compatible(catalog?.screen);
        const screenLive = compatible(catalog?.screenLive);
        const sameAsText = catalog ? [...screens, ...screenLive].some(model => model.id === this._geminiHttpModel)
            : this._geminiHttpModel !== 'gemini-2.5-flash-native-audio-preview-12-2025';
        const fields = gemini ? [
            { label: 'Gemini Live Model', value: this._geminiLiveModel, preferred: compatible(catalog?.live),
                currentModel: all.find(model => model.id === this._geminiLiveModel), allowAdvanced: false, onSave: this._saveGeminiLiveModel,
                helper: 'Gemini 4 Live is recommended. Choose a compatible Live model listed for your key. Extended Thinking can continue reasoning between spoken updates.' },
            { label: 'Text Model', value: this._geminiHttpModel, preferred: compatible(catalog?.textLive), all: screens,
                currentModel: all.find(model => model.id === this._geminiHttpModel),
                allowAdvanced: true, onSave: this._saveGeminiHttpModel,
                helper: 'Live models answer typed questions with a spoken-answer transcript. HTTP text models are optional for exact code and formatting. Some require a paid tier. Gemini 2.5 Native Audio needs a separate screen model.' },
            { label: 'Screen Analysis Model', value: this._geminiScreenModel,
                preferred: [...(sameAsText ? [{ id: 'same-as-text', displayName: 'Same as Text Model' }] : []), ...screenLive],
                all: screens, currentModel: all.find(model => model.id === this._geminiScreenModel), allowAdvanced: true,
                onSave: this._saveGeminiScreenModel,
                helper: 'Live models return spoken-answer transcripts. Voice, text and screens share token limits when using the same model; paid audio output is billed even when silent.' },
        ] : [
            { label: 'Text / Reasoning Model', value: this._groqModel, preferred: compatible(catalog?.chat, 'chat'), allowAdvanced: false,
                currentModel: all.find(model => model.id === this._groqModel), onSave: this._saveGroqModel },
            { label: 'Screenshot / Vision Model', value: this._groqImageModel, preferred: compatible(catalog?.vision, 'vision'), allowAdvanced: false,
                currentModel: all.find(model => model.id === this._groqImageModel), onSave: this._saveGroqImageModel,
                helper: 'Only models with confirmed image input are listed. Availability depends on your account.' },
            { label: 'Audio Transcription Model', value: this._groqTranscriptionModel, preferred: compatible(catalog?.transcription, 'transcription'),
                currentModel: all.find(model => model.id === this._groqTranscriptionModel),
                allowAdvanced: false, onSave: this._saveGroqTranscriptionModel },
        ];
        const loading = !mistral && !freeai && (gemini ? this._geminiCatalogLoading : this._groqCatalogLoading);
        const error = mistral || freeai ? '' : gemini ? this._geminiCatalogError : this._groqCatalogError;
        return html`
            <details class="config-section provider-setup" .open=${this._setupOpen} @toggle=${event => { this._setupOpen = event.target.open; }}>
                <summary class="config-summary"><span class="config-summary-text">
                    <span class="config-summary-title">${label}</span>
                    <span class="config-summary-description">${freeai ? 'Answer routing, screen analysis and speech' : gemini ? 'Live audio, typed answers and screen analysis' : mistral ? 'Typed answers and screen analysis; audio off' : 'Transcription, reasoning and vision'}</span>
                </span>${this._renderConfigChevron()}</summary>
                <div class="config-content">
                    <div class="form-group">
                        <label class="form-label" for="provider-api-key">${label} API Key</label>
                        <input id="provider-api-key" type="password" autocomplete="off" spellcheck="false"
                            placeholder=${this._savedKeys[provider] ? 'Key saved securely; enter a replacement' : 'Required'} .value=${this[keyField]}
                            ?disabled=${this.sessionActive || this.isInitializing}
                            @input=${event => { this._keyDraftDirty = true; this._keyError = false; this[keyField] = event.target.value; }}
                            aria-invalid=${this._keyError ? 'true' : 'false'} class=${this._keyError ? 'error' : ''} />
                        <div class="key-actions">
                            <button type="button" class="mode-link" ?disabled=${this.sessionActive || this.isInitializing || !this[keyField].trim()}
                                @click=${() => this._saveProviderKey(provider, this[keyField])}>Save key</button>
                            <button type="button" class="mode-link" ?disabled=${this.sessionActive || this.isInitializing || !this._savedKeys[provider]}
                                @click=${() => this._saveProviderKey(provider, '')}>Remove saved key</button>
                            <button type="button" class="mode-link" @click=${() => this.onExternalLink(freeai ? 'https://www.freeai.com/settings/api' : gemini ? 'https://aistudio.google.com/apikey' : mistral ? 'https://console.mistral.ai' : 'https://console.groq.com/keys')}>Open ${label} key settings</button>
                            ${mistral || freeai ? '' : html`<button type="button" class="mode-link" ?disabled=${loading} @click=${() => this._refreshProviderModels(provider, true)}>${loading ? 'Loading models...' : 'Refresh available models'}</button>`}
                        </div>
                        ${error ? html`<div class="config-note" role="status">${error}</div>` : ''}
                    </div>
                    ${gemini ? html`<button type="button" id="use-gemini-live-models" class="mode-link"
                        ?disabled=${this.sessionActive || this.isInitializing} @click=${() => this._useGeminiLiveModels()}>Use Live for voice, text and screens</button>
                        <div class="config-note">Selects Gemini 4 Live for voice and text, with screens following text. Unlimited request counts still have token limits. Translation and transcription models cannot perform these tasks.</div>` : ''}
                    ${freeai ? this._renderFreeAiSettings() : mistral ? html`<label for="mistral-model">Text and screenshot model</label>
                        <select id="mistral-model" .value=${this._mistralModel} ?disabled=${this.sessionActive || this.isInitializing} @change=${event => this._saveMistralModel(event.target.value)}>
                            ${MISTRAL_MODELS.map(model => html`<option value=${model.id} ?selected=${model.id === this._mistralModel}>${model.displayName}${model.recommended ? ' (recommended)' : ''} · ${model.id}</option>`)}
                        </select>
                        <p>Text and screenshots share the selected model’s request limit. A listed model may have zero allowance. Check access in Mistral Admin. Usage Guard blocks Mistral. Large 4 uses low reasoning and a larger output budget at higher cost.</p>` : html`<details class="advanced-models"><summary>Advanced: model selection and capabilities</summary>
                        ${fields.map(field => renderModelPicker(this, { ...field, catalogLoaded: Boolean(catalog), fetchedAt: catalog?.fetchedAt, stale: catalog?.stale === true }))}
                    </details>`}
                    <div class="config-note">${gemini ? 'Search preferences apply to the next session. Live audio and text/screen Search may differ after recovery; Session details shows each route.' : `Google Search is not available in ${label} mode. Its saved preference is retained for Gemini.`}</div>
                </div>
            </details>

        `;
    }

    _renderLocalRuntimeControls() {
        return html`<div class="form-group">
            <label class="form-label" for="local-offline"><input type="checkbox" id="local-offline" .checked=${this._localOffline}
                @change=${event => this._saveLocalOffline(event.target.checked)} /> Offline</label>
            <span class="form-hint">Uses cached runners and models. Turn Offline off and select Start Session to prepare missing downloads.</span>
        </div>
        <div class="form-group">
            <label class="form-label" for="local-backend">Local AI runner</label>
            <select id="local-backend" .value=${this._localBackend} @change=${event => this._saveLocalBackend(event.target.value)}>
                <option value="auto" .selected=${this._localBackend === 'auto'}>Automatic (Vulkan preferred)</option>
                <option value="cpu" .selected=${this._localBackend === 'cpu'}>CPU only</option>
            </select>
        </div>`;
    }

    _renderLocalMode() {
        return html`
            <details class="config-section">
                <summary class="config-summary">
                    <span class="config-summary-text">
                        <span class="config-summary-title">Language model</span>
                        <span class="config-summary-description">Local GGUF model</span>
                    </span>
                    ${this._renderConfigChevron()}
                </summary>
                <div class="config-content">
                    <div class="form-group">
                        <label class="form-label" for="local-model">Model</label>
                        <select id="local-model"
                            .value=${this._useCustomLocalLlmModel ? 'custom' : this._localLlmModel}
                            @change=${event => this._selectLocalLlmModel(event.target.value)}
                        >
                            ${LOCAL_LLM_PRESETS.map(preset => html`<option value=${preset.value} .selected=${!this._useCustomLocalLlmModel && preset.value === this._localLlmModel}>${preset.label}</option>`)}
                            <option value="custom" .selected=${this._useCustomLocalLlmModel}>Custom Hugging Face model or local GGUF…</option>
                        </select>
                        ${
                            this._useCustomLocalLlmModel
                                ? html`
                                      <input
                                          type="text" aria-label="Custom local model path or repository"
                                          placeholder="owner/repository:quant or /absolute/model.gguf"
                                          .value=${this._localLlmModel}
                                          @input=${event => this._saveLocalLlmModel(event.target.value)}
                                      />
                                  `
                                : ''
                        }
                        ${this._localLlmModel.includes('0.8B-GGUF') ? html`<div class="form-hint">Double-check follow-ups and missing details on 0.8B. For better accuracy, try a larger model.</div>` : ''}
                        <div class="form-hint">Sizes include the vision model. Q4 uses less memory. Q8 preserves more quality.</div>
                    </div>
                </div>
            </details>

            <details class="config-section">
                <summary class="config-summary">
                    <span class="config-summary-text">
                        <span class="config-summary-title">Transcription</span>
                        <span class="config-summary-description">On-device speech model</span>
                    </span>
                    ${this._renderConfigChevron()}
                </summary>
                <div class="config-content">
                    <div class="form-group">
                        ${this._renderWhisperPicker()}
                    </div>
                </div>
            </details>



            <!-- Cloud promo intentionally removed from the active UI. -->

        `;
    }

    // ── Main render ──

    render() {
        return html`<div class="form-wrapper">
            <h1 class="page-title" tabindex="-1">ContextHalo</h1>
            ${this._renderLaunch()}
            ${this._renderSessionStatus()}
            ${this.unsavedSession ? html`<button type="button" @click=${this.onRetrySave}>Retry saving final transcript</button>` : ''}
            ${this._saveError ? html`<div class="session-status error" role="alert"><span>${this._saveError}</span><button type="button" class="mode-link" @click=${this._retryConfiguration}>Retry configuration save</button></div>` : ''}
            <div class="setup-choices">
                <div class="form-group"><label class="form-label" for="provider-choice" tabindex="-1">AI provider</label>
                    <select id="provider-choice" .value=${this._mode} ?disabled=${this.sessionActive || this.isInitializing || this._configurationLoading} @change=${event => this._saveMode(event.target.value)}>
                        <option value="groq">Groq API</option><option value="byok">Gemini API</option><option value="freeai">FreeAI (local or Groq speech)</option><option value="mistral">Mistral API (text and screenshots)</option><option value="local">Local AI (on this computer)</option>
                    </select><span class="form-hint">Uses your own account or local models.</span></div>
                ${this._renderProfileSelector()}
            </div>
            ${this.sessionActive ? html`<p class="form-hint">End this session to change provider or profile.</p>` : ''}
            <fieldset class="provider-fields" ?disabled=${this.isInitializing || this.sessionActive || this._configurationLoading}>
                ${this._mode === 'local' ? html`${this._renderLocalRuntimeControls()}<details class="config-section provider-setup" .open=${this._setupOpen} @toggle=${event => { this._setupOpen = event.target.open; }}>
                    <summary class="config-summary">Local model setup (advanced)</summary><div class="config-content">
                    <button type="button" class="mode-link" @click=${this._openLocalHelp}>Local AI setup help</button>${this._renderLocalMode()}</div></details>`
                    : this._renderHostedProvider(this._mode === 'byok' ? 'gemini' : this._mode)}
            </fieldset>
            ${this.sessionActive && this._mode === 'freeai' ? this._renderVisionCheck() : ''}
            ${this._mode !== 'local' ? html`<fieldset class="usage-guard" ?disabled=${this.sessionActive || this.isInitializing || this._configurationLoading}>
                <legend>API usage</legend>
                <label><input type="checkbox" .checked=${this._usageGuard === true} @change=${event => {
                    this._usageGuard = event.target.checked;
                    void this._persistConfiguration('preference', 'usageGuard', this._usageGuard);
                }} /> Limit cloud usage</label>
                <p class="form-hint">When enabled, this restricts Gemini to selected models without Search, blocks Mistral and limits Groq requests. The 1,024-token FreeAI cap includes reasoning, which can leave no room for a visible answer.
                Account charges can still apply. Use Local AI with Offline for no API usage.</p>
                <details><summary>View limits</summary><p class="form-hint">Gemini 4 Live, 3.8 Flash and 4 Hydrogen only.
                Groq supports GPT-OSS, Qwen 3.8 and Whisper v3. Each Groq model allows up to 10 requests per minute and 100 per day.
                Up to 3 images per minute and 30 audio minutes per hour or 2 hours per day. Each clip counts for at least 10 seconds.
                Counts reset on app exit. Token limits and activity in other apps may reduce availability.</p></details>
            </fieldset>` : ''}
            ${this.renderPreparation()}
        </div>${this._renderLocalHelp()}`;
    }

    _renderLocalHelp() {
        return html`
            <dialog class="help-dialog" aria-labelledby="local-help-title" @close=${() => { this._showLocalHelp = false; }}>
                    <div class="help-dialog-header">
                        <div id="local-help-title" class="help-dialog-title">Local AI setup</div>
                        <button class="help-btn" @click=${this._closeLocalHelp} aria-label="Close Local AI help">Close</button>
                    </div>

                    <div class="help-content">
                        <div class="help-section">
                            <div class="help-section-title">Native local AI</div>
                            <div class="help-section-text">
                                ContextHalo runs llama.cpp and whisper.cpp directly. Everything stays on your computer — no external AI service or
                                Ollama installation is required.
                            </div>
                        </div>

                        <div class="help-section">
                            <div class="help-section-title">Automatic setup</div>
                            <div class="help-section-text">
                                Start an online Local AI session to download and verify the selected models and runners. Enable Offline to reuse those
                                files with local inference. Session details shows the runner and any GPU offload or CPU fallback.
                            </div>
                        </div>

                        <div class="help-section">
                            <div class="help-section-title">Default model</div>
                            <div class="help-models">
                                <div class="help-model">
                                    <span class="help-model-name">Qwen3.5 2B Q4_K_M</span><span>Download size depends on model and quantization</span>
                                </div>
                            </div>
                        </div>

                        <div class="help-section">
                            <div class="help-section-title">Local transcription</div>
                            <div class="help-section-text">
                                Whisper and Parakeet run on this PC. Start a voice session online once to download and verify the selected model before using Offline.
                            </div>
                        </div>

                        <hr class="help-divider" />

                        <div class="help-section">
                            <div class="help-section-title">Computer hanging or slow?</div>
                            <div class="help-section-text">
                                Running models locally uses a lot of RAM and CPU. If your computer slows down or freezes, it's likely the LLM. Choose Gemini or Groq on Home to use a hosted provider instead.
                            </div>
                        </div>

                        <button
                            class="help-cloud-btn"
                            @click=${() => {
                                this._closeLocalHelp();
                                this._saveMode('byok');
                            }}
                        >
                            Use Gemini instead
                        </button>
                    </div>
            </dialog>
        `;
    }
}

customElements.define('main-view', MainView);
