const test = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: tick, setTimeout: sleep } = require('node:timers/promises');
const { rendererFixture, stream } = require('./helpers/renderer-fixture');

for (const audioMode of ['speaker_only', 'mic_only', 'both']) test(`capture ${audioMode} reports only acquired inputs and closes every track/context`, async t => {
    const f = rendererFixture({ audioMode }); t.after(() => f.api.stopCapture());
    assert.equal(await f.api.startCapture(), true);
    const state = f.api.getCaptureState();
    assert.equal(state.state, 'ready'); assert.equal(state.audioReady, true); assert.equal(state.screen, true);
    assert.equal(state.system, audioMode !== 'mic_only'); assert.equal(state.microphone, audioMode !== 'speaker_only');
    const expected = audioMode === 'speaker_only' ? f.media.getTracks() : [...f.media.getTracks(), ...f.microphone.getTracks()];
    f.api.stopCapture();
    for (const track of expected) assert.equal(track.readyState, 'ended');
    for (const context of f.contexts) assert.equal(context.state, 'closed');
    assert.equal(f.api.getCaptureState().audioReady, false);
});

test('duplicate capture starts share permission work, and cancelled permission results are stopped', async t => {
    let resolve;
    const late = stream('video', 'audio');
    const f = rendererFixture({ display: () => new Promise(done => { resolve = done; }) });
    t.after(() => f.api.stopCapture());
    const a = f.api.startCapture(); const b = f.api.startCapture();
    assert.equal(a, b); await tick();
    f.api.stopCapture(); assert.equal(await a, false);
    resolve(late); await tick();
    assert.equal(f.calls.filter(([name]) => name === 'display').length, 1);
    assert.ok(late.getTracks().every(track => track.readyState === 'ended'));
    assert.equal(f.api.getCaptureState().state, 'stopped');
});

test('denied microphone-only capture retains the screen and never reports audio ready', async t => {
    const f = rendererFixture({ audioMode: 'mic_only', mic: async () => { throw new Error('Denied'); } });
    t.after(() => f.api.stopCapture());
    assert.equal(await f.api.startCapture(), true);
    assert.equal(f.api.getCaptureState().audioReady, false);
    assert.match(f.api.getCaptureState().warning, /Microphone unavailable; screen analysis remains available/);
    assert.equal((await f.api.captureManualScreenshot()).success, true);
});

test('audio-off screen capture neither requests nor forwards audio', async t => {
    const f = rendererFixture({ audioMode: 'off', media: stream('video') });
    t.after(() => f.api.stopCapture());
    assert.equal(await f.api.startCapture(), true);
    assert.equal(f.api.getCaptureState().audioReady, false);
    assert.equal(f.api.getCaptureState().screen, true);
    assert.equal(f.calls.find(([name]) => name === 'display')[1].audio, false);
    assert.equal(f.calls.some(([name]) => name === 'microphone'), false);
    assert.equal((await f.api.captureManualScreenshot()).success, true);
});

test('missing system audio preserves working screen analysis with an explicit warning', async t => {
    const f = rendererFixture({ audioMode: 'speaker_only', media: stream('video') });
    t.after(() => f.api.stopCapture());
    assert.equal(await f.api.startCapture(), true);
    assert.equal(f.api.getCaptureState().audioReady, false);
    assert.match(f.api.getCaptureState().warning, /System audio loopback is unavailable/);
    assert.equal((await f.api.captureManualScreenshot()).success, true);
});

test('failed microphone processing releases the granted microphone while preserving speaker and screen', async t => {
    let modules = 0;
    const f = rendererFixture({ audioMode: 'both', addModule: async () => { if (++modules === 2) throw new Error('Processor failed'); } });
    t.after(() => f.api.stopCapture());
    assert.equal(await f.api.startCapture(), true);
    assert.equal(f.api.getCaptureState().microphone, false);
    assert.equal(f.api.getCaptureState().system, true);
    assert.ok(f.microphone.getTracks().every(track => track.readyState === 'ended'));
    assert.equal((await f.api.captureManualScreenshot()).success, true);
});

test('large region dimensions never round beyond the eight-million-pixel image boundary', async t => {
    const f = rendererFixture({ audioMode: 'off', media: stream('video'), videoWidth: 3000, videoHeight: 4800 });
    t.after(() => f.api.stopCapture()); await f.api.startCapture();
    assert.equal((await f.api.captureManualScreenshot(null, { region: { x: 0, y: 0, width: 1, height: 1 } })).success, true);
    const [, width, height] = f.calls.find(([name]) => name === 'canvas-encoded');
    assert.ok(width * height <= 8000000, `${width} x ${height} must fit native validation`);
    assert.ok(width <= 2560 && height <= 4096);
});

test('mixed-mode microphone denial is explicit speaker-only degradation, not fake mixed audio', async t => {
    const f = rendererFixture({ audioMode: 'both', mic: async () => { throw new Error('Denied'); } });
    t.after(() => f.api.stopCapture());
    assert.equal(await f.api.startCapture(), true);
    assert.equal(f.api.getCaptureState().microphone, false);
    assert.equal(f.api.getCaptureState().system, true);
    assert.match(f.api.getCaptureState().warning, /speaker audio only/);
});

test('ended screen capture automatically reacquires the selected source', async t => {
    const first = stream('video', 'audio');
    const second = stream('video', 'audio');
    let acquisitions = 0;
    const f = rendererFixture({ display: async () => acquisitions++ === 0 ? first : second });
    t.after(() => f.api.stopCapture());
    assert.equal(await f.api.startCapture(), true);
    first.getVideoTracks()[0].end();
    await sleep(350);
    assert.equal(f.api.getCaptureState().state, 'ready');
    assert.equal(second.getVideoTracks()[0].readyState, 'live');
    assert.ok(first.getAudioTracks().every(track => track.readyState === 'ended'));
    assert.ok(f.calls.some(([name]) => name === 'audio-stream-end'));
    assert.equal((await f.api.captureManualScreenshot()).success, true);
});

test('ended audio capture automatically reacquires audio instead of leaving a dead interview', async t => {
    const first = stream('video', 'audio');
    const second = stream('video', 'audio');
    let acquisitions = 0;
    const f = rendererFixture({ display: async () => acquisitions++ === 0 ? first : second });
    t.after(() => f.api.stopCapture());
    assert.equal(await f.api.startCapture(), true);
    first.getAudioTracks()[0].end();
    await sleep(350);
    assert.equal(f.api.getCaptureState().state, 'ready');
    assert.equal(f.api.getCaptureState().audioReady, true);
    assert.equal(second.getAudioTracks()[0].readyState, 'live');
});

test('Analyze waits for a complete response, rejects invalid regions, and propagates cancellation', async t => {
    let resolve;
    const f = rendererFixture({ image: () => new Promise(done => { resolve = done; }) });
    t.after(() => f.api.stopCapture()); await f.api.startCapture();
    await assert.rejects(f.api.captureManualScreenshot(null, { region: { x: -1, y: 0, width: 1, height: 1 } }), /Invalid screen region/);
    const controller = new AbortController();
    const request = { requestId: 'screen-owner', uiEpoch: 2 };
    const pending = f.api.captureManualScreenshot(null, { request, signal: controller.signal, region: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 } });
    for (let attempt = 0; attempt < 20 && typeof resolve !== 'function'; attempt++) await sleep(5);
    assert.equal(typeof resolve, 'function');
    controller.abort(); await assert.rejects(pending, /cancelled/);
    assert.deepEqual(f.calls.filter(([name]) => name === 'cancel-screen-analysis'), [['cancel-screen-analysis', request]]);
    resolve({ success: true, text: 'late answer' }); await tick();
});

test('Analyze accepts a decoded frame from an unchanged live window without a new video callback', async t => {
    const f = rendererFixture({ staticVideo: true });
    t.after(() => f.api.stopCapture());
    await f.api.startCapture();
    assert.equal((await f.api.captureManualScreenshot()).success, true);
    assert.equal((await f.api.captureManualScreenshot()).success, true);
    assert.equal(f.api.getScreenDiagnostic().stage, 'request');
    assert.equal(f.api.getScreenDiagnostic().outcome, 'success');
    f.media.getVideoTracks()[0].muted = true;
    await assert.rejects(f.api.captureManualScreenshot(), /selected screen or window is unavailable/);
    assert.equal(f.api.getScreenDiagnostic().stage, 'frame');
    assert.equal(f.calls.filter(([name]) => name === 'send-image-content').length, 2);
});

test('replacing capture cancels only the in-flight screenshot from the previous source', async t => {
    let resolve;
    const f = rendererFixture({ image: () => new Promise(done => { resolve = done; }) });
    t.after(() => f.api.stopCapture());
    await f.api.startCapture();
    const request = { requestId: 'previous-source', uiEpoch: 5 };
    const pending = f.api.captureManualScreenshot(null, { request, signal: new AbortController().signal });
    for (let attempt = 0; attempt < 20 && typeof resolve !== 'function'; attempt++) await sleep(5);
    assert.equal(typeof resolve, 'function');
    f.api.stopCapture();
    await assert.rejects(pending, /cancelled/);
    assert.deepEqual(f.calls.filter(([name]) => name === 'cancel-screen-analysis'), [['cancel-screen-analysis', request]]);
    resolve({ success: true, text: 'late answer' });
});


test('Analyze retries one blank frame and rejects repeated blank capture', async t => {
    let probes = 0;
    const recovered = rendererFixture({ blankFrame: () => ++probes === 1 });
    t.after(() => recovered.api.stopCapture());
    await recovered.api.startCapture();
    assert.equal((await recovered.api.captureManualScreenshot()).success, true);
    assert.ok(probes >= 2);

    const blank = rendererFixture({ blankFrame: true });
    t.after(() => blank.api.stopCapture());
    await blank.api.startCapture();
    await assert.rejects(blank.api.captureManualScreenshot(), /blank frames/i);
});

test('Analyze preserves more detail for full displays and selected regions', async t => {
    const f = rendererFixture({ videoWidth: 3840, videoHeight: 2160 });
    t.after(() => f.api.stopCapture());
    await f.api.startCapture();
    await f.api.captureManualScreenshot('medium');
    const full = f.calls.filter(([name]) => name === 'canvas-encoded').at(-1);
    assert.deepEqual(full.slice(1), [2048, 1152]);
    await f.api.captureManualScreenshot('high', { region: { x: 0, y: 0, width: 0.8, height: 0.8 } });
    const region = f.calls.filter(([name]) => name === 'canvas-encoded').at(-1);
    assert.deepEqual(region.slice(1), [2560, 1440]);
});

test('capture uses AudioWorklet rather than deprecated ScriptProcessorNode', async t => {
    const f = rendererFixture({ audioMode: 'both' });
    t.after(() => f.api.stopCapture());
    assert.equal(await f.api.startCapture(), true);
    assert.ok(f.calls.filter(([name]) => name === 'audio-worklet').length >= 2);
    assert.ok(f.contexts.every(context => context.sampleRate === 16000), 'Gemini capture runs natively at 16 kHz');
    const source = require('node:fs').readFileSync('src/utils/renderer.js', 'utf8');
    assert.equal(source.includes('createScriptProcessor'), false);
    assert.match(source, /MAX_AUDIO_DISPATCH_CHUNKS = 6/);

    const groq = rendererFixture({ audioMode: 'speaker_only', prefs: { providerMode: 'groq' } });
    t.after(() => groq.api.stopCapture());
    assert.equal(await groq.api.startCapture(), true);
    assert.equal(groq.contexts[0].sampleRate, 24000, 'non-Gemini providers retain their existing capture rate');
});


test('renderer audio delivery is bounded when IPC falls behind', async t => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const f = rendererFixture({
        invoke: channel => channel === 'send-audio-content' ? gate : undefined,
    });
    t.after(() => f.api.stopCapture());
    assert.equal(await f.api.startCapture(), true);
    const node = f.workletNodes[0];
    assert.ok(node?.port?.onmessage);
    for (let i = 0; i < 20; i++) {
        node.port.onmessage({ data: { pcm: new ArrayBuffer(3200) } });
    }
    await tick();
    assert.equal(f.calls.filter(([name]) => name === 'send-audio-content').length, 1, 'only one IPC send is in flight');
    release({ success: true });
    await sleep(30);
    assert.ok(f.calls.filter(([name]) => name === 'send-audio-content').length <= 7,
        'one in-flight chunk plus six queued chunks is the hard upper bound');
});

test('repeated capture cycles do not retain tracks or audio contexts', async () => {
    const streams = [];
    const f = rendererFixture({ display: async () => { const value = stream('video', 'audio'); streams.push(value); return value; } });
    for (let i = 0; i < 8; i++) { assert.equal(await f.api.startCapture(), true); f.api.stopCapture(); }
    assert.equal(streams.length, 8);
    assert.ok(streams.every(value => value.getTracks().every(track => track.stops === 1)));
    assert.ok(f.contexts.every(context => context.state === 'closed'));
});

test('screen help never requests either audio channel, including during automatic recovery', async t => {
    const displays = [];
    const f = rendererFixture({ audioMode: 'both', display: async () => {
        const next = stream('video');
        displays.push(next);
        return next;
    } });
    t.after(() => f.api.stopCapture());
    assert.ok(await f.api.startCapture(5, 'medium', { screenOnly: true }));
    displays[0].getVideoTracks()[0].end();
    await sleep(350);
    assert.equal(displays.length, 2);
    assert.equal(f.api.getCaptureState().audioMode, 'off');
    assert.equal(f.api.getCaptureState().audioReady, false);
    assert.equal(f.calls.some(([name, arg]) => name === 'microphone' || (name === 'display' && arg.audio)), false);
});

test('a temporarily missing speaker track after disconnect does not end the recovery attempts early', async t => {
    const displays = [stream('video', 'audio'), stream('video'), stream('video', 'audio')];
    let attempts = 0;
    const f = rendererFixture({ audioMode: 'speaker_only', display: async () => displays[attempts++] });
    t.after(() => f.api.stopCapture());
    assert.equal(await f.api.startCapture(), true);
    displays[0].getAudioTracks()[0].end();
    for (let attempt = 0; attempt < 35 && !f.api.getCaptureState().audioReady; attempt++) await sleep(50);
    assert.equal(attempts, 3);
    assert.equal(f.api.getCaptureState().system, true);
    assert.equal(displays[1].getVideoTracks()[0].readyState, 'ended');
});

function previewFixture(t, selection = {}) {
    const f = rendererFixture({ audioMode: 'off', invoke(channel) {
        if (channel === 'context-capture:select-region') return {
            success: true, region: { x: 0.2, y: 0.3, width: 0.5, height: 0.5 },
            ticket: { id: 'one-use', provider: 'byok', expiresAt: Date.now() + 120000 }, ...selection,
        };
    } });
    t.after(() => f.api.stopCapture());
    return f;
}

test('preview freezes a region locally, then sends that frame and typed question exactly once', async t => {
    const f = previewFixture(t);
    await f.api.startCapture();
    const preview = await f.api.previewRegion('byok');
    assert.deepEqual([preview.canvas.width, preview.canvas.height], [960, 540]);
    assert.equal(f.calls.some(([name]) => ['canvas-encoded', 'send-image-content'].includes(name)), false);
    await assert.rejects(f.api.captureManualScreenshot(), /preview/);
    const options = { preview, question: ' Why is this join duplicating rows? ', request: { requestId: 'single', uiEpoch: 1 } };
    const sending = f.api.captureManualScreenshot(null, options);
    await assert.rejects(f.api.captureManualScreenshot(null, options), /expired/);
    assert.equal((await sending).success, true);
    assert.equal(preview.canvas.width, 0);
    const sent = f.calls.filter(([name]) => name === 'send-image-content');
    assert.equal(sent.length, 1);
    assert.equal(sent[0][1].prompt, options.question.trim());
    assert.equal(sent[0][1].previewId, 'one-use');
    assert.deepEqual(f.calls.find(([name]) => name === 'canvas-encoded').slice(1), [960, 540]);
});

test('discard, timeout and source replacement clear the crop without sending an image', async t => {
    const f = previewFixture(t);
    await f.api.startCapture();
    for (const action of ['discard', 'stop']) {
        const preview = await f.api.previewRegion('byok');
        if (action === 'discard') preview.discard();
        else f.api.stopCapture();
        assert.equal(preview.canvas.width, 0);
        await assert.rejects(f.api.captureManualScreenshot(null, { preview, question: 'Why?' }), /expired/);
    }
    assert.equal(f.calls.some(([name]) => name === 'send-image-content'), false);
    const expired = previewFixture(t, { ticket: { id: 'old', provider: 'byok', expiresAt: Date.now() - 1 } });
    await expired.api.startCapture();
    const preview = await expired.api.previewRegion('byok');
    await sleep(5);
    assert.equal(preview.canvas.width, 0);
    assert.equal(expired.calls.some(([name]) => name === 'send-image-content'), false);
});

test('missing region or ticket can never fall through to a full screen', async t => {
    for (const selection of [{ region: null }, { ticket: null }]) {
        const f = previewFixture(t, selection);
        await f.api.startCapture();
        await assert.rejects(f.api.previewRegion('byok'), /region/);
        assert.equal(f.calls.some(([name]) => name === 'send-image-content'), false);
    }
});

test('input diagnostics separate quiet PCM, missing frames and a working microphone without storing samples', async t => {
    const f = rendererFixture({ audioMode: 'both' });
    t.after(() => f.api.stopCapture());
    await f.api.startCapture();
    const frame = peak => ({ data: { pcm: new ArrayBuffer(48), sequence: 1, peak } });
    f.workletNodes[0].port.onmessage(frame(0));
    f.workletNodes[1].port.onmessage(frame(0.5));
    assert.deepEqual({ ...f.api.inputDiagnostics() }, { microphone: 'Signal', speakers: 'Quiet' });
    assert.equal(f.api.inputDiagnostics(Date.now() + 7000).speakers, 'No frames');
    f.api.stopCapture();
    assert.deepEqual({ ...f.api.inputDiagnostics() }, { microphone: 'Off', speakers: 'Off' });
});

test('a partial stall clears when frames resume without restarting the healthy capture', async t => {
    const f = rendererFixture({ audioMode: 'both' });
    t.after(() => f.api.stopCapture());
    await f.api.startCapture();
    const frame = { data: { pcm: new ArrayBuffer(48), sequence: 1, peak: 0 } };
    const now = Date.now();
    let clock = now;
    f.scope.Date = class extends Date { static now() { return clock; } };
    f.workletNodes[0].port.onmessage(frame);
    clock += 6001;
    f.workletNodes[1].port.onmessage(frame);
    f.scope.checkAudioChannels(1, now + 6001);
    assert.match(f.api.getCaptureState().stallWarning, /speakers/);
    assert.equal(f.api.getCaptureState().audioReady, true);
    f.workletNodes[0].port.onmessage(frame);
    f.scope.checkAudioChannels(1, now + 6001);
    assert.equal(f.api.getCaptureState().stallWarning, '');
    assert.equal(f.calls.filter(([name]) => name === 'display').length, 1);
});

test('local input test separates quiet speaker and active microphone with no audio IPC or session', async () => {
    const f = rendererFixture({ audioMode: 'both' });
    const work = f.api.checkInputs('both', new AbortController().signal, 25);
    await tick();
    assert.equal(f.workletNodes.length, 2);
    assert.ok(f.workletNodes.every(node => node.options.processorOptions.levelOnly));
    assert.equal(f.media.getVideoTracks()[0].readyState, 'ended');
    f.workletNodes[0].port.onmessage({ data: { peak: 0, sequence: 1 } });
    f.workletNodes[1].port.onmessage({ data: { peak: 0.2, sequence: 1 } });
    assert.equal(await work, 'Speakers · Quiet / Microphone · Signal detected');
    assert.ok([...f.media.getTracks(), ...f.microphone.getTracks()].every(track => track.readyState === 'ended'));
    assert.ok(f.contexts.every(value => value.state === 'closed'));
    assert.equal(f.api.getCaptureState().state, 'stopped');
    assert.equal(f.calls.some(([name]) => name.startsWith('send-') || name.startsWith('initialize-')), false);
});

test('leaving the input test closes a late permission grant and never opens a screen for microphone only', async () => {
    let resolve;
    const f = rendererFixture({ mic: () => new Promise(done => { resolve = done; }) });
    const signal = new AbortController();
    const work = f.api.checkInputs('mic_only', signal.signal);
    signal.abort();
    assert.equal(await work, '');
    resolve(f.microphone); await tick();
    assert.equal(f.microphone.getAudioTracks()[0].readyState, 'ended');
    assert.equal(f.calls.some(([name]) => name === 'display'), false);
    assert.equal(f.workletNodes.length, 0);
});

test('a fully stalled input gets one automatic repair and a fresh frame clears the second warning', async t => {
    const f = rendererFixture({ display: async () => stream('video', 'audio') });
    t.after(() => f.api.stopCapture());
    await f.api.startCapture();
    f.scope.checkAudioChannels(1, Date.now() + 7000);
    assert.equal(f.api.getCaptureState().state, 'recovering');
    for (let n = 0; n < 40 && f.api.getCaptureState().state !== 'ready'; n++) await sleep(25);
    assert.equal(f.api.getCaptureState().state, 'ready');
    f.scope.checkAudioChannels(1, Date.now() + 7000);
    assert.equal(f.api.getCaptureState().audioReady, true, 'ignores the old capture generation');
    f.scope.checkAudioChannels(3, Date.now() + 7000);
    assert.equal(f.api.getCaptureState().audioReady, false);
    assert.match(f.api.getCaptureState().stallWarning, /No frames/);
    assert.equal(f.calls.filter(([name]) => name === 'audio-stream-end').length, 2);
    f.scope.checkAudioChannels(3, Date.now() + 9000);
    assert.equal(f.calls.filter(([name]) => name === 'audio-stream-end').length, 2, 'each stall closes one stream only');
    f.workletNodes.at(-1).port.onmessage({ data: { pcm: new ArrayBuffer(48), peak: 0, sequence: 1 } });
    f.scope.checkAudioChannels(3);
    assert.equal(f.api.getCaptureState().audioReady, true);
    assert.equal(f.api.getCaptureState().stallWarning, '');
    assert.equal(f.calls.filter(([name]) => name === 'display').length, 2);
});

test('failed screen requests expose a bounded local error category without provider text', async t => {
    const f = rendererFixture({ image: async () => ({ success: false, failure: {
        category: 'local-runner', httpStatus: 503, message: 'sensitive response text',
    } }) });
    t.after(() => f.api.stopCapture());
    await f.api.startCapture();
    await f.api.captureManualScreenshot();
    const diagnostic = f.api.getScreenDiagnostic();
    assert.equal(diagnostic.outcome, 'failed');
    assert.equal(diagnostic.category, 'local-runner');
    assert.equal(diagnostic.httpStatus, 503);
    assert.doesNotMatch(JSON.stringify(diagnostic), /sensitive/);
});

test('FreeAI text review encodes the crop once for local recognition and sends no JPEG on confirmation', async t => {
    const f = rendererFixture({ audioMode: 'off', invoke(channel) {
        if (channel === 'context-capture:select-region') return { success: true,
            region: { x: 0, y: 0, width: 0.5, height: 0.5 },
            ticket: { id: 'fresh', provider: 'freeai', expiresAt: Date.now() + 120000 } };
        if (channel === 'read-preview-text') return { success: true, text: '42 private' };
    } });
    t.after(() => f.api.stopCapture());
    await f.api.startCapture();
    const preview = await f.api.previewRegion('freeai');
    assert.equal(await preview.readText(), '42 private');
    assert.ok(!f.calls.some(([channel]) => channel === 'send-image-content'));
    await f.api.captureManualScreenshot(null, { preview, question: 'Total?', reviewedText: '42' });
    const submitted = f.calls.find(([channel]) => channel === 'send-image-content')[1];
    assert.equal(submitted.previewId, 'fresh');
    assert.equal(submitted.reviewedText, '42');
    assert.ok(!Object.hasOwn(submitted, 'data'));
    assert.equal(f.calls.filter(([channel]) => channel === 'canvas-encoded').length, 1);
    assert.equal(preview.canvas.width, 0);
});

test('repeated direct captures release every bitmap before awaiting a provider, including blank retries and encoding failures', async t => {
    const canvases = [];
    let samples = 0, failEncode = false, sent = 0;
    const f = rendererFixture({
        prefs: { providerMode: 'freeai' }, audioMode: 'off', videoWidth: 3840, videoHeight: 2160,
        blankFrame: () => samples++ === 0,
        onCanvas(canvas) {
            canvases.push(canvas);
            if (failEncode) canvas.toBlob = callback => callback(null);
        },
        image() {
            assert.ok(canvases.every(canvas => !canvas.width && !canvas.height));
            return { success: ++sent !== 10 };
        },
    });
    t.after(() => f.api.stopCapture());
    await f.api.startCapture();
    for (let i = 1; i <= 12; i++) {
        assert.equal((await f.api.captureManualScreenshot()).success, i !== 10);
    }
    assert.equal(sent, 12);
    assert.equal(samples, 13);
    failEncode = true;
    await assert.rejects(f.api.captureManualScreenshot(), /encode/);
    assert.ok(canvases.every(canvas => !canvas.width && !canvas.height));
    assert.equal(sent, 12);
});
