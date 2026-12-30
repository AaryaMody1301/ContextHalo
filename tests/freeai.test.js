const test = require('node:test');
const assert = require('node:assert/strict');
const { geminiFixture } = require('./helpers/gemini-fixture');
const { jpeg } = require('./helpers/screen-image');
const { issueScreenPreview } = require('../src/utils/sessionRequests');

function stream(content = 'Count 9364', reason = 'stop') {
    return new Response('data: ' + JSON.stringify({ model: 'synthetic/model', choices: [{ delta: { content }, finish_reason: reason }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }) + '\n\ndata: [DONE]\n\n');
}

test('FreeAI sends reviewed images once, follows up with text and omits private context by default', async t => {
    const calls = [];
    const f = geminiFixture({ preferences: { usageGuard: true, sessionPack: { goal: 'mock goal' }, freeaiSpeech: 'groq' }, getGroqApiKey: () => '',
        fetch: async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return stream(); } });
    t.after(() => f.close());
    const started = await f.call('initialize-gemini', 'private-notes', 'meeting', 'en-US', 'freeai', { screenOnly: true, uiEpoch: 2 });
    assert.equal(started.success, true, started.error);
    assert.equal(started.audioReady, false);
    const previewId = issueScreenPreview('freeai').id;
    const result = await f.call('send-image-content', { data: jpeg, prompt: 'Read it', previewId, request: { uiEpoch: 2, requestId: 'read' } });
    assert.equal(result.success, true, result.error);
    assert.equal(result.model, 'synthetic/model');
    assert.equal(calls[0].body.messages.at(-1).content.find(item => item.type === 'image_url').image_url.url, 'data:image/jpeg;base64,' + jpeg);
    assert.equal((await f.call('send-text-message', 'Repeat that')).success, true);
    assert.equal((await f.call('send-text-message', 'What did I ask?')).success, true);
    assert.equal(calls.length, 3);
    for (const { url, init, body } of calls) {
        assert.equal(url, 'https://www.freeai.com/api/v1/chat/completions');
        assert.equal(init.redirect, 'error');
        assert.equal(init.headers.Authorization, 'Bearer freeai-test-key');
        assert.equal(body.model, 'auto/coding:free');
        assert.equal(body.max_tokens, 1024);
        assert.equal(body.stream, true);
        assert.doesNotMatch(init.body, /mock goal|private-notes|groq-test-key/);
    }
    assert.match(calls[1].init.body, /9364/);
    assert.doesNotMatch(calls[1].init.body, /image_url/);
    assert.match(calls[2].init.body, /Repeat that/);
    assert.equal(f.connections.length, 0);
});

test('FreeAI refuses missing keys without falling back or starting native models', async () => {
    for (const options of [{ getFreeAiApiKey: () => '' }, { getGroqApiKey: () => '', preferences: { freeaiSpeech: 'groq' } }]) {
        const f = geminiFixture(options);
        const result = await f.start('freeai');
        assert.equal(result.success, false);
        assert.match(result.error, /key/i);
        assert.equal(f.clients.length, 0);
        await f.close();
    }
});

test('FreeAI default speech initializes only Whisper and sends the transcript with explicitly enabled context', async t => {
    let params, closed = false;
    const bodies = [];
    const f = geminiFixture({ preferences: { freeaiShareContext: true, sessionPack: { goal: 'mock goal', clipboardText: 'clipboard-secret' } }, local: {
        initializeLocalSession: async (...args) => { params = args; return true; },
        closeLocalSession: () => { closed = true; },
    }, fetch: async (_, init) => { bodies.push(init.body); return stream(); } });
    t.after(() => f.close());
    const result = await f.start('freeai');
    assert.equal(result.success, true, result.error);
    assert.equal(params[0], null);
    assert.equal(params[1], 'tiny.en');
    const { runSessionRequest } = require('../src/utils/sessionRequests');
    await runSessionRequest('voice', () => params[5].onTranscript('synthetic transcript'));
    assert.equal(bodies.length, 1);
    assert.match(bodies[0], /synthetic transcript/);
    assert.match(bodies[0], /mock goal/);
    assert.doesNotMatch(bodies[0], /clipboard-secret/);
    assert.equal(f.api.getCurrentSessionData().history.length, 1);
    await f.close();
    assert.equal(closed, true);
});

for (const [name, respond, message] of [
    ['rate limit', () => new Response('secret-body', { status: 429, headers: { 'Retry-After': '60' } }), /limit|quota/i],
    ['upstream unavailable', () => new Response('secret-body', { status: 502 }), /upstream/i],
    ['capacity', () => new Response('secret-body', { status: 503 }), /capacity/i],
    ['timeout', () => new Response('secret-body', { status: 504 }), /timed out/i],
    ['invalid key', () => new Response('secret-body', { status: 401 }), /key/i],
    ['stream failure', () => new Response('data: {"error":{"message":"secret-body"}}\n\n'), /FreeAI/],
    ['truncation', () => stream('partial', 'length'), /limit/i],
    ['incomplete', () => stream('partial', null), /complet/i],
    ['empty', () => stream(''), /answer/i],
]) {
    test('FreeAI ' + name + ' neither retries nor saves a turn', async t => {
        let count = 0;
        const f = geminiFixture({ fetch: async () => { count++; return respond(); } });
        t.after(() => f.close());
        await f.start('freeai', { screenOnly: true });
        const result = await f.call('send-text-message', 'Hello');
        assert.equal(result.success, false);
        assert.equal(count, 1);
        assert.match(result.error, message);
        assert.doesNotMatch(JSON.stringify(result), /secret-body/);
        if (name === 'rate limit') assert.equal(result.failure.retryAfterMs, 60000);
        assert.equal(f.api.getCurrentSessionData().history.length, 0);
    });
}

test('Home isolates the FreeAI key, requires Groq only for Groq audio and labels the selected route', async () => {
    const { componentClass, appFixture } = require('./helpers/component-fixture');
    const writes = [];
    const { Target } = componentClass('src/components/views/MainView.js', 'MainView', { contextHalo: { storage: {
        setFreeAiApiKey: async key => { writes.push(key); return { success: true }; },
    } } });
    let starts = 0;
    const view = Object.assign(Object.create(Target.prototype), { _mode: 'freeai', _freeaiKey: 'fixture', _keyDraftDirty: true,
        _freeaiSpeech: 'local', _whisperModel: 'tiny.en', _catalogEpochs: { freeai: 0 }, _catalogTimers: {}, _savedKeys: {},
        _keySavePromise: Promise.resolve(), _configurationWrites: Promise.resolve(), requestUpdate() {}, onStart() { starts++; } });
    await view._handleStart();
    assert.deepEqual(writes, ['fixture']);
    assert.equal(starts, 1);
    assert.equal(view._freeaiKey, '');
    view._freeaiSpeech = 'groq';
    assert.equal(view._hasConfiguredProvider(), false);
    assert.equal(view._hasConfiguredProvider(true), true);
    const form = view._renderHostedProvider('freeai');
    assert.match(form, /auto\/coding:free/);
    assert.match(form, /Groq/);
    assert.doesNotMatch(form, /Refresh available models/);
    const f = appFixture({ mode: 'freeai', credentials: { freeai: true } });
    try {
        assert.equal((await f.app.handleStart()).success, true);
        assert.match(f.app.statusText, /FreeAI.*Whisper/);
    } finally { await f.app.endSession(); }
});

test('Whisper-only setup starts and stops one native server, passes speech to the callback and never loads llama', async t => {
    const { loadMain } = require('./helpers/native-boundary');
    const requests = require('../src/utils/sessionRequests');
    const checked = [], stopped = [], transcripts = [], urls = [];
    const api = loadMain('src/utils/localai.js', {
        fs: { existsSync: () => true }, './sessionRequests': requests,
        './gemini': { sendToRenderer() {} }, './native-ai-runtime': {
            ensureNativeBinary: async kind => { checked.push(kind); return '/runner'; },
            ensureWhisperModel: async () => '/model', getAvailablePort: async () => 1234,
            startNativeServer: options => options, stopNativeServer: child => { if (child) stopped.push(child.name); },
            waitForServer: async () => {},
        },
    }, { fetch: async url => { urls.push(url); return Response.json({ text: 'Synthetic speech' }); } });
    requests.resetSessionRequests();
    t.after(() => { requests.closeSessionRequests(); api.closeLocalSession(); });
    assert.equal(await api.initializeLocalSession(null, 'tiny.en', 'assistant', '', 'en-US',
        { onTranscript: text => transcripts.push(text) }), true);
    assert.deepEqual(checked, ['whisper']);
    api.processLocalAudio(Buffer.alloc(48000, 32));
    api.processLocalAudio(Buffer.alloc(96000));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(urls.length, 1);
    assert.match(urls[0], /^http:\/\/127\.0\.0\.1:1234\/[a-f0-9]{48}\/inference$/);
    assert.deepEqual(transcripts, ['Synthetic speech']);
    api.closeLocalSession();
    assert.deepEqual(stopped, ['Whisper']);
});

test('FreeAI honors server cooldown across text and screen without consuming Groq allowances', async t => {
    let sent = 0;
    const f = geminiFixture({ preferences: { usageGuard: true }, fetch: async () => {
        sent++;
        return sent === 12 ? new Response(null, { status: 429, headers: { 'retry-after': '60' } }) : stream();
    } });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true });
    for (let i = 0; i < 11; i++) assert.equal((await f.call('send-text-message', 'Ask')).success, true);
    assert.equal((await f.call('send-text-message', 'Ask')).failure.httpStatus, 429);
    assert.equal((await f.call('send-image-content', { data: jpeg, prompt: 'Read' })).failure.category, 'rate-or-quota');
    assert.equal(sent, 12);
});

test('cancelling FreeAI aborts its inbound stream and leaves History untouched', async t => {
    const started = Promise.withResolvers();
    const f = geminiFixture({ fetch: async (_, init) => {
        started.resolve(init.signal);
        return new Response(new ReadableStream({ start(controller) {
            controller.enqueue(Buffer.from('data: {"choices":[{"delta":{"content":"unfinished"}}]}\n\n'));
        } }));
    } });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true, uiEpoch: 9 });
    const request = { requestId: 'cancel', uiEpoch: 9 };
    const pending = f.call('send-text-message', 'test', request);
    const signal = await started.promise;
    await f.call('cancel-text-message', request);
    assert.equal((await pending).success, false);
    assert.equal(signal.aborted, true);
    assert.equal(f.api.getCurrentSessionData().history.length, 0);
});

test('FreeAI voice errors reach the active HUD and missing retry timing uses a short cooldown', async t => {
    let onTranscript;
    const f = geminiFixture({ local: { initializeLocalSession: async (...args) => { onTranscript = args[5].onTranscript; return true; } },
        fetch: async () => new Response(null, { status: 429 }) });
    t.after(() => f.close());
    await f.start('freeai', { uiEpoch: 7 });
    const { runSessionRequest } = require('../src/utils/sessionRequests');
    await runSessionRequest('voice', () => onTranscript('synthetic question'));
    const state = f.events.find(([name, data]) => name === 'voice-state' && data?.provider === 'freeai')?.[1];
    assert.equal(state?.state, 'paused');
    assert.equal(state.error.retryAfterMs, 30000);
    const { appFixture } = require('./helpers/component-fixture');
    const app = appFixture({ mode: 'freeai' }).app;
    Object.assign(app, { providerMode: 'freeai', _uiSessionEpoch: 7, sessionActive: true, _freeaiSpeech: 'local' });
    try {
        app.setVoiceState({ ...state, uiEpoch: 6 });
        assert.equal(app.voiceError, null);
        app.setVoiceState(state);
        assert.equal(app.voiceError.category, 'rate-or-quota');
        assert.match(app.renderSessionDetails(), /Voice answer/);
    } finally { clearTimeout(app._recoveryTimer); }
});

test('FreeAI can cite a shared source only with both sharing switches and never adds it to a reviewed screen', async t => {
    const requests = [];
    const f = geminiFixture({ preferences: { cloudKnowledgeEnabled: true, sessionPack: { goal: 'private-goal' } },
        knowledgeDocuments: [{ id: 'db', title: 'Database notes', enabled: true,
            chunks: [{ id: 'chunk', text: 'Query plans use indexes to reduce database scan cost.' }] }],
        fetch: async (_, init) => { requests.push(init.body); return stream('Uses indexes [S1]'); } });
    t.after(() => f.close());
    const question = 'Explain database query plans';
    for (const [share, knowledge] of [[false, true], [true, false], [true, true]]) {
        f.preferences.freeaiShareContext = share;
        f.preferences.cloudKnowledgeEnabled = knowledge;
        await f.start('freeai', { screenOnly: true, uiEpoch: 3 });
        const result = await f.call('send-text-message', question);
        assert.equal(requests.at(-1).includes('reduce database scan cost'), share && knowledge);
        assert.equal(Boolean(result.request.sources?.length), share && knowledge);
        if (share && knowledge) {
            const previewId = issueScreenPreview('freeai').id;
            const screen = await f.call('send-image-content', { data: jpeg, prompt: question, previewId, request: { uiEpoch: 3, requestId: 'area' } });
            assert.equal(screen.success, true);
            assert.doesNotMatch(requests.at(-1), /private-goal|reduce database scan cost|Uses indexes/);
        }
        await f.close();
    }
});

test('Home explains who sets the FreeAI budget before and after an optional catalog check', () => {
    const { componentClass } = require('./helpers/component-fixture');
    const { Target } = componentClass('src/components/views/MainView.js', 'MainView');
    const view = Object.create(Target.prototype);
    for (const entry of [null, false, { maxOutputTokens: 512 }]) {
        view._freeaiVision = entry;
        view._usageGuard = false;
        assert.match(view._renderVisionCheck(), /FreeAI sets the output limit/);
        view._usageGuard = true;
        assert.match(view._renderVisionCheck(), /1,024/);
    }
});
