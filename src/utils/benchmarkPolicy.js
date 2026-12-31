const { allowedGeminiModel, allowedGroqModel } = require('./usageGuard');

function eligible(provider, model, screen) {
    if (!provider.usageGuard) return true;
    if (provider.id === 'groq') return allowedGroqModel(screen ? 'groq-image' : 'groq-text', model);
    if (provider.id === 'gemini') return allowedGeminiModel(model);
    return provider.id === 'local' || provider.id === 'freeai';
}

function cloudRoutes(config) {
    const text = config.geminiHttpModel || 'gemini-4-live';
    const screen = config.geminiScreenModel;
    const mistral = config.mistralModel || 'ministral-8b-2512';
    return [
        { id: 'gemini', text, screen: !screen || screen === 'same-as-text' ? text : screen, intervalMs: 13000 },
        { id: 'groq', text: config.groqModel || 'openai/gpt-oss-120b', screen: config.groqImageModel || 'qwen/qwen3.8-27b', intervalMs: 2100 },
        { id: 'mistral', text: mistral, screen: mistral, intervalMs: 6100 },
    ].map(route => {
        const provider = { ...route, usageGuard: config.usageGuard === true };
        if (!eligible(provider, route.text, false) && !eligible(provider, route.screen, true)) provider.blocked = 'Blocked by Usage Guard.';
        return provider;
    });
}

// The worker only needs the selected models and keys for eligible routes.
function benchmarkInputs(storage, { freeaiOnly, fixtureOnly }) {
    const { usageGuard } = storage.getPreferences(true);
    if (typeof usageGuard !== 'boolean') throw new Error('Usage preferences unavailable');
    if (freeaiOnly) return { freeaiOnly, usageGuard, key: fixtureOnly ? '' : storage.getFreeAiApiKey() };
    const saved = storage.getConfig(true);
    const config = { usageGuard };
    for (const field of ['geminiHttpModel', 'geminiScreenModel', 'groqModel', 'groqImageModel', 'mistralModel']) {
        if (typeof saved[field] === 'string') config[field] = saved[field];
    }
    const keys = {};
    if (!fixtureOnly) {
        const getters = { gemini: 'getApiKey', groq: 'getGroqApiKey', mistral: 'getMistralApiKey' };
        for (const route of cloudRoutes(config)) if (!route.blocked) keys[route.id] = storage[getters[route.id]]();
    }
    return { config, keys };
}

module.exports = { benchmarkInputs, cloudRoutes, eligible };
