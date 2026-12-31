const test = require('node:test');
const assert = require('node:assert/strict');
const { benchmarkInputs } = require('../src/utils/benchmarkPolicy');
const { createMistralBudget } = require('../src/utils/mistralBudget');
const { gradeFixture, CASES, providersFromConfig, runProviderBenchmark } = require('../src/utils/providerBenchmark');

test('Guard excludes unavailable credentials and unrelated settings from the benchmark worker', () => {
    const storage = {
        getPreferences: strict => ({ usageGuard: strict }),
        getConfig: () => ({ geminiHttpModel: 'gemini-4-carbon', customPrompt: 'private' }),
        getApiKey: assert.fail, getMistralApiKey: assert.fail, getGroqApiKey: () => 'stub',
    };
    const { config, keys } = benchmarkInputs(storage, {});
    assert.deepEqual(config, { usageGuard: true, geminiHttpModel: 'gemini-4-carbon' });
    assert.deepEqual(keys, { groq: 'stub' });
    const routes = providersFromConfig(config, {}, { GEMINI_API_KEY: 'ambient', GROQ_API_KEY: 'ambient', MISTRAL_API_KEY: 'ambient' });
    assert.ok(routes.every(route => !route.key));
    assert.ok(routes[0].blocked && routes[2].blocked);
    assert.throws(() => benchmarkInputs({ getPreferences() { throw new Error('locked'); } }, {}), /locked/);
    assert.deepEqual(benchmarkInputs(storage, { fixtureOnly: true }).keys, {});
});

test('mixed benchmark eligibility checks the actual case model and operation before dispatch', async () => {
    const providers = providersFromConfig({ usageGuard: true, geminiScreenModel: 'gemini-4-carbon' },
        { gemini: 'stub', groq: 'stub', mistral: 'stub' }, {});
    const seen = [];
    await runProviderBenchmark({ providers, image: 'image', interval: async () => {},
        cases: [CASES[0], { ...CASES[0], model: 'unlisted' }, ...Array(4).fill(CASES[5])],
        request: async (_, model) => { seen.push(model); return '42'; } });
    assert.deepEqual(seen, ['gemini-4-live', 'openai/gpt-oss-120b', ...Array(3).fill('qwen/qwen3.8-27b')]);
});

test('fixture separates format, exact schema and expected values', async () => {
    const custom = { id: 'custom', json: { count: 15, owner: 'unknown' } };
    assert.equal(gradeFixture(custom, '{"owner":"unknown","count":15}'), true);
    for (const answer of ['{"total":17,"ready":true}', '{"count":"15","owner":"unknown"}', '{"count":15,"owner":"unknown","x":0}']) {
        assert.equal(gradeFixture(custom, answer), false);
    }
    for (const answer of ['42!', '42.', '42 and 0']) assert.equal(gradeFixture(CASES[0], answer), false);
    const { results: [row] } = await runProviderBenchmark({ providers: [{ id: 'local' }], cases: [custom],
        request: async () => '```json\n{"count":15,"owner":"unknown"}\n```' });
    assert.ok(row.expectedFieldsMatch && !row.validJSON && !row.fixturePassed && !row.schemaMatch && !row.literalMatch);
});

test('benchmark streams keep usage and identity but never count empty or post-stop deltas', async t => {
    const chunk = content => ({ choices: [{ delta: { content }, finish_reason: 'stop' }] });
    const tail = { model: 'reported', x_groq: { usage: { total_tokens: 27, completion_tokens_details: { reasoning_tokens: 4 }, unsafe: 'private' } } };
    const streams = [[chunk('42'), tail], [chunk('   ')], [chunk('42'), chunk('7')]];
    t.mock.method(global, 'fetch', async () => new Response(streams.shift().map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('')));
    const { results: [ok, empty, invalid] } = await runProviderBenchmark({ providers: [{ id: 'groq', key: 'stub', text: 'selected' }],
        cases: Array(3).fill(CASES[0]) });
    assert.equal(ok.reportedModel, 'reported');
    assert.deepEqual(ok.usage, { total_tokens: 27, reasoning_tokens: 4 });
    assert.equal(empty.firstTextMs, null);
    assert.equal(empty.status, 'failed');
    assert.equal(invalid.code, 'INCOMPLETE_OUTPUT');
});

test('Mistral uses response headers across lanes, preserves uncertain starts and isolates keys and models', () => {
    const budget = createMistralBudget();
    const policy = { id: 'a', intervalMs: 1000 };
    const reserve = time => budget.reserve('key', policy, time);
    assert.ok(reserve(0).allowed);
    budget.observe('key', 'a', new Response('', { headers: { 'x-ratelimit-limit-req-minute': '2' } }), 50);
    assert.ok(reserve(1200).allowed);
    assert.equal(reserve(3000).wait, 57000);
    assert.ok(budget.reserve('second', policy, 3000).allowed);
    assert.ok(budget.reserve('key', { ...policy, id: 'b' }, 3000).allowed);
    assert.ok(reserve(60000).allowed);
    budget.observe('key', 'a', new Response('', { status: 429, headers: { 'x-ratelimit-limit-req-minute': '0' } }), 60100);
    assert.ok(reserve(70000).blocked);
    assert.ok(reserve(120100).allowed);
});

const { observeGeminiStream } = require('../src/utils/geminiProgress');
const { classifyGeminiFailure } = require('../src/utils/geminiFailure');
const { geminiFixture } = require('./helpers/gemini-fixture');

for (const stage of ['response', 'stream']) test('Gemini bounds stalled ' + stage + ' and closes the underlying attempt', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const parent = new AbortController();
    let signal;
    const never = new Promise(() => {});
    const open = current => {
        signal = current;
        return stage === 'response' ? never : (async function* () { yield { text: ' ' }; await never; })();
    };
    const stream = observeGeminiStream(open, parent.signal, { openMs: 30, idleMs: 30 });
    if (stage === 'stream') await stream.next();
    const failed = assert.rejects(stream.next(), error => {
        assert.equal(classifyGeminiFailure(error, 'text').stage, stage);
        assert.equal(error.noRetryAfterStall, true);
        return true;
    });
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(30);
    await failed;
    assert.equal(signal.aborted, true);
    assert.equal(parent.signal.aborted, false);
});

test('Gemini 404 blocks the same credential and model temporarily without resending the image', async t => {
    const f = geminiFixture();
    t.after(() => f.close());
    let calls = 0, now = 1;
    const request = (operation, apiKey) => f.api.runGeminiRequest(async () => {
        calls++;
        throw Object.assign(new Error('unavailable'), { status: 404 });
    }, { operation, apiKey, model: 'gemini-2.5-flash-lite', now: () => now });
    await assert.rejects(request('text', 'a'));
    await assert.rejects(request('screen', 'a'));
    assert.equal(calls, 1);
    await assert.rejects(request('screen', 'b'));
    now += 60001;
    await assert.rejects(request('text', 'a'));
    assert.equal(calls, 3);
});

test('recent history scans just the needed tail while respecting grounded and selected context', () => {
    let owner = {};
    const filter = require('../src/utils/screenFollowUp').createScreenFollowUp(() => owner);
    const history = Array.from({ length: 10000 }, (_, i) => ({ i }));
    Object.defineProperty(history, 1, { get: assert.fail });
    history.at(-2).grounded = true;
    assert.deepEqual(filter.recent(history, 2, true).map(item => item.i), [9997, 9999]);
    assert.deepEqual(filter.recent(history, 2).map(item => item.i), [9998, 9999]);
    owner = { selectedAnswer: true };
    assert.deepEqual(filter.recent(history.slice(-3), 2), []);
});

test('voice metrics follow one request without transcribed text or cross-session reuse', async t => {
    const api = require('../src/utils/sessionRequests');
    api.resetSessionRequests();
    t.after(api.closeSessionRequests);
    const now = Date.now();
    await api.runSessionRequest('voice', async () => {
        api.markRequestStage('transcribing');
        api.markRequestStage('transcript');
        api.markRequestStage('dispatch');
        api.markFirstResponse();
        const meta = api.getRequestMetadata();
        assert.ok(meta.speechEndAt >= now - 1000 && meta.speechEndAt <= Date.now() - 1000);
        assert.deepEqual(Object.keys(meta.stages), ['queue', 'transcribing', 'transcript', 'dispatch']);
        assert.ok(api.getRequestMetrics().firstTextMs >= meta.stages.dispatch);
    }, { silenceMs: 1000 });
    await api.runSessionRequest('text', async () => {
        assert.equal(api.getRequestMetadata().speechEndAt, undefined);
        assert.deepEqual(Object.keys(api.getRequestMetrics().stages), ['queue']);
    });
});

test('FreeAI keeps provider reasoning for short calculations and code tracing, with no Guard-off cap', () => {
    const { applyFreeAiOutputPolicy, ROUTES } = require('../src/utils/freeaiRouting');
    for (const content of ['9 + 8?', 'Twenty minus eight', 'What does this function print?', 'Find the bug']) {
        const request = applyFreeAiOutputPolicy({ model: ROUTES.coding, messages: [{ content }] }, false, 1024, 'instant');
        assert.equal(request.reasoning, undefined);
        assert.equal(request.max_tokens, undefined);
    }
});
