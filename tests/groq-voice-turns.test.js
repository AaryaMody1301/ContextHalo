const test = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: tick } = require('node:timers/promises');
const { geminiFixture } = require('./helpers/gemini-fixture');
const { groqTranscriptText } = require('../src/utils/groqRequestPolicy');

function answer(text = '12') {
    return new Response('data:' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] }) + '\n\ndata:[DONE]\n\n');
}

async function audio(fixture, seconds, voiced, sampleRate = 24000, chunkSeconds = 0.1) {
    let remaining = Math.round(seconds * sampleRate);
    while (remaining > 0) {
        const samples = Math.min(remaining, Math.round(chunkSeconds * sampleRate));
        const pcm = Buffer.alloc(samples * 2);
        if (voiced) for (let i = 0; i < samples; i++) pcm.writeInt16LE(Math.round(6000 * Math.sin(i * Math.PI / 20)), i * 2);
        const result = await fixture.call('send-audio-content', { data: pcm.toString('base64'), mimeType: `audio/pcm;rate=${sampleRate}` });
        assert.equal(result.success, true, result.error);
        remaining -= samples;
    }
}

async function settle() {
    for (let i = 0; i < 10; i++) await tick();
}

function voiceFixture(options = {}) {
    const uploads = [];
    const chats = [];
    const fixture = geminiFixture({ audio: true, ...options,
        fetch: async (url, init) => {
            if (String(url).endsWith('/transcriptions')) {
                uploads.push(init);
                return options.transcribe ? options.transcribe(init, uploads.length)
                    : Response.json({ text: 'What is six plus six?', segments: [{ text: 'What is six plus six?', avg_logprob: -0.2, no_speech_prob: 0.01 }] });
            }
            chats.push(JSON.parse(init.body));
            return options.chat ? options.chat(init, chats.length) : answer();
        } });
    return { fixture, uploads, chats };
}

for (const [sampleRate, chunkSeconds] of [[16000, 0.02], [24000, 0.1], [48000, 0.25]]) {
    test(`Groq retains both sides of a thinking pause at ${sampleRate} Hz and ${chunkSeconds}s chunks`, async t => {
        const { fixture: f, uploads, chats } = voiceFixture();
        t.after(() => f.close());
        assert.equal((await f.start('groq')).success, true);
        await audio(f, 1, true, sampleRate, chunkSeconds);
        await audio(f, 1.2, false, sampleRate, chunkSeconds);
        await settle();
        assert.equal(uploads.length, 0, 'a mid-question pause must not trigger inference');
        await audio(f, 1, true, sampleRate, chunkSeconds);
        await audio(f, 1.7, false, sampleRate, chunkSeconds);
        await settle();
        assert.equal(uploads.length, 1);
        assert.equal(uploads[0].body.get('response_format'), 'verbose_json');
        assert.equal(uploads[0].body.get('temperature'), '0');
        const wav = Buffer.from(await uploads[0].body.get('file').arrayBuffer());
        assert.equal(wav.readUInt32LE(24), sampleRate);
        assert.ok(wav.length >= 44 + sampleRate * 2 * 4.7, 'the upload includes the beginning, pause and final words');
        assert.equal(chats.length, 1);
        assert.match(chats[0].messages.at(-1).content, /What is six plus six/);
        assert.equal(f.api.getCurrentSessionData().history.length, 1);
    });
}

test('Groq waits for silence after speech longer than the former 35 second limit', async t => {
    const { fixture: f, uploads, chats } = voiceFixture();
    t.after(() => f.close());
    await f.start('groq');
    await audio(f, 36, true);
    await settle();
    assert.equal(uploads.length, 0);
    assert.equal(chats.length, 0);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 1);
    assert.equal(chats.length, 1);
});

test('resumed speech cancels an unfinished transcription and retries the complete audio', async t => {
    let release;
    const { fixture: f, uploads, chats } = voiceFixture({
        transcribe: (_init, count) => count === 1 ? new Promise(resolve => { release = resolve; })
            : Response.json({ text: 'Complete question with the final condition' }),
    });
    t.after(() => f.close());
    await f.start('groq');
    await audio(f, 1, true);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 1);
    await audio(f, 1, true);
    assert.equal(uploads[0].signal.aborted, true);
    release(Response.json({ text: 'Incomplete question' }));
    await settle();
    assert.equal(chats.length, 0);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 2);
    assert.ok(uploads[1].body.get('file').size > uploads[0].body.get('file').size);
    assert.equal(chats.length, 1);
    assert.match(chats[0].messages.at(-1).content, /final condition/);
    assert.equal(f.api.getCurrentSessionData().history.length, 1);
});

test('resumed speech cancels a generating reply without saving the incomplete question', async t => {
    let release;
    let firstSignal;
    const { fixture: f, uploads, chats } = voiceFixture({ chat: (init, count) => {
        if (count > 1) return answer('Complete answer');
        firstSignal = init.signal;
        return new Promise(resolve => { release = resolve; });
    } });
    t.after(() => f.close());
    await f.start('groq');
    await audio(f, 1, true);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(chats.length, 1);
    await audio(f, 1, true);
    release(answer('Answer to incomplete question'));
    await settle();
    assert.equal(f.api.getCurrentSessionData().history.length, 0);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(chats.length, 2);
    assert.equal(f.api.getCurrentSessionData().history.length, 1);
    assert.equal(f.api.getCurrentSessionData().history[0].ai_response, 'Complete answer');
    assert.equal(uploads[1].body.get('file').size, uploads[0].body.get('file').size, 'only the new speech should be uploaded');
    assert.equal(f.api.getCurrentSessionData().history[0].transcription, 'What is six plus six? What is six plus six?');
    // The voice request owns cancellation even when fetch itself ignores a signal.
    assert.equal(firstSignal.aborted, true);
});

test('noise, brief clicks and low-confidence non-speech never become Groq questions', async t => {
    const { fixture: f, uploads, chats } = voiceFixture({ transcribe: () => Response.json({
        text: 'Thank you for watching', segments: [{ text: 'Thank you for watching', avg_logprob: -1.8, no_speech_prob: 0.95 }],
    }) });
    t.after(() => f.close());
    await f.start('groq');
    await audio(f, 3, false);
    await audio(f, 0.12, true);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 0);
    await audio(f, 1, true);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 1);
    assert.equal(chats.length, 0);
    assert.equal(f.api.getCurrentSessionData().history.length, 0);
    assert.equal(groqTranscriptText({ text: 'Quiet speech', segments: [{ text: 'Quiet speech', no_speech_prob: 0.9, avg_logprob: -0.2 }] }), 'Quiet speech');
});

test('oversized speech is bounded and never answered as a truncated question', async t => {
    const { fixture: f, uploads } = voiceFixture();
    t.after(() => f.close());
    await f.start('groq');
    await audio(f, 121, true);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 0);
    assert.ok(f.events.some(([name, text]) => name === 'update-status' && /shorter question/.test(text)));
    await audio(f, 1, true);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 1);
});

test('closing or restarting capture invalidates pending Groq audio', async t => {
    let release;
    const { fixture: f, uploads, chats } = voiceFixture({ transcribe: () => new Promise(resolve => { release = resolve; }) });
    t.after(() => f.close());
    await f.start('groq');
    await audio(f, 1, true);
    await audio(f, 1.7, false);
    await settle();
    await f.close();
    assert.equal(uploads[0].signal.aborted, true);
    release(Response.json({ text: 'Ended session question' }));
    await settle();
    assert.equal(chats.length, 0);
    assert.equal(f.api.getCurrentSessionData().history.length, 0);
});

test('Groq voice preserves Retry-After across utterances and session restarts', async t => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const { fixture: f, uploads } = voiceFixture({ transcribe: async () => new Response('private-provider-body', { status: 429, headers: { 'retry-after': '120' } }) });
    t.after(() => f.close());
    await f.start('groq');
    await audio(f, 1, true); await audio(f, 1.7, false); await settle();
    assert.equal(uploads.length, 1);
    const failure = f.events.find(([channel, data]) => channel === 'provider-request-error' && data.operation === 'transcription')?.[1];
    assert.equal(failure?.retryAt, now + 120000);
    assert.equal(failure?.httpStatus, 429);
    assert.doesNotMatch(JSON.stringify(f.events), /private-provider-body/);
    await audio(f, 1, true); await audio(f, 1.7, false); await settle();
    assert.equal(uploads.length, 1, 'new utterances must wait for the provider cooldown');
    await f.close(); await f.start('groq');
    await audio(f, 1, true); await audio(f, 1.7, false); await settle();
    assert.equal(uploads.length, 1, 'restarting with the same key/model must not bypass Retry-After');
    now += 120001;
    await audio(f, 1, true); await audio(f, 1.7, false); await settle();
    assert.equal(uploads.length, 2, 'voice resumes after the cooldown expires');
});

test('Groq Mandarin transcription sends the documented ISO-639-1 language code', async t => {
    const { fixture: f, uploads } = voiceFixture({ preferences: { selectedLanguage: 'cmn-CN' } });
    t.after(() => f.close());
    await f.start('groq');
    await audio(f, 1, true); await audio(f, 1.7, false); await settle();
    assert.equal(uploads[0].body.get('language'), 'zh');
});

test('Groq retains independent transcription cooldowns across A to B to A model changes', async t => {
    const { fixture: f, uploads } = voiceFixture({ transcribe: async () => new Response('', { status: 429, headers: { 'retry-after': '120' } }) });
    t.after(() => f.close());
    for (const [model, expectedUploads] of [['whisper-large-v3-turbo', 1], ['whisper-large-v3', 2], ['whisper-large-v3-turbo', 2]]) {
        f.config.groqTranscriptionModel = model;
        await f.start('groq', { uiEpoch: 17 });
        await audio(f, 1, true); await audio(f, 1.7, false); await settle();
        assert.equal(uploads.length, expectedUploads, model);
        const paused = f.events.filter(([channel, data]) => channel === 'voice-state' && data.error?.retryAt).at(-1)?.[1];
        assert.equal(paused?.uiEpoch, 17);
        assert.equal(paused?.error.model, model);
        await f.close();
    }
});

test('Groq binds a cooldown to the model actually uploaded rather than startup configuration', async t => {
    const { fixture: f, uploads } = voiceFixture({ transcribe: async () => new Response('', { status: 429, headers: { 'retry-after': '120' } }) });
    t.after(() => f.close());
    f.config.groqTranscriptionModel = 'whisper-large-v3-turbo';
    await f.start('groq', { uiEpoch: 17 });
    f.config.groqTranscriptionModel = 'whisper-large-v3';
    await audio(f, 1, true); await audio(f, 1.7, false); await settle();
    assert.equal(uploads[0].body.get('model'), 'whisper-large-v3');
    await f.close();
    f.config.groqTranscriptionModel = 'whisper-large-v3-turbo';
    await f.start('groq', { uiEpoch: 18 });
    await audio(f, 1, true); await audio(f, 1.7, false); await settle();
    assert.equal(uploads.length, 2, 'the unused startup model must not inherit the uploaded model cooldown');
});

test('voice answers keep the cited source, active UI session and model quota together', async t => {
    const { fixture: f, chats } = voiceFixture({
        preferences: { cloudKnowledgeEnabled: true },
        knowledgeDocuments: [{ id: 'a'.repeat(24), title: 'Arithmetic', chunks: [{ id: 'chunk-1', text: 'Six plus six equals twelve.' }] }],
        chat: () => {
            const response = answer('Twelve [S1]');
            response.headers.set('x-ratelimit-remaining-requests', '9');
            return response;
        },
    });
    t.after(() => f.close());
    assert.equal((await f.start('groq', { uiEpoch: 51 })).success, true);
    await audio(f, 1, true);
    await audio(f, 2, false);
    await settle();
    assert.match(JSON.stringify(chats), /Six plus six equals twelve/);
    const answerEvent = f.events.find(([channel]) => channel === 'new-response');
    const saved = f.api.getCurrentSessionData().history[0];
    assert.equal(answerEvent[2].sources?.[0]?.title, 'Arithmetic');
    assert.equal(answerEvent[2].uiEpoch, 51);
    assert.equal(f.events.find(([name]) => name === 'groq-rate-limit')[2].uiEpoch, 51);
    assert.equal(saved.sources[0].version, answerEvent[2].sources[0].version);
    assert.equal(saved.sources[0].text, undefined);
});

test('FreeAI with guarded Groq speech sends audio only to Groq and the resulting text only to FreeAI', async t => {
    const calls = [];
    const f = geminiFixture({ audio: true, preferences: { freeaiSpeech: 'groq', usageGuard: true },
        fetch: async (url, init) => {
            calls.push({ url, init });
            return url.endsWith('/transcriptions') ? Response.json({ text: 'What is six plus six?' }) : answer();
        } });
    t.after(() => f.close());
    const result = await f.start('freeai');
    assert.equal(result.success, true, result.error);
    await audio(f, 1, true);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.ok(calls[0].init.body.get('file'));
    assert.equal(calls[1].url, 'https://www.freeai.com/api/v1/chat/completions');
    assert.match(calls[1].init.body, /six plus six/);
    assert.equal(JSON.parse(calls[1].init.body).max_tokens, 1024);
    assert.doesNotMatch(calls[1].init.body, /groq-test-key|audio\/wav/);
    assert.equal(f.api.getCurrentSessionData().history.length, 1);
});

test('FreeAI never reuploads an already submitted Groq clip when speech resumes mid-request', async t => {
    const uploads = [];
    const first = Promise.withResolvers();
    const f = geminiFixture({ audio: true, preferences: { freeaiSpeech: 'groq' }, fetch: async (url, init) => {
        if (!url.endsWith('/transcriptions')) return answer();
        uploads.push(init);
        return uploads.length === 1 ? first.promise : Response.json({ text: 'Second question' });
    } });
    t.after(() => f.close());
    await f.start('freeai');
    await audio(f, 2, true);
    await audio(f, 1.7, false);
    await settle();
    await audio(f, 0.5, true);
    first.resolve(Response.json({ text: 'Old question' }));
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 2);
    assert.ok(uploads[1].body.get('file').size < uploads[0].body.get('file').size);
    assert.equal(f.api.getCurrentSessionData().history.at(-1).transcription, 'Second question');
});

test('FreeAI discards speech collected during a task limit even if silence ends after cooldown', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    let calls = 0;
    const f = geminiFixture({ audio: true, preferences: { freeaiSpeech: 'groq' }, fetch: async () => {
        calls++;
        return Response.json({ error: { code: 'task_limit' } }, { status: 429 });
    } });
    t.after(() => f.close());
    await f.start('freeai');
    await f.call('send-text-message', 'Question');
    await audio(f, 1, true);
    t.mock.timers.tick(31000);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(calls, 1);
});

test('FreeAI review stops at Groq transcription and holds the question for approval', async t => {
    const { fixture: f, uploads, chats } = voiceFixture({ preferences: { freeaiSpeech: 'groq', freeaiReviewSpeech: true } });
    t.after(() => f.close());
    await f.start('freeai', { uiEpoch: 7 });
    await audio(f, 1, true);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 1);
    assert.equal(chats.length, 0);
    const [, review, meta] = f.events.find(([name]) => name === 'freeai-transcript-review');
    assert.equal(review.text, 'What is six plus six?');
    await audio(f, 1, true);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 1);
    assert.equal((await f.call('clear-speech-review', meta)).success, true);
    await audio(f, 1, true);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 2);
    assert.equal(chats.length, 0);
});

test('Instant voice submits after one second of silence and preserves shorter thinking pauses', async t => {
    const { fixture: f, uploads, chats } = voiceFixture({ preferences: { responseMode: 'instant' } });
    t.after(() => f.close());
    await f.start('groq');
    await audio(f, 1, true);
    await audio(f, 0.8, false);
    await settle();
    assert.equal(uploads.length, 0);
    await audio(f, 0.5, true);
    await audio(f, 1.02, false);
    await settle();
    assert.equal(uploads.length, 1);
    assert.equal(chats.length, 1);
});

test('a saved answer-only Groq model never receives an audio upload', async t => {
    const { fixture: f, uploads, chats } = voiceFixture({ config: { groqTranscriptionModel: 'openai/gpt-oss-120b' } });
    t.after(() => f.close());
    await f.start('groq');
    await audio(f, 1, true);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 0);
    assert.equal(chats.length, 0);
});

for (const provider of ['groq', 'freeai']) {
    test(provider + ' keeps a pending answer through a click and does not upload the clip twice', async t => {
        const pending = Promise.withResolvers();
        const { fixture: f, uploads, chats } = voiceFixture({
            preferences: { freeaiSpeech: 'groq' }, chat: () => pending.promise,
        });
        t.after(() => f.close());
        await f.start(provider);
        await audio(f, 1, true);
        await audio(f, 1.7, false);
        await settle();
        assert.equal(chats.length, 1);
        await audio(f, 0.02, true);
        await audio(f, 1.7, false);
        pending.resolve(answer('Original answer'));
        await settle();
        assert.equal(uploads.length, 1);
        assert.equal(chats.length, 1);
        assert.equal(f.api.getCurrentSessionData().history[0]?.ai_response, 'Original answer');
    });
}

test('Groq retains the start of new speech when the preceding answer finishes during onset', async t => {
    const pending = Promise.withResolvers();
    const { fixture: f, uploads } = voiceFixture({ chat: (_, n) => n === 1 ? pending.promise : answer('Second') });
    t.after(() => f.close());
    await f.start('groq');
    await audio(f, 1, true);
    await audio(f, 1.7, false);
    await settle();
    await audio(f, 0.16, true);
    pending.resolve(answer('First'));
    await settle();
    await audio(f, 0.16, true);
    await audio(f, 1.7, false);
    await settle();
    assert.equal(uploads.length, 2);
    assert.deepEqual(Array.from(f.api.getCurrentSessionData().history, turn => turn.ai_response), ['First', 'Second']);
});

test('Groq voice requires a valid stream finish before a card is confirmed', async t => {
    const { fixture: f } = voiceFixture({ chat: (_, n) => n === 1
        ? new Response('data: {"choices":[{"delta":{"content":"Partial"}}]}\n\ndata: {"choices":[{"finish_reason":"length"}]}\n\ndata: [DONE]\n\n')
        : answer('Complete') });
    t.after(() => f.close());
    await f.start('groq');
    for (let i = 0; i < 2; i++) {
        await audio(f, 1, true);
        await audio(f, 1.7, false);
        await settle();
    }
    const cards = f.events.filter(([name]) => ['new-response', 'update-response'].includes(name));
    assert.deepEqual(cards.map(([, text, meta]) => [text, meta.incomplete]), [
        ['Partial', true], ['Complete', true], ['Complete', false],
    ]);
    assert.notEqual(cards[0][2].requestId, cards[2][2].requestId);
    assert.equal(f.events.filter(([name]) => name === 'provider-request-error').length, 1);
    assert.equal(f.api.getCurrentSessionData().history.length, 1);
});

test('a second continuation retains untranscribed audio and the already transcribed prefix', async t => {
    const chat = Promise.withResolvers();
    const middle = Promise.withResolvers();
    const { fixture: f, uploads } = voiceFixture({
        chat: (_, n) => n === 1 ? chat.promise : answer('Final'),
        transcribe: (_, n) => n === 2 ? middle.promise : Response.json({ text: n === 1 ? 'Start' : 'middle and end' }),
    });
    t.after(() => f.close());
    await f.start('groq');
    for (let turn = 0; turn < 3; turn++) {
        await audio(f, 1, true);
        if (turn === 1) chat.resolve(answer('Stale'));
        if (turn === 2) middle.resolve(Response.json({ text: 'Stale' }));
        await audio(f, 1.7, false);
        await settle();
    }
    const sizes = uploads.map(upload => upload.body.get('file').size);
    assert.equal(sizes[2] - 44, (sizes[1] - 44) * 2);
    assert.equal(f.api.getCurrentSessionData().history[0]?.transcription, 'Start middle and end');
});
