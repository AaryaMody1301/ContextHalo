const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { loadMain } = require('./helpers/native-boundary');
const requests = require('../src/utils/sessionRequests');

function fixture() {
    const files = [];
    const child = new EventEmitter();
    child.postMessage = message => child.emit('sent', message);
    child.kill = () => { child.killed = true; child.emit('exit', 0); };
    const api = loadMain('src/utils/parakeet.js', {
        electron: { utilityProcess: { fork: () => child } },
        './native-ai-runtime': {
            getModelsDirectory: () => '/cache',
            async installVerifiedFile(options) { files.push(options); return options.destinationPath; },
        },
    });
    return { api, files, child };
}

test('Parakeet pins a complete CPU model to one immutable revision and respects offline mode', async () => {
    const { api, files } = fixture();
    const paths = await api.prepareParakeet(new AbortController().signal, true, () => {});
    assert.deepEqual(Object.keys(paths).sort(), ['decoder', 'encoder', 'joiner', 'tokens']);
    assert.equal(files.length, 4);
    for (const file of files) {
        assert.equal(file.offline, true);
        assert.match(file.url, /^https:\/\/huggingface.co\/csukuangfj\/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8\/resolve\/[a-f0-9]{40}\//);
        assert.match(file.sha256, /^[a-f0-9]{64}$/);
        assert.ok(file.maxBytes > 0);
    }
    assert.equal(files.reduce((sum, f) => sum + f.maxBytes, 0), 671607391);
});

test('Parakeet isolates audio, ignores cancelled turns and rejects outstanding work on exit', async () => {
    const { api, child } = fixture();
    const worker = api.createParakeet();
    const signal = new AbortController().signal;
    const sent = [];
    child.on('sent', message => sent.push(message));
    const loading = worker.load({ encoder: 'fixture' }, signal);
    child.emit('message', { id: sent[0].id, ok: true });
    await loading;
    const controller = new AbortController();
    const old = worker.transcribe(Buffer.alloc(32000, 4), controller.signal);
    controller.abort();
    await assert.rejects(old, { name: 'AbortError' });
    const fresh = worker.transcribe(Buffer.alloc(32000, 5), signal);
    child.emit('message', { id: sent[1].id, ok: true, text: 'stale' });
    child.emit('message', { id: sent[2].id, ok: true, text: 'fresh' });
    assert.equal(await fresh, 'fresh');
    assert.deepEqual(Object.keys(sent[2]).sort(), ['id', 'pcm']);
    const pending = worker.transcribe(Buffer.alloc(32000), signal);
    child.emit('exit', 1);
    await assert.rejects(pending, /Parakeet/);
    await worker.closed;
    await assert.rejects(worker.transcribe(Buffer.alloc(32000), signal), /Parakeet/);
});

test('aborting Parakeet startup tears down the speech process', async () => {
    const { api, child } = fixture();
    const worker = api.createParakeet();
    const controller = new AbortController();
    const exited = once(child, 'exit');
    const ready = worker.load({}, controller.signal);
    controller.abort();
    await assert.rejects(ready, { name: 'AbortError' });
    await exited;
    assert.ok(child.killed);
});

test('Parakeet works in speech-only mode without Whisper or a local LLM', async t => {
    const actions = [];
    const local = loadMain('src/utils/localai.js', {
        './gemini': { sendToRenderer() {}, publishLocalTranscript: text => actions.push(text) },
        './native-ai-runtime': { stopNativeServer() {} },
        './sessionRequests': requests,
        './parakeet': {
            prepareParakeet: async (_, offline) => { actions.push(offline); return {}; },
            createParakeet: () => ({ load: async () => {}, closed: Promise.resolve(),
                transcribe: async pcm => { assert.ok(pcm.length >= 16000); return 'Hello'; }, close: () => actions.push('closed') }),
        },
    });
    requests.resetSessionRequests();
    t.after(() => { requests.closeSessionRequests(); local.closeLocalSession(); });
    const options = { offline: true, onTranscript: text => actions.push('answer ' + text) };
    assert.equal(await local.initializeLocalSession(null, 'parakeet-v3', 'assistant', '', 'ja-JP', options), false);
    assert.match(local.getLocalInitializationFailure().message, /language/);
    assert.deepEqual(actions, []);
    assert.equal(await local.initializeLocalSession(null, 'parakeet-v3', 'assistant', '', 'fr-FR', options), true);
    local.processLocalAudio(Buffer.concat([Buffer.alloc(48000, 12), Buffer.alloc(62000)]));
    await new Promise(resolve => setImmediate(resolve));
    local.closeLocalSession();
    await local.waitForLocalShutdown();
    assert.deepEqual(actions, [true, 'Hello', 'answer Hello', 'closed']);
});

test('offline speech model selection never starts a speech runtime when audio is off', async t => {
    const local = loadMain('src/utils/localai.js', {
        fs: { existsSync: () => true },
        './gemini': { sendToRenderer() {}, initializeNewSession() {} },
        './native-ai-runtime': {
            ensureNativeBinary: async name => { assert.equal(name, 'llama'); return '/local'; },
            ensureLlamaModel: async () => ({ modelPath: '/model', projectorPath: '/projector' }),
            getAvailablePort: async () => 4567, startNativeServer: () => ({}),
            stopNativeServer() {}, waitForServer: async () => {},
        },
        './parakeet': { prepareParakeet: () => assert.fail('no speech model needed') },
    });
    t.after(() => local.closeLocalSession());
    assert.equal(await local.initializeLocalSession('model', 'parakeet-v3', 'assistant', '', 'ja-JP',
        { audioEnabled: false, offline: true }), true);
});

for (const [model, context] of [['base.en', '768'], ['small.en', '512']]) test('Instant ' + model + ' trims encoder work and resets for long turns', async t => {
    const forms = [];
    const local = loadMain('src/utils/localai.js', {
        fs: { existsSync: () => true },
        './gemini': { sendToRenderer() {} },
        './sessionRequests': requests,
        './native-ai-runtime': {
            ensureNativeBinary: async () => '/whisper', ensureWhisperModel: async () => '/model',
            getAvailablePort: async () => 3456, startNativeServer: () => ({}),
            stopNativeServer() {}, waitForServer: async () => {},
        },
    }, { fetch: async (_, options) => { forms.push(options.body); return Response.json({ text: '' }); } });
    requests.resetSessionRequests();
    t.after(() => { requests.closeSessionRequests(); local.closeLocalSession(); });
    assert.equal(await local.initializeLocalSession(null, model, 'assistant', '', 'en-US',
        { responseMode: 'instant', onTranscript() {} }), true);
    local.processLocalAudio(Buffer.concat([Buffer.alloc(48000, 11), Buffer.alloc(48 * 980)]));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(forms.length, 0);
    local.processLocalAudio(Buffer.alloc(48 * 20));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(forms[0].get('audio_ctx'), context);
    local.processLocalAudio(Buffer.concat([Buffer.alloc(48000 * 12, 11), Buffer.alloc(48000)]));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(forms[1].get('audio_ctx'), '0');
    assert.ok(forms[1].get('file').size > 12 * 32000);
});

test('pausing drops pending speech before it reaches FreeAI but keeps an answer in progress', async t => {
    const actions = [];
    let finish;
    let answer;
    const local = loadMain('src/utils/localai.js', {
        './gemini': { sendToRenderer() {}, publishLocalTranscript: text => actions.push(text) },
        './native-ai-runtime': { stopNativeServer() {} },
        './sessionRequests': requests,
        './parakeet': {
            prepareParakeet: async () => ({}),
            createParakeet: () => ({ load: async () => {}, close() {}, closed: Promise.resolve(),
                transcribe: () => new Promise(resolve => { finish = resolve; }) }),
        },
    });
    requests.resetSessionRequests();
    t.after(() => { requests.closeSessionRequests(); local.closeLocalSession(); });
    const options = { onTranscript: async text => {
        await new Promise(resolve => { answer = resolve; });
        requests.assertCurrentRequest();
        actions.push('answer ' + text);
    } };
    assert.ok(await local.initializeLocalSession(null, 'parakeet-v3', 'assistant', '', 'en-US', options));
    const say = () => local.processLocalAudio(Buffer.concat([Buffer.alloc(48000, 11), Buffer.alloc(62000)]));
    const tick = () => new Promise(resolve => setImmediate(resolve));
    say();
    say();
    await tick();
    local.resetLocalAudio();
    finish('late');
    await tick();
    assert.deepEqual(actions, []);
    say();
    await tick();
    finish('new');
    await tick();
    local.resetLocalAudio();
    answer();
    await tick();
    assert.deepEqual(actions, ['new', 'answer new']);
});

test('Parakeet decodes only the supplied PCM range, including unaligned views', () => {
    const parentPort = new EventEmitter();
    const samples = [];
    const replies = [];
    parentPort.postMessage = value => replies.push(value);
    class OfflineRecognizer {
        createStream() { return { acceptWaveform: ({ samples: values }) => samples.push([...values]) }; }
        decode() {}
        getResult() { return { text: 'ok' }; }
    }
    loadMain('src/utils/parakeetWorker.js', { 'sherpa-onnx-node': { OfflineRecognizer } }, { process: { parentPort } });
    parentPort.emit('message', { data: { id: 1, paths: {} } });
    for (const offset of [1, 2]) {
        const pcm = Buffer.alloc(12, 7);
        pcm.writeInt16LE(-32768, offset);
        pcm.writeInt16LE(16384, offset + 2);
        parentPort.emit('message', { data: { id: offset + 1, pcm: pcm.subarray(offset, offset + 4) } });
    }
    assert.deepEqual(samples, [[-1, 0.5], [-1, 0.5]]);
    assert.ok(replies.every(reply => reply.ok));
});
