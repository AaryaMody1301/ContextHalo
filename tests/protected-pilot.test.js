const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { componentClass } = require('./helpers/component-fixture');
const { getSystemPrompt } = require('../src/utils/prompts');
const { nearColor } = require('../src/utils/captureExclusionAcceptance');
const { gradeFixture, CASES, providersFromConfig, localBase, runProviderBenchmark } = require('../src/utils/providerBenchmark');

test('screen help is a per-session override and needs no local speech model', async () => {
    const calls = [];
    const { Target } = componentClass('src/components/views/MainView.js', 'MainView');
    const view = Object.assign(Object.create(Target.prototype), {
        _mode: 'local', _audioMode: 'both', selectedProfile: 'meeting', _localLlmModel: 'model', _whisperModel: '',
        selectedLanguage: 'de-DE', _persistConfiguration: () => assert.fail('must not save session overrides'),
        onStart: options => { calls.push(options); return true; },
    });
    assert.equal(await view._startScreenHelp(), true);
    assert.equal(calls[0].screenOnly, true);
    assert.equal(view._audioMode, 'both');
    assert.equal(view.selectedProfile, 'meeting');
    assert.equal(view._hasConfiguredProvider(), false);
    view.sessionActive = true;
    assert.equal(await view._startScreenHelp(), false);
    assert.equal(calls.length, 1);
});
test('pending cloud consent or failed settings prevent both start actions', async () => {
    const state = { cloudConsentSaving: true };
    const { Target } = componentClass('src/components/views/MainView.js', 'MainView', { getContextState: () => state });
    const view = Object.assign(Object.create(Target.prototype), { _mode: 'local', onStart: () => assert.fail('must not connect') });
    assert.equal(await view._startScreenHelp(), false);
    assert.equal(await view._handleStart(), false);
    state.cloudConsentSaving = false;
    view._saveError = 'Unable to save';
    await view._startScreenHelp();
    assert.equal(view._setupOpen, true);
    assert.equal(view._startPending, false);
});
test('general assistant prompt avoids persona examples and asks for missing evidence', () => {
    const prompt = getSystemPrompt('assistant', '', false);
    assert.match(prompt, /Do not invent personal experience/);
    assert.match(prompt, /exact code/);
    assert.doesNotMatch(prompt, /I've been working with React|75%|exact words to say/);
});
test('capture exclusion needs a visible positive control and rejects black substitution', () => {
    assert.equal(nearColor([1, 254, 2], [0, 255, 0]), true);
    assert.equal(nearColor([0, 0, 0], [0, 255, 0]), false);
    assert.equal(nearColor([255, 0, 255], [0, 255, 0]), false);
    assert.match(fs.readFileSync('src/utils/window.js', 'utf8'), /contentProtection: !process.argv.includes\('--ci-smoke-test'\) \|\| process.argv.includes\('--capture-exclusion-test'\)/);
    assert.match(fs.readFileSync('src/utils/contextCaptureMain.js', 'utf8'), /selector.setContentProtection\(true\)/);
});
test('benchmark cannot claim quality success without credentials or a screenshot', async () => {
    const report = await runProviderBenchmark({ providers: providersFromConfig({}, {}, {}) });
    assert.equal(report.results.length, 4);
    assert.ok(report.results.every(row => row.status === 'blocked'));
    assert.match(report.releaseDecision, /blocked/);
});
test('benchmark records fixture failures separately from request completion and never stores credentials', async () => {
    const report = await runProviderBenchmark({ providers: [{ id: 'groq', key: 'sensitive-fixture-key', text: 'chosen' }], cases: CASES.slice(0, 2),
        interval: async () => {}, request: async (_provider, _model, item, _image, _signal, onText) => {
            onText('42'); return item.id === 'arithmetic' ? '42' : 'Here is the JSON: {"total":17,"ready":true}';
        } });
    assert.equal(report.results[0].fixturePassed, true);
    assert.equal(report.results[1].fixturePassed, false);
    assert.ok(report.results.every(row => row.status === 'completed' && row.firstTextMs !== null));
    assert.equal(JSON.stringify(report).includes('sensitive-fixture-key'), false);
});
test('the invoice benchmark requires the correct amount as the entire numeric answer', () => {
    const invoice = CASES.find(item => item.id === 'screen-total');
    for (const answer of ['42', '42.0', ' 42.00\n', '\t42.000 ']) {
        assert.equal(gradeFixture(invoice, answer), true, answer);
    }
    for (const answer of ['The invoice total is 42 dollars.', '-42', '42.01', '1.42', '42 or 43', '42\n42', '$42', '142', '']) {
        assert.equal(gradeFixture(invoice, answer), false, answer);
    }
});

test('benchmark bounds a stalled transport and stops on quota without model rotation', async () => {
    const timeout = await runProviderBenchmark({ providers: [{ id: 'groq', key: 'fixture', text: 'chosen' }], cases: CASES.slice(0, 1), timeoutMs: 10, request: () => new Promise(() => {}) });
    assert.equal(timeout.results[0].code, 'TIMEOUT');
    let calls = 0;
    const report = await runProviderBenchmark({ providers: [{ id: 'groq', key: 'fixture', text: 'chosen' }], request: async () => { calls++; throw { status: 429, message: 'secret should not be logged' }; } });
    assert.equal(calls, 1); assert.equal(report.results[0].httpStatus, 429);
    assert.equal(JSON.stringify(report).includes('secret should'), false);
});
test('local benchmark cannot send credentials to a remote or embedded-auth endpoint', () => {
    assert.equal(localBase('http://127.0.0.1:8080/v1/'), 'http://127.0.0.1:8080/v1');
    for (const value of ['https://example.com/v1', 'http://example.com/v1', 'http://user:secret@localhost/v1']) assert.throws(() => localBase(value));
    assert.equal(gradeFixture(CASES[1], '{"total":17,"ready":true}'), true);
    assert.equal(gradeFixture(CASES[1], '{"total":18,"ready":true}'), false);
});

test('physical sharing matrix binds the exact executable and starts blocked for every target', () => {
    const { createSharingMatrix } = require('../scripts/pilot-sharing-matrix');
    const report = createSharingMatrix('a'.repeat(64));
    assert.equal(report.releaseDecision, 'blocked');
    assert.equal(report.cases.length, 16);
    assert.ok(report.cases.every(row => row.scenarios.every(item => item.status === 'blocked')));
    assert.throws(() => createSharingMatrix('unknown'));
});

test('exact-code grading rejects added prose, fences and case changes', () => {
    const fixture = CASES.find(item => item.id === 'exact-code');
    assert.equal(gradeFixture(fixture, 'const total = 6 * 7;'), true);
    assert.equal(gradeFixture(fixture, '  const total = 6 * 7;\n'), true);
    for (const answer of ['Here is the code: const total = 6 * 7;', '```js\nconst total = 6 * 7;\n```', 'const TOTAL = 6 * 7;']) {
        assert.equal(gradeFixture(fixture, answer), false);
    }
});

test('protected screenshot startup bounds stalled load, paint and capture and destroys the window', async () => {
    const { createSyntheticScreenshot } = require('../src/utils/providerBenchmarkFixture');
    for (const stalled of ['load', 'paint', 'capture']) {
        let destroyed = false;
        const wait = stage => stage === stalled ? new Promise(() => {}) : Promise.resolve();
        class FixtureWindow {
            constructor() { this.webContents = { executeJavaScript: () => wait('paint'), capturePage: () => wait('capture') }; }
            setContentProtection(value) { assert.equal(value, true); }
            loadURL() { return wait('load'); }
            destroy() { destroyed = true; }
        }
        await assert.rejects(createSyntheticScreenshot({ BrowserWindow: FixtureWindow, timeoutMs: 10 }), /timed out/);
        assert.equal(destroyed, true, stalled);
    }
});

test('benchmark screenshot stays hidden and protected through internal capture', async () => {
    const { createSyntheticScreenshot } = require('../src/utils/providerBenchmarkFixture');
    const pixels = Buffer.alloc(4000, 255); pixels.fill(0, 0, 800);
    let destroyed = false;
    class FixtureWindow {
        constructor(options) {
            assert.equal(options.show, false); assert.equal(options.skipTaskbar, true);
            assert.equal(options.webPreferences.sandbox, true);
            this.webContents = { executeJavaScript: async () => {}, capturePage: async (_rect, opts) => {
                assert.equal(opts.stayHidden, true);
                return { toBitmap: () => pixels, toJPEG: () => Buffer.from('public fixture') };
            } };
        }
        setContentProtection(value) { assert.equal(value, true); }
        async loadURL() {}
        destroy() { destroyed = true; }
    }
    assert.equal(await createSyntheticScreenshot({ BrowserWindow: FixtureWindow }), Buffer.from('public fixture').toString('base64'));
    assert.equal(destroyed, true);
});

test('screen-only requests cannot open voice, accept audio or start local speech recognition', async () => {
    const { geminiFixture } = require('./helpers/gemini-fixture');
    for (const provider of ['byok', 'local', 'groq']) {
        let localOptions;
        const f = geminiFixture({ audio: true, preferences: { audioMode: 'both' }, local: {
            initializeLocalSession: async (...args) => { localOptions = args.at(-1); return true; },
        } });
        try {
            assert.equal((await f.start(provider, { screenOnly: 'false' })).success, false);
            const result = await f.start(provider, { screenOnly: true });
            assert.equal(result.success, true, result.error);
            assert.equal(f.connections.length, 0);
            if (provider === 'local') assert.equal(localOptions.audioEnabled, false);
            for (const channel of ['send-audio-content', 'send-mic-audio-content']) {
                const res = await f.call(channel, { data: Buffer.alloc(4).toString('base64'), mimeType: 'audio/pcm;rate=24000' });
                assert.equal(res.ignored, true);
            }
            assert.equal(f.preferences.audioMode, 'both');
        } finally { await f.close(); }
    }
});

test('Home points to the audio setting when an older installation has audio off', () => {
    const { Target } = componentClass('src/components/views/MainView.js', 'MainView');
    const view = Object.assign(Object.create(Target.prototype), { _mode: 'groq', _audioMode: 'off', _hasConfiguredProvider: () => true });
    assert.match(view._readinessSummary(), /Meeting audio is off.*Speaker Only/);
    view._mode = 'mistral';
    assert.doesNotMatch(view._readinessSummary(), /Speaker Only/);
});
