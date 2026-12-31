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

test('FreeAI keeps only the current image across 40 screen requests while a voice answer is pending', async t => {
    const voice = Promise.withResolvers();
    const ready = Promise.withResolvers();
    let screens = 0;
    const f = await session(t, async (_, init) => {
        const { messages, model } = JSON.parse(init.body);
        if (!Array.isArray(messages.at(-1).content)) {
            ready.resolve();
            return voice.promise;
        }
        screens++;
        assert.equal(model, 'auto/coding:free');
        assert.equal(messages.length, 2);
        assert.equal(messages.flatMap(m => m.content).filter(part => part.type === 'image_url').length, 1);
        assert.doesNotMatch(JSON.stringify(messages), /old-screen-answer/);
        if (screens === 10) return new Response(': keepalive\n\ndata: {"error":{"code":"upstream_timeout","message":"private-body"}}\n\n');
        if (screens === 20) return Response.json({ error: { code: 'no_free_candidates', reason: 'model_capability_mismatch' } }, { status: 503 });
        if (screens === 30) return new Response(chunk('interrupted partial'));
        return new Response(chunk('old-screen-answer-' + screens, 'stop') + done);
    }, { local: {}, preferences: { freeaiRoute: 'smart' } });
    const pending = runSessionRequest('voice', () => f.call('send-text-message', 'Voice question'));
    try {
        await ready.promise;
        for (let i = 1; i <= 40; i++) {
            const result = await f.call('send-image-content', { data: jpeg, prompt: 'Read a synthetic card',
                request: { requestId: 'serial-' + i, uiEpoch: 1 } });
            assert.equal(result.success, ![10, 20, 30].includes(i), result.error);
            if (i === 20) assert.equal(result.failure.category, 'invalid-configuration');
            if (i === 30) assert.equal(result.failure.category, 'incomplete');
            if (i === 10) {
                assert.equal(result.failure.category, 'timeout');
                assert.equal(result.failure.httpStatus, 200);
                assert.equal(result.failure.providerCode, 'upstream_timeout');
                assert.equal(result.failure.streamError, true);
                assert.equal(result.failure.completedScreens, 9);
                const diagnostic = f.diagnostics.find(([name]) => name === 'freeai.request.failure')?.[1];
                assert.equal(diagnostic?.code, 'upstream_timeout');
                assert.equal(diagnostic.stage, 'stream');
                assert.equal(diagnostic.completedScreens, 9);
                assert.doesNotMatch(JSON.stringify(diagnostic), /private-body|synthetic card|image_url|test-key/);
            }
        }
        assert.equal(screens, 40);
        const saves = f.events.filter(([name]) => name === 'save-screen-analysis');
        assert.equal(saves.length, 37);
        assert.doesNotMatch(JSON.stringify(saves), /interrupted partial/);
        assert.doesNotMatch(JSON.stringify(f.events), /private-body/);
    } finally {
        voice.resolve(complete());
        await pending;
    }
});

test('FreeAI distinguishes cooldowns, capability mismatches and capacity without exposing error bodies', async t => {
    const cases = [
        [503, 'no_free_candidates', 'models_on_cooldown', /cooldown/i],
        [502, 'upstream_error', 'model_capability_mismatch', /vision|image input/i],
        [200, 'no_free_candidates', 'model_catalog_unavailable', /catalog/i],
        [200, 'request_too_large', null, /smaller|reduce/i],
        [200, 'server_error', null, /service|server/i],
        [503, 'task_limit', null, /capacity/],
        [200, 'no_free_candidates', 'private-value', /capacity/i],
        [200, 'private-code', 'private-value', /stream/i],
    ];
    let n = 0;
    const f = await session(t, async () => {
        const [status, code, reason] = cases[n++];
        const body = { error: { code, reason, message: 'private-value', param: 'private-input' } };
        return status === 200 ? new Response('data: ' + JSON.stringify(body) + '\n\n') : Response.json(body, { status });
    });
    for (const [status, code, reason, advice] of cases) {
        const r = await f.call('send-image-content', { data: jpeg, prompt: 'Read a synthetic card' });
        assert.equal(r.success, false);
        assert.equal(r.failure.httpStatus, status);
        assert.match(r.error, advice, code);
        assert.equal(r.failure.providerCode, ['task_limit', 'private-code'].includes(code) ? undefined : code);
        assert.equal(r.failure.providerReason, reason && reason !== 'private-value' ? reason : undefined);
        assert.doesNotMatch(JSON.stringify(r), /private-/);
    }
    assert.doesNotMatch(JSON.stringify(f.events), /private-/);
    assert.equal(n, cases.length);
});

test('FreeAI respects 503 Retry-After across text and screenshots and permits an explicit request after expiry', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    let calls = 0;
    const f = await session(t, async () => ++calls === 1 ? Response.json({ error: { code: 'no_free_candidates' } },
        { status: 503, headers: { 'Retry-After': '12' } }) : complete());
    const card = { data: jpeg, prompt: 'Read this' };
    assert.equal((await f.call('send-image-content', card)).failure.retryAfterMs, 12000);
    const held = await f.call('send-text-message', 'During the pause');
    assert.equal(held.success, false);
    assert.equal(held.failure.httpStatus, 503);
    assert.equal(calls, 1);
    t.mock.timers.tick(12001);
    assert.equal((await f.call('send-image-content', card)).success, true);
    assert.equal(calls, 2);
});

function reasoningReply({ finish, text = '', output = 2048, reasoning }) {
    const event = payload => 'data: ' + JSON.stringify(payload) + '\n\n';
    return new Response(event({ choices: [{ delta: { reasoning_content: 'private reasoning' } }] })
        + chunk(text, finish)
        + event({ choices: [], usage: { prompt_tokens: 3856, completion_tokens: output, total_tokens: 3856 + output,
            completion_tokens_details: { reasoning_tokens: reasoning } } }) + done);
}

test('a Balanced FreeAI screen can finish after more than 2048 reasoning tokens without resending the image', async t => {
    let calls = 0;
    const f = await session(t, async (_, init) => {
        calls++;
        const cap = JSON.parse(init.body).max_tokens;
        return cap !== undefined && cap < 2600 ? reasoningReply({ finish: 'length', output: cap, reasoning: cap })
            : reasoningReply({ finish: 'stop', text: '24', output: 2600, reasoning: 2599 });
    });
    const result = await f.call('send-image-content', { data: jpeg, prompt: 'Solve the example.' });
    assert.equal(result.success, true, result.error);
    assert.equal(calls, 1);
    assert.equal(result.text, '24');
    assert.equal(result.metrics.usage.thinkingTokens, 2599);
    assert.equal(f.events.filter(([name]) => name === 'save-screen-analysis').length, 1);
    assert.doesNotMatch(JSON.stringify([result, f.events, f.diagnostics]), /private reasoning/);
});

test('a FreeAI length finish before visible text explains confirmed reasoning usage without guessing or saving', async t => {
    let calls = 0;
    const counts = [2048, undefined, -1, 2049, 'untrusted'];
    const f = await session(t, async () => reasoningReply({ finish: 'length', reasoning: counts[calls++] }));
    for (const count of counts) {
        const result = await f.call('send-image-content', { data: jpeg, prompt: 'Read the code.' });
        assert.equal(result.failure.category, 'incomplete');
        assert.equal(result.metrics.firstTextMs, null);
        assert.equal(result.metrics.usage.outputTokens, 2048);
        assert.equal(result.metrics.usage.totalTokens, 5904);
        assert.match(result.error, /before .*text/i);
        if (count === 2048) {
            assert.match(result.error, /reasoning.*2,048/i);
            assert.equal(result.metrics.usage.thinkingTokens, 2048);
        } else {
            assert.doesNotMatch(result.error, /reasoning/i);
            assert.equal(result.metrics.usage.thinkingTokens, undefined);
        }
        assert.doesNotMatch(JSON.stringify(result), /untrusted|private reasoning/);
    }
    assert.equal(calls, counts.length);
    assert.ok(!f.events.some(([name]) => ['new-response', 'update-response', 'save-screen-analysis'].includes(name)));
    assert.doesNotMatch(JSON.stringify([f.events, f.diagnostics]), /private reasoning|untrusted/);
});

test('FreeAI diagnostics show reasoning as part of the output count without adding it to the total', t => {
    const app = hud(t);
    const owner = app._beginRequest('screen', {});
    app._finishRequest(owner, { success: true, model: 'auto/coding:free',
        metrics: { firstTextMs: 19099, totalMs: 21602, usage: { inputTokens: 1257, outputTokens: 5635, thinkingTokens: 4741, totalTokens: 6892 } } });
    const details = String(app.renderSessionDetails());
    assert.match(details, /5,635 output \(including 4,741 reasoning\)/);
    assert.match(details, /6,892 total/);
    assert.doesNotMatch(details, /thinkingTokens/);
});

test('reasoning remains separate for Gemini and missing counts are never estimated', t => {
    const app = hud(t);
    assert.equal(app.formatTokenUsage({}), 'unavailable');
    assert.equal(app.formatTokenUsage({ outputTokens: 14 }), '14 output');
    app.providerMode = 'byok';
    assert.equal(app.formatTokenUsage({ inputTokens: 7, outputTokens: 3, thinkingTokens: 2, totalTokens: 12 }),
        '7 input, 3 output, 2 reasoning, 12 total');
});

test('session details track first display and save only for the matching request and session', t => {
    const app = hud(t);
    const owner = app._beginRequest('text', {});
    const meta = { requestId: owner.requestId, uiEpoch: owner.uiEpoch };
    app.recordTurnStage({ ...meta, uiEpoch: meta.uiEpoch + 1 }, 'saved');
    assert.equal(owner.saved, undefined);
    app.recordTurnStage(meta, 'rendered');
    assert.ok(Number.isFinite(owner.rendered));
    const next = app._beginRequest('text', {});
    app.recordTurnStage(meta, 'saved');
    assert.equal(next.saved, undefined);
    app.recordTurnStage({ ...meta, requestId: next.requestId }, 'saved');
    assert.ok(Number.isFinite(next.saved));
});

test('FreeAI rejects contradictory finish markers in text and vision even without later content', async t => {
    const outcomes = ['length', 'content_filter', 'stop'];
    const f = await session(t, async () => {
        const reason = outcomes.shift();
        return new Response(chunk('Partial', reason) + chunk('', reason === 'stop' ? 'length' : 'stop') + done);
    });
    for (const result of [
        await f.call('send-text-message', 'Explain'),
        await f.call('send-image-content', { data: jpeg, prompt: 'Describe' }),
        await f.call('send-text-message', 'Try again'),
    ]) {
        assert.equal(result.success, false);
        assert.equal(result.failure.category, 'incomplete');
    }
    assert.equal(outcomes.length, 0);
    assert.equal(f.api.getCurrentSessionData().history.length, 0);
    assert.equal(f.events.some(([name]) => name === 'save-screen-analysis'), false);
});

test('FreeAI accepts long complete output and usage trailers without a client character cutoff', async t => {
    const text = 'a'.repeat(65537);
    const f = await session(t, async (_, init) => {
        const body = JSON.parse(init.body);
        assert.equal(body.max_tokens, undefined);
        assert.equal(body.max_completion_tokens, undefined);
        return new Response(chunk(text, 'stop') + 'data: {"choices":[],"usage":{"completion_tokens":12345}}\n\n' + done);
    }, { preferences: { usageGuard: false } });
    const result = await f.call('send-text-message', 'Explain the draft');
    assert.equal(result.success, true, result.error);
    assert.equal(result.metrics.usage.outputTokens, 12345);
    assert.equal(f.api.getCurrentSessionData().history[0].ai_response.length, text.length);
});
