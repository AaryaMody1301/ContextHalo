const test = require('node:test');
const assert = require('node:assert/strict');
const { geminiFixture } = require('./helpers/gemini-fixture');

test('production Live connection enables compression and resumption updates', async () => {
    const fixture = geminiFixture();
    const result = await fixture.start('byok', { uiEpoch: 1 });

    assert.equal(result.success, true);
    assert.equal(fixture.connections.length, 1);
    assert.deepEqual(fixture.connections[0].config.contextWindowCompression, {
        triggerTokens: '25000',
        slidingWindow: { targetTokens: '8000' },
    });
    assert.deepEqual(fixture.connections[0].config.sessionResumption, {});
    assert.equal(fixture.connections[0].model, 'gemini-3.8-live');
    assert.equal(fixture.connections[0].config.thinkingConfig, undefined);

    const sessionId = fixture.api.getCurrentSessionData().sessionId;
    assert.equal(fixture.api.getActiveSessionId(), sessionId);
    const callbacks = fixture.callbacks;
    callbacks.onmessage({ serverContent: { inputTranscription: { text: 'Current session fixture' } } });
    await fixture.close();
    assert.equal(fixture.api.getActiveSessionId(), null);
    callbacks.onmessage({ serverContent: { inputTranscription: { text: 'Closed session fixture' } } });
    assert.deepEqual(fixture.events.filter(([event]) => event === 'live-transcript').map(([, data]) => [data.sessionId, data.text]),
        [[sessionId, 'Current session fixture']]);
});

test('409 ABORTED is retryable but ALREADY_EXISTS is not', () => {
    const fixture = geminiFixture();
    const aborted = fixture.api.classifyGeminiFailure({ status: 409, message: 'ABORTED' }, 'live', 'gemini-3.1-flash-live-preview');
    const exists = fixture.api.classifyGeminiFailure({ status: 409, message: 'ALREADY_EXISTS' }, 'live', 'gemini-3.1-flash-live-preview');

    assert.equal(aborted.category, 'aborted-conflict');
    assert.equal(aborted.retryable, true);
    assert.equal(exists.retryable, false);
});

test('manual reconnect uses a safe server resumption handle without replaying local history', async () => {
    const fixture = geminiFixture();
    const started = await fixture.start('byok', { uiEpoch: 2 });
    assert.equal(started.success, true);

    fixture.api.saveConversationTurn('What did we discuss?', 'Data pipelines.');
    fixture.callbacks.onmessage({ sessionResumptionUpdate: { resumable: true, newHandle: 'safe-handle' } });

    const result = await fixture.call('retry-session-connection', { withoutSearch: false });
    assert.equal(result.success, true);
    assert.equal(fixture.connections.length, 2);
    assert.deepEqual(fixture.connections[1].config.sessionResumption, { handle: 'safe-handle' });
    assert.equal(fixture.connections[1].config.historyConfig, undefined);
    assert.equal(fixture.clientContent.some(item => JSON.stringify(item.turns).includes('Session reconnected.')), false);
});

test('manual reconnect falls back to local history when no safe resumption handle exists', async () => {
    const fixture = geminiFixture();
    const started = await fixture.start('byok', { uiEpoch: 3 });
    assert.equal(started.success, true);

    fixture.api.saveConversationTurn('What did we discuss?', 'Data pipelines.');
    fixture.callbacks.onmessage({ sessionResumptionUpdate: { resumable: false, newHandle: 'unsafe-handle' } });

    const result = await fixture.call('retry-session-connection', { withoutSearch: false });
    assert.equal(result.success, true);
    assert.equal(fixture.connections.length, 2);
    assert.deepEqual(fixture.connections[1].config.sessionResumption, {});
    assert.equal(fixture.connections[1].config.historyConfig?.initialHistoryInClientContent, true);
    assert.equal(fixture.clientContent.some(item => item.turnComplete === true && JSON.stringify(item.turns).includes('Session reconnected.')), true);
});

for (const [selected, expected] of [['en-US', 'en-US'], ['hi-IN', 'hi-IN'], ['cmn-CN', 'zh-CN']]) {
    test(`Gemini Live forwards ${selected} as a canonical transcription hint`, async t => {
        const f = geminiFixture();
        t.after(() => f.close());
        const result = await f.call('initialize-gemini', '', 'meeting', selected, 'byok');
        assert.equal(result.success, true);
        assert.deepEqual(Array.from(f.connections[0].config.inputAudioTranscription.languageCodes), [expected]);
    });
}
