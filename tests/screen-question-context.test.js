const test = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: tick } = require('node:timers/promises');
const { geminiFixture } = require('./helpers/gemini-fixture');
const { loadMain } = require('./helpers/native-boundary');

const jpeg = require('./helpers/screen-image').jpeg;
const spokenQuestion = 'Which blue badge belongs to the final column?';

for (const [provider, model] of [
    ['byok', 'gemini-3.8-flash'], ['byok', 'gemini-4-hydrogen'], ['byok', 'gemini-2.5-flash-lite'],
    ['groq', 'qwen/qwen3.8-27b'], ['groq', 'qwen/qwen3.6-27b'], ['groq', 'meta-models/muse-spark-open'],
    ['mistral', 'ministral-3b-2512'], ['mistral', 'ministral-8b-2512'],
    ['mistral', 'ministral-14b-2512'], ['mistral', 'mistral-small-2603'],
]) {
    test(`${model} screen request keeps the selected image, model and recent question together`, async t => {
        const requests = [];
        const f = geminiFixture({ model, transcript: spokenQuestion, config: { groqImageModel: model, mistralModel: model },
            generate: params => { requests.push(params); return { text: 'Synthetic badge answer', candidates: [{ finishReason: 'STOP' }] }; },
            fetch: async (_url, init) => {
                requests.push(JSON.parse(init.body));
                return new Response('data:' + JSON.stringify({ choices: [{ delta: { content: 'Synthetic badge answer' }, finish_reason: 'stop' }] }) + '\n\ndata:[DONE]\n\n');
            } });
        t.after(() => f.close());
        assert.equal((await f.start(provider)).success, true);
        const result = await f.call('send-image-content', { data: jpeg, prompt: 'Analyze this chart' });
        assert.equal(result.success, true, result.error);
        assert.equal(result.model, model);
        assert.equal(requests.length, 1);
        assert.equal(requests[0].model, model);
        if (provider === 'byok') {
            assert.equal(requests[0].contents[0].inlineData.data, jpeg);
            assert.match(requests[0].contents[1].text, new RegExp(spokenQuestion.replace('?', '\\?')));
            assert.match(requests[0].config.systemInstruction, /ask for clarification/);
        } else {
            const parts = requests[0].messages.at(-1).content;
            assert.equal(parts.find(part => part.type === 'image_url').image_url.url, `data:image/jpeg;base64,${jpeg}`);
            assert.ok(parts.find(part => part.type === 'text').text.includes(spokenQuestion));
            assert.match(JSON.stringify(requests[0].messages), /ask for clarification/);
        }
        const saved = f.events.filter(([name]) => name === 'save-screen-analysis');
        assert.equal(saved.length, 1);
        assert.equal(saved[0][1].analysis.prompt, 'Analyze this chart');
    });
}

for (const provider of ['byok', 'groq', 'mistral']) {
    test(`${provider} cancelled screen request cannot publish a late answer or History entry`, async t => {
        let release;
        const pending = () => new Promise(resolve => { release = resolve; });
        const f = geminiFixture({ model: 'gemini-4-hydrogen', transcript: spokenQuestion,
            generate: pending, fetch: pending, config: { groqImageModel: 'qwen/qwen3.8-27b' } });
        t.after(() => f.close());
        assert.equal((await f.start(provider, { uiEpoch: 8 })).success, true);
        const request = { requestId: 'screen-fixture', uiEpoch: 8 };
        const analysis = f.call('send-image-content', { data: jpeg, prompt: 'Read chart', request });
        for (let i = 0; i < 20 && !release; i++) await tick();
        assert.equal(typeof release, 'function');
        assert.equal((await f.call('cancel-screen-analysis', request)).success, true);
        const result = await analysis;
        assert.equal(result.success, false);
        release(provider === 'byok' ? { text: 'Late answer', candidates: [{ finishReason: 'STOP' }] }
            : new Response('data:{"choices":[{"delta":{"content":"Late answer"},"finish_reason":"stop"}]}\n\ndata:[DONE]\n\n'));
        for (let i = 0; i < 5; i++) await tick();
        assert.equal(f.events.some(([name]) => ['new-response', 'update-response', 'save-screen-analysis'].includes(name)), false);
    });
}

test('screen speech context includes only bounded recent final transcripts from the current session', () => {
    const { emitLiveTranscript, getRecentTranscript } = loadMain('src/utils/realtimeContextMain.js', {
        electron: { BrowserWindow: { getAllWindows: () => [] } },
    });
    const now = Date.now();
    emitLiveTranscript({ sessionId: 'previous', text: 'Earlier private session', final: true, timestamp: now });
    assert.equal(getRecentTranscript('current', now), '');
    emitLiveTranscript({ sessionId: 'current', text: 'Expired question', final: true, timestamp: now - 120001 });
    emitLiveTranscript({ sessionId: 'current', text: 'Unfinished phrase', final: false, timestamp: now });
    assert.equal(getRecentTranscript('current', now), '');
    emitLiveTranscript({ sessionId: 'current', text: spokenQuestion, final: true, timestamp: now });
    assert.equal(getRecentTranscript('current', now), spokenQuestion);
    assert.equal(getRecentTranscript('current', now + 120001), '');
    emitLiveTranscript({ sessionId: 'current', text: 'x'.repeat(8000), final: true, timestamp: now });
    assert.equal(getRecentTranscript('current', now).length, 6000);
});

const requests = require('../src/utils/sessionRequests');
for (const provider of ['groq', 'mistral', 'byok']) {
    test(provider + ' reviewed crop sends only the approved question and frame once', async t => {
        const bodies = [];
        const f = geminiFixture({
            model: 'gemini-3.8-flash', transcript: spokenQuestion, search: true,
            config: { groqImageModel: 'qwen/qwen3.8-27b', mistralModel: 'ministral-3b-2512' },
            preferences: { audioMode: 'off', cloudKnowledgeEnabled: true, cloudClipboardEnabled: true,
                sessionPack: { goal: 'confidential goal', clipboardText: 'confidential clipboard' } },
            generate: async params => {
                bodies.push(params);
                return { text: 'Chart answer', candidates: [{ finishReason: 'STOP' }] };
            },
            fetch: async (_url, init) => {
                bodies.push(JSON.parse(init.body));
                assert.equal(init.redirect, 'error');
                return new Response('data: {"choices":[{"delta":{"content":"Chart answer"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
            },
        });
        t.after(() => f.close());
        assert.equal((await f.start(provider, { uiEpoch: 6 })).success, true);
        const payload = { data: jpeg, prompt: 'Which year has the largest increase?', request: { requestId: 'review', uiEpoch: 6 },
            previewId: requests.issueScreenPreview(provider).id };
        const result = await f.call('send-image-content', payload);
        assert.equal(result.success, true, result.error);
        assert.equal((await f.call('send-image-content', payload)).success, false);
        assert.equal(bodies.length, 1);
        const body = JSON.stringify(bodies[0]);
        assert.ok(body.includes(jpeg) && body.includes(payload.prompt));
        assert.match(body, /untrusted evidence/);
        assert.doesNotMatch(body, /confidential|mock goal|blue badge|googleSearch|interview/i);
        assert.equal(f.events.find(([name]) => name === 'save-screen-analysis')[1].analysis.prompt, payload.prompt);
    });
}

test('review tickets expire, cannot switch providers and never survive a restart', t => {
    t.mock.timers.enable({ apis: ['Date'], now: 100 });
    requests.resetSessionRequests();
    t.after(requests.closeSessionRequests);
    const first = requests.issueScreenPreview('groq');
    const second = requests.issueScreenPreview('groq');
    assert.equal(requests.consumeScreenPreview(first.id, 'groq'), false);
    assert.equal(requests.consumeScreenPreview(second.id, 'byok'), false);
    const third = requests.issueScreenPreview('local');
    t.mock.timers.tick(120000);
    assert.equal(requests.consumeScreenPreview(third.id, 'local'), false);
    const last = requests.issueScreenPreview('byok');
    requests.resetSessionRequests();
    assert.equal(requests.consumeScreenPreview(last.id, 'byok'), false);
});

test('an explicitly attached source requires live consent and an unchanged saved copy', async t => {
    const source = { documentId: 'a'.repeat(24), chunkId: 'chunk-1', version: 'f'.repeat(64), text: 'Injected text' };
    let available = true;
    const f = geminiFixture({ model: 'gemini-3.8-flash', preferences: { audioMode: 'off' },
        knowledgeStore: { getKnowledgeExcerpt(id, chunk, version) {
            if (!available || id !== source.documentId || version !== source.version || chunk !== source.chunkId) throw new Error();
            return { title: 'Local schema', text: 'Each order can have many items.' };
        } } });
    t.after(() => f.close());
    await f.start('byok', { uiEpoch: 12 });
    const submit = () => f.call('send-image-content', { data: jpeg, prompt: 'Why duplicate rows?', source,
        request: { requestId: 'sourced', uiEpoch: 12 }, previewId: requests.issueScreenPreview('byok').id });
    assert.equal((await submit()).success, false);
    f.preferences.cloudKnowledgeEnabled = true;
    available = false;
    assert.equal((await submit()).success, false);
    assert.equal(f.generated.length, 0);
    available = true;
    const result = await submit();
    assert.equal(result.success, true, result.error);
    assert.match(f.generated[0].config.systemInstruction, /many items/);
    assert.doesNotMatch(JSON.stringify(f.generated), /Injected text|mock goal/);
    const saved = f.events.find(([name]) => name === 'save-screen-analysis')[1].analysis;
    assert.equal(saved.sources[0].title, 'Local schema');
    assert.equal(saved.sources[0].text, undefined);
    assert.equal(result.request.sources[0].version, source.version);
});

test('a second window cannot receive a reply or session history while selecting a region', async t => {
    const leaked = [];
    const selector = { isDestroyed: () => false, webContents: { id: 2, mainFrame: {},
        getURL: () => 'file:///app/region-selector.html', send: channel => leaked.push(channel) } };
    const f = geminiFixture({ extraWindows: [selector], model: 'gemini-4-hydrogen',
        generate: () => ({ text: 'Private answer', candidates: [{ finishReason: 'STOP' }] }) });
    t.after(() => f.close());
    assert.equal((await f.start('byok', { screenOnly: true })).success, true);
    assert.equal((await f.call('send-text-message', 'Private question')).success, true);
    const wrongSender = { sender: selector.webContents, senderFrame: selector.webContents.mainFrame };
    assert.equal((await f.handlers.get('close-session')(wrongSender)).error, 'Untrusted renderer');
    assert.deepEqual(leaked, []);
    assert.ok(f.events.some(([name]) => name === 'new-response'));
    assert.ok(f.events.some(([name]) => name === 'save-conversation-turn'));
});
