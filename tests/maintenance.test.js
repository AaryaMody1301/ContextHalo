const test = require('node:test');
const assert = require('node:assert/strict');
const { appFixture, componentClass } = require('./helpers/component-fixture');
const { geminiFixture } = require('./helpers/gemini-fixture');
const { jpeg } = require('./helpers/screen-image');
const { runSessionRequest } = require('../src/utils/sessionRequests');
const { textRoute, ROUTES } = require('../src/utils/freeaiRouting');

function stream(chunks = ['ok']) {
    return new Response(chunks.map((content, i) => 'data: ' + JSON.stringify({ model:'fixture/test',
        choices:[{ delta:{ content }, finish_reason:i === chunks.length - 1 ? 'stop' : null }] }) + '\n\n').join('') + 'data: [DONE]\n\n');
}

test('a failed speech review can only return to the editor, never run a command or replay stale text', async () => {
    for (const text of ['/screen', '/region', 'private draft']) {
        const calls = [];
        const { app, context } = appFixture({ mode: 'freeai' });
        context.window.contextHalo = { sendTextMessage: async msg => { calls.push(msg); return { success: false, error: 'Unavailable' }; } };
        Object.assign(app, { sessionActive: true, _uiSessionEpoch: 5, providerMode: 'freeai', _freeaiReviewSpeech: true, navigate() {}, setStatus() {} });
        app.holdSpeech({ text }, { uiEpoch: 5, requestId: 'review-1' });
        const { Target } = componentClass('src/components/views/AssistantView.js', 'AssistantView');
        let focused = 0;
        const view = Object.assign(Object.create(Target.prototype), { pendingSpeech: app.pendingSpeech, draft: 'typed',
            onSendText: (...args) => app.handleSendText(...args),
            shadowRoot: { querySelector: () => ({ focus: () => focused++, value: 'typed' }) },
            handleSendText: () => assert.fail('must not invoke quick command parser') });
        app.shadowRoot.querySelector = () => view;
        await view.sendReviewedSpeech();
        view.pendingSpeech.text = 'corrected';
        await app.retryRequest();
        assert.equal(focused, 1);
        assert.deepEqual(calls, [text]);
        assert.equal(view.draft, 'typed');
        assert.ok(!JSON.stringify(app._requestOwners.text.retry).includes(text));
        await app.dismissSpeech(app.pendingSpeech);
        await app.retryRequest();
        assert.ok(!app.pendingSpeech && !app.requestError);
        assert.deepEqual(calls, [text]);
    }
});

test('local review stops new speech at the session boundary until the matching review is cleared', async t => {
    let transcript, processed = 0;
    const f = geminiFixture({ preferences: { freeaiReviewSpeech: true }, local: {
        initializeLocalSession: async (...args) => { transcript = args[5].onTranscript; return true; },
        processLocalAudio: () => processed++, resetLocalAudio() {},
    }, fetch: () => assert.fail('no cloud calls') });
    t.after(() => f.close());
    await f.start('freeai', { uiEpoch: 9 });
    await runSessionRequest('voice', () => transcript('first'));
    const meta = f.events.find(([name]) => name === 'freeai-transcript-review')[2];
    const audio = () => f.call('send-audio-content', { data: Buffer.alloc(4800).toString('base64'), mimeType: 'audio/pcm;rate=24000', uiEpoch: 9 });
    await audio();
    assert.equal(processed, 0);
    const clear = data => f.call('clear-speech-review', data);
    assert.equal((await clear({ ...meta, uiEpoch: 8 })).success, false);
    assert.equal((await clear({ ...meta, requestId: 'wrong' })).success, false);
    assert.equal((await clear(meta)).success, true);
    await audio();
    assert.equal(processed, 1);
});

test('Smart keeps technical continuations and lets unrelated questions change topic', () => {
    for (const q of ['Does it handle empty inputs?', 'What about null?', 'Show me the tests', 'Can you simplify it?']) {
        assert.equal(textRoute('smart', q, ROUTES.coding).model, ROUTES.coding, q);
    }
    for (const q of ['Why is our revenue down?', 'When does the Java flight depart?', 'What about the meeting?', 'Is this meeting recorded?']) {
        assert.equal(textRoute('smart', q, ROUTES.coding).model, ROUTES.chat, q);
    }
    for (const q of ['Write a Rust implementation of quicksort.', 'My code is throwing an exception.', 'How do I reverse a linked list?', 'Corrige este código en Rust']) {
        assert.equal(textRoute('smart', q).model, ROUTES.coding, q);
    }
});

test('FreeAI preserves advertised vision output ceilings through the actual request composer', async t => {
    let body;
    const f = geminiFixture({ preferences: { usageGuard: true, freeaiRoute:'smart', freeaiVisionModel:'v/test' },
        catalog: async () => ({ vision:[{ id:ROUTES.coding, maxOutputTokens:512 }] }),
        fetch: async (_, init) => { body = JSON.parse(init.body); return stream(); } });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true });
    const result = await f.call('send-image-content', { data:jpeg, prompt:'Read' });
    assert.equal(result.success, true, result.error);
    assert.equal(body.max_tokens, 512);
});

test('FreeAI streams first and final text while bounding intermediate IPC for a burst', async t => {
    const chunks = Array(128).fill('a'.repeat(64));
    const f = geminiFixture({ fetch: async () => stream(chunks) });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly:true });
    const result = await f.call('send-text-message', 'Summarize');
    const cards = f.events.filter(([name]) => ['new-response','update-response'].includes(name));
    assert.equal(cards[0][1], chunks[0]);
    assert.equal(cards.at(-1)[2].incomplete, false);
    assert.equal(cards.at(-1)[1], chunks.join(''));
    assert.equal(result.text, chunks.join(''));
    assert.ok(cards.reduce((total, [, text]) => total + text.length, 0) < 131072);
});

test('native and fallback encoding preserve every audio and screen byte across chunk boundaries', () => {
    const source = require('node:fs').readFileSync('src/utils/renderer.js', 'utf8');
    const helper = source.slice(source.indexOf('function arrayBufferToBase64('), source.indexOf('async function initializeGemini('));
    let nativeCalls = 0;
    class Native extends Uint8Array {
        toBase64() { nativeCalls++; return Buffer.from(this).toString('base64'); }
    }
    class Fallback extends Uint8Array {}
    Fallback.prototype.toBase64 = undefined;
    for (const Type of [Native, Fallback]) {
        const encode = require('node:vm').runInNewContext(helper + 'arrayBufferToBase64', { Uint8Array: Type, btoa });
        for (const size of [0, 4800, 8193, 4194304]) {
            const bytes = new Uint8Array(size);
            for (let i = 0; i < size; i++) bytes[i] = i % 251;
            assert.equal(encode(bytes.buffer) === Buffer.from(bytes).toString('base64'), true);
        }
    }
    assert.equal(nativeCalls, 4);
});

test('an optional FreeAI check can only return Coding limits and never replays an image', async t => {
    let fresh = false, checks = 0, sends = 0;
    const f = geminiFixture({ preferences: { freeaiRoute: 'smart', freeaiVisionModel: 'v/test' },
        catalog: async (provider, key, options) => {
            if (options.forceRefresh) {
                options.signal.throwIfAborted();
                fresh = true;
                checks++;
            }
            return { vision: fresh ? [{ id: ROUTES.coding }, { id: 'v/other' }] : [], stale: !fresh };
        },
        fetch: async () => { sends++; return stream(); } });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true });
    const request = () => f.call('send-image-content', { data: jpeg, prompt: 'Read' });
    assert.equal((await request()).success, true);
    assert.equal(checks, 0);
    const result = await f.api.recheckFreeAiVision();
    assert.equal(checks, 1);
    assert.deepEqual(Array.from(result.vision, entry => entry.id), [ROUTES.coding]);
    assert.equal(sends, 1);
    assert.equal((await request()).success, true);
    assert.equal(sends, 2);
});

test('a reviewed correction sends exactly once as literal text and expires at session end', async t => {
    let transcript;
    const calls = [];
    const f = geminiFixture({ preferences: { freeaiReviewSpeech: true, freeaiRoute: 'smart' }, local: {
        initializeLocalSession: async (...args) => { transcript = args[5].onTranscript; return true; },
        resetLocalAudio() {},
    }, fetch: async (_, init) => {
        calls.push(JSON.parse(init.body));
        return calls.length === 1 ? new Response(null, { status: 504 }) : stream();
    } });
    t.after(() => f.close());
    await f.start('freeai', { uiEpoch: 5 });
    const { app, context } = appFixture({ mode: 'freeai' });
    Object.assign(app, { sessionActive: true, _uiSessionEpoch: 5, providerMode: 'freeai', _freeaiReviewSpeech: true, navigate() {}, setStatus() {} });
    context.window.contextHalo = { sendTextMessage: (...args) => f.call('send-text-message', ...args) };
    context.window.electronAPI.invoke = (...args) => f.call(...args);
    await runSessionRequest('voice', () => transcript('/region'));
    const [, data, meta] = f.events.find(([name]) => name === 'freeai-transcript-review');
    app.holdSpeech(data, meta);
    const { Target } = componentClass('src/components/views/AssistantView.js', 'AssistantView');
    const view = Object.assign(Object.create(Target.prototype), { pendingSpeech: app.pendingSpeech, draft: 'separate draft',
        onSendText: (...args) => app.handleSendText(...args), onDismissSpeech: held => app.dismissSpeech(held) });
    app.shadowRoot.querySelector = () => view;
    await view.sendReviewedSpeech();
    assert.equal(calls[0].messages.at(-1).content, '/region');
    assert.ok(app.pendingSpeech);
    assert.equal(f.api.getCurrentSessionData().history.length, 0);
    view.pendingSpeech.text = '/reason edited';
    await app.retryRequest();
    assert.equal(calls.length, 1);
    await view.sendReviewedSpeech();
    assert.equal(calls.length, 2);
    assert.equal(calls[1].model, ROUTES.chat);
    assert.equal(calls[1].messages.at(-1).content, '/reason edited');
    assert.equal(f.api.getCurrentSessionData().history.length, 1);
    assert.equal(view.draft, 'separate draft');
    assert.equal(app.pendingSpeech, null);
    assert.equal(app.requestError, null);
    await f.close();
    await f.start('freeai', { uiEpoch: 6 });
    const stale = await f.call('send-text-message', 'old', { uiEpoch: 6, requestId: 'new', speechReviewId: meta.requestId });
    assert.equal(stale.cancelled, true);
    assert.equal(calls.length, 2);
});

test('ending the session cancels a running vision recheck and ignores a late catalog', async t => {
    const catalog = Promise.withResolvers();
    let signal;
    const f = geminiFixture({ preferences: { freeaiVisionModel: 'v/test' },
        catalog: async (_, key, options) => { signal = options.signal; return catalog.promise; },
        fetch: () => assert.fail('no inference during recheck') });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true });
    const pending = f.api.recheckFreeAiVision();
    await f.close();
    assert.ok(signal.aborted);
    catalog.resolve({ vision: [{ id: 'v/test' }] });
    await assert.rejects(pending, { name: 'AbortError' });
    await assert.rejects(f.api.recheckFreeAiVision());
});

for (const provider of ['byok', 'groq', 'mistral', 'local']) {
    test(provider + ' batches growing HUD text and always flushes the final snapshot', async t => {
        const chunks = Array(128).fill('x'.repeat(64));
        let f;
        f = geminiFixture({
            model: 'gemini-3.8-flash', config: { groqModel: 'openai/gpt-oss-20b' },
            generate: () => ({ chunks: chunks.map((text, i) => ({ text, candidates: [{ ...(i === 127 ? { finishReason: 'STOP' } : {}) }] })) }),
            fetch: async () => stream(chunks),
            local: {
                initializeLocalSession: async () => true,
                sendLocalText: async () => {
                    let answer = '';
                    for (const text of chunks) {
                        f.api.sendToRenderer(answer ? 'update-response' : 'new-response', answer += text);
                    }
                    return { success: true, text: answer };
                },
            },
        });
        t.after(() => f.close());
        await f.start(provider, { screenOnly: true });
        const result = await f.call('send-text-message', 'Summarize');
        assert.ok(result.success, result.error);
        const cards = f.events.filter(([name]) => ['new-response', 'update-response'].includes(name));
        assert.equal(cards[0]?.[1], chunks[0]);
        assert.equal(cards.at(-1)?.[1].length, 8192);
        assert.equal(cards.at(-1)?.[1], chunks.join(''));
        const bytes = cards.reduce((total, [, text]) => total + text.length, 0);
        assert.ok(bytes < 131072, String(bytes));
    });
}

test('overlapping streams flush by owner and cancellation discards the pending snapshot', async t => {
    const { resetSessionRequests, closeSessionRequests, publishResponse, cancelSessionRequests } = require('../src/utils/sessionRequests');
    resetSessionRequests();
    t.after(closeSessionRequests);
    let now = 5;
    t.mock.method(performance, 'now', () => now);
    const sent = [];
    const ready = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const start = (kind, requestId) => runSessionRequest(kind, async () => {
        const emit = (name, text) => publishResponse(name, { requestId }, () => sent.push(requestId + text));
        emit('new-response', '1');
        emit('update-response', '2');
        if (kind === 'text') {
            ready.resolve();
            await resume.promise;
        }
    }, { requestId });
    const text = start('text', 't');
    await ready.promise;
    assert.deepEqual(sent, ['t1']);
    now += 5;
    await start('screen', 's');
    assert.deepEqual(sent, ['t1', 's1', 's2']);
    cancelSessionRequests('text', 't');
    resume.resolve();
    await assert.rejects(text, { name: 'AbortError' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(sent, ['t1', 's1', 's2']);
});

test('Gemini Instant voice uses a shorter silence window without changing balanced capture', async () => {
    for (const [responseMode, ms] of [['instant', 1000], ['balanced', 1600], ['detailed', 1600]]) {
        const f = geminiFixture({ preferences: { responseMode } });
        try {
            await f.start('byok');
            assert.equal(f.connections[0].config.realtimeInputConfig.automaticActivityDetection.silenceDurationMs, ms);
        } finally { await f.close(); }
    }
});

test('a known wrong Groq role never sends a question or screenshot even with the guard off', async t => {
    let calls = 0;
    const f = geminiFixture({ config: { groqModel: 'whisper-large-v3', groqImageModel: 'openai/gpt-oss-120b' },
        fetch: async () => { calls++; return stream(); } });
    t.after(() => f.close());
    await f.start('groq', { screenOnly: true });
    assert.equal((await f.call('send-text-message', 'Question')).success, false);
    assert.equal((await f.call('send-image-content', { data: jpeg, prompt: 'Read' })).success, false);
    assert.equal(calls, 0);
});

test('a stalled stream flushes the latest useful snapshot within 50 ms and cancels stale timers', async t => {
    const { resetSessionRequests, closeSessionRequests, publishResponse, getRequestMetadata, cancelSessionRequests } = require('../src/utils/sessionRequests');
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let now = 1;
    t.mock.method(performance, 'now', () => now);
    const step = ms => { now += ms; t.mock.timers.tick(ms); };
    resetSessionRequests();
    t.after(closeSessionRequests);
    const sent = [];
    const ready = Promise.withResolvers();
    const release = Promise.withResolvers();
    const work = runSessionRequest('text', async () => {
        const emit = (name, value, incomplete = true) => publishResponse(name, { requestId: 'id', incomplete },
            () => sent.push([getRequestMetadata()?.requestId, value]));
        emit('new-response', 'A');
        step(11);
        emit('update-response', 'AB');
        step(20);
        emit('update-response', 'ABC');
        ready.resolve(emit);
        await release.promise;
    }, { requestId: 'id' });
    await ready.promise;
    step(18);
    assert.deepEqual(sent, [['id', 'A']]);
    step(1);
    assert.deepEqual(sent, [['id', 'A'], ['id', 'ABC']]);
    release.resolve();
    await work;
    step(100);
    assert.equal(sent.length, 2);
    for (const kind of ['screen', 'voice']) {
        const resume = Promise.withResolvers();
        const queued = Promise.withResolvers();
        const current = runSessionRequest(kind, async () => {
            publishResponse('new-response', { requestId: kind }, () => sent.push(kind));
            publishResponse('update-response', { requestId: kind }, () => sent.push('discard'));
            if (kind === 'screen') publishResponse('update-response', { requestId: kind, incomplete: false }, () => sent.push('done'));
            queued.resolve();
            await resume.promise;
        }, { requestId: kind });
        await queued.promise;
        if (kind === 'voice') cancelSessionRequests(kind, kind);
        step(100);
        resume.resolve();
        if (kind === 'voice') await assert.rejects(current, { name: 'AbortError' });
        else await current;
    }
    assert.deepEqual(sent.slice(2), ['screen', 'done', 'voice']);
});

test('Home and preview state that images use Coding in every FreeAI answer mode, with text review separate', () => {
    const { Target: Home } = componentClass('src/components/views/MainView.js', 'MainView');
    const { Target: Hud } = componentClass('src/components/views/AssistantView.js', 'AssistantView');
    for (const route of ['chat', 'reasoning', 'smart', 'coding']) {
        const home = Object.assign(Object.create(Home.prototype), { _freeaiRoute: route, _freeaiSpeech: 'groq',
            _savedKeys: {}, _freeaiVisionModel: 'vendor/legacy', _freeaiVision: [] });
        const settings = home._renderFreeAiSettings();
        assert.match(settings, /Screenshots always use Coding/);
        assert.doesNotMatch(settings, /vendor\/legacy|id="freeai-vision"/);
        const view = Object.assign(Object.create(Hud.prototype), { freeaiRoute: route, draft: 'What is this?',
            freeaiVision: 'vendor/legacy', preview: { canvas: { width: 170, height: 100 }, provider: 'freeai' } });
        assert.match(view.renderPreview(), /Send to FreeAI Coding/);
        view.ocr = { text: 'Reviewed' };
        assert.match(view.renderPreview(), /Send text to FreeAI/);
        assert.doesNotMatch(view.renderPreview(), /vendor\/legacy/);
    }
});

test('screen context can be cleared without erasing History and a stale dismissal cannot hide the next ticket', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { app, context } = appFixture({ mode: 'freeai' });
    Object.assign(app, { sessionActive: true, _uiSessionEpoch: 4 });
    const wait = Promise.withResolvers();
    context.window.electronAPI.invoke = (channel, payload) => {
        assert.equal(channel, 'clear-screen-follow-up');
        assert.equal(payload.requestId, 'first');
        assert.equal(payload.uiEpoch, 4);
        return wait.promise;
    };
    const ticket = id => ({ id, expiresAt: Date.now() + 10000 });
    app.setScreenFollowUp(ticket('old'), { uiEpoch: 3 });
    assert.ok(!app.screenFollowUp);
    app.setScreenFollowUp(ticket('first'), { uiEpoch: 4 });
    assert.equal(app.screenFollowUp.id, 'first');
    const pending = app.dismissScreenFollowUp();
    app.setScreenFollowUp(ticket('new'), { uiEpoch: 4 });
    wait.resolve({ success: true });
    await pending;
    assert.equal(app.screenFollowUp.id, 'new');
    t.mock.timers.tick(10001);
    assert.ok(!app.screenFollowUp);
});

test('Home shows effective routing, speech review and style even in screen-only sessions', () => {
    const { Target } = componentClass('src/components/views/MainView.js', 'MainView', {
        getRealtimeState: () => ({ responseMode: 'instant' }),
    });
    const view = Object.assign(Object.create(Target.prototype), { _mode: 'freeai', _freeaiRoute: 'smart',
        _freeaiSpeech: 'local', _freeaiReviewSpeech: true, _audioMode: 'speaker_only' });
    assert.match(view._sessionSummary(), /Smart.*Instant.*local Whisper.*review.*Coding/i);
    view.sessionActive = true;
    view.screenOnly = true;
    assert.match(view._sessionSummary(), /audio off/i);
    assert.doesNotMatch(view._sessionSummary(), /whisper|review/i);
    view._mode = 'mistral';
    assert.doesNotMatch(view._sessionSummary(), /Coding|Whisper/);
    view._mistralModel = 'mistral-small-2603';
    assert.match(view._sessionSummary(), /mistral-small-2603/);
    Object.assign(view, { _mode: 'byok', _geminiLiveModel: 'live-a', _geminiHttpModel: 'text-b', _geminiScreenModel: 'screen-c' });
    assert.match(view._sessionSummary(), /text-b.*screen-c/);
    assert.doesNotMatch(view._sessionSummary(), /live-a/);
    view.screenOnly = false;
    view._geminiScreenModel = 'same-as-text';
    assert.match(view._sessionSummary(), /text-b.*live-a/);
    assert.doesNotMatch(view._sessionSummary(), /same-as-text/);
    Object.assign(view, { _mode: 'groq', _groqModel: 'groq-answer', _groqImageModel: 'groq-vision', _groqTranscriptionModel: 'groq-audio' });
    assert.match(view._sessionSummary(), /groq-answer.*groq-vision.*groq-audio/);
    view._mode = 'local';
    view._localLlmModel = 'C:/private/file.gguf';
    assert.doesNotMatch(view._sessionSummary(), /private|gguf/);
    view._localLlmModel = 'unsloth/Qwen3.5-0.8B-GGUF:Q4_K_M';
    assert.match(view._sessionSummary(), /Qwen 3.5 0.8B Q4/);
});

test('the HUD keeps the actual model selection with each answer, even on interleaved updates', async t => {
    const { app } = appFixture({ mode: 'groq' });
    const f = geminiFixture({ config: { groqModel: 'openai/gpt-oss-20b', groqImageModel: 'qwen/qwen3.8-27b' },
        fetch: async () => stream() });
    t.after(() => f.close());
    await f.start('groq', { screenOnly: true, uiEpoch: 7 });
    app._uiSessionEpoch = 7;
    await f.call('send-text-message', 'Explain this');
    await f.call('send-image-content', { data: jpeg, prompt: 'Read' });
    const cards = f.events.filter(([channel]) => channel === 'new-response');
    assert.equal(cards.length, 2);
    for (const [, answer, meta] of cards) app.addNewResponse(answer, meta);
    app.updateCurrentResponse('more', { requestId: cards[0][2].requestId, uiEpoch: 7 });
    assert.equal(app._responseRoutes[0]?.requestedModel, 'openai/gpt-oss-20b');
    assert.equal(app._responseRoutes[1]?.requestedModel, 'qwen/qwen3.8-27b');
    assert.equal(app._responseRoutes[1]?.reportedModel, undefined);
    app.addNewResponse('Local', { requestId: 'local', model: 'C:\\private\\file' });
    assert.ok(!app._responseRoutes[2], 'never display a private native path as a model label');
});

test('response style is saved before start and rejects changes in active, loading and starting sessions', async () => {
    let saved = 'balanced';
    const { Target } = componentClass('src/components/views/MainView.js', 'MainView', {
        getRealtimeState: () => ({ responseMode: saved }), setResponseMode: async value => { saved = value; },
    });
    const view = Object.assign(Object.create(Target.prototype), {
        _configurationWrites: Promise.resolve(), _configurationVersion: 0, _failedConfigurationWrites: new Map(),
    });
    const select = { value: 'instant' };
    await view._changeResponseMode(select);
    assert.equal(saved, 'instant');
    for (const flag of ['sessionActive', 'isInitializing', '_startPending', '_configurationLoading']) {
        view[flag] = true;
        select.value = 'detailed';
        await view._changeResponseMode(select);
        assert.equal(saved, 'instant');
        assert.equal(select.value, 'instant');
        view[flag] = false;
    }
});
