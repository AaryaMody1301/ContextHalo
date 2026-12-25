const test = require('node:test');
const assert = require('node:assert/strict');
const { geminiFixture } = require('./helpers/gemini-fixture');
const { jpeg } = require('./helpers/screen-image');
const { runSessionRequest, issueScreenPreview } = require('../src/utils/sessionRequests');
const registry = require('../src/utils/providerModelRegistry');

const output = (model = 'actual/model') => new Response('data: ' + JSON.stringify({ model,
    choices: [{ delta: { content: '42' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n');
const card = { data: jpeg, prompt: 'Read this code' };

test('Smart selects locally, carries coding follow-ups, and only reasons on request', async t => {
    const calls = [];
    const f = geminiFixture({ preferences: { freeaiRoute: 'smart', usageGuard: true },
        fetch: async (_, init) => { calls.push(JSON.parse(init.body)); return output(); } });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true });
    for (const [query, route] of [
        ['When is the meeting?', 'chat'], ['Debug this TypeScript function', 'coding'],
        ['Can you simplify it?', 'coding'], ['What is the delivery date?', 'chat'],
        ['/reason Compare the three constraints', 'reasoning'], ['Who owns Kestrel?', 'chat'],
        ['Write SQL to join the tables', 'coding'], ['What is the dress code?', 'chat'],
    ]) {
        const result = await f.call('send-text-message', query);
        assert.equal(calls.at(-1).model, 'auto/' + route + ':free', query);
        assert.equal(result.requestedModel, calls.at(-1).model);
        assert.equal(result.model, 'actual/model');
        assert.equal(calls.at(-1).max_tokens, 1024);
        assert.equal(calls.at(-1).reasoning_effort, route === 'reasoning' ? 'low' : undefined);
    }
    assert.equal(calls.length, 8);
    assert.equal(calls[4].messages.at(-1).content, 'Compare the three constraints');
    assert.ok(calls.every(body => body.messages.length <= 8));
});

test('fixed modes stay pinned for the session, and missing upstream identity stays unknown', async t => {
    const calls = [];
    const f = geminiFixture({ preferences: { freeaiRoute: 'chat' },
        fetch: async (_, init) => { calls.push(JSON.parse(init.body)); return output(null); } });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true });
    f.preferences.freeaiRoute = 'reasoning';
    const result = await f.call('send-text-message', 'Write Python code');
    assert.equal(calls[0].model, 'auto/chat:free');
    assert.equal(result.reportedModel, null);
    await f.close();
    await f.start('freeai', { screenOnly: true });
    await f.call('send-text-message', 'Short answer');
    assert.equal(calls[1].model, 'auto/reasoning:free');
});

test('Smart speech uses Chat or Coding without an inference probe. Review holds transcripts before upload', async t => {
    let onTranscript;
    const calls = [];
    const f = geminiFixture({ preferences: { freeaiRoute: 'smart' },
        local: { initializeLocalSession: async (...args) => { onTranscript = args[5].onTranscript; return true; } },
        fetch: async (_, init) => { calls.push(JSON.parse(init.body)); return output(); } });
    t.after(() => f.close());
    await f.start('freeai', { uiEpoch: 2 });
    await runSessionRequest('voice', () => onTranscript('Why is it late?'));
    await runSessionRequest('voice', () => onTranscript('Explain the Python error'));
    assert.deepEqual(calls.map(c => c.model), ['auto/chat:free', 'auto/coding:free']);
    await f.close();
    f.preferences.freeaiReviewSpeech = true;
    await f.start('freeai', { uiEpoch: 3 });
    await runSessionRequest('voice', () => onTranscript('Review this sensitive phrase'));
    const review = f.events.find(([name]) => name === 'freeai-transcript-review');
    assert.equal(review?.[1].text, 'Review this sensitive phrase');
    assert.equal(review?.[2].uiEpoch, 3);
    assert.equal(calls.length, 2);
    assert.equal(f.api.getCurrentSessionData().history.length, 0);
});

test('vision uses only a free advertised capability, with no discovery on a screen request', async t => {
    const calls = [];
    let available = false;
    const f = geminiFixture({ preferences: { freeaiRoute: 'smart', freeaiVisionModel: 'vendor/v1' },
        catalog: async (provider, key, options) => {
            assert.equal(provider, 'freeai');
            assert.equal(options.cacheOnly, true);
            return { vision: available ? [{ id: 'vendor/v1' }] : [] };
        }, fetch: async (_, init) => { calls.push(JSON.parse(init.body)); return output(); } });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true });
    const unavailable = await f.call('send-image-content', card);
    assert.equal(unavailable.success, false);
    assert.match(unavailable.error, /refresh|vision/i);
    assert.equal(calls.length, 0);
    available = true;
    const previewId = issueScreenPreview('freeai').id;
    const result = await f.call('send-image-content', { ...card, previewId, request: { uiEpoch: 1, requestId: 'crop' } });
    assert.equal(result.success, true, result.error);
    assert.equal(calls[0].model, 'vendor/v1');
    assert.equal(calls[0].messages.at(-1).content[1].type, 'image_url');
    await f.call('send-text-message', 'How many?');
    assert.doesNotMatch(JSON.stringify(calls[1]), /image_url/);
});

test('Smart has no implicit vision fallback and an explicit route failure never switches routes', async t => {
    let calls = 0;
    const f = geminiFixture({ preferences: { freeaiRoute: 'smart' }, fetch: async () => {
        calls++; return Response.json({ error: { code: 'model_not_free' } }, { status: 400 });
    } });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true });
    assert.equal((await f.call('send-image-content', card)).success, false);
    assert.equal(calls, 0);
    const failed = await f.call('send-text-message', '/reason Examine the tradeoffs');
    assert.equal(failed.failure.model, 'auto/reasoning:free');
    assert.equal(calls, 1);
});

test('FreeAI catalog requires an explicit refresh, filters unsafe or ambiguous entries, and isolates keys', async t => {
    registry.clearProviderModelCache();
    t.after(() => registry.clearProviderModelCache());
    let calls = 0;
    const model = (id, vision = true, free = true, streaming = true) => ({ id, free, capabilities: { vision, streaming }, name: 'untrusted' });
    t.mock.method(global, 'fetch', async (url, init) => {
        calls++;
        assert.equal(String(url), 'https://www.freeai.com/api/v1/models');
        assert.equal(init.headers.Authorization, 'Bearer fixture');
        assert.equal(init.redirect, 'error');
        return Response.json({ data: [{ ...model('vendor/ok'), context_length: 8192, max_output_tokens: 512 },
            { ...model('vendor/tool'), capabilities: { vision: true, tool_selection_only: true } },
            model('vendor/repeated'), model('vendor/repeated'), model('bad name'), model('vendor/paid', true, false),
            model('vendor/vision', false), model('vendor/nonstream', true, true, false), model('vendor/duplicate'),
            model('vendor/duplicate', false), { id: 'vendor/vision-name-only', free: true }] });
    });
    const list = (key, options) => registry.listProviderModels('freeai', key, options);
    assert.deepEqual((await list('fixture')).vision, []);
    assert.equal(calls, 0);
    const [a, b] = await Promise.all([list('fixture', { forceRefresh: true }), list('fixture', { forceRefresh: true })]);
    assert.deepEqual(a.vision.map(m => m.id), ['vendor/ok']);
    assert.deepEqual(a.vision, b.vision);
    assert.equal(a.expiresAt - a.fetchedAt, 6 * 60 * 60 * 1000);
    assert.deepEqual(a.vision[0], { id: 'vendor/ok', contextLength: 8192, maxOutputTokens: 512 });
    assert.doesNotMatch(JSON.stringify(a), /untrusted|fixture/);
    assert.equal((await list('fixture', { cacheOnly: true })).vision.length, 1);
    assert.equal((await list('new-key', { cacheOnly: true })).vision.length, 0);
    assert.equal(calls, 1);
});

test('screen requests exclude pending speech even if the local transcription observer retained it', async t => {
    const f = geminiFixture({ preferences: { freeaiReviewSpeech: true }, transcript: 'hidden speech',
        fetch: async (_, init) => { assert.doesNotMatch(init.body, /hidden speech/); return output(); } });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true });
    assert.equal((await f.call('send-image-content', card)).success, true);
});

const { componentClass, appFixture } = require('./helpers/component-fixture');
test('held speech only accepts the live session, survives a second utterance and cannot trigger shortcuts', async () => {
    const { app } = appFixture({ mode: 'freeai' });
    Object.assign(app, { providerMode: 'freeai', sessionActive: true, _freeaiReviewSpeech: true, _uiSessionEpoch: 5 });
    app.holdSpeech({ text: 'stale' }, { uiEpoch: 4, requestId: 'late' });
    assert.ok(!app.pendingSpeech);
    app.holdSpeech({ text: 'first' }, { uiEpoch: 5, requestId: 'one' });
    app.holdSpeech({ text: 'second' }, { uiEpoch: 5, requestId: 'two' });
    assert.equal(app.pendingSpeech.text, 'first');
    const { Target } = componentClass('src/components/views/AssistantView.js', 'AssistantView');
    let sent;
    const view = Object.assign(Object.create(Target.prototype), { pendingSpeech: app.pendingSpeech, draft: 'unsent draft',
        onSendText: async text => { sent = text; return { success: true }; },
        onDismissSpeech: () => { app.pendingSpeech = null; } });
    view.pendingSpeech.text = '/screen';
    await view.sendReviewedSpeech();
    assert.equal(sent, '/screen');
    assert.equal(view.draft, 'unsent draft');
    assert.equal(app.pendingSpeech, null);
});

test('requested and reported models stay attached to each answer across updates', () => {
    const { app } = appFixture({ mode: 'freeai' });
    app.addNewResponse('one', { requestId: 'first', requestedModel: 'auto/chat:free' });
    app.addNewResponse('two', { requestId: 'second', requestedModel: 'auto/coding:free' });
    app.updateCurrentResponse('one.', { requestId: 'first', requestedModel: 'auto/chat:free', reportedModel: 'vendor/chat' });
    assert.equal(app._responseRoutes[0].reportedModel, 'vendor/chat');
    assert.equal(app._responseRoutes[1].requestedModel, 'auto/coding:free');
    assert.ok(!app._responseRoutes[1].reportedModel);
});

test('local preview OCR uses a fresh ticket, and only the approved text crosses the provider boundary once', async t => {
    const calls = [];
    let reads = 0;
    const f = geminiFixture({ preferences: { freeaiRoute: 'smart', freeaiShareContext: true, sessionPack: { notes: 'Private notes' } },
        transcript: 'Private audio',
        ocr: async data => { reads++; assert.equal(data, jpeg); return 'Invoice 42, private line'; },
        fetch: async (_, init) => { calls.push(JSON.parse(init.body)); return output(); } });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true, uiEpoch: 8 });
    await f.call('send-text-message', 'Old conversation about Python');
    assert.equal(calls[0].model, 'auto/coding:free');
    const previewId = issueScreenPreview('freeai').id;
    const read = payload => f.call('read-preview-text', payload);
    assert.equal((await read({ data: jpeg, previewId: 'wrong' })).success, false);
    assert.equal((await read({ data: 'invalid', previewId })).success, false);
    assert.equal((await read({ data: jpeg, previewId })).text, 'Invoice 42, private line');
    assert.equal(reads, 1);
    assert.equal(calls.length, 1);
    const send = overrides => f.call('send-image-content', { previewId, reviewedText: 'Invoice 42', prompt: 'Total?',
        request: { uiEpoch: 8, requestId: 'read' }, ...overrides });
    for (const bad of [{ data: jpeg }, { source: {} }, { reviewedText: ' ' }, { reviewedText: 'x'.repeat(12001) }, { previewId: undefined }]) {
        assert.equal((await send(bad)).success, false);
    }
    const answer = await send();
    assert.equal(answer.success, true, answer.error);
    assert.equal((await send()).success, false);
    assert.equal((await read({ data: jpeg, previewId })).success, false);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].model, 'auto/chat:free');
    assert.match(JSON.stringify(calls[1]), /Invoice 42/);
    assert.doesNotMatch(JSON.stringify(calls[1]), /image_url|private|Old conversation/i);
    await f.call('send-text-message', 'Why?');
    assert.equal(calls[2].model, 'auto/chat:free');
    assert.doesNotMatch(JSON.stringify(calls[2]), /Invoice 42|image_url/);
});

test('discard cancels the matching recognition request without sending the crop or returning late text', async t => {
    const started = Promise.withResolvers();
    const f = geminiFixture({
        ocr: (_, signal) => new Promise(resolve => {
            signal.addEventListener('abort', () => resolve('late text'));
            started.resolve(signal);
        }),
        fetch: () => assert.fail('unexpected upload'),
    });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true });
    const previewId = issueScreenPreview('freeai').id;
    const pending = f.call('read-preview-text', { previewId, data: jpeg });
    const signal = await started.promise;
    await f.call('cancel-preview-text', 'invalid');
    assert.equal(signal.aborted, false);
    await f.call('cancel-preview-text', previewId);
    assert.equal(signal.aborted, true);
    assert.equal((await pending).text, undefined);
});

test('Smart bounds long follow-ups and never copies arbitrary upstream model descriptions', async t => {
    const calls = [];
    const f = geminiFixture({ preferences: { freeaiRoute: 'smart' }, fetch: async (_, init) => {
        calls.push(JSON.parse(init.body));
        return output('untrusted/<script>');
    } });
    t.after(() => f.close());
    await f.start('freeai', { screenOnly: true });
    const result = await f.call('send-text-message', 'Debug this code ' + 'x'.repeat(30000));
    assert.equal(result.reportedModel, null);
    await f.call('send-text-message', 'Explain it.');
    assert.equal(calls[1].model, 'auto/coding:free');
    assert.equal(calls[1].messages[1].content.length, 1500);
});

test('Smart distinguishes development tasks from everyday short questions after coding', () => {
    const { textRoute, ROUTES } = require('../src/utils/freeaiRouting');
    for (const text of ['How can I fix this bug?', 'Write tests for the parser', 'TypeError: undefined is not a function',
        'What does this C++ snippet do?', 'SELECT COUNT(*) FROM orders', 'Implement a binary search algorithm']) {
        assert.equal(textRoute('smart', text).model, ROUTES.coding, text);
    }
    for (const text of ['What time is it?', 'Is this meeting recorded?', 'What is the dress code?', 'Who owns this project?']) {
        assert.equal(textRoute('smart', text, ROUTES.coding).model, ROUTES.chat, text);
    }
    assert.equal(textRoute('smart', '/reason simple question', null, true).model, ROUTES.chat);
});
