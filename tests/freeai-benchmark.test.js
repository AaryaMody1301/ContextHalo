const test = require('node:test');
const assert = require('node:assert/strict');
const { freeAiBenchmarkOptions, runProviderBenchmark } = require('../src/utils/providerBenchmark');
const { clearProviderModelCache } = require('../src/utils/providerModelRegistry');

async function run(t, response, usageGuard = false) {
    const calls = [];
    let checks = 0;
    t.after(() => clearProviderModelCache('freeai'));
    t.mock.method(global, 'fetch', async (url, init) => {
        assert.equal(init.headers.Authorization, 'Bearer synthetic-key');
        assert.equal(init.redirect, 'error');
        if (url.endsWith('/models')) {
            checks++;
            return Response.json({ data: [{ id: 'vendor/verified', free: true, capabilities: { vision: true } }] });
        }
        assert.equal(url, 'https://www.freeai.com/api/v1/chat/completions');
        calls.push(JSON.parse(init.body));
        return response(calls.length - 1);
    });
    const report = await runProviderBenchmark({ ...freeAiBenchmarkOptions('synthetic-key', usageGuard), image: 'synthetic-invoice' });
    assert.doesNotMatch(JSON.stringify(report), /synthetic-key|synthetic-invoice|19 February|sensitive text/);
    return { calls, checks, rows: report.results };
}
function answer(i) {
    const content = ['19 February', 'const total = 6 * 7;', '15, unknown', '42'][i];
    return new Response('data: ' + JSON.stringify({ model: 'actual/fixture', usage: { total_tokens: 12, extra: 'sensitive text' },
        choices: [{ delta: { content }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n');
}

test('explicit FreeAI benchmark sends three synthetic text tasks and one Coding invoice, with no raw answers in the report', async t => {
    const { calls, checks, rows } = await run(t, answer);
    assert.deepEqual(calls.map(c => c.model), ['auto/chat:free', 'auto/coding:free', 'auto/reasoning:free', 'auto/coding:free']);
    assert.equal(checks, 0);
    assert.equal(calls.filter(c => JSON.stringify(c).includes('synthetic-invoice')).length, 1);
    assert.ok(calls.every(c => !Object.hasOwn(c, 'max_tokens') && !Object.hasOwn(c, 'max_completion_tokens')));
    assert.ok(rows.every(r => r.fixturePassed && r.reportedModel === 'actual/fixture' && r.usage.total_tokens === 12
        && Number.isFinite(r.firstTextMs) && r.totalMs >= r.firstTextMs && !r.answer));
});

test('the guarded benchmark caps all four cases and keeps Coding for images', async t => {
    const { calls, checks, rows } = await run(t, answer, true);
    assert.equal(calls.length, 4);
    assert.equal(calls[3].model, 'auto/coding:free');
    assert.ok(calls.every(c => c.max_tokens === 1024 && !Object.hasOwn(c, 'max_completion_tokens')));
    assert.equal(checks, 0);
    assert.equal(rows[3].status, 'completed');
});

test('benchmark stops on 429 without a catalog call or retry', async t => {
    const { calls, checks, rows } = await run(t, () => Response.json({}, { status: 429 }));
    assert.equal(calls.length, 1);
    assert.equal(checks, 0);
    assert.equal(rows[0].httpStatus, 429);
    assert.deepEqual(rows.map(r => r.status), ['failed', 'blocked', 'blocked', 'blocked']);
});
