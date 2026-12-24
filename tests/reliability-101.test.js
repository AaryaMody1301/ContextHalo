const test = require('node:test');
const assert = require('node:assert/strict');
const { geminiFixture } = require('./helpers/gemini-fixture');
const { appFixture } = require('./helpers/component-fixture');
const { loadMain } = require('./helpers/native-boundary');
const { jpeg } = require('./helpers/screen-image');
const { chunkText } = require('../src/utils/knowledgeCore');
const { CASES, gradeFixture } = require('../src/utils/providerBenchmark');

for (const model of ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']) {
    test(model + ' follows screen answers without resending images and trims in pairs', async t => {
        const bodies = [];
        const f = geminiFixture({ config: { groqModel: model, groqImageModel: 'qwen/qwen3.8-27b' }, fetch: async (_, init) => {
            bodies.push(JSON.parse(init.body));
            const content = bodies.length === 1 ? 'Count 87399' : 'Answer ' + bodies.length;
            return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n');
        } });
        t.after(() => f.close());
        assert.ok((await f.start('groq')).success);
        assert.ok((await f.call('send-image-content', { data: jpeg, prompt: 'Count them' })).success);
        for (let i = 0; i < 6; i++) assert.ok((await f.call('send-text-message', 'Subtract ' + i)).success);
        assert.match(JSON.stringify(bodies[1]), /87399/);
        assert.ok(!JSON.stringify(bodies[1]).includes(jpeg));
        for (const body of bodies.slice(1)) {
            const roles = body.messages.filter(m => m.role !== 'system').map(m => m.role);
            assert.deepEqual(roles, roles.map((_, i) => i % 2 ? 'assistant' : 'user'));
        }
    });
}

test('Gemini never revives expired, future or undated speech from disk', async t => {
    const f = geminiFixture({ savedTranscript: [{ text: 'stale', timestamp: Date.now() - 121000 },
        { text: 'undated' }, { text: 'future', timestamp: Date.now() + 120000 }, { text: 'current fact', timestamp: Date.now() }] });
    t.after(() => f.close());
    await f.start();
    assert.ok((await f.call('send-text-message', 'What did I say?')).success);
    assert.match(f.generated[0].config.systemInstruction, /current fact/);
    assert.doesNotMatch(f.generated[0].config.systemInstruction, /stale|undated|future/);
});

test('retrieval requires the requested project and relevant passage, including negative cases', () => {
    const docs = [['Kestrel inventory', 'There are 17 copper badges.'], ['Swallow inventory', 'There are 32 copper badges.'],
        ['Kestrel workshop', 'Catering will serve soup.']].map(([title, text], i) => ({ id: String(i), title, chunks: chunkText(text) }));
    const rag = loadMain('src/utils/knowledgeRagMain.js', { './knowledgeStore': { getEnabledDocuments: () => docs } });
    const query = q => rag.retrieveContext(q, {}, { cloudKnowledgeEnabled: true });
    const selected = query('How many copper badges does Kestrel have?');
    assert.match(selected, /17 copper/);
    assert.doesNotMatch(selected, /32 copper|soup/);
    assert.equal(query('How many copper badges does Peregrine have?'), '');
    assert.equal(query('Who owns Kestrel?'), '');
});

test('grade only the requested answer and keep the arithmetic solution out of the question', () => {
    for (const [id, wrong, correct] of [['context', 'March 20, not 19 February', '19 February'],
        ['unknown', 'Unknown but Alice owns it', 'unknown'], ['screen-code', '-3', '3'],
        ['screen-missing', 'Not shown but definitely December 25', 'not shown']]) {
        const item = CASES.find(c => c.id === id);
        assert.equal(gradeFixture(item, wrong), false);
        assert.equal(gradeFixture(item, correct), true);
    }
    assert.doesNotMatch(CASES[0].prompt, /42/);
});

for (const mode of ['byok', 'groq', 'local']) {
    test(mode + ' distinguishes intentional screen-only capture from a broken input', async t => {
        const f = appFixture({ mode, api: { getCaptureState: () => ({ state: 'ready', audioReady: false, audioMode: 'off', screen: true }) } });
        t.after(() => f.app.endSession());
        assert.ok((await f.app.handleStart({ screenOnly: true })).success);
        assert.match(f.app.sessionStatusSummary(), /audio off/);
        assert.doesNotMatch(f.app._providerStatus(), /Live connected/);
    });
}

test('local budget trims a large clipboard before dropping notes and explicit output rules', async () => {
    const { createProviderFetch } = loadMain('src/utils/providerRequestMain.js', {
        '../storage': { getPreferences: () => ({ sessionPack: { notes: '17 copper badges', clipboardText: 'noise '.repeat(1950) } }) },
        './knowledgeStore': { getEnabledDocuments: () => [] },
    });
    let sent;
    const call = createProviderFetch(async (url, init) => {
        if (url.endsWith('/tokenize')) return Response.json({ tokens: Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
        sent = JSON.parse(init.body); return new Response('{}');
    });
    await call('http://127.0.0.1:8011/v1/chat/completions', { contextHaloContextTokens: 4096,
        body: JSON.stringify({ messages: [{ role: 'system', content: 'Be accurate' }, { role: 'user', content: 'Count?' }] }) });
    assert.match(sent.messages[0].content, /17 copper badges/);
    assert.match(sent.messages[0].content, /explicit output format/);
    assert.doesNotMatch(sent.messages[0].content, /noise/);
});

test('rolling transcript and marker saves retain earlier entries after reopen and retry', t => {
    const fs = require('node:fs');
    const os = require('node:os');
    const root = fs.mkdtempSync(require('node:path').join(os.tmpdir(), 'halo-history-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const storage = loadMain('src/storage.js', { os: { homedir: () => root, platform: () => 'win32' } });
    const liveTranscript = Array.from({ length: 1100 }, (_, i) => ({ timestamp: 1 + i, text: String(i), provider: 'local' }));
    const markers = Array.from({ length: 550 }, (_, i) => ({ timestamp: 1 + i, type: 'decision', transcript: String(i) }));
    storage.saveSession('42', { liveTranscript: liveTranscript.slice(0, 1000), markers: markers.slice(0, 500) });
    for (let i = 0; i < 2; i++) storage.saveSession('42', {
        rollingContext: true, liveTranscript: liveTranscript.slice(-1000), markers: markers.slice(-500),
    });
    const saved = storage.getSession('42');
    assert.equal(saved.liveTranscript.length, 1100);
    assert.equal(saved.markers.length, 550);
    assert.equal(saved.markers[0].transcript, '0');
    assert.equal(saved.liveTranscript.at(-1).text, '1099');
});

test('Home shows whether saved notes will be shared without exposing their contents', () => {
    const { componentClass } = require('./helpers/component-fixture');
    const { Target } = componentClass('src/components/views/MainView.js', 'MainView', {
        getContextState: () => ({ sessionPack: { notes: 'private statement' } }),
    });
    const view = Object.assign(Object.create(Target.prototype), { _mode: 'freeai', _audioMode: 'off', _freeaiKey: '', _savedKeys: { freeai: true },
        _freeaiShareContext: false, downloadProgress: {}, _renderStartButton: () => '' });
    assert.match(view._renderLaunch(), /Notes stay on this PC/);
    view._freeaiShareContext = true;
    assert.match(view._renderLaunch(), /Notes shared with FreeAI/);
    assert.doesNotMatch(view._renderLaunch(), /private statement/);
});
