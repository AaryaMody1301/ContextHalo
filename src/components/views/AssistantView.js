import { PROFILE_LABELS, PROFILE_ACTIONS } from '../../utils/workspaceProfilesRenderer.js';
import { MARKER_TYPES, getRealtimeState, addMarker } from '../../utils/realtimeContextRenderer.js';
import { getContextState, expandQuickCommand, selectAndAnalyzeRegion } from '../../utils/contextCaptureRenderer.js';
import { installMaskEditor } from '../../utils/regionPreviewRenderer.js';
import { showReferences } from '../../utils/sourceReferencesRenderer.js';
import '../GroundingSources.js';
import { sanitizeAssistantHtml } from '../../utils/responseSanitizerRenderer.js';
import { html, css, LitElement } from '../../assets/lit-core-3.3.3.min.js';

export class AssistantView extends LitElement {
    static styles = css`
        .secondary-body { display: grid; gap: 10px; }
        .secondary-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
        .secondary-body button { background: var(--bg-elevated); color: var(--text-primary); border: 1px solid var(--border); border-radius: 6px; padding: 5px 8px; cursor: pointer; font: inherit; }
        .secondary-body button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        .context-source { overflow-wrap: anywhere; font-size: 13px; }
        .phase3-transcript-history { overflow: visible; }
        .phase3-transcript-entry, .context-preview { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
        .phase3-transcript-entry { margin: 6px 0; font-size: 13px; }
        .phase3-transcript-entry time { color: var(--text-secondary); margin-right: 8px; }
        .context-preview { margin: 8px 0; font-size: 13px; }

        :host {
            box-sizing: border-box;
            height: 100%;
            min-height: 0;
            min-width: 0;
            display: flex;
            flex-direction: column;
        }

        * {
            box-sizing: border-box;
            font-family: var(--font);
            cursor: default;
        }

        /* Response area */

        .response-container {
            flex: 1;
            min-height: 100px;
            min-width: 0;
            overflow-wrap: anywhere;
            overflow-y: auto;
            font-size: var(--response-font-size, 15px);
            line-height: var(--line-height);
            background: transparent;
            padding: 12px 18px;
            text-shadow: var(--hud-text-shadow);
            scroll-behavior: auto;
            user-select: text;
            cursor: text;
            color: var(--text-primary);
        }

        .route-note { color:color-mix(in srgb, var(--text-primary) 55%, var(--text-secondary)); font-size:13px; overflow-wrap:anywhere; margin-bottom:6px; }
        .speech-review { flex:none; padding:8px 14px; border-bottom:1px solid var(--border); max-height:42vh; overflow:auto; }
        .speech-review textarea { width:100%; resize:vertical; box-sizing:border-box; background:var(--bg-elevated);
            border:1px solid var(--border-strong); border-radius:6px; color:inherit; font:inherit; padding:6px; }
        .response-container .unfinished {
            position: sticky;
            top: 0;
            background: var(--bg-surface);
            color: var(--text-primary);
            font-size: 13px;
            font-weight: 600;
            padding: 4px 8px;
            border-left: 3px solid var(--accent);
        }

        .response-container * {
            user-select: text;
            cursor: text;
        }

        .response-container a {
            cursor: pointer;
        }


        /* ── Markdown ── */

        .response-container h1,
        .response-container h2,
        .response-container h3,
        .response-container h4,
        .response-container h5,
        .response-container h6 {
            margin: 1em 0 0.5em 0;
            color: var(--text-primary);
            font-weight: var(--font-weight-semibold);
        }

        .response-container h1 { font-size: 1.5em; }
        .response-container h2 { font-size: 1.3em; }
        .response-container h3 { font-size: 1.15em; }
        .response-container h4 { font-size: 1.05em; }
        .response-container h5,
        .response-container h6 { font-size: 1em; }

        .response-container p {
            margin: 0.6em 0;
            color: var(--text-primary);
        }

        .response-container ul,
        .response-container ol {
            margin: 0.6em 0;
            padding-left: 1.5em;
            color: var(--text-primary);
        }

        .response-container li {
            margin: 0.3em 0;
        }

        .response-container blockquote {
            margin: 0.8em 0;
            padding: 0.5em 1em;
            border-left: 2px solid var(--border-strong);
            background: var(--bg-surface);
            border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
        }

        .response-container code {
            background: var(--bg-elevated);
            padding: 0.15em 0.4em;
            border-radius: var(--radius-sm);
            font-family: var(--font-mono);
            font-size: 0.85em;
        }

        .response-container pre {
            background: var(--bg-surface);
            border: 1px solid var(--border);
            border-radius: var(--radius-md);
            padding: var(--space-md);
            white-space: pre-wrap;
            overflow-wrap: anywhere;
            margin: 0.8em 0;
        }

        .response-container pre code {
            background: none;
            padding: 0;
        }

        .response-container a {
            color: var(--accent);
            text-decoration: underline;
            text-underline-offset: 2px;
        }

        .response-container strong,
        .response-container b {
            font-weight: var(--font-weight-semibold);
        }

        .response-container hr {
            border: none;
            border-top: 1px solid var(--border);
            margin: 1.5em 0;
        }

        .response-container table {
            border-collapse: collapse;
            width: 100%;
            table-layout: fixed;
            margin: 0.8em 0;
        }

        .response-container th,
        .response-container td {
            border: 1px solid var(--border);
            padding: var(--space-sm);
            text-align: left;
        }

        .response-container th {
            background: var(--bg-surface);
            font-weight: var(--font-weight-semibold);
        }

        .response-container::-webkit-scrollbar {
            width: 6px;
        }

        .response-container::-webkit-scrollbar-track {
            background: transparent;
        }

        .response-container::-webkit-scrollbar-thumb {
            background: var(--border-strong);
            border-radius: 3px;
        }

        .response-container::-webkit-scrollbar-thumb:hover {
            background: #444444;
        }

        /* ── Response navigation strip ── */

        .response-nav {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: var(--space-sm);
            padding: var(--space-xs) var(--space-md);
            border-top: 1px solid var(--border);
            background: transparent;
        }

        .nav-btn {
            background: none;
            border: none;
            color: var(--text-muted);
            cursor: pointer;
            padding: var(--space-xs);
            border-radius: var(--radius-sm);
            display: flex;
            align-items: center;
            justify-content: center;
        }

        .nav-btn:hover:not(:disabled) {
            color: var(--text-primary);
        }

        .nav-btn:disabled {
            opacity: 0.25;
            cursor: default;
        }

        .nav-btn svg {
            width: 14px;
            height: 14px;
        }

        .response-counter {
            font-size: var(--font-size-xs);
            color: var(--text-muted);
            font-family: var(--font-mono);
            min-width: 40px;
            text-align: center;
        }

        /* ── Bottom input bar ── */

        .input-bar {
            display: flex;
            align-items: center;
            gap: var(--space-sm);
            padding: var(--space-md);
            background: transparent;
        }

        .input-bar-inner {
            display: flex;
            align-items: center;
            flex: 1;
            background: var(--bg-elevated);
            border: 1px solid var(--border);
            min-width: 0;
            border-radius: 12px;
            padding: 6px 10px;
            min-height: 36px;
            height: auto;
            transition: border-color var(--transition);
        }

        .input-bar-inner:focus-within {
            border-color: var(--accent);
        }

        .input-bar-inner textarea {
            flex: 1;
            background: none;
            color: var(--text-primary);
            border: none;
            padding: 0;
            font-size: var(--font-size-sm);
            font-family: var(--font);
            height: 100%;
            outline: none;
            min-width: 0;
            width: 100%;
            resize: vertical;
            min-height: 24px;
            max-height: 120px;
            user-select: text;
        }

        .input-bar-inner textarea::placeholder {
            color: var(--text-muted);
        }

        .analyze-btn {
            position: relative;
            background: var(--bg-elevated);
            border: 1px solid var(--border);
            color: var(--text-primary);
            cursor: pointer;
            font-size: var(--font-size-xs);
            font-family: var(--font-mono);
            white-space: nowrap;
            padding: var(--space-xs) var(--space-md);
            border-radius: 100px;
            height: 32px;
            display: flex;
            align-items: center;
            gap: 4px;
            transition: border-color var(--transition);
            flex-shrink: 0;
            overflow: hidden;
        }

        .analyze-btn:hover:not(.analyzing) {
            border-color: var(--accent);
            background: var(--bg-surface);
        }

        .analyze-btn.analyzing {
            cursor: default;
            border-color: transparent;
        }

        .analyze-btn-content {
            display: flex;
            align-items: center;
            gap: 4px;
            transition: opacity 0.4s ease;
            z-index: 1;
            position: relative;
        }

        .analyze-btn.analyzing .analyze-btn-content { opacity: 0.65; }

        .send-btn, .copy-btn {
            border: 1px solid var(--border-strong); border-radius: 8px;
            background: var(--bg-elevated); color: var(--text-primary);
            padding: 7px 10px; cursor: pointer; flex-shrink: 0;
        }
        .send-btn:disabled { opacity: 0.5; cursor: default; }
        button:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        .composer-state { padding: 0 16px 6px; font-size: 13px; color: var(--text-secondary); }
        .composer-state.error { color: var(--danger); user-select: text; }
        .response-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 16px; flex-shrink: 0; }
        .response-toolbar .response-nav { padding: 0; border: 0; }
        .input-bar { flex-shrink: 0; flex-wrap: wrap; }
        .input-bar-inner { flex-basis: 240px; }
        @media (max-width: 540px) {
            .input-bar { display: grid; grid-template-columns: minmax(0, 1fr) auto; padding: 8px; gap: 6px; }
            .input-bar-inner { flex-basis: auto; }
            .input-bar > .copy-btn { grid-column: 1 / -1; justify-self: end; }
        }

        @media (prefers-reduced-motion: reduce) { * { animation: none !important; scroll-behavior: auto !important; } }
        .attach-area { display:flex; align-items:center; gap:6px; }
        .preview-dialog { box-sizing:border-box; padding:0; width:min(860px, calc(100vw - 24px)); height:min(500px, calc(100vh - 24px));
            background:var(--bg-app); color:var(--text-primary); border:1px solid var(--border-strong); border-radius:14px;
            max-width:none; max-height:none; overflow:auto; -webkit-app-region:no-drag; font-size:13px; }
        .preview-dialog[open] { display:grid; grid-template-columns:minmax(0, 1.2fr) minmax(244px, 1fr); grid-template-rows:auto minmax(204px, 1fr); }
        .preview-dialog::backdrop { background:rgb(0 0 0 / .58); }
        .preview-dialog header { grid-column:1 / -1; display:flex; align-items:center; padding:11px 16px; gap:12px; border-bottom:1px solid var(--border); }
        .preview-dialog h2 { font:600 16px var(--font); margin:0 auto 0 0; }
        .preview-dialog header span, .preview-dialog p { color:var(--text-secondary); line-height:1.45; margin:0; }
        .crop-pane, .question-pane { min-width:0; min-height:0; display:flex; flex-direction:column; padding:14px; gap:10px; }
        .crop-pane { background:var(--bg-surface); border-right:1px solid var(--border); }
        .answer-sources, .source-picker { font-size:13px; overflow-wrap:anywhere; line-height:1.45; }
        .answer-sources summary { cursor:pointer; font-weight:600; padding:5px 0; }
        .answer-sources details div, .source-text { white-space:pre-wrap; user-select:text; padding:8px; background:var(--bg-elevated); }
        .source-picker { grid-column:1; grid-row:2; padding:10px; min-height:0; overflow:auto; }
        .source-picker > * { display:block; margin-bottom:8px; }
        .source-picker .preview-actions { display:flex; }
        .source-hit { display:block; width:100%; text-align:left; font:inherit; cursor:pointer; color:inherit;
            border:1px solid var(--border-strong); background:var(--bg-elevated); padding:8px; border-radius:8px; }
        .preview-dialog header button { margin:0; font-size:12px; padding:5px 8px; }
        .preview-dialog .crop-pane[hidden] { display:none; }
        .crop-stage { background:#15191f; border-radius:8px; position:relative; flex:1; min-height:0; overflow:hidden; }
        .crop-stage canvas { position:absolute; inset:0; margin:auto; max-width:100%; max-height:100%; touch-action:none; cursor:crosshair; }
        .crop-stage canvas:focus-visible { outline:3px solid #60ddce; outline-offset:-3px; }
        .mask-guide { position:absolute; outline:2px solid white; box-shadow:0 0 0 3px black; background:rgb(0 0 0 / .7); pointer-events:none; }
        .preview-actions { display:flex; align-items:center; gap:10px; justify-content:space-between; }
        .question-pane { overflow:auto; overflow-wrap:anywhere; }
        .question-pane label { font-weight:600; }
        .question-pane textarea { flex:1; box-sizing:border-box; min-height:52px; resize:none; user-select:text; padding:10px;
            background:var(--bg-elevated); border:1px solid var(--border-strong); border-radius:8px; color:inherit; font:14px/1.4 var(--font); }
        .preview-actions button { font-size:13px; min-height:32px; margin:0; }
        .preview-submit { background:#136859; border:1px solid #37897a; color:white; font-weight:600; padding:7px 14px; border-radius:8px; cursor:pointer; }
        .preview-submit:disabled { opacity:.55; cursor:default; }
        /* 200% scaling on a 1024px desktop leaves just 512 CSS pixels.
           Keep the image and confirmation side by side on short displays. */
        @media (max-width:570px) {
            .preview-dialog[open] { grid-template-columns:minmax(0, 1fr) minmax(212px, 1fr); }
            .preview-dialog header { padding:9px 10px; gap:6px; flex-wrap:wrap; }
            .preview-dialog h2 { font-size:15px; }
            .crop-pane, .question-pane { padding:10px; gap:8px; }
            .preview-dialog p { font-size:12px; line-height:1.4; }
            .preview-actions { gap:6px; }
            .preview-actions button { padding:6px 9px; }
        }
        @media (max-width:450px), (max-width:570px) and (min-height:510px) {
            .preview-dialog[open] { grid-template-columns:minmax(0,1fr); grid-template-rows:auto minmax(180px, 1fr) auto; }
        }
        .tools-dialog { position:fixed; inset:12px; width:auto; height:auto; max-width:none; max-height:none; margin:0; padding:0;
            display:flex; flex-direction:column; border:1px solid var(--border-strong); border-radius:12px;
            background:var(--bg-surface); color:var(--text-primary); -webkit-app-region:no-drag; }
        .tools-dialog:not([open]) { display:none; }
        .tools-dialog::backdrop { background:rgb(0 0 0 / .35); }
        .tools-heading { display:flex; align-items:center; gap:8px; padding:10px 14px; flex-shrink:0; border-bottom:1px solid var(--border); }
        .tools-heading h2 { font-size:16px; margin:0 auto 0 0; }
        .tools-heading button, .tools-tab { padding:7px 10px; min-height:32px; font:inherit; font-size:13px; background:var(--bg-elevated); color:var(--text-primary); border:1px solid var(--border); border-radius:6px; cursor:pointer; }
        .tools-tabs { display:flex; flex-wrap:wrap; gap:8px; padding:10px 14px 0; flex-shrink:0; }
        .tools-tab[aria-pressed="true"] { border-color:var(--accent); color:var(--accent); }
        .secondary-body { padding:14px; overflow-y:auto; flex:1; min-height:0; font-size:14px; line-height:1.6; }
        .secondary-body section, .secondary-body p { min-width:0; overflow-wrap:anywhere; }
        .secondary-controls button { min-height:34px; padding:7px 10px; }
        .response-container { padding:10px 16px; line-height:1.5; }
        .response-body > :first-child { margin-top:0; }
        /* Navigation, retries, timers and approval must not move a pointer target. */
        .response-toolbar {
            display:grid; grid-template-columns:144px 1fr 62px 1.22fr 1.5fr 1fr;
            padding:4px 10px; gap:6px; flex:none;
        }
        .response-toolbar > button {
            width:100%; min-width:0; height:32px; white-space:nowrap; justify-content:center; padding:0 3px;
            font-family:var(--font); font-weight:500;
        }
        .response-toolbar .quick-action:not(:disabled) { background:var(--accent); color:var(--bg-app); font-weight:600; }
        .response-toolbar .response-nav { background:var(--bg-surface); border-radius:8px; }
        .response-toolbar .response-counter { color:var(--text-primary); min-width:0; flex:1; white-space:nowrap; overflow:hidden; font-size:12px; }
        .response-toolbar .nav-btn { color:var(--text-primary); }
        .send-btn { width:132px; padding:4px; min-height:28px; font-size:13px; }
        .route-note, .composer-state span, .speech-review, .response-body, .answer-sources:not(:empty) {
            background:var(--bg-app); color:var(--text-primary); border-radius:5px;
        }
        .response-body { width:fit-content; max-width:100%; padding:2px 6px; display:flow-root; }
        .response-body > :last-child { margin-bottom:0; }
        .response-body :is(p, li, blockquote) { unicode-bidi:plaintext; }
        .response-body pre, .response-body table { max-width:100%; overflow:auto; }
        .response-body table { display:block; }
        .response-container .route-note { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; width:fit-content; max-width:100%; padding:0 6px; }
        .composer-state span { padding-inline:4px; }
        .composer-state button { background:var(--bg-app); border-radius:4px; }
        .composer-state.error span { border-inline-start:3px solid currentColor; }
        @media (max-width:620px) {
            .response-toolbar { grid-template-columns:repeat(3,minmax(0,1fr)); gap:3px; padding:3px 6px; }
            .response-toolbar > button { font-size:12px; height:28px; }
            .response-toolbar .nav-btn { min-width:24px; }
        }
        .response-toolbar .nav-btn { flex:none; min-width:32px; min-height:30px; }
        .response-toolbar button { font-size:13px; }
        .response-toolbar .copy-btn:disabled { opacity: 0.55; cursor: default; }
        .response-toolbar .copy-btn { margin-left:0; }
        .response-toolbar .attach-area {
            color:var(--text-primary); border:1px solid var(--accent); font-weight:600;
            background:color-mix(in srgb, var(--accent) 15%, var(--bg-surface)); border-radius:8px; min-height:32px;
        }
        .response-toolbar .response-nav { gap:2px; }
        .input-bar { padding:4px 10px; display:flex; flex-wrap:nowrap; }
        .input-bar-inner { flex-basis:auto; padding:6px 8px; align-items:center; gap:8px; }
        .input-bar-inner textarea { min-height:38px; max-height:100px; height:38px; font-size:14px; line-height:1.4; }
        .analyze-btn { border-radius:8px; padding:7px 10px; height:32px; font-family:var(--font); }
        .composer-state { display:flex; align-items:center; gap:8px; flex:none; height:26px; padding:0 12px 4px; font-size:13px; color:color-mix(in srgb, var(--text-primary) 55%, var(--text-secondary)); }
        .turn-clock { flex:none; font-variant-numeric:tabular-nums; }
        .response-toolbar .analyze-btn { width:150px; max-width:100%; }
        .composer-state button { flex-shrink:0; border:0; padding:2px; text-decoration:underline; color:var(--text-primary); cursor:pointer; font:inherit; }
        .composer-state span { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
        :focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
        .speech-review + .response-container { min-height:0; }
        .response-container a { color:var(--text-primary); text-decoration:underline; }
        .input-bar-inner textarea::placeholder { color:color-mix(in srgb, var(--text-primary) 65%, var(--text-secondary)); }
        .response-toolbar .analyze-btn { border-color:var(--border-strong); }
        .response-toolbar button:disabled { cursor:default; }
        .response-toolbar button:focus-visible, .input-bar-inner:focus-within { outline:2px solid var(--text-primary); outline-offset:-3px; }
        .response-toolbar .quick-action:focus-visible { outline-color:var(--bg-app); }
        .speech-review .compact-pause { display:none; }
        @media (max-height:500px) {
            .speech-review {
                display:grid; grid-template-columns:minmax(0, 1fr) auto; align-items:center;
                gap:3px 10px; padding:4px 12px; font-size:13px;
            }
            .speech-review label { grid-column:1 / -1; }
            .speech-review textarea { height:40px; resize:none; padding:3px 6px; line-height:16px; }
            .speech-review .route-note { display:none; }
            .speech-review .compact-pause { display:inline; }
            .speech-review + .response-container { padding:2px 14px; }
            .speech-review + .response-container .route-note { margin:0; }
        }
        @media (max-height:380px) {
            .input-bar { padding-block:2px; }
            .input-bar-inner { padding-block:2px; min-height:32px; }
            .input-bar-inner textarea { min-height:26px; height:26px; }
            .response-container { min-height:0; padding:3px 10px; line-height:1.3; }
            .response-container .route-note { margin:0; line-height:16px; }
            .speech-review { gap:2px 8px; padding:2px 10px; line-height:16px; }
            .speech-review textarea { height:36px; }
            .speech-review .preview-actions { margin:0; padding:0; }
            .response-container .unfinished { padding-block:1px; }
        }
        @media (forced-colors:active) { button:focus-visible, textarea:focus-visible { outline-color:Highlight; } }
        @media (max-height:400px) { .tools-dialog { inset:8px; } .tools-heading { padding:8px 12px; } .secondary-body { padding:12px; } }
        @media (prefers-reduced-motion:reduce) { *, *::before, *::after { animation:none !important; transition:none !important; scroll-behavior:auto !important; } }
    `;

    static properties = {
        regionSelecting: { state: true },
        preview: { state: true },
        ocr: { state: true },
        sources: { attribute: false }, lookup: { state: true }, attachment: { state: true },
        answerRoute: { attribute: false },
        screenFollowUp: { attribute: false },
        onDismissScreen: { attribute: false },
        pendingSpeech: { attribute: false },
        onDismissSpeech: { type: Function },
        freeaiRoute: { type: String },
        providerMode: { type: String },
        freeaiShareContext: { type: Boolean },
        onOpenKnowledge: { attribute: false },
        responses: { type: Array },
        previousAnswer: { type: Boolean },
        incomplete: { type: Boolean },
        receiving: { type: Boolean },
        currentResponseIndex: { type: Number },
        selectedProfile: { type: String },
        onSendText: { type: Function },
        onCancelText: { attribute: false },
        onAnalyzeScreen: { type: Function },
        onEndSession: { attribute:false }, onHideWindow: { attribute:false }, onShowError: { attribute:false },
        toolsTab: { state:true }, toolsOpen: { state:true },
        shouldAnimateResponse: { type: Boolean },
        isAnalyzing: { type: Boolean, state: true },
        sending: { state: true },
        sendError: { state: true },
        draft: { state: true },
        copyStatus: { state: true },
        analysisError: { state: true },
        grounding: { type: Object },
        audioOff: { type: Boolean },
        answerId: { type: String },
        draftEdited: { type: Boolean },
        textFailure: { attribute: false },
        screenFailure: { attribute: false },
        notice: { state: true },
        screenBlocked: { type: Boolean },
        captureBlocked: { type: Boolean },
        retryBlocked: { type: Boolean },
        shortcut: { type: String },
    };

    constructor() {
        super();
        this.responses = [];
        this.currentResponseIndex = -1;
        this.selectedProfile = 'interview';
        this.onSendText = async () => ({ success: false, error: 'Session is not ready' });
        this.isAnalyzing = false;
        this.sending = false;
        this.sendError = '';
        this.draft = '';
        this.copyStatus = '';
        this.analysisError = '';
        this._analysisController = null;
        this.toolsTab = 'transcript';
        this.toolsOpen = false;
        this._responseScroll = new Map();
    }

    primaryAction() {
        const label = PROFILE_ACTIONS[this.selectedProfile] || 'Explain';
        const command = '/' + label.toLowerCase();
        const needsAnswer = command === '/shorter' || command === '/explain';
        return { command, label, needsAnswer };
    }

    getCurrentResponse() {
        if (this.responses.length && this.currentResponseIndex >= 0) return this.responses[this.currentResponseIndex];
        const guidance = this.audioOff || this.providerMode === 'mistral'
            ? 'Type a question or preview an area before sending. Audio is off.'
            : 'Type a question, speak or preview an area before sending.';
        return `## ${PROFILE_LABELS[this.selectedProfile] || 'General assistant'}\n\n${guidance}`;
    }

    renderMarkdown(content) {
        const text = String(content || '');
        const marked = window.marked;
        if (!marked) return this.escapeText(text);
        try {
            const renderer = new marked.Renderer();
            // Provider HTML is plain text. Escape it before a browser parser
            // can interpret inline handlers, even in a detached document.
            renderer.html = token => this.escapeText(token.text);
            return sanitizeAssistantHtml(marked.parse(text, { breaks: true, gfm: true, renderer }));
        } catch {
            return this.escapeText(text);
        }
    }

    escapeText(text) {
        const node = document.createElement('span');
        node.textContent = text;
        return node.innerHTML;
    }

    async copyResponse() {
        if (this.incomplete || !this.responses.length) return;
        if (this._renderedResponseText !== undefined && (this._renderedResponseText !== this.getCurrentResponse()
            || this._renderedResponseIndex !== this.currentResponseIndex)) {
            this.notice = 'Finish reading the selection before copying the updated answer.';
            return;
        }
        const index = this.currentResponseIndex;
        const id = this.answerId;
        const text = String(this.getCurrentResponse());
        const write = this._copyWrite = {};
        clearTimeout(this._copyTimer);
        let status;
        try {
            await navigator.clipboard.writeText(text);
            status = 'Copied';
        } catch { status = 'Copy failed'; }
        if (this._copyWrite === write && this.currentResponseIndex === index && this.answerId === id && !this.incomplete
            && this.getCurrentResponse() === text && this.isConnected !== false) {
            this.copyStatus = status;
            this._copyTimer = setTimeout(() => { this.copyStatus = ''; }, 1800);
        }
    }

    navigateToPreviousResponse() {
        if (this.currentResponseIndex > 0) {
            this.currentResponseIndex--;
            this.dispatchEvent(
                new CustomEvent('response-index-changed', {
                    detail: { index: this.currentResponseIndex },
                })
            );
            this.requestUpdate();
        }
    }

    navigateToNextResponse() {
        if (this.currentResponseIndex < this.responses.length - 1) {
            this.currentResponseIndex++;
            this.dispatchEvent(
                new CustomEvent('response-index-changed', {
                    detail: { index: this.currentResponseIndex },
                })
            );
            this.requestUpdate();
        }
    }

    scrollResponseUp() {
        const container = this.shadowRoot.querySelector('.response-container');
        if (container) {
            const scrollAmount = container.clientHeight * 0.3;
            container.scrollTop = Math.max(0, container.scrollTop - scrollAmount);
        }
    }

    scrollResponseDown() {
        const container = this.shadowRoot.querySelector('.response-container');
        if (container) {
            const scrollAmount = container.clientHeight * 0.3;
            container.scrollTop = Math.min(container.scrollHeight - container.clientHeight, container.scrollTop + scrollAmount);
        }
    }

    connectedCallback() {
        super.connectedCallback();
        this._contextChanged = () => { if (this.toolsOpen) this.requestUpdate(); };
        window.addEventListener('session-context-changed', this._contextChanged);
        window.addEventListener('realtime-context-changed', this._contextChanged);
        this._selectionChanged = () => this.updateResponseContent();
        document.addEventListener('selectionchange', this._selectionChanged);

        const ipcRenderer = window.electronAPI;
        const covered = () => this.toolsOpen || this.preview || this.regionSelecting
            || this.getRootNode().querySelector('dialog[open]');
        this._cancelKey = event => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat || covered()) return;
            if (this.isAnalyzing) this.cancelAnalysis();
            else if (this.sending) void this.cancelMessage();
            else return;
            event.preventDefault();
        };
        window.addEventListener('keydown', this._cancelKey);
        this.handlePreviousResponse = () => !covered() && this.navigateToPreviousResponse();
        this.handleNextResponse = () => !covered() && this.navigateToNextResponse();
        this.handleScrollUp = () => !covered() && this.scrollResponseUp();
        this.handleScrollDown = () => !covered() && this.scrollResponseDown();

        ipcRenderer.on('navigate-previous-response', this.handlePreviousResponse);
        ipcRenderer.on('navigate-next-response', this.handleNextResponse);
        ipcRenderer.on('scroll-response-up', this.handleScrollUp);
        ipcRenderer.on('scroll-response-down', this.handleScrollDown);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        window.removeEventListener('keydown', this._cancelKey);
        clearInterval(this._clock);
        this._clock = null;
        clearTimeout(this._copyTimer);
        this._copyWrite = null;
        window.removeEventListener('session-context-changed', this._contextChanged);
        window.removeEventListener('realtime-context-changed', this._contextChanged);
        document.removeEventListener('selectionchange', this._selectionChanged);
        this.cancelAnalysis();
        this._previewSelection?.abort();
        this.closePreview();
        if (this.sending) void this.cancelMessage();
        this.shadowRoot.querySelector('.tools-dialog')?.close();


        const ipcRenderer = window.electronAPI;
        if (this.handlePreviousResponse) ipcRenderer.removeListener('navigate-previous-response', this.handlePreviousResponse);
        if (this.handleNextResponse) ipcRenderer.removeListener('navigate-next-response', this.handleNextResponse);
        if (this.handleScrollUp) ipcRenderer.removeListener('scroll-response-up', this.handleScrollUp);
        if (this.handleScrollDown) ipcRenderer.removeListener('scroll-response-down', this.handleScrollDown);
    }

    discardSpeech(held) {
        if (!held || held !== this.pendingSpeech || this.sending) return;
        if (this._failedReview === held.requestId) {
            this._failedReview = null;
            this.sendError = '';
        }
        return this.onDismissSpeech(held);
    }

    async sendReviewedSpeech() {
        const held = this.pendingSpeech;
        if (!held?.text.trim() || this.sending || this.retryBlocked) return;
        this.sending = true;
        this.notice = '';
        this.sendError = '';
        try {
            // Speech is plain text. Never execute a transcribed UI command.
            const result = await this.onSendText(held.text.trim(), held);
            if (result?.success) await this.onDismissSpeech(held);
            else if (result?.cancelled) this.notice = 'Cancelled. Review speech before sending.';
            else this.sendError = result?.error || 'Speech could not be sent.';
        } catch {
            this.sendError = 'Speech could not be sent.';
        } finally {
            this._failedReview = this.sendError ? held.requestId : null;
            this.sending = false;
        }
    }

    renderSpeechReview() {
        const held = this.pendingSpeech;
        if (!held || this.providerMode !== 'freeai') return '';
        return html`<section class="speech-review" aria-label="Review speech">
            <label for="held-speech">Review for FreeAI · ${this.freeaiRoute} · recent turns${this.freeaiShareContext ? ' and shared context' : ''}<span class="compact-pause"> · Transcription paused</span></label>
            <textarea id="held-speech" rows="2" maxlength="32000" .value=${held.text} ?disabled=${this.sending}
                @input=${event => { held.text = event.target.value; this.requestUpdate(); }}></textarea>
            <div class="preview-actions">
                <span class="route-note">Transcription pauses during review.</span>
                <button class="copy-btn" ?disabled=${this.sending} @click=${() => this.discardSpeech(held)}>Discard</button>
                <button class="preview-submit" ?disabled=${this.sending || this.retryBlocked || !held.text.trim()}
                    @click=${this.sendReviewedSpeech}>Send to FreeAI</button>
            </div>
        </section>`;
    }

    async handleSendText(options = {}) {
        if (this.sending || this.retryBlocked) return { success: false, error: 'A message is already in progress' };
        const input = this.shadowRoot.querySelector('#textInput');
        const message = typeof options.retryText === 'string' ? options.retryText : input?.value?.trim() || '';
        if (!message) return { success: false, error: 'Enter a message' };
        this.draft = input.value;
        if (options.draft !== undefined && options.draft !== input.value) {
            input.focus();
            return { success: false, cancelled: true };
        }
        this._failedReview = null;
        this.notice = '';
        this.sending = true;
        const retry = typeof options.retryText === 'string';
        this._sendingScreen = !retry && (message === '/screen' || message === '/region');
        this.sendError = '';
        try {
            const result = retry ? await this.onSendText(message, undefined, options)
                : message === '/screen' ? await this.handleScreenAnswer()
                : message === '/region' ? await selectAndAnalyzeRegion(this)
                    : await this.sendCommand(message, { draft: input.value });
            if (result?.cancelled || result?.failure?.category === 'cancelled') {
                this.notice = 'Cancelled. Your draft is unchanged.';
                return result;
            }
            if (this._sendingScreen && !result?.success) return result;
            if (result?.success !== true) throw new Error(result?.error || 'Message could not be sent');
            if (!options.quick && (options.draft !== undefined ? input.value === options.draft : input.value.trim() === message)) { input.value = ''; this.draft = ''; this._publishDraft(); }
            return result;
        } catch (error) {
            this.sendError = error?.message || String(error);
            return { success: false, error: this.sendError };
        } finally {
            this.sending = false;
            this._sendingScreen = false;
        }
    }

    handleTextKeydown(event) {
        if (event.repeat || event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            void this.handleSendText();
        }
    }

    _publishDraft() {
        this.dispatchEvent(new CustomEvent('draft-changed', { detail: this.draft, bubbles: true, composed: true }));
    }

    cancelAnalysis() {
        this._analysisController?.abort();
    }

    async cancelMessage() {
        if (this._sendingScreen) {
            this.cancelAnalysis();
            if (this.regionSelecting) await window.electronAPI.invoke('cancel-screen-analysis');
            return;
        }
        const result = await this.onCancelText?.();
        if (result?.success === false) this.sendError = result.error || 'Message cancellation failed. Try again.';
    }

    async findSource() {
        const preview = this.preview;
        const question = this.draft.trim();
        if (!preview || !question) return;
        const pending = { message: 'Searching enabled sources…' };
        this.lookup = pending;
        try {
            const result = await window.electronAPI.invoke('knowledge:search', question, { limit: 3, maxChars: 6000 });
            if (preview !== this.preview || pending !== this.lookup || question !== this.draft.trim()) return;
            if (!result?.success) throw new Error();
            this.lookup = result.data.length ? { hits: result.data } : { message: 'No matching excerpt. Try a more specific question.' };
        } catch {
            if (preview === this.preview && pending === this.lookup) this.lookup = { message: 'Search failed. Check your library.' };
        }
    }

    async inspectSource(item) {
        const lookup = this.lookup;
        try {
            const result = await window.electronAPI.invoke('knowledge:excerpt', item.documentId, item.chunkId);
            if (lookup !== this.lookup || !this.preview) return;
            if (!result?.success || !result.data.version) throw new Error();
            const { title, version, startLine, endLine, text } = result.data;
            this.lookup = { reference: { documentId: item.documentId, chunkId: item.chunkId, version, title }, text, startLine, endLine };
        } catch {
            if (lookup === this.lookup) this.lookup = { message: 'Source unavailable. Search again.' };
        }
    }

    renderSourcePicker() {
        const { message, hits, reference, text, startLine, endLine } = this.lookup;
        const allowed = this.providerMode === 'local' || (getContextState().cloudContext?.cloudKnowledgeEnabled === true
            && (this.providerMode !== 'freeai' || this.freeaiShareContext === true));
        return html`<div class="source-picker">
            <div class="preview-actions"><strong>Local library</strong>
                <button class="copy-btn" @click=${() => { this.lookup = null; }}>Back to crop</button></div>
            ${message ? html`<p role="status">${message}</p>` : ''}
            ${hits?.map(item => html`<button class="source-hit" @click=${() => this.inspectSource(item)}>
                <strong>${item.title}</strong><br>${item.text.slice(0, 140)}</button>`)}
            ${reference ? html`<strong>${reference.title} · Lines ${startLine}–${endLine}</strong>
                <div class="source-text">${text}</div>
                ${allowed ? html`<button class="copy-btn" @click=${() => { this.attachment = reference; this.lookup = null; }}>Attach this excerpt</button>`
                    : html`<p>Cloud knowledge sharing is off. You can read this excerpt locally.</p>`}` : ''}
        </div>`;
    }

    async attachArea() {
        if (this.captureBlocked || this.preview || this.regionSelecting || this.isAnalyzing || this.sending || this.screenBlocked) return;
        const selection = new AbortController();
        this._previewSelection = selection;
        this.regionSelecting = true;
        this.analysisError = '';
        try {
            const preview = await contextHalo.previewRegion(this.providerMode, selection.signal);
            if (!preview) return;
            if (selection.signal.aborted || !this.isConnected || preview.provider !== this.providerMode) return preview.discard();
            this.preview = preview;
            preview.signal.addEventListener('abort', () => {
                if (this.preview !== preview) return;
                this.closePreview();
                this.analysisError = 'The preview expired or capture changed. Attach a new area.';
            }, { once: true });
            await this.updateComplete;
            if (this.preview !== preview || preview.signal.aborted) return;
            const dialog = this.shadowRoot.querySelector('.preview-dialog');
            dialog.showModal();
            this._resetMasks = installMaskEditor(preview.canvas, dialog.querySelector('.mask-guide'), preview.signal);
            dialog.querySelector('textarea').focus();
        } catch (error) {
            this.closePreview();
            if (!selection.signal.aborted) this.analysisError = error.message || 'Could not attach this area.';
        } finally {
            this._previewSelection = null;
            this.regionSelecting = false;
        }
    }

    async readPreviewText() {
        const preview = this.preview;
        if (!preview || this.ocr || this.attachment || this.lookup || preview.provider !== 'freeai') return;
        this.ocr = { reading: true, text: '' };
        try {
            const text = await preview.readText();
            if (preview === this.preview && !preview.signal.aborted) this.ocr = { text };
        } catch (error) {
            if (preview === this.preview && !preview.signal.aborted) this.ocr = { text: '', error: error.message };
        }
    }

    closePreview() {
        const preview = this.preview;
        if (!preview) return;
        this.preview = null;
        this.ocr = null;
        this.lookup = this.attachment = null;
        this._resetMasks = null;
        this.shadowRoot.querySelector('.preview-dialog')?.close();
        preview.discard();
    }

    async submitPreview() {
        const preview = this.preview;
        const question = this.draft.trim();
        const source = this.attachment;
        const reviewedText = this.ocr?.text.trim();
        if (this.ocr && (!reviewedText || source || this.ocr.reading)) return;
        if (this.lookup || !preview || !question || this.isAnalyzing || this.screenBlocked || this.sending) return;
        if (preview.provider !== this.providerMode || preview.signal.aborted) {
            this.closePreview();
            this.analysisError = 'The destination or capture changed. Attach a new area.';
            return;
        }
        this.preview = null;
        this.ocr = null;
        this.lookup = this.attachment = null;
        this._resetMasks = null;
        this.shadowRoot.querySelector('.preview-dialog')?.close();
        try {
            const result = await this.handleScreenAnswer({ preview, question, source, reviewedText });
            if (result?.success && this.draft.trim() === question && this.isConnected) {
                this.draft = '';
                this._publishDraft();
            }
        } finally { preview.discard(); }
    }

    renderPreview() {
        if (!this.preview) return null;
        const { canvas, provider } = this.preview;
        const destination = { byok: 'Gemini', groq: 'Groq', mistral: 'Mistral', freeai: this.ocr ? 'FreeAI' : 'FreeAI Coding', local: 'Local AI' }[provider];
        return html`<dialog class="preview-dialog" aria-labelledby="preview-title" @cancel=${this.closePreview}>
            <header>
                <h2 id="preview-title">Ask about this area</h2>
                <span>${canvas.width} × ${canvas.height} px</span>
                ${this.ocr ? html`<button class="copy-btn" ?disabled=${this.ocr.reading} @click=${() => { this.ocr = null; }}>Back to image</button>`
                    : this.attachment ? html`<button class="copy-btn" @click=${() => { this.attachment = null; }}>Remove source</button>`
                    : html`<button class="copy-btn" ?disabled=${!this.draft.trim() || Boolean(this.lookup)}
                        @click=${this.findSource}>Find source</button>`}
            </header>
            ${this.lookup ? this.renderSourcePicker() : ''}
            ${this.ocr ? html`<div class="question-pane">
                <label for="ocr-text">Review recognized text</label>
                <textarea id="ocr-text" maxlength="12000" .value=${this.ocr.text} ?disabled=${this.ocr.reading}
                    @input=${event => { this.ocr = { text: event.target.value }; }}></textarea>
                <p role="status">${this.ocr.reading ? 'Reading on this PC…' : this.ocr.error || 'Check for mistakes and remove sensitive details.'}</p>
            </div>` : ''}
            <div class="crop-pane" ?hidden=${Boolean(this.lookup || this.ocr)}>
                <div class="crop-stage">${canvas}<span class="mask-guide" hidden></span></div>
                <div class="preview-actions">
                    <p>Drag to mask, or use arrows and Space.</p>
                    <button class="copy-btn" type="button" @click=${() => this._resetMasks?.()}>Reset masks</button>
                </div>
            </div>
            <div class="question-pane">
                <label for="area-question">Question for ${destination}${provider === 'freeai' && this.ocr ? ' · ' + this.freeaiRoute : ''}</label>
                ${provider === 'freeai' && !this.ocr && !this.attachment && !this.lookup
                    ? html`<button class="copy-btn" @click=${this.readPreviewText}>Read text on this PC</button>` : ''}
                <textarea id="area-question" rows="3" maxlength="32000" placeholder="What should I check here?"
                    .value=${this.draft} @input=${event => { this.draft = event.target.value; this.lookup = this.attachment = null; this._publishDraft(); }}></textarea>
                <p>${this.ocr ? 'Send only the edited text and question. The image stays on this PC.'
                    : this.attachment ? `Include [S1] · ${this.attachment.title.slice(0, 45)} with this crop and question.`
                    : 'Send only the crop and question. The image expires in 2 minutes.'} History saves text only. Previewing keeps active audio running.</p>
                <div class="preview-actions">
                    <button type="button" class="copy-btn" @click=${this.closePreview}>Cancel</button>
                    <button type="button" class="preview-submit" @click=${this.submitPreview}
                        ?disabled=${Boolean(this.lookup) || !this.draft.trim() || this.sending || this.screenBlocked || this.captureBlocked
                            || Boolean(this.ocr && !this.ocr.text.trim())}>${this.ocr ? 'Send text to ' : 'Send to '}${destination}</button>
                </div>
            </div>
        </dialog>`;
    }

    async handleScreenAnswer(options = {}) {
        if (this.captureBlocked || this.preview || this._previewSelection) return { success: false, cancelled: true };
        if (this.isAnalyzing || this.screenBlocked) return { success: false, error: 'Screen analysis is already running' };
        const controller = new AbortController();
        this._analysisController = controller;
        this.isAnalyzing = true;
        this.notice = '';
        this.analysisError = '';
        try {
            if (!this.onAnalyzeScreen && typeof contextHalo.captureManualScreenshot !== 'function') throw new Error('Screen capture is not ready.');
            const captureOptions = { signal: controller.signal, region: options.region };
            if (options.preview) Object.assign(captureOptions, { preview: options.preview, question: options.question, source: options.source, reviewedText: options.reviewedText });
            const result = this.onAnalyzeScreen ? await this.onAnalyzeScreen(captureOptions) : await contextHalo.captureManualScreenshot(null, captureOptions);
            if (result?.cancelled || result?.failure?.category === 'cancelled') {
                this.notice = 'Screen analysis cancelled. Your draft is unchanged.';
                return { ...result, cancelled: true };
            }
            if (result?.success !== true) throw new Error(result?.error || 'Screen analysis failed.');
            if ('text' in result && !String(result.text || '').trim()) throw new Error('The provider returned no answer. Review model settings and retry.');
            return result;
        } catch (error) {
            if (controller.signal.aborted) this.notice = 'Screen analysis cancelled. Your draft is unchanged.';
            else this.analysisError = error?.message || 'Screen analysis failed.';
            return { success: false, ...(controller.signal.aborted ? { cancelled: true } : {}), error: this.analysisError };
        } finally {
            if (this._analysisController === controller) this._analysisController = null;
            this.isAnalyzing = false;
        }
    }

    handleResponseLink(event) {
        const anchor = event.target?.closest?.('a[href]');
        if (!anchor) return;
        event.preventDefault();
        event.stopPropagation();
        void window.electronAPI.invoke('open-external', anchor.href).catch(() => {
            this.sendError = 'This source link could not be opened.';
        });
    }

    scrollToBottom() {
        setTimeout(() => {
            const container = this.shadowRoot.querySelector('.response-container');
            if (container) {
                container.scrollTop = container.scrollHeight;
            }
        }, 0);
    }

    firstUpdated() {
        super.firstUpdated();
        this.updateResponseContent();
    }

    updated(changedProperties) {
        super.updated(changedProperties);
        if (changedProperties.has('isAnalyzing') || changedProperties.has('sending')) {
            const active = this.isAnalyzing || this.sending;
            const now = Date.now();
            if (changedProperties.has('isAnalyzing')) this._screenStarted = now;
            if (changedProperties.has('sending')) this._messageStarted = now;
            clearInterval(this._clock);
            // Updating only this clock avoids re-rendering a long answer every second.
            const tick = () => {
                const clock = this.shadowRoot.querySelector('.turn-clock');
                const since = this.isAnalyzing ? this._screenStarted : this._messageStarted;
                if (clock) clock.textContent = Math.max(0, Math.floor((Date.now() - since) / 1000)) + 's · Esc';
            };
            this._clock = active ? setInterval(tick, 1000) : null;
            if (active) tick();
        }
        if (changedProperties.has('currentResponseIndex') || changedProperties.has('answerId')
            || this._renderedResponseText !== this.getCurrentResponse() || this.incomplete) {
            this._copyWrite = null;
            this.copyStatus = '';
        }
        if (['responses', 'currentResponseIndex', 'sources', 'audioOff', 'selectedProfile'].some(key => changedProperties.has(key))) {
            this.updateResponseContent();
        }
    }

    canFollowResponse() {
        const container = this.shadowRoot.querySelector('#responseContainer');
        if (!container) return true;
        const body = container.querySelector('.response-body');
        const selection = this.shadowRoot.getSelection?.() || document.getSelection?.();
        const reading = body?.contains(this.shadowRoot.activeElement)
            || (selection && !selection.isCollapsed && body?.contains(selection.anchorNode));
        return !reading && container.scrollHeight - container.scrollTop - container.clientHeight < 24;
    }

    updateResponseContent() {
        const container = this.shadowRoot.querySelector('#responseContainer');
        if (!container) return;
        const currentResponse = this.getCurrentResponse();
        const index = this.currentResponseIndex;
        const sameBody = this._renderedResponseText === currentResponse && this._renderedResponseIndex === index;
        if (sameBody && this._renderedSources === this.sources) return;
        const body = container.querySelector('.response-body');
        if (!body) return;
        // Do not destroy a keyboard-focused source link or an active text selection.
        const selection = this.shadowRoot.getSelection?.() || document.getSelection?.();
        if (this._renderedResponseIndex === index && (body.contains(this.shadowRoot.activeElement)
            || (selection && !selection.isCollapsed && body.contains(selection.anchorNode)))) return;
        const previousTop = container.scrollTop;
        const switching = this._renderedResponseIndex !== index;
        const nearBottom = container.scrollHeight - previousTop - container.clientHeight < 24;
        this._responseScroll ||= new Map();
        if (switching && this._renderedResponseIndex !== undefined) this._responseScroll.set(this._renderedResponseIndex, previousTop);
        if (!sameBody) body.innerHTML = this.renderMarkdown(currentResponse);
        const references = this.shadowRoot.querySelector('.answer-sources');
        if (references) showReferences(references, this.sources, currentResponse);
        this._renderedSources = this.sources;
        container.scrollTop = switching ? this._responseScroll.get(index) || 0 : nearBottom ? container.scrollHeight : previousTop;
        this._renderedResponseIndex = index;
        if (this.answerId && currentResponse.trim() && this._timedAnswer !== this.answerId) {
            this._timedAnswer = this.answerId;
            this.onAnswerRendered?.(this.answerId);
        }
        this._renderedResponseText = currentResponse;
        if (this.shouldAnimateResponse) this.dispatchEvent(new CustomEvent('response-animation-complete', { bubbles:true, composed:true }));
    }

    async openTools() {
        this.toolsOpen = true;
        await this.updateComplete;
        const dialog = this.shadowRoot.querySelector('.tools-dialog');
        if (this.isConnected && dialog && !dialog.open) {
            dialog.showModal();
            dialog.querySelector('.tools-tab[aria-pressed="true"]')?.focus();
        }
    }

    closeTools() {
        this.shadowRoot.querySelector('.tools-dialog')?.close();
        this.toolsOpen = false;
    }

    openKnowledge() {
        this.closeTools();
        this.onOpenKnowledge?.();
    }

    analyzeRegion() {
        this.closeTools();
        return selectAndAnalyzeRegion(this);
    }

    sendCommand(command, intent) {
        if (/^\/(shorter|explain)(?:\s|$)/i.test(command)) {
            if (!this.answerId || this.incomplete || this.grounding) {
                return { success: false, error: 'Select a completed answer without Search grounding for this action.' };
            }
            intent.answerId = this.answerId;
        }
        const message = expandQuickCommand(command) || command;
        if (message.length > 32000) return { success: false, error: 'Shorten the command and try again.' };
        return this.onSendText(message, undefined, intent);
    }

    async runQuickCommand(command) {
        // Toolbar commands never overwrite a composed draft.
        if (this.sending || this.retryBlocked) return;
        if (this.toolsOpen) this.closeTools();
        this._failedReview = null;
        this.notice = '';
        this.sending = true; this.sendError = '';
        try {
            const result = await this.sendCommand(command, { quick: true });
            if (result?.cancelled) { this.notice = 'Quick request cancelled.'; return; }
            if (!result?.success) throw new Error(result?.error || 'The request failed. Try again.');
        } catch (error) { this.sendError = error.message; }
        finally { this.sending = false; }
    }

    renderSecondary() {
        // Do not map the full transcript on each response token while Tools is closed.
        const realtime = getRealtimeState();
        const { sessionPack: pack, captureState } = getContextState();
        return html`<dialog class="tools-dialog secondary-panels" aria-labelledby="tools-title" @close=${() => { this.toolsOpen = false; }}>
            <div class="tools-heading"><h2 id="tools-title">Session tools</h2>
                <button type="button" aria-haspopup="dialog" @click=${() => this.onEndSession?.()}>End session</button>
                <button type="button" @click=${() => { this.closeTools(); this.onHideWindow?.(); }}>Hide</button>
                <button type="button" aria-label="Close session tools" @click=${this.closeTools}>Close</button></div>
            <div class="tools-tabs" role="group" aria-label="Tool workspace">
                <button type="button" class="tools-tab phase3-transcript-toggle" aria-pressed=${this.toolsTab === 'transcript' ? 'true' : 'false'} @click=${() => { this.toolsTab = 'transcript'; }}>Transcript</button>
                <button type="button" class="tools-tab phase3-context-toggle" aria-pressed=${this.toolsTab === 'context' ? 'true' : 'false'} @click=${() => { this.toolsTab = 'context'; }}>Context</button>
                <button type="button" class="tools-tab" aria-pressed=${this.toolsTab === 'actions' ? 'true' : 'false'} @click=${() => { this.toolsTab = 'actions'; }}>Actions</button>
                <button type="button" class="tools-tab" @click=${this.openKnowledge}>Knowledge Library</button>
            </div>
            <div class="secondary-body" tabindex="0" aria-label=${`${this.toolsTab} workspace`}>
                ${!this.toolsOpen ? '' : this.toolsTab === 'transcript' ? html`
                    <section class="phase3-transcript-history" aria-label="Live transcript">
                        ${(realtime.transcriptEntries || []).length ? realtime.transcriptEntries.map(entry => html`<p class="phase3-transcript-entry"><time>${new Date(entry.timestamp).toLocaleTimeString()}</time>${entry.text}</p>`) : html`<p>${this.audioOff ? 'Audio is off for this session.' : 'No speech has been transcribed yet.'}</p>`}
                        ${realtime.interimTranscript ? html`<p class="phase3-transcript-entry">${realtime.interimTranscript.text} (in progress)</p>` : ''}
                    </section>
                    <div class="secondary-controls" role="group" aria-label="Mark an important moment">${MARKER_TYPES.map(marker => html`
                        <button type="button" @click=${() => addMarker(marker.id)}>${marker.label}</button>`)}</div>
                    ${realtime.notice ? html`<p role="status">${realtime.notice}</p>` : ''}
                ` : this.toolsTab === 'context' ? html`
                    <section class="phase3-context-inspector" aria-label="Included session context">
                        <h3>${pack.title || 'Untitled session'}</h3><p class="context-preview">${pack.goal || 'No session goal added.'}</p>
                        <p class="context-preview">${pack.notes || 'No context notes added.'}</p>
                        <p class="context-preview">${pack.clipboardText ? `Clipboard context: ${pack.clipboardText}` : 'Clipboard context is not included.'}</p>
                    </section>
                ` : html`
                    <p class="context-source">Selected capture: ${captureState?.label || 'Display hosting ContextHalo'}</p>
                    <div class="secondary-controls phase3-capture-tools"><button type="button" ?disabled=${this.captureBlocked || this.isAnalyzing || this.regionSelecting || this.screenBlocked} @click=${this.analyzeRegion}>${this.regionSelecting ? 'Selecting region...' : 'Send region now'}</button></div>
                    <h3>Quick requests</h3><p>These do not replace the draft in your composer.</p>
                    <div class="secondary-controls" role="group" aria-label="Quick requests">${[['/say', 'What to say'], ['/shorter', 'Shorter'], ['/explain', 'Explain'], ['/recap', 'Recap'], ['/actions', 'Actions'], ['/decisions', 'Decisions'], ['/questions', 'Questions']].map(([command, label]) => html`
                        <button type="button" ?disabled=${this.sending || this.retryBlocked} @click=${() => this.runQuickCommand(command)}>${label}</button>`)}</div>
                `}
                ${realtime.error ? html`<p role="alert">${realtime.error}</p>` : ''}
            </div>
        </dialog>`;
    }

    render() {
        const { command, label, needsAnswer } = this.primaryAction();
        const textIssue = this.sendError || this.textFailure?.message;
        const screenIssue = this.analysisError || this.screenFailure?.message;
        const previous = this.previousAnswer && !this.incomplete && (textIssue || screenIssue || this.notice || this.sending || this.isAnalyzing);
        const route = this.answerRoute;
        const model = !route ? '' : route.reportedModel !== undefined
            ? `Requested ${route.requestedModel} · Reported ${route.reportedModel || 'undisclosed'}` : `Model · ${route.requestedModel}`;
        const edited = this.textFailure && this.draftEdited && this.draft.trim();
        const status = this.isAnalyzing || this.sending
            ? this.isAnalyzing && this.sending && !this._sendingScreen ? 'Screen and message in progress…'
                : this.receiving ? 'Receiving answer…' : this.isAnalyzing ? 'Analyzing screen…' : 'Waiting for answer…'
            : this.notice || (textIssue && screenIssue ? 'Message and screen need attention.'
                : this._failedReview && textIssue ? 'Speech not sent. Review before sending.'
                    : edited ? 'Draft changed. Send uses the edited message.' : textIssue ? 'Message not sent. Your draft is kept.' : screenIssue ? 'Screen analysis needs attention.' : this.screenFollowUp
                    ? 'Screen context until ' + new Date(this.screenFollowUp.expiresAt).toLocaleTimeString()
                    : 'Enter to send. Shift+Enter for a new line.');

        return html`
            ${this.renderSecondary()}
            ${this.renderPreview()}
            ${this.renderSpeechReview()}
            <div class="response-container" id="responseContainer" aria-label="Assistant response" tabindex="0" @click=${this.handleResponseLink} @focusout=${() => queueMicrotask(() => this.updateResponseContent())}>
                ${this.incomplete ? html`<div role="status" class="unfinished">${this.receiving ? 'Receiving answer…' : 'Incomplete · Not saved to History'}</div>`
                    : previous || model ? html`<div class="route-note" title=${model}>${previous ? 'Previous answer' + (model ? ' · ' : '') : ''}${model}</div>` : ''}
                <div class="response-body"></div><grounding-sources .grounding=${this.grounding}></grounding-sources><div class="answer-sources"></div></div>
            <div class="response-toolbar">
                <div class="response-nav">
                    <button class="nav-btn" @click=${this.navigateToPreviousResponse} ?disabled=${this.currentResponseIndex <= 0} title="Previous response" aria-label="Previous response">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor">
                            <path fill-rule="evenodd" d="M11.78 5.22a.75.75 0 0 1 0 1.06L8.06 10l3.72 3.72a.75.75 0 1 1-1.06 1.06l-4.25-4.25a.75.75 0 0 1 0-1.06l4.25-4.25a.75.75 0 0 1 1.06 0Z" clip-rule="evenodd" />
                        </svg>
                    </button>
                    <span class="response-counter" title=${`Answer ${this.currentResponseIndex + 1} of ${this.responses.length}`}>
                        ${this.currentResponseIndex + 1} / ${this.responses.length}</span>
                    <button class="nav-btn" @click=${this.navigateToNextResponse} ?disabled=${this.currentResponseIndex >= this.responses.length - 1} title="Next response" aria-label="Next response">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor">
                            <path fill-rule="evenodd" d="M8.22 5.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.75.75 0 0 1-1.06-1.06L11.94 10 8.22 6.28a.75.75 0 0 1 0-1.06Z" clip-rule="evenodd" />
                        </svg>
                    </button>
                </div>
                <button type="button" class="copy-btn quick-action" @click=${() => this.runQuickCommand(command)}
                    title=${needsAnswer ? `${label} the selected answer` : `${label} for this session`}
                    ?disabled=${this.sending || this.retryBlocked || (needsAnswer && (!this.answerId || this.incomplete || this.grounding))}>${label}</button>
                <button type="button" class="copy-btn tools-open" aria-haspopup="dialog" aria-expanded=${this.toolsOpen ? 'true' : 'false'} @click=${this.openTools}>Tools</button>
                <button type="button" class="copy-btn attach-area" aria-haspopup="dialog" title="Preview a region and mask private details before sending"
                    ?disabled=${this.captureBlocked || this.screenBlocked || this.regionSelecting || this.isAnalyzing || this.sending}
                    @click=${this.attachArea}>${this._previewSelection ? 'Selecting…' : 'Preview area'}</button>
                <button type="button" class="analyze-btn" ?disabled=${!this.isAnalyzing && (this.captureBlocked || this.screenBlocked || this.regionSelecting)}
                    @click=${() => this.isAnalyzing ? this.cancelAnalysis() : this.handleScreenAnswer()}
                    title=${this.isAnalyzing ? 'Cancel screen analysis' : `Send the selected screen${this.providerMode === 'freeai' ? ' to FreeAI Coding' : ''} immediately, without a preview (${this.shortcut || 'Ctrl+Enter'})`}>${this.isAnalyzing ? 'Cancel analysis' : 'Send screen now'}</button>
                <button class="copy-btn copy-answer" aria-label="Copy response" @click=${this.copyResponse} ?disabled=${this.incomplete || !this.responses.length}>${this.copyStatus || 'Copy'}</button>
            </div>

            <div class="input-bar">
                <div class="input-bar-inner">
                    <textarea id="textInput" rows="2" maxlength="32000"
                        aria-label="Ask about this live session" placeholder=${this.providerMode === 'freeai' && this.freeaiRoute === 'smart'
                            ? 'Ask Smart or start with /chat, /code or /reason' : 'Ask about this live session...'}
                        .value=${this.draft} @input=${event => { this.draft = event.target.value; this.sendError = this.notice = ''; this._publishDraft(); }}
                        @keydown=${this.handleTextKeydown}></textarea>
                    <button type="button" class="send-btn" aria-label=${this.sending ? 'Cancel message' : edited ? 'Send edited message' : 'Send message'}
                        ?disabled=${!this.sending && (this.retryBlocked || !this.draft.trim())}
                        @click=${() => this.sending ? this.cancelMessage() : this.handleSendText()}>${this.sending ? 'Cancel message' : edited ? 'Send edited' : 'Send'}</button>
                </div>
            </div>
            <div class="composer-state ${textIssue || screenIssue ? 'error' : ''}">
                ${this.isAnalyzing || this.sending ? html`<span class="turn-clock" aria-hidden="true" title="Escape cancels the screen request first">0s · Esc</span>` : ''}
                <span role="status" title=${status}>${this.copyStatus || status}</span>
                ${this.screenFollowUp ? html`<button type="button" @click=${this.onDismissScreen}
                    aria-label="Clear screen context for follow-ups">Clear screen context</button>` : ''}
                ${textIssue ? html`<button type="button" @click=${() => this.onShowError?.(textIssue, 'text')}>Message details</button>` : ''}
                ${screenIssue ? html`<button type="button" @click=${() => this.onShowError?.(screenIssue, 'screen')}>Screen details</button>` : ''}
            </div>
        `;
    }
}

customElements.define('assistant-view', AssistantView);
