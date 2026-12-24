const test = require('node:test');
const assert = require('node:assert/strict');
const { createGroqBudget } = require('../src/utils/usageGuard');
const { groqHttpFailure } = require('../src/utils/groqRequestPolicy');
const { loadMain } = require('./helpers/native-boundary');
const { geminiFixture } = require('./helpers/gemini-fixture');

const imageModel = 'qwen/qwen3.8-27b';
const audioModel = 'whisper-large-v3-turbo';

test('rolling image and request budgets share model totals and do not charge denied requests', () => {
    const reserve = createGroqBudget();
    for (let i = 0; i < 3; i++) assert.ok(reserve('groq-image', imageModel, 0, i).allowed);
    assert.equal(reserve('groq-image', imageModel, 0, 3).retryAt, 60000);
    for (let i = 3; i < 10; i++) assert.ok(reserve('groq-text', imageModel, 0, i).allowed);
    assert.equal(reserve('groq-text', imageModel, 0, 12).retryAt, 60000);
    assert.ok(reserve('groq-text', 'openai/gpt-oss-20b', 0, 12).allowed);
    assert.ok(reserve('groq-image', imageModel, 0, 60000).allowed);
    assert.ok(reserve('groq-image', 'unexpected').error);
});

test('transcription duration, hourly and daily caps roll off at the first safe time', () => {
    const reserve = createGroqBudget();
    const hour = 3600000;
    const voice = (seconds, at) => reserve('groq-transcription', audioModel, seconds, at);
    for (const seconds of [0, NaN, -3, 300]) assert.ok(voice(seconds, 0).error);
    for (let h = 0; h < 4; h++) {
        for (let i = 0; i < 15; i++) assert.ok(voice(120, hour * h + i * 10000).allowed);
        assert.equal(voice(1, hour * h + 160000).retryAt, h === 3 ? 24 * hour : hour * (h + 1));
    }
    assert.ok(voice(120, 24 * hour).allowed);
});

test('Groq guard blocks before dispatch, disables automatic retries and leaves local requests alone', async () => {
    const prefs = { usageGuard: true };
    const { createProviderFetch } = loadMain('src/utils/providerRequestMain.js', { '../storage': { getPreferences: () => prefs } });
    const calls = [];
    const send = createProviderFetch(async (_url, init, kind, singleAttempt) => { calls.push({ kind, singleAttempt, redirect: init.redirect }); return new Response(); });
    const chat = 'https://api.groq.com/openai/v1/chat/completions';
    const body = JSON.stringify({ model: imageModel, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'test' } }] }] });
    for (let i = 0; i < 3; i++) assert.ok((await send(chat, { body })).ok);
    const failure = groqHttpFailure(await send(chat, { body }), 'screen', imageModel);
    assert.match(failure.error, /local usage limit/);
    assert.ok(failure.failure.retryAt);
    assert.equal(calls.length, 3);
    assert.ok(calls.every(call => call.singleAttempt && call.redirect === 'error'));
    const form = new FormData();
    form.set('model', audioModel);
    const voice = 'https://api.groq.com/openai/v1/audio/transcriptions';
    assert.equal((await send(voice, { body: form })).status, 429);
    assert.ok((await send(voice, { body: form, contextHaloAudioSeconds: 2 })).ok);
    assert.ok((await send('http://localhost:8080/health')).ok);
    assert.equal(calls.at(-1).singleAttempt, false);
    prefs.usageGuard = false;
    assert.ok((await send(chat, { body })).ok);
    assert.equal(calls.at(-1).singleAttempt, false);
});

test('usage limits block unapproved routes and Search before connection without replacing configured models', async t => {
    for (const [provider, model, search] of [['byok', 'gemini-4-carbon'], ['byok', 'gemini-4-hydrogen', true], ['mistral']]) {
        const f = geminiFixture({ preferences: { usageGuard: true }, model, search });
        t.after(() => f.close());
        const before = { ...f.config };
        const result = await f.start(provider, { screenOnly: true });
        assert.match(result.error, /Usage limits block/);
        assert.equal(f.connections.length + f.generated.length, 0);
        assert.deepEqual(f.config, before);
    }
    const f = geminiFixture({ preferences: { usageGuard: true }, model: 'gemini-4-hydrogen' });
    t.after(() => f.close());
    assert.equal((await f.start('byok', { screenOnly: true })).success, true);
});

test('guarded voice rejects unsupported Groq speech or answer models before accepting audio', async t => {
    const config = { groqModel: 'openai/gpt-oss-20b', groqImageModel: imageModel, groqTranscriptionModel: audioModel };
    for (const key of ['groqModel', 'groqTranscriptionModel']) {
        const f = geminiFixture({ preferences: { usageGuard: true }, config: { ...config, [key]: 'unknown' } });
        t.after(() => f.close());
        const result = await f.start('groq');
        assert.equal(result.success, false);
        assert.match(result.error, /Usage limits/);
        assert.equal(f.config[key], 'unknown');
        assert.equal(f.api.getActiveSessionId(), null);
    }
    const f = geminiFixture({ preferences: { usageGuard: true }, config: { ...config, groqTranscriptionModel: 'unknown' } });
    t.after(() => f.close());
    assert.ok((await f.start('groq', { screenOnly: true })).success);
});

test('a guarded Gemini session rechecks the actual model before sending an image', async t => {
    const f = geminiFixture({ model: 'gemini-4-hydrogen', preferences: { usageGuard: true } });
    t.after(() => f.close());
    assert.ok((await f.start('byok', { screenOnly: true })).success);
    f.config.geminiScreenModel = 'gemini-4-carbon';
    const result = await f.call('send-image-content', { data: require('./helpers/screen-image').jpeg, prompt: 'Read this heading' });
    assert.equal(result.success, false);
    assert.match(result.error, /Usage limits/);
    assert.equal(f.clients.length, 0);
    assert.equal(f.generated.length, 0);
});

test('a read failure cannot silently disable the guard or cause a Groq upload', async () => {
    let uploads = 0;
    const { createProviderFetch } = loadMain('src/utils/providerRequestMain.js', {
        '../storage': { getPreferences(strict) { if (strict) throw new Error('Unreadable preferences'); return {}; } },
    });
    const send = createProviderFetch(async () => { uploads++; return new Response(); });
    await assert.rejects(send('https://api.groq.com/openai/v1/audio/transcriptions'), /Unreadable preferences/);
    assert.equal(uploads, 0);
});

test('guard details report remaining rolling usage and next credit without charging for inspection', () => {
    const reserve = createGroqBudget();
    reserve('groq-image', imageModel, 0, 100);
    reserve('groq-text', imageModel, 0, 300);
    reserve('groq-transcription', audioModel, 2, 500);
    const first = reserve.snapshot(600);
    assert.deepEqual(first.find(row => row.model === imageModel && row.label === 'images/min'),
        { model: imageModel, label: 'images/min', remaining: 2, limit: 3, nextAt: 60100 });
    assert.equal(first.find(row => row.model === audioModel && row.label === 'audio seconds/hour').remaining, 1790);
    assert.deepEqual(reserve.snapshot(600), first);
    assert.equal(reserve.snapshot(60100).some(row => row.label === 'images/min'), false);
    assert.deepEqual(reserve.snapshot(86400500), []);
});
