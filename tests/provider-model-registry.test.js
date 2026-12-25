const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../src/utils/providerModelRegistry');

const { buildGeminiCatalog, buildGroqCatalog } = registry._test;

test('Gemini 4 Live is discoverable for voice and explicit screen use without entering the HTTP catalog', () => {
    const catalog = buildGeminiCatalog([{ name: 'models/gemini-4-live', supportedGenerationMethods: ['bidiGenerateContent'] }]);
    assert.equal(catalog.live[0].id, 'gemini-4-live');
    assert.equal(catalog.screenLive[0].id, 'gemini-4-live');
    assert.equal(catalog.textLive[0].id, 'gemini-4-live');
    assert.equal(catalog.recommended.text, 'gemini-4-live');
    assert.equal(catalog.screen.length, 0);
    assert.equal(catalog.generate.length, 0);
});

test('Gemini catalog separates Live and generateContent models from API metadata', () => {
    const catalog = buildGeminiCatalog([
        {
            name: 'models/gemini-3.8-live',
            displayName: 'Gemini 3.8 Live',
            supportedGenerationMethods: ['bidiGenerateContent'],
        },
        {
            name: 'models/gemini-3.8-live-extended-thinking',
            displayName: 'Gemini 3.8 Live Extended Thinking',
            supportedGenerationMethods: ['bidiGenerateContent'],
        },
        {
            name: 'models/gemini-3.1-flash-live-preview',
            displayName: 'Gemini 3.1 Flash Live Preview',
            supportedGenerationMethods: ['bidiGenerateContent'],
        },
        {
            name: 'models/gemini-3.7-flash',
            displayName: 'Gemini 3.7 Flash',
            supportedGenerationMethods: ['generateContent', 'countTokens'],
        },
        {
            name: 'models/gemini-3.8-flash',
            displayName: 'Gemini 3.8 Flash',
            supportedGenerationMethods: ['generateContent', 'countTokens'],
        },
        { name: 'models/gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen', supportedActions: ['generateContent'] },
        { name: 'models/gemini-4-neon', displayName: 'Gemini 4 Neon', supportedActions: ['generateContent'] },
        {
            name: 'models/gemini-3.5-flash-lite',
            displayName: 'Gemini 3.5 Flash-Lite',
            supportedGenerationMethods: ['generateContent', 'countTokens'],
        },
        {
            name: 'models/gemini-3.1-flash-lite',
            displayName: 'Gemini 3.1 Flash-Lite',
            supportedGenerationMethods: ['generateContent', 'countTokens'],
        },
        { name: 'models/gemini-2.5-flash-lite', displayName: 'Gemini 2.5 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.1-pro-preview', displayName: 'Gemini 3.1 Pro Preview', supportedGenerationMethods: ['generateContent'] },
        {
            name: 'models/gemini-embedding-2',
            displayName: 'Gemini Embedding 2',
            supportedGenerationMethods: ['embedContent'],
        },
    ]);

    assert.deepEqual(catalog.live.map(model => model.id).sort(), ['gemini-3.1-flash-live-preview', 'gemini-3.8-live', 'gemini-3.8-live-extended-thinking']);
    assert.deepEqual(catalog.liveMapped.map(model => model.id).sort(), ['gemini-3.1-flash-live-preview', 'gemini-3.8-live', 'gemini-3.8-live-extended-thinking']);
    const extended = catalog.liveMapped.find(model => model.id === 'gemini-3.8-live-extended-thinking');
    assert.equal(extended.contextHaloCompatibility, 'supported');
    assert.match(extended.capabilityLabel, /Extended Thinking/);
    assert.deepEqual(catalog.screen.map(model => model.id).sort(), [
        'gemini-2.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-3.5-flash-lite',
        'gemini-3.8-flash',
        'gemini-4-hydrogen',
        'gemini-4-neon',
    ]);
    assert.equal(catalog.screen.some(model => model.id === 'gemini-2.5-flash'), false);
    assert.equal(catalog.screen.some(model => /pro-preview/.test(model.id)), false);
    assert.equal(catalog.all.find(model => model.id === 'gemini-3.7-flash').lifecycle, 'deprecated');
    assert.equal(catalog.recommended.live, 'gemini-3.8-live');
    assert.equal(catalog.recommended.screen, 'gemini-3.8-live');
    assert.equal(catalog.generate.some(model => model.id === 'gemini-4-neon'), true);
    assert.equal(buildGeminiCatalog([{ name: 'models/gemini-4-neon', supportedActions: ['generateContent'] }]).recommended.screen, null);
    assert.match(catalog.screen.find(model => model.id === 'gemini-3.8-flash').capabilityLabel, /Thinking low\/medium\/high/);
});

test('Gemini Omni is never offered as an interview Live model', () => {
    const catalog = buildGeminiCatalog([
        {
            name: 'models/gemini-omni-1.1-flash',
            displayName: 'Gemini Omni 1.1 Flash',
            // Defensive fixture: even if a future/incorrect catalog advertises a
            // bidirectional method, Omni is a video-generation family, not the
            // real-time audio dialogue model ContextHalo needs.
            supportedGenerationMethods: ['bidiGenerateContent'],
        },
        {
            name: 'models/example-live-preview',
            displayName: 'Example Live Preview',
            supportedGenerationMethods: ['bidiGenerateContent'],
        },
    ]);

    assert.equal(catalog.live.some(model => model.id === 'gemini-omni-1.1-flash'), false);
    assert.equal(catalog.live.some(model => model.id === 'example-live-preview'), false);
    assert.equal(catalog.recommended.live, null);
});

test('Groq catalog keeps active task models and recommends the current vision replacement', () => {
    const catalog = buildGroqCatalog([
        { id: 'openai/gpt-oss-120b', active: true, owned_by: 'OpenAI' },
        { id: 'qwen/qwen3.6-27b', active: true, owned_by: 'Qwen' },
        { id: 'qwen/qwen3.8-27b', active: true, owned_by: 'Qwen' },
        { id: 'meta-models/muse-spark-open', active: true, owned_by: 'Meta' },
        { id: 'whisper-large-v3-turbo', active: true, owned_by: 'OpenAI' },
        { id: 'canopylabs/orpheus-v1-english', active: true, owned_by: 'Canopy Labs' },
        { id: 'retired-model', active: false, owned_by: 'Example' },
    ]);

    assert.equal(catalog.all.some(model => model.id === 'retired-model'), false);
    assert.equal(catalog.chat.some(model => model.id === 'openai/gpt-oss-120b'), true);
    assert.deepEqual(catalog.vision.map(model => model.id).sort(), ['meta-models/muse-spark-open', 'qwen/qwen3.6-27b', 'qwen/qwen3.8-27b']);
    assert.match(catalog.vision.find(model => model.id === 'meta-models/muse-spark-open').capabilityLabel, /Enterprise/);
    assert.equal(catalog.vision.every(model => model.preview), true);
    assert.equal(catalog.recommended.vision, 'qwen/qwen3.8-27b');
    assert.deepEqual(catalog.transcription.map(model => model.id), ['whisper-large-v3-turbo']);
    assert.equal(catalog.chat.some(model => model.id.includes('orpheus')), false);
});

test('catalog cancellation aborts the fetch and never returns a cached fallback as success', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    global.fetch = async () => new Response(JSON.stringify({ models: [] }));
    await registry.listProviderModels('gemini', 'catalog-cancel-fixture', { forceRefresh: true });
    let requestSignal;
    let started;
    const ready = new Promise(resolve => { started = resolve; });
    global.fetch = async (_url, options) => {
        requestSignal = options.signal; started();
        return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
    };
    const controller = new AbortController();
    const pending = registry.listProviderModels('gemini', 'catalog-cancel-fixture', { forceRefresh: true, signal: controller.signal });
    await ready; controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(requestSignal.aborted, true);
});


test('model discovery evicts a cached catalog when the same key loses access and hides the response body', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; registry.clearProviderModelCache(); });
    for (const [provider, status] of [['gemini', 401], ['groq', 403]]) {
        const key = 'revoked-fixture-' + provider;
        global.fetch = async () => Response.json(provider === 'gemini' ? { models: [] } : { data: [] });
        await registry.listProviderModels(provider, key);
        global.fetch = async () => new Response('private-fixture', { status });
        for (const forceRefresh of [true, false]) {
            await assert.rejects(registry.listProviderModels(provider, key, { forceRefresh }), error => {
                assert.equal(error.status, status);
                assert.doesNotMatch(error.message, /private-fixture/);
                return true;
            });
        }
    }
});

test('credential rotation evicts old catalogs and stale fallback expires after 24 hours', async t => {
    const original = global.fetch;
    const originalNow = Date.now;
    t.after(() => { global.fetch = original; Date.now = originalNow; });
    let now = originalNow();
    Date.now = () => now;
    global.fetch = async () => new Response(JSON.stringify({ models: [] }));
    await registry.listProviderModels('gemini', 'catalog-old-fixture');
    await registry.listProviderModels('gemini', 'catalog-current-fixture');
    global.fetch = async () => { throw new Error('Unavailable'); };
    now += 7 * 60 * 60 * 1000;
    assert.equal((await registry.listProviderModels('gemini', 'catalog-current-fixture')).stale, true);
    now += 17 * 60 * 60 * 1000;
    await assert.rejects(registry.listProviderModels('gemini', 'catalog-current-fixture'), /Unavailable/);
    await assert.rejects(registry.listProviderModels('gemini', 'catalog-old-fixture'), /Unavailable/);
});

test('catalog callers share one refresh and can cancel independently', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    const calls = [];
    global.fetch = async (_url, { signal }) => new Promise((resolve, reject) => {
        calls.push({ signal, resolve });
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const first = new AbortController();
    const second = new AbortController();
    const abandoned = registry.listProviderModels('gemini', 'catalog-shared-fixture', { signal: first.signal });
    const retained = registry.listProviderModels('gemini', 'catalog-shared-fixture', { signal: second.signal });
    try {
        first.abort();
        await assert.rejects(abandoned, { name: 'AbortError' });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].signal.aborted, false);
        calls[0].resolve(new Response(JSON.stringify({ models: [] })));
        assert.equal((await retained).source, 'api');
    } finally {
        second.abort();
        await retained.catch(() => {});
    }
});

test('Groq task lists require active, mapped capabilities and exclude unknown or inactive lookalikes', () => {
    const catalog = buildGroqCatalog(['vision-vl', 'whisper-clone', 'vendor/chat', 'openai/gpt-oss-20b', 'whisper-large-v3',
        'openai/gpt-oss-safeguard-20b', 'qwen/qwen3.8-27b'].map(id => ({ id, active: id !== 'qwen/qwen3.8-27b' })));
    assert.deepEqual(catalog.chat.map(model => model.id), ['openai/gpt-oss-20b']);
    assert.deepEqual(catalog.transcription.map(model => model.id), ['whisper-large-v3']);
    assert.deepEqual(catalog.vision, []);
    assert.equal(catalog.recommended.vision, null);
});

test('a voice-only Gemini model cannot be recommended for screenshots', () => {
    const catalog = buildGeminiCatalog([{ name: 'models/gemini-2.5-flash-native-audio-preview-12-2025',
        supportedGenerationMethods: ['bidiGenerateContent'] }]);
    assert.equal(catalog.recommended.screen, null);
    assert.equal(catalog.screenLive.length, 0);
});

test('model choices follow the usage guard separately for speech, vision and text', () => {
    const models = ['openai/gpt-oss-20b','whisper-large-v3','qwen/qwen3.8-27b','meta-models/muse-spark-open'];
    const catalog = buildGroqCatalog(models.map(id => ({ id, active: true })));
    const roles = id => catalog.all.find(model => model.id === id).guardedRoles;
    assert.deepEqual(roles(models[0]), ['chat']);
    assert.deepEqual(roles(models[1]), ['transcription']);
    assert.deepEqual(roles(models[2]), ['chat', 'vision']);
    assert.deepEqual(roles(models[3]), []);
    const raw = ['gemini-4-carbon','gemini-4-hydrogen'].map(id => ({ id, supportedGenerationMethods: ['generateContent'] }));
    const choices = buildGeminiCatalog(raw).screen;
    assert.deepEqual(choices.filter(model => model.guardAllowed).map(model => model.id), ['gemini-4-hydrogen']);
});
