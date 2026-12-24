const test = require('node:test');
const assert = require('node:assert/strict');
const { geminiFixture } = require('./helpers/gemini-fixture');
const { appFixture, componentClass } = require('./helpers/component-fixture');
const { jpeg } = require('./helpers/screen-image');
const { runSessionRequest } = require('../src/utils/sessionRequests');

function chunk(content, finish_reason = null) {
    return 'data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason }] }) + '\n\n';
}

const done = 'data: [DONE]\n\n';
const failed = 'data: {"error":{"message":"private-body","code":"context_length_exceeded"}}\n\n';
const complete = () => new Response(chunk('15', 'stop') + done);
const tick = () => new Promise(resolve => setImmediate(resolve));

async function session(t, fetch, options = {}) {
    const f = geminiFixture({ fetch, ...options });
    t.after(() => f.close());
    const start = await f.start('freeai', { screenOnly: !options.local, uiEpoch: 1 });
    assert.equal(start.success, true, start.error);
    return f;
}

test('FreeAI distinguishes vision, input, output and route failures without echoing private fields or resending a crop', async t => {
    let calls = 0;
    const cases = [
        ['image_input_unsupported', /vision|image input/i, /smaller|shorter/i],
        ['context_length_exceeded', /context|conversation/i, /vision/i],
        ['output_limit_exceeded', /response.*limit|output.*limit/i, /image/i],
        ['model_not_free', /free route|free model/i, /smaller/i],
        ['model_access_denied', /access/i, /smaller/i],
        ['constructor', /image/i, /constructor/i],
    ];
    const f = await session(t, async () => Response.json({ error: { code: cases[calls++][0], message: 'private-body' } }, { status: 400 }));
    for (const [code, expected, excluded] of cases) {
        const result = await f.call('send-image-content', { data: jpeg, prompt: 'Synthetic card' });
        assert.equal(result.success, false);
        assert.match(result.error, expected, code);
        assert.doesNotMatch(result.error, excluded, code);
        assert.equal(result.failure.httpStatus, 400);
    }
    assert.equal(calls, cases.length);
    assert.doesNotMatch(JSON.stringify(f.events), /private-body/);
    assert.equal(f.events.some(([name]) => name === 'save-screen-analysis'), false);
});

test('FreeAI ignores oversized and malformed error bodies and releases the reader', async t => {
    let cancelled = false, calls = 0;
    const f = await session(t, async () => ++calls === 1 ? new Response(new ReadableStream({
        start(controller) {
            controller.enqueue(Buffer.from('{"error":{"code":"context_length_exceeded","message":"' + 'X'.repeat(20000) + '"}}'));
        },
        cancel() { cancelled = true; },
    }), { status: 400 }) : new Response('private-body', { status: 400 }));
    for (let i = 0; i < 2; i++) {
        const result = await f.call('send-text-message', 'What next?');
        assert.equal(result.failure.httpStatus, 400);
        assert.doesNotMatch(result.error, /context|private-body/);
        assert.ok(cancelled);
    }
});

test('FreeAI task_limit reports the concurrent limit, honors the longest wait and recovers on explicit request', async t => {
    const now = Date.now();
    t.mock.timers.enable({ apis: ['Date'], now });
    let calls = 0;
    const f = await session(t, async () => ++calls === 1 ? Response.json({ error: { code: 'task_limit', message: 'private-body' } },
        { status: 429, headers: { 'Retry-After': '45' } }) : complete());
    const result = await f.call('send-text-message', 'Question');
    assert.match(result.error, /two active|two tasks/i);
    assert.equal(result.failure.retryAt, now + 45000);
    t.mock.timers.tick(44000);
    const blocked = await f.call('send-image-content', { data: jpeg, prompt: 'Read' });
    assert.equal(blocked.failure.retryAfterMs, 1000);
    assert.equal(calls, 1);
    t.mock.timers.tick(1000);
    assert.equal((await f.call('send-text-message', 'New question')).success, true);
    assert.equal(calls, 2);
});

test('a FreeAI stream can report a task limit inside HTTP 200 before the next question', async t => {
    let calls = 0;
    const f = await session(t, async () => {
        calls++;
        return new Response(chunk('half') + 'data: {"error":{"code":"task_limit","message":"private-body"}}\n\n' + done);
    });
    const result = await f.call('send-text-message', 'Question');
    assert.equal(result.failure.retryAfterMs, 30000);
    assert.equal(result.failure.category, 'rate-or-quota');
    await f.call('send-text-message', 'Try again');
    assert.equal(calls, 1);
    assert.equal(f.api.getCurrentSessionData().history.length, 0);
    assert.doesNotMatch(JSON.stringify(f.events), /private-body/);
});

function renderEvents(f, app) {
    for (const [name, data, meta] of f.events.splice(0)) {
        if (name === 'new-response') app.addNewResponse(data, meta);
        if (name === 'update-response') app.updateCurrentResponse(data, meta);
        if (name === 'provider-request-error') app.handleRequestError(data, meta);
        if (name === 'voice-state') app.setVoiceState(data);
    }
}

function hud(t) {
    const { app } = appFixture({ mode: 'freeai' });
    Object.assign(app, { providerMode: 'freeai', _uiSessionEpoch: 1, sessionActive: true, _freeaiSpeech: 'local' });
    t.after(() => clearTimeout(app._recoveryTimer));
    return app;
}

test('interrupted FreeAI answer stays marked on its own card through a successful retry and cannot be copied as final', async t => {
    const requests = [];
    const f = await session(t, async (_, init) => {
        requests.push(init.body);
        return requests.length === 1 ? new Response(chunk('There are 42') + failed + done) : complete();
    });
    const app = hud(t);
    const copies = [];
    const { Target } = componentClass('src/components/views/AssistantView.js', 'AssistantView',
        { expandQuickCommand: () => '', navigator: { clipboard: { writeText: text => copies.push(text) } } });
    const view = Object.assign(new Target(), { renderSecondary: () => '', renderPreview: () => '', draft: 'How many?' });
    const input = { value: view.draft };
    view.shadowRoot.querySelector = () => input;
    view.onSendText = async text => {
        const owner = app._beginRequest('text', { text });
        const result = await f.call('send-text-message', text, { requestId: owner.requestId, uiEpoch: 1 });
        renderEvents(f, app);
        app._finishRequest(owner, result);
        return result;
    };
    const select = index => {
        app.currentResponseIndex = index;
        Object.assign(view, { responses: app.responses, currentResponseIndex: index, incomplete: app.currentResponseIncomplete });
    };
    assert.equal((await view.handleSendText()).success, false);
    assert.equal(input.value, 'How many?');
    assert.match(app.requestError.message, /context|conversation/i);
    assert.equal(f.api.getCurrentSessionData().history.length, 0);
    select(0);
    assert.match(view.render(), /Incomplete/);
    await view.copyResponse();
    assert.deepEqual(copies, []);
    assert.equal((await view.handleSendText()).success, true);
    select(1);
    assert.equal(view.incomplete, false);
    await view.copyResponse();
    assert.deepEqual(copies, ['15']);
    select(0);
    assert.equal(view.incomplete, true);
    assert.equal(app.requestError, null);
    assert.equal(f.api.getCurrentSessionData().history.length, 1);
    assert.doesNotMatch(requests[1], /There are 42/);
});

test('cancelled screen and interrupted voice keep incomplete cards separate from a successful typed reply', async t => {
    let onTranscript, count = 0;
    const f = await session(t, async () => {
        if (++count === 1) return new Response(new ReadableStream({ start(c) { c.enqueue(Buffer.from(chunk('partial screen'))); } }));
        return count === 2 ? new Response(chunk('partial voice', 'length') + done) : complete();
    }, { local: { initializeLocalSession: async (...args) => { onTranscript = args[5].onTranscript; return true; } } });
    const app = hud(t);
    const owner = app._beginRequest('screen', {});
    const request = { requestId: owner.requestId, uiEpoch: 1 };
    const screen = f.call('send-image-content', { data: jpeg, prompt: 'Read', request });
    await tick();
    renderEvents(f, app);
    assert.equal(app.responses[0], 'partial screen');
    await runSessionRequest('voice', () => onTranscript('Question'));
    await f.call('cancel-screen-analysis', request);
    const cancelled = await screen;
    assert.equal(cancelled.cancelled, true);
    app._finishRequest(owner, cancelled);
    await f.call('send-text-message', 'New question');
    renderEvents(f, app);
    assert.deepEqual(Array.from(app.responses), ['partial screen', 'partial voice', '15']);
    for (const index of [2, 0, 1]) {
        app.currentResponseIndex = index;
        assert.equal(app.currentResponseIncomplete, index !== 2);
    }
    assert.equal(f.api.getCurrentSessionData().history.length, 1);
});

test('cancelling a queued FreeAI question cannot let a third task bypass a busy conversation', async t => {
    const signals = [];
    const f = await session(t, async (_, init) => {
        signals.push(init.signal);
        return new Response(new ReadableStream());
    });
    const request = requestId => ({ requestId, uiEpoch: 1 });
    const text = f.call('send-text-message', 'First', request('first'));
    const screen = f.call('send-image-content', { data: jpeg, prompt: 'Read', request: request('screen') });
    await tick();
    assert.equal(signals.length, 2);
    const queued = f.call('send-text-message', 'Second', request('second'));
    await tick();
    await f.call('cancel-text-message', request('second'));
    assert.equal((await queued).cancelled, true);
    const next = f.call('send-text-message', 'Third', request('third'));
    await tick();
    assert.equal(signals.length, 2, 'a cancelled waiter must not free the active slot');
    await f.call('cancel-text-message', request('first'));
    assert.equal((await text).cancelled, true);
    await tick();
    assert.equal(signals.length, 3);
    assert.equal(signals.filter(signal => !signal.aborted).length, 2);
    await f.close();
    assert.equal((await screen).success, false);
    assert.equal((await next).success, false);
    assert.ok(signals.every(signal => signal.aborted));
});

test('FreeAI cooldown remains visible across overlapping operations, independent of Groq transcription limits', async t => {
    const app = hud(t);
    const retryAt = Date.now() + 45000;
    app._freeaiSpeech = 'groq';
    app.setVoiceState({ provider: 'groq', uiEpoch: 1, state: 'paused', error: { operation: 'transcription', retryAt } });
    assert.equal(app.requestRetryAt, 0);
    app.setVoiceState({ provider: 'freeai', uiEpoch: 1, state: 'paused', error: { operation: 'text', retryAt } });
    assert.equal(app.requestRetryAt, retryAt);
    assert.match(app.renderSessionDetails(), /Retry available after/);
    app.setVoiceState({ provider: 'freeai', uiEpoch: 1, state: 'ready' });
    const screen = app._beginRequest('screen', {});
    const text = app._beginRequest('text', { text: 'second' });
    app._finishRequest(screen, { success: false, failure: { message: 'Wait', retryAt } });
    app._finishRequest(text, { success: false, error: 'Unrelated failure' });
    assert.equal(app.requestRetryAt, retryAt);
    let retries = 0;
    app.shadowRoot.querySelector = () => ({ handleSendText: () => retries++ });
    await app.retryRequest();
    assert.equal(retries, 0);
});

test('FreeAI cooldown drops both local audio inputs and resumes with new samples only', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const samples = [];
    let calls = 0;
    const f = await session(t, async () => {
        calls++;
        return new Response(null, { status: 429 });
    }, { local: {
        initializeLocalSession: async () => true,
        processLocalAudio: bytes => samples.push(bytes[0]),
        resetLocalAudio: () => samples.push('reset'),
    } });
    const frame = (channel, n) => f.call(channel, { data: Buffer.alloc(480, n).toString('base64'), mimeType: 'audio/pcm;rate=24000', uiEpoch: 1 });
    await frame('send-audio-content', 1);
    await f.call('send-text-message', 'Wait');
    await frame('send-audio-content', 2);
    await frame('send-mic-audio-content', 3);
    t.mock.timers.tick(31000);
    await frame('send-mic-audio-content', 4);
    assert.equal(calls, 1);
    assert.deepEqual(samples, [1, 'reset', 4]);
});

test('FreeAI cancels an unfinished error body promptly without losing the shared retry deadline', async t => {
    let cancelled = false;
    const started = Promise.withResolvers();
    const f = await session(t, async () => new Response(new ReadableStream({
        pull() { started.resolve(); },
        cancel() { cancelled = true; },
    }), { status: 429, headers: { 'Retry-After': '45' } }));
    const request = { requestId: 'cancel-stalled', uiEpoch: 1 };
    const pending = f.call('send-text-message', 'Wait', request);
    await started.promise;
    await tick();
    await f.call('cancel-text-message', request);
    assert.equal((await pending).cancelled, true);
    await tick();
    assert.ok(cancelled);
    const cooldown = await f.call('send-text-message', 'Question');
    assert.equal(cooldown.failure.category, 'rate-or-quota');
    assert.ok(cooldown.failure.retryAfterMs > 0);
});

test('a shorter concurrent 429 cannot reopen the FreeAI route early', async t => {
    const now = Date.now();
    t.mock.timers.enable({ apis: ['Date'], now });
    const screen = Promise.withResolvers();
    let calls = 0;
    const f = await session(t, async () => ++calls === 1 ? screen.promise : new Response(null, { status: 429, headers: { 'Retry-After': '90' } }));
    const pending = f.call('send-image-content', { data: jpeg, prompt: 'Read' });
    await tick();
    await f.call('send-text-message', 'Ask');
    screen.resolve(new Response(null, { status: 429, headers: { 'Retry-After': '5' } }));
    assert.equal((await pending).failure.retryAt, now + 90000);
    t.mock.timers.tick(5001);
    assert.equal((await f.call('send-text-message', 'Ask again')).failure.retryAt, now + 90000);
    assert.equal(calls, 2);
});
