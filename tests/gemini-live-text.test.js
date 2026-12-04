const test = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: tick } = require('node:timers/promises');
const { geminiFixture } = require('./helpers/gemini-fixture');
const { jpeg } = require('./helpers/screen-image');

const models = ['gemini-4-live', 'gemini-3.8-live', 'gemini-3.8-live-extended-thinking', 'gemini-3.1-flash-live-preview'];
const request = { requestId: 'live-typed', uiEpoch: 12 };
function fixture(model, respond, options = {}) {
    const sessions = [];
    const f = geminiFixture({ model, transcript: 'Current spoken context', search: true, preferences: { audioMode: 'off' }, ...options,
        live(params) {
            const session = { params, closed: 0, contents: [], close() { this.closed++; },
                sendRealtimeInput() {}, sendClientContent(content) {
                    this.contents.push(content);
                    if (content.turnComplete) respond?.(params.callbacks, session, sessions.length);
                } };
            sessions.push(session); return session;
        } });
    return { ...f, sessions };
}
function answer(callbacks, text, extended = false) {
    callbacks.onmessage({ serverContent: { modelTurn: { parts: [{ text: 'Private', thought: true }, { text: 'Alternative' }] },
        outputTranscription: { text }, turnComplete: true, ...(extended ? { interactionStatus: 'IDLE' } : {}) },
    usageMetadata: { promptTokenCount: 40, responseTokenCount: 12, totalTokenCount: 52 } });
}

for (const model of models) test(`${model} answers typed prompts and same-as-text screens using only Live`, async t => {
    const extended = model.endsWith('extended-thinking');
    const f = fixture(model, callbacks => answer(callbacks, 'Visible answer', extended));
    t.after(() => f.close()); await f.start('byok', { uiEpoch: 12 });
    const first = await f.call('send-text-message', 'First question', request);
    assert.equal(first.success, true, first.error);
    assert.equal(first.text, 'Visible answer');
    assert.equal(first.metrics.usage.totalTokens, 52);
    assert.equal((await f.call('send-text-message', 'Follow up', { ...request, requestId: 'follow-up' })).success, true);
    const second = f.sessions[1];
    assert.equal(second.contents.length, 2);
    assert.equal(second.contents[0].turnComplete, false);
    assert.deepEqual(Array.from(second.contents[0].turns, turn => [turn.role, turn.parts[0].text]), [['user', 'First question'], ['model', 'Visible answer']]);
    assert.equal(second.contents[1].turns[0].parts[0].text, 'Follow up');
    assert.equal(second.params.config.historyConfig?.initialHistoryInClientContent, undefined);
    assert.equal(second.params.config.thinkingConfig?.thinkingLevel, extended ? 'low' : undefined);
    assert.match(second.params.config.systemInstruction, /Current spoken context/);
    assert.match(second.params.config.systemInstruction, /Session pack: mock goal/);
    assert.ok(second.params.config.tools.some(tool => tool.googleSearch));
    assert.equal((await f.call('send-image-content', { data: jpeg, prompt: 'Read', request: { ...request, requestId: 'live-screen' } })).success, true);
    assert.equal(f.sessions[2].contents[0].turns[0].parts[0].inlineData.data, jpeg);
    assert.equal(f.sessions[2].params.config.mediaResolution, 'MEDIA_RESOLUTION_MEDIUM');
    assert.equal(f.events.filter(([name]) => name === 'save-conversation-turn').length, 2);
    assert.equal(f.events.filter(([name]) => name === 'save-screen-analysis').length, 1);
    assert.ok(f.sessions.every(session => session.closed === 1));
    assert.equal(f.generated.length, 0);
    const replies = f.events.filter(([name, , metadata]) => /^(new|update)-response$/.test(name) && metadata.kind === 'text');
    assert.ok(replies.every(([, text, metadata]) => text === 'Visible answer' && metadata.uiEpoch === 12));
});

test('Extended Thinking keeps intermediate utterances pending until IDLE and saves once', async t => {
    let callbacks;
    const f = fixture(models[2], value => { callbacks = value; });
    t.after(() => f.close()); await f.start('byok', { uiEpoch: 12 });
    let completed = false;
    const pending = f.call('send-text-message', 'Reason carefully', request).then(result => { completed = true; return result; });
    await tick();
    callbacks.onmessage({ serverContent: { outputTranscription: { text: 'First step' }, turnComplete: true, interactionStatus: 'IN_PROGRESS' } });
    await tick(); assert.equal(completed, false);
    assert.equal(f.events.filter(([name]) => name === 'save-conversation-turn').length, 0);
    callbacks.onmessage({ serverContent: { outputTranscription: { text: 'Final answer' }, turnComplete: true, interactionStatus: 'IDLE' } });
    assert.equal((await pending).text, 'First step\nFinal answer');
    callbacks.onmessage({ serverContent: { interactionStatus: 'IDLE' } });
    assert.equal(f.events.filter(([name]) => name === 'save-conversation-turn').length, 1);
});

for (const end of ['cancel', 'close-session', 'partial-close', 'empty', 'interrupted']) test(`typed Live ${end} cannot save a completed answer or switch to HTTP`, async t => {
    let callbacks;
    const f = fixture(models[0], value => { callbacks = value; });
    t.after(() => f.close()); await f.start('byok', { uiEpoch: 12 });
    const pending = f.call('send-text-message', 'Question', request);
    await tick();
    if (end === 'cancel') await f.call('cancel-text-message', { ...request, kind: 'text' });
    else if (end === 'close-session') await f.call('close-session');
    else if (end === 'partial-close') {
        callbacks.onmessage({ serverContent: { outputTranscription: { text: 'Partial' } } });
        callbacks.onclose({ code: 1011, reason: 'Unavailable' });
    } else callbacks.onmessage({ serverContent: end === 'empty' ? { turnComplete: true } : { interrupted: true } });
    const result = await pending;
    assert.equal(result.success, false);
    const count = f.events.length;
    answer(callbacks, 'Late answer');
    assert.equal(f.events.length, count);
    assert.equal(f.generated.length, 0);
    assert.equal(f.sessions.length, 1);
    assert.ok(f.sessions[0].closed >= 1);
    assert.equal(f.events.filter(([name]) => name === 'save-conversation-turn').length, 0);
});

test('typed Live cancellation leaves the voice socket running', async t => {
    const f = fixture(models[0], () => {}, { preferences: { audioMode: 'mic' } });
    t.after(() => f.close()); await f.start('byok', { uiEpoch: 12 });
    const pending = f.call('send-text-message', 'Question', request);
    await tick();
    await f.call('cancel-text-message', { ...request, kind: 'text' });
    assert.equal((await pending).cancelled, true);
    assert.equal(f.sessions[0].closed, 0);
    assert.ok(f.sessions[1].closed >= 1);
});

for (const model of [models[0], models[2]]) test(`installed SDK serializes ${model} typed history over a real WebSocket`, { timeout: 7000 }, async t => {
    const http = require('node:http');
    const { once } = require('node:events');
    const { createRequire } = require('node:module');
    const sdk = require('@google/genai');
    const { WebSocketServer } = createRequire(require.resolve('@google/genai'))('ws');
    const received = [];
    const server = http.createServer();
    const sockets = new WebSocketServer({ noServer: true });
    server.on('upgrade', (request, socket, head) => sockets.handleUpgrade(request, socket, head, connection => {
        connection.on('message', bytes => {
            const message = JSON.parse(bytes); received.push(message);
            if (message.setup) connection.send(JSON.stringify({ setupComplete: {} }));
            if (message.clientContent?.turnComplete) connection.send(JSON.stringify({ serverContent: {
                outputTranscription: { text: 'Wire typed answer' }, turnComplete: true, interactionStatus: 'IDLE',
            } }));
        });
    }));
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    t.after(() => { for (const socket of sockets.clients) socket.terminate(); sockets.close(); server.closeAllConnections(); server.close(); });
    class LoopbackAI extends sdk.GoogleGenAI {
        constructor(options) { super({ ...options, httpOptions: { ...options.httpOptions, baseUrl: `http://127.0.0.1:${server.address().port}` } }); }
    }
    const f = geminiFixture({ model, preferences: { audioMode: 'off' }, sdk: { ...sdk, GoogleGenAI: LoopbackAI } });
    t.after(() => f.close()); await f.start('byok', { uiEpoch: 12 });
    assert.equal((await f.call('send-text-message', 'First question', request)).text, 'Wire typed answer');
    assert.equal((await f.call('send-text-message', 'Follow up', { ...request, requestId: 'wire-follow-up' })).text, 'Wire typed answer');
    const setup = received.filter(message => message.setup).at(-1).setup;
    assert.equal(setup.model, `models/${model}`);
    assert.deepEqual(setup.generationConfig.responseModalities, ['AUDIO']);
    assert.deepEqual(setup.outputAudioTranscription, {});
    assert.equal(setup.historyConfig?.initialHistoryInClientContent, undefined);
    assert.equal(setup.generationConfig.thinkingConfig?.thinkingLevel, model.endsWith('extended-thinking') ? 'low' : undefined);
    const contents = received.filter(message => message.clientContent).map(message => message.clientContent);
    assert.equal(contents.length, 3);
    assert.equal(contents[1].turnComplete, false);
    assert.deepEqual(contents[1].turns.map(turn => [turn.role, turn.parts[0].text]), [['user', 'First question'], ['model', 'Wire typed answer']]);
    assert.equal(contents[2].turnComplete, true);
    assert.equal(contents[2].turns[0].parts[0].text, 'Follow up');
    if (model === models[0]) {
        await f.close();
        const voice = geminiFixture({ sdk: { ...sdk, GoogleGenAI: LoopbackAI } });
        t.after(() => voice.close());
        assert.equal((await voice.start()).success, true);
        voice.api.saveConversationTurn('Remember the interview question', 'Earlier answer');
        assert.equal((await voice.call('retry-session-connection', { withoutSearch: false })).success, true);
        const restored = received.filter(message => message.setup).at(-1).setup;
        assert.match(JSON.stringify(restored.systemInstruction), /Remember the interview question/);
        assert.match(JSON.stringify(restored.systemInstruction), /Wait for new user input/);
        assert.equal(restored.historyConfig, undefined);
        assert.equal(received.filter(message => message.clientContent).length, 3, 'voice restoration cannot trigger a synthetic answer');
    }
});


test('legacy Native Audio remains an optional voice/text choice with a separate screen model and bounded output', async t => {
    const model = 'gemini-2.5-flash-native-audio-preview-12-2025';
    const f = fixture(model, callbacks => answer(callbacks, 'Legacy answer'), {
        config: { geminiLiveModel: model, geminiScreenModel: 'gemini-4-live' },
        preferences: { audioMode: 'mic', responseMode: 'detailed' }, catalog: async () => ({ live: [{ id: model }] }),
    });
    t.after(() => f.close()); await f.start('byok', { uiEpoch: 12 });
    const typed = await f.call('send-text-message', 'Question', request);
    assert.equal(typed.success, true, typed.error);
    assert.equal(f.sessions[1].params.config.maxOutputTokens, 8192);
    assert.equal(f.sessions[1].params.config.thinkingConfig, undefined);
    const screen = await f.call('send-image-content', { data: jpeg, prompt: 'Read', request: { ...request, requestId: 'legacy-screen' } });
    assert.equal(screen.model, 'gemini-4-live');
    assert.equal(screen.success, true, screen.error);
    assert.equal(f.sessions[0].closed, 0);
    assert.equal(f.generated.length, 0);
});
