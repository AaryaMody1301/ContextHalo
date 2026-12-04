function gemini4GeneratePolicy(thinkingLevels, defaultThinking, paidOnly = false) {
    return Object.freeze({
        lifecycle: 'stable',
        route: 'generate',
        roles: Object.freeze(['text', 'screen']),
        inputs: Object.freeze(['text', 'image', 'video', 'audio', 'pdf']),
        outputs: Object.freeze(['text']),
        search: true,
        live: false,
        thinkingLevels: Object.freeze(thinkingLevels),
        defaultThinking,
        paidOnly,
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
        contextHaloCompatibility: 'supported',
    });
}

function livePreviewPolicy({ roles, inputs, thinkingLevels, defaultThinking, outputTokenLimit = 65536, shutdownDate }) {
    return Object.freeze({ lifecycle: 'preview', route: 'live', roles: Object.freeze(roles), inputs: Object.freeze(inputs),
        outputs: Object.freeze(['audio', 'transcription']), search: true, live: true, thinkingLevels: Object.freeze(thinkingLevels),
        defaultThinking, inputTokenLimit: 131072, outputTokenLimit, shutdownDate, contextHaloCompatibility: 'supported' });
}

const GEMINI_MODEL_POLICY = Object.freeze({
    'gemini-4-hydrogen': gemini4GeneratePolicy(['low', 'medium', 'high', 'xhigh'], 'high'),
    'gemini-4-carbon': gemini4GeneratePolicy(['low', 'medium', 'high'], 'medium', true),
    'gemini-4-neon': gemini4GeneratePolicy(['low', 'medium', 'high', 'xhigh'], 'high', true),
    'gemini-4-argon': Object.freeze({ ...gemini4GeneratePolicy(['low', 'medium', 'high'], 'medium', true),
        lifecycle: 'deprecated', replacement: 'gemini-4-carbon', redirectDate: '2026-12-15' }),
    'gemini-3.8-flash': Object.freeze({
        lifecycle: 'stable',
        route: 'generate',
        roles: Object.freeze(['text', 'screen']),
        inputs: Object.freeze(['text', 'image', 'video', 'audio', 'pdf']),
        outputs: Object.freeze(['text']),
        search: true,
        live: false,
        thinkingLevels: Object.freeze(['low', 'medium', 'high']),
        defaultThinking: 'medium',
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
        contextHaloCompatibility: 'supported',
    }),
    'gemini-3.7-flash': Object.freeze({
        lifecycle: 'deprecated',
        replacement: 'gemini-3.8-flash',
        route: 'generate',
        roles: Object.freeze(['text', 'screen']),
        inputs: Object.freeze(['text', 'image', 'video', 'audio', 'pdf']),
        outputs: Object.freeze(['text']),
        search: true,
        live: false,
        thinkingLevels: Object.freeze(['low', 'medium', 'high']),
        defaultThinking: 'medium',
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
        contextHaloCompatibility: 'supported',
    }),
    'gemini-3.6-flash': Object.freeze({
        lifecycle: 'stable',
        route: 'generate',
        roles: Object.freeze(['text', 'screen']),
        inputs: Object.freeze(['text', 'image', 'video', 'audio', 'pdf']),
        outputs: Object.freeze(['text']),
        search: true,
        live: false,
        thinkingLevels: Object.freeze(['minimal', 'low', 'medium', 'high']),
        defaultThinking: 'medium',
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
        contextHaloCompatibility: 'supported',
    }),
    'gemini-3.5-flash': Object.freeze({
        lifecycle: 'deprecated',
        replacement: 'gemini-3.6-flash',
        route: 'generate',
        roles: Object.freeze(['text', 'screen']),
        inputs: Object.freeze(['text', 'image', 'video', 'audio', 'pdf']),
        outputs: Object.freeze(['text']),
        search: true,
        live: false,
        thinkingLevels: Object.freeze(['minimal', 'low', 'medium', 'high']),
        defaultThinking: 'medium',
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
        contextHaloCompatibility: 'supported',
    }),
    'gemini-3.5-flash-lite': Object.freeze({
        lifecycle: 'stable',
        route: 'generate',
        roles: Object.freeze(['text', 'screen']),
        inputs: Object.freeze(['text', 'image', 'video', 'audio', 'pdf']),
        outputs: Object.freeze(['text']),
        search: true,
        live: false,
        thinkingLevels: Object.freeze(['minimal', 'low', 'medium', 'high']),
        defaultThinking: 'minimal',
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
        contextHaloCompatibility: 'supported',
    }),
    'gemini-3.1-flash-lite': Object.freeze({
        lifecycle: 'stable',
        route: 'generate',
        roles: Object.freeze(['text', 'screen']),
        inputs: Object.freeze(['text', 'image', 'video', 'audio', 'pdf']),
        outputs: Object.freeze(['text']),
        search: true,
        live: false,
        thinkingLevels: Object.freeze(['minimal', 'low', 'medium', 'high']),
        defaultThinking: 'minimal',
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
        contextHaloCompatibility: 'supported',
    }),
    'gemini-2.5-flash-lite': Object.freeze({
        lifecycle: 'legacy',
        route: 'generate',
        roles: Object.freeze(['text', 'screen']),
        inputs: Object.freeze(['text', 'image', 'video', 'audio', 'pdf']),
        outputs: Object.freeze(['text']),
        search: true,
        live: false,
        // This generation uses thinkingBudget. Leave the model's default in effect.
        thinkingLevels: Object.freeze([]),
        defaultThinking: 'off',
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
        contextHaloCompatibility: 'supported',
    }),
    'gemini-3.1-flash-live-preview': livePreviewPolicy({
        roles: ['live', 'text', 'screen'], inputs: ['text', 'image', 'audio'],
        thinkingLevels: ['minimal', 'low', 'medium', 'high'], defaultThinking: 'minimal',
    }),
    'gemini-2.5-flash-native-audio-preview-12-2025': livePreviewPolicy({
        roles: ['live', 'text'], inputs: ['text', 'audio', 'video'], thinkingLevels: [], defaultThinking: 'budget-default',
        outputTokenLimit: 8192, shutdownDate: '2027-03-31',
    }),
    'gemini-4-live': Object.freeze({
        lifecycle: 'stable',
        route: 'live',
        roles: Object.freeze(['live', 'text', 'screen']),
        inputs: Object.freeze(['text', 'image', 'audio', 'video']),
        outputs: Object.freeze(['audio', 'transcription']),
        search: true,
        live: true,
        thinkingLevels: Object.freeze(['minimal', 'low', 'medium', 'high']),
        defaultThinking: 'minimal',
        inputTokenLimit: 131072,
        outputTokenLimit: 65536,
        contextHaloCompatibility: 'supported',
    }),
    'gemini-3.8-live': Object.freeze({
        lifecycle: 'stable',
        route: 'live',
        roles: Object.freeze(['live', 'text', 'screen']),
        inputs: Object.freeze(['text', 'image', 'audio', 'video']),
        outputs: Object.freeze(['text', 'audio']),
        search: true,
        live: true,
        thinkingLevels: Object.freeze([]),
        defaultThinking: 'interleaved-fixed',
        inputTokenLimit: 131072,
        outputTokenLimit: 65536,
        contextHaloCompatibility: 'supported',
    }),
    'gemini-3.8-live-extended-thinking': Object.freeze({
        lifecycle: 'stable',
        route: 'live',
        roles: Object.freeze(['live', 'text', 'screen']),
        inputs: Object.freeze(['text', 'image', 'audio', 'video']),
        outputs: Object.freeze(['text', 'audio']),
        search: true,
        live: true,
        thinkingLevels: Object.freeze(['low', 'medium', 'high']),
        inputTokenLimit: 131072,
        outputTokenLimit: 65536,
        requiresInteractionStatus: true,
        asyncFunctionsOnly: true,
        contextHaloCompatibility: 'supported',
    }),
});

const GEMINI_SCREEN_MODEL_IDS = Object.freeze(Object.entries(GEMINI_MODEL_POLICY)
    .filter(([, policy]) => policy.route === 'generate' && policy.roles.includes('screen')
        && ['stable', 'legacy'].includes(policy.lifecycle) && policy.contextHaloCompatibility === 'supported')
    .map(([id]) => id));

const GEMINI_LIVE_SELECTABLE_IDS = Object.freeze(Object.entries(GEMINI_MODEL_POLICY)
    .filter(([, policy]) => policy.route === 'live' && ['stable', 'preview'].includes(policy.lifecycle)
        && policy.contextHaloCompatibility === 'supported')
    .map(([id]) => id));

const GEMINI_LIVE_MAPPED_IDS = Object.freeze(Object.entries(GEMINI_MODEL_POLICY)
    .filter(([, policy]) => policy.route === 'live' && ['stable', 'preview'].includes(policy.lifecycle))
    .map(([id]) => id));

function normalizeGeminiModelId(value) {
    return String(value || '').trim().toLowerCase().replace(/^models\//, '');
}

function geminiModelPolicy(model) {
    return GEMINI_MODEL_POLICY[normalizeGeminiModelId(model)] || null;
}

function geminiModelRouteError(model, route) {
    const id = normalizeGeminiModelId(model);
    const policy = geminiModelPolicy(id);
    if (!/^[a-z0-9][a-z0-9.-]{0,127}$/.test(id)) return 'Enter a valid Gemini model ID in Home.';
    if (route === 'live' && policy?.route === 'generate') return 'Choose a Gemini Live model for live audio. The selected model uses text and screen requests.';
    if (route === 'generate' && (policy?.route === 'live' || /^gemini.*(?:-live(?:-|$)|-native-audio)/.test(id))) {
        return 'Choose a Gemini model for text and screen analysis. The selected model uses the Live API.';
    }
    return '';
}

function geminiCapabilityLabel(model) {
    const policy = geminiModelPolicy(model);
    if (!policy) return '';
    if (policy.lifecycle === 'legacy') return 'Legacy project access · Text/Image · Search';
    if (policy.lifecycle === 'deprecated') return `Deprecated · ${policy.redirectDate ? `Redirects to ${policy.replacement} from ${policy.redirectDate}` : `Google routes requests to ${policy.replacement}`}; select a current model explicitly`;
    if (policy.route === 'live') {
        if (policy.lifecycle === 'preview') return 'Preview · Live audio / text'
            + (policy.roles.includes('screen') ? ' / screen' : ' · Choose a separate screen model')
            + ' · Spoken-answer transcript' + (policy.shutdownDate ? ` · Shuts down ${policy.shutdownDate}` : '');
        if (policy.requiresInteractionStatus) {
            return 'Stable · Live audio / text / screen · Spoken-answer transcript · Extended Thinking';
        }
        return 'Stable · Live audio / text / screen · Spoken-answer transcript · '
            + (policy.defaultThinking === 'minimal' ? 'Fast mode' : 'fixed interleaved thinking');
    }
    const thinking = policy.thinkingLevels.length ? `Thinking ${policy.thinkingLevels.join('/')}` : 'Thinking unavailable';
    return `Stable · ${policy.paidOnly ? 'Paid tier · ' : ''}Text/Image · Search · ${thinking}`;
}

function screenThinkingConfigForModel(model) {
    const policy = geminiModelPolicy(model);
    if (!policy || policy.route !== 'generate' || !policy.roles.includes('screen') || !policy.thinkingLevels.includes('low')) return {};
    return { thinkingConfig: { thinkingLevel: 'low' } };
}

module.exports = {
    GEMINI_MODEL_POLICY,
    GEMINI_SCREEN_MODEL_IDS,
    GEMINI_LIVE_SELECTABLE_IDS,
    GEMINI_LIVE_MAPPED_IDS,
    normalizeGeminiModelId,
    geminiModelPolicy,
    geminiModelRouteError,
    geminiCapabilityLabel,
    screenThinkingConfigForModel,
};
