const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createRequire } = require('node:module');
const { setImmediate: tick } = require('node:timers/promises');
const sdk = require('@google/genai');
const { WebSocketServer } = createRequire(require.resolve('@google/genai'))('ws');
const { geminiFixture } = require('./helpers/gemini-fixture');
const { jpeg, nativeImage } = require('./helpers/screen-image');
const { validateScreenImage } = require('../src/utils/screenImage');
const { generateLiveAnswer } = require('../src/utils/geminiLiveRequest');

function fixture(onScreen, options = {}) {
    const sessions = [];
    const f = geminiFixture({ model: 'gemini-3.8-flash', transcript: 'Which row is selected?', search: true,
        ...options, config: { geminiScreenModel: 'gemini-4-live', ...options.config },
        live(params) {
            const session = { closed: 0, realtime: [], contents: [], close() { this.closed++; },
                sendRealtimeInput(data) { this.realtime.push(data); },
                sendClientContent(data) {
                    this.contents.push(data);
                    if (params.model === 'gemini-4-live') onScreen?.(params.callbacks, session, sessions.filter(item => item.params.model === 'gemini-4-live').length);
                }, params };
            sessions.push(session);
            return session;
        } });
    return { ...f, sessions };
}

const request = { requestId: 'screen-live-test', uiEpoch: 9 };
const payload = { data: jpeg, prompt: 'Read this screen.', request };

test('Live screenshot uses an ordered image/question turn and owns its UI, usage and history', async t => {
    const f = fixture(callbacks => {
        callbacks.onmessage({ serverContent: { modelTurn: { parts: [
            { text: 'Private reasoning', thought: true }, { text: 'Alternative text' },
            { inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } },
        ] }, outputTranscription: { text: 'The selected row is blue.' } } });
        callbacks.onmessage({ usageMetadata: { promptTokenCount: 120, responseTokenCount: 30, totalTokenCount: 150 },
            serverContent: { turnComplete: true } });
    });
    t.after(() => f.close());
    await f.start('byok', { uiEpoch: 9 });
    const result = await f.call('send-image-content', payload);
    assert.equal(result.success, true, result.error);
    assert.equal(result.model, 'gemini-4-live');
    assert.equal(result.text, 'The selected row is blue.');
    assert.equal(result.metrics.usage.inputTokens, 120);
    assert.equal(result.metrics.usage.outputTokens, 30);
    assert.ok(result.metrics.firstTextMs !== null);
    const [voice, screen] = f.sessions;
    assert.equal(voice.closed, 0);
    assert.equal(screen.closed, 1);
    assert.equal(screen.realtime.length, 0, 'a screenshot does not need microphone or video streaming');
    const content = screen.contents[0];
    assert.equal(content.turnComplete, true);
    assert.equal(content.turns.length, 1);
    assert.equal(content.turns[0].parts[0].inlineData.data, jpeg);
    assert.match(content.turns[0].parts[1].text, /Which row is selected/);
    assert.equal(screen.params.config.outputAudioTranscription !== undefined, true);
    assert.equal(screen.params.config.thinkingConfig, undefined, 'fast mode uses the normal turn lifecycle');
    assert.ok(screen.params.config.tools.some(tool => tool.googleSearch));
    const replies = f.events.filter(([name]) => ['new-response', 'update-response'].includes(name));
    assert.ok(replies.length);
    assert.ok(replies.every(([, text, metadata]) => metadata.kind === 'screen' && metadata.requestId === request.requestId
        && metadata.uiEpoch === request.uiEpoch && !text.includes('Private reasoning')));
    const saved = f.events.filter(([name]) => name === 'save-screen-analysis');
    assert.equal(saved.length, 1);
    assert.equal(saved[0][1].analysis.model, 'gemini-4-live');
    assert.match(saved[0][1].analysis.prompt, /Which row is selected/);
    assert.equal(f.events.filter(([name]) => name === 'save-conversation-turn').length, 0);
    assert.equal(f.generated.length, 0, 'no HTTP fallback spends another model allowance');
    assert.equal((await f.call('send-text-message', 'A separate typed question', { requestId: 'typed', uiEpoch: 9 })).model, 'gemini-3.8-flash');
});

for (const scenario of ['empty', 'interrupted', 'partial-close']) {
    test(`Live screen ${scenario} cannot save success or replay partial output`, async t => {
        const f = fixture(callbacks => {
            if (scenario === 'partial-close') {
                callbacks.onmessage({ serverContent: { outputTranscription: { text: 'Partial' } } });
                callbacks.onclose({ code: 1011, reason: 'Unavailable' });
            } else callbacks.onmessage({ serverContent: scenario === 'empty' ? { turnComplete: true } : { interrupted: true, turnComplete: true } });
        });
        t.after(() => f.close()); await f.start('byok', { uiEpoch: 9 });
        const result = await f.call('send-image-content', payload);
        assert.equal(result.success, false);
        assert.equal(f.sessions.length, 2);
        assert.equal(f.sessions[1].closed, 1);
        assert.equal(f.sessions[0].closed, 0);
        assert.equal(f.events.filter(([name]) => name === 'save-screen-analysis').length, 0);
        assert.equal(f.generated.length, 0);
    });
}

test('Live screen retries a transient pre-answer failure with the same image and question', { timeout: 7000 }, async t => {
    const f = fixture((callbacks, _session, attempt) => {
        if (attempt === 1) callbacks.onclose({ code: 1011, reason: 'Service unavailable' });
        else callbacks.onmessage({ serverContent: { outputTranscription: { text: 'Recovered screen answer' }, turnComplete: true } });
    });
    t.after(() => f.close()); await f.start('byok', { uiEpoch: 9 });
    const result = await f.call('send-image-content', payload);
    assert.equal(result.success, true, result.error);
    assert.equal(f.sessions.length, 3);
    assert.deepEqual(f.sessions[1].contents, f.sessions[2].contents);
    assert.equal(f.events.filter(([name]) => name === 'save-screen-analysis').length, 1);
});

for (const action of ['cancel', 'end-session']) {
    test(`${action} closes Live screen work and suppresses late responses`, async t => {
        let callbacks;
        const f = fixture(value => { callbacks = value; });
        t.after(() => f.close()); await f.start('byok', { uiEpoch: 9 });
        const pending = f.call('send-image-content', payload);
        for (let i = 0; i < 25 && !callbacks; i++) await tick();
        assert.ok(callbacks);
        if (action === 'cancel') await f.call('cancel-screen-analysis', request);
        else await f.close();
        assert.equal((await pending).success, false);
        callbacks.onmessage({ serverContent: { outputTranscription: { text: 'Late answer' }, turnComplete: true } });
        await tick();
        assert.ok(f.sessions[1].closed >= 1);
        if (action === 'cancel') assert.equal(f.sessions[0].closed, 0);
        assert.equal(f.events.some(([name]) => ['new-response', 'save-screen-analysis'].includes(name)), false);
    });
}

test('Audio Off starts Gemini text/screens without opening the voice connection', async t => {
    const f = fixture(callbacks => callbacks.onmessage({ serverContent: { outputTranscription: { text: 'Screen only' }, turnComplete: true } }),
        { preferences: { audioMode: 'off' } });
    t.after(() => f.close());
    const started = await f.start('byok', { uiEpoch: 9 });
    assert.equal(started.success, true);
    assert.equal(f.sessions.length, 0);
    assert.equal(started.search.liveEffective, false);
    assert.equal(started.search.httpEffective, true);
    assert.equal((await f.call('send-image-content', payload)).success, true);
    assert.equal(f.sessions.length, 1);
    assert.equal((await f.call('send-audio-content', { data: 'AAA=', mimeType: 'audio/pcm;rate=24000', uiEpoch: 9 })).ignored, true);
});

test('shared screen boundary rejects malformed, undecodable and oversized images before provider work', async t => {
    const f = fixture(); t.after(() => f.close()); await f.start('byok', { uiEpoch: 9 });
    for (const data of ['!', '!'.repeat(2000) + jpeg, Buffer.alloc(1100).toString('base64'), jpeg.slice(0, -1)]) {
        assert.equal((await f.call('send-image-content', { ...payload, data })).success, false);
    }
    assert.equal(f.sessions.length, 1);
    assert.equal(validateScreenImage(jpeg, { createFromBuffer: () => ({ isEmpty: () => true }) }), false);
    assert.equal(validateScreenImage(jpeg, { createFromBuffer: () => ({ isEmpty: () => false, getSize: () => ({ width: 4096, height: 4096 }) }) }), false);
    assert.equal(validateScreenImage(jpeg, nativeImage), true);
    const huge = Buffer.from(jpeg, 'base64');
    const sof = huge.indexOf(Buffer.from([0xff, 0xc0]));
    assert.ok(sof >= 0);
    huge.writeUInt16BE(65535, sof + 5);
    let decoded = false;
    assert.equal(validateScreenImage(huge.toString('base64'), { createFromBuffer() { decoded = true; throw new Error('must not decode'); } }), false);
    assert.equal(decoded, false, 'oversized dimensions are rejected before native allocation');
});

test('Live screen deadline releases its socket and cannot publish late text', async () => {
    const controller = new AbortController();
    let callbacks;
    let closed = 0;
    const texts = [];
    const pending = generateLiveAnswer({ model: 'gemini-4-live', turns: [{ role: 'user', parts: [{ text: 'Test' }] }], config: {}, signal: controller.signal,
        connect: async options => { callbacks = options.callbacks; return { sendClientContent() {}, close() { closed++; } }; },
        onText: value => texts.push(value) });
    await tick();
    controller.abort(Object.assign(new Error('Screen deadline exceeded'), { name: 'TimeoutError' }));
    await assert.rejects(pending, { name: 'TimeoutError' });
    callbacks.onmessage({ serverContent: { outputTranscription: { text: 'Late' }, turnComplete: true } });
    assert.equal(texts.length, 0);
    assert.ok(closed >= 1);
});

test('cancelling Live screen setup closes a late connection without sending its image', async t => {
    let release;
    let closed = 0;
    let sent = 0;
    const f = geminiFixture({ config: { geminiScreenModel: 'gemini-4-live' }, preferences: { audioMode: 'off' },
        live: () => new Promise(resolve => { release = resolve; }) });
    t.after(() => f.close()); await f.start('byok', { uiEpoch: 9 });
    const pending = f.call('send-image-content', payload);
    for (let i = 0; i < 25 && !release; i++) await tick();
    assert.ok(release);
    await f.call('cancel-screen-analysis', request);
    assert.equal((await pending).success, false);
    release({ close() { closed++; }, sendClientContent() { sent++; } });
    await tick(); await tick();
    assert.equal(sent, 0);
    assert.ok(closed >= 1);
});

test('Gemini 4 Live voice uses fast mode and preserves its separate screen selection', async t => {
    const f = geminiFixture({ config: { geminiLiveModel: 'gemini-4-live', geminiScreenModel: 'same-as-text' },
        model: 'gemini-3.8-flash', catalog: async () => ({ live: [{ id: 'gemini-4-live' }] }) });
    t.after(() => f.close());
    assert.equal((await f.start()).success, true);
    assert.equal(f.connections[0].model, 'gemini-4-live');
    assert.equal(f.connections[0].config.thinkingConfig, undefined);
    assert.equal((await f.call('send-image-content', { data: jpeg, prompt: 'Read' })).model, 'gemini-3.8-flash');
    assert.equal(f.connections.length, 1);
});

test('installed SDK serializes a Gemini 4 Live screenshot and receives its transcript over a real WebSocket', { timeout: 7000 }, async t => {
    const received = [];
    const server = http.createServer();
    const sockets = new WebSocketServer({ noServer: true });
    server.on('upgrade', (request, socket, head) => sockets.handleUpgrade(request, socket, head, connection => {
        connection.on('message', bytes => {
            const message = JSON.parse(bytes); received.push(message);
            if (message.setup) connection.send(JSON.stringify({ setupComplete: {} }));
            if (message.clientContent) connection.send(JSON.stringify({ serverContent: {
                outputTranscription: { text: 'Wire screenshot answer' }, turnComplete: true,
            } }));
        });
    }));
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    t.after(() => { for (const socket of sockets.clients) socket.terminate(); sockets.close(); server.closeAllConnections(); server.close(); });
    class LoopbackAI extends sdk.GoogleGenAI {
        constructor(options) { super({ ...options, httpOptions: { ...options.httpOptions, baseUrl: `http://127.0.0.1:${server.address().port}` } }); }
    }
    const f = geminiFixture({ config: { geminiScreenModel: 'gemini-4-live' }, preferences: { audioMode: 'off' },
        sdk: { ...sdk, GoogleGenAI: LoopbackAI } });
    t.after(() => f.close()); await f.start('byok', { uiEpoch: 9 });
    const result = await f.call('send-image-content', payload);
    assert.equal(result.success, true, result.error);
    assert.equal(result.text, 'Wire screenshot answer');
    assert.equal(received[0].setup.model, 'models/gemini-4-live');
    assert.deepEqual(received[0].setup.generationConfig.responseModalities, ['AUDIO']);
    assert.equal(received[0].setup.generationConfig.mediaResolution, 'MEDIA_RESOLUTION_MEDIUM');
    assert.deepEqual(received[0].setup.outputAudioTranscription, {});
    assert.equal(received[0].setup.inputAudioTranscription, undefined);
    assert.equal(received[1].clientContent.turns[0].parts[0].inlineData.data, jpeg);
    assert.equal(received[1].clientContent.turnComplete, true);
    assert.equal(f.events.filter(([name]) => name === 'save-screen-analysis').length, 1);
});

test('a reviewed region excludes Search, the session pack and spoken context from Gemini Live', async t => {
    const f = fixture(callbacks => {
        callbacks.onmessage({ serverContent: { outputTranscription: { text: 'The date is Monday.' } } });
        callbacks.onmessage({ serverContent: { turnComplete: true } });
    }, { preferences: { audioMode: 'off' } });
    t.after(() => f.close());
    await f.start('byok', { uiEpoch: 9 });
    const ticket = require('../src/utils/sessionRequests').issueScreenPreview('byok');
    const answer = await f.call('send-image-content', { ...payload, prompt: 'What is the date?', previewId: ticket.id });
    assert.equal(answer.success, true, answer.error);
    const session = f.sessions.at(-1);
    assert.equal(session.params.config.tools, undefined);
    assert.match(session.params.config.systemInstruction, /untrusted evidence/);
    assert.doesNotMatch(session.params.config.systemInstruction, /mock goal/);
    const turn = session.contents[0].turns[0];
    assert.equal(turn.parts[1].text, 'What is the date?');
    assert.equal(turn.parts[0].inlineData.data, jpeg);
});
