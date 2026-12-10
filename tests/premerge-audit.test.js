const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { classifyGeminiFailure } = require('../src/utils/geminiFailure');
const { isRecoverableLiveFailure } = require('../src/utils/geminiLiveSupervisor');
const { runProviderBenchmark, CASES } = require('../src/utils/providerBenchmark');
const { generateLiveAnswer } = require('../src/utils/geminiLiveRequest');
const { selectArtifact } = require('../scripts/verify-windows-release');
const { componentClass } = require('./helpers/component-fixture');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('release attestation fails closed when protected capture fails or is missing', () => {
    const raw = fs.readFileSync('.github/workflows/build-windows.yml', 'utf8');
    for (const lineEnding of ['\n', '\r\n']) {
        const workflow = raw.replace(/\r?\n/g, lineEnding).replace(/\r\n/g, '\n');
        const job = workflow.split('\n  attest-release:\n')[1].split(/\n  [\w-]+:\n/)[0];
        const expression = job.match(/^    if: >-\n((?:      .+\n)+)/m)[1].trim().replace(/needs\.([\w-]+)/g, "needs['$1']");
        for (const capture of ['failure', 'cancelled', 'skipped', 'success']) {
            const actual = vm.runInNewContext(expression, {
                github: { event_name: 'push', repository: 'AaryaMody1301/ContextHalo', ref: 'refs/heads/main' }, inputs: { publish: false },
                needs: { 'source-check': { result: 'success' }, build: { result: 'success', outputs: { artifact_id: '88' } }, 'capture-exclusion': { result: capture } },
                cancelled: () => false,
            });
            assert.equal(actual, capture === 'success', capture);
        }
        assert.match(job, /needs: \[source-check, build, capture-exclusion\]/);
    }
});

test('manual publication cannot select a legacy candidate without successful capture acceptance', async () => {
    const repository = 'AaryaMody1301/ContextHalo', commit = '1'.repeat(40), runId = 123;
    const run = { id: runId, path: '.github/workflows/build-windows.yml', head_branch: 'main', head_sha: commit,
        event: 'push', status: 'completed', conclusion: 'success', run_number: 7 };
    const artifact = { id: 88, name: 'ContextHalo-Windows-x64-Portable', expired: false };
    const get = jobs => async endpoint => endpoint.includes('/artifacts') ? { artifacts: [artifact] } : endpoint.includes('/jobs') ? { jobs } : run;
    for (const jobs of [[], [{ name: 'Verify protected Windows capture exclusion', status: 'completed', conclusion: 'skipped' }],
        [{ name: 'Verify protected Windows capture exclusion', status: 'completed', conclusion: 'failure' }]]) {
        await assert.rejects(selectArtifact({ repository, commit, runId, get: get(jobs) }), /capture/i);
    }
    assert.deepEqual(await selectArtifact({ repository, commit, runId, get: get([
        { name: 'Verify protected Windows capture exclusion', status: 'completed', conclusion: 'success' },
    ]) }), { artifact_id: 88, run_number: 7 });
});

test('Gemini depleted Prepay balance is terminal even with Retry-After or a generic 1011 close', () => {
    for (const error of [{ status: 402, message: 'RESOURCE_EXHAUSTED', headers: { 'retry-after': '2' } },
        { code: 1011, reason: '402 payment_required: Prepay balance depleted' }]) {
        const failure = classifyGeminiFailure(error, 'live', 'selected');
        assert.equal(failure.httpStatus, 402);
        assert.equal(failure.category, 'payment-required');
        assert.equal(failure.retryable, false);
        assert.equal(failure.canDisableSearch, false);
        assert.equal(isRecoverableLiveFailure(failure), false);
    }
    assert.equal(isRecoverableLiveFailure({ httpStatus: 402, socketCode: 1011 }), false);
});

test('benchmark stops the selected Live provider after quota hidden in a socket close', async () => {
    let calls = 0;
    const report = await runProviderBenchmark({ providers: [{ id: 'gemini', key: 'synthetic', text: 'gemini-4-live' }], cases: CASES.slice(0, 2),
        request: async (_provider, model, _item, _image, signal) => {
            calls++;
            return generateLiveAnswer({ model, signal, turns: [{ role: 'user', parts: [{ text: 'public fixture' }] }],
                connect: async ({ callbacks }) => {
                    queueMicrotask(() => callbacks.onclose({ code: 1011, reason: '429 RESOURCE_EXHAUSTED quota exceeded secret-fixture' }));
                    return { close() {}, sendClientContent() {} };
                } });
        } });
    assert.equal(calls, 1);
    assert.equal(report.results[0].httpStatus, 429);
    assert.equal(report.results[1].status, 'blocked');
    assert.equal(JSON.stringify(report).includes('secret-fixture'), false);
});

test('normal Start cannot overtake the two pending screen-help saves', async () => {
    for (const normalFirst of [false, true]) {
        let audioRelease, profileRelease, starts = 0, earlyStarts;
        const { Target } = componentClass('src/components/views/MainView.js', 'MainView', {
            contextHalo: { storage: { updatePreference: () => new Promise(resolve => { audioRelease = resolve; }) } },
        });
        const view = Object.assign(Object.create(Target.prototype), { _mode: 'byok', _geminiKey: '', downloadProgress: { active: false },
            _configurationWrites: Promise.resolve(), _configurationVersion: 0, _failedConfigurationWrites: new Map(),
            _hasConfiguredProvider: () => true, _localLanguageError: () => '', onStart: () => { starts++; },
            onProfileChange: () => new Promise(resolve => { profileRelease = resolve; }) });
        let quick, normal;
        if (normalFirst) { normal = view._handleStart(); quick = view._startScreenHelp(); }
        else { quick = view._startScreenHelp(); normal = view._handleStart(); }
        try { await tick(); audioRelease({ success: true }); await tick(); earlyStarts = starts; }
        finally { profileRelease?.({ success: true }); await Promise.all([quick, normal]); }
        assert.equal(earlyStarts, 0, 'session must not start while profile save is unconfirmed');
        assert.equal(starts, 1);
    }
});

test('normal Start stays blocked when screen-help saves fail during capture refresh', async () => {
    let releaseRefresh, starts = 0;
    const context = { captureSourceUnavailable: true };
    const { Target } = componentClass('src/components/views/MainView.js', 'MainView', {
        contextHalo: { storage: { updatePreference: async () => ({ success: true }) } },
        getContextState: () => context,
        refreshCaptureSources: () => new Promise(resolve => { releaseRefresh = resolve; }),
    });
    const view = Object.assign(Object.create(Target.prototype), {
        _mode: 'byok', _geminiKey: '', downloadProgress: { active: false }, _configurationWrites: Promise.resolve(),
        _configurationVersion: 0, _failedConfigurationWrites: new Map(), _hasConfiguredProvider: () => true,
        _localLanguageError: () => '', onStart: () => { starts++; }, onProfileChange: async () => ({ success: false }),
    });
    const normal = view._handleStart();
    await tick();
    assert.equal(typeof releaseRefresh, 'function');
    assert.equal(await view._startScreenHelp(), false);
    assert.ok(view._saveError);
    context.captureSourceUnavailable = false;
    releaseRefresh();
    await normal;
    assert.equal(starts, 0);
});

test('capture pixel proof rejects off-center leakage and empty images', () => {
    const { uniformColor } = require('../src/utils/captureExclusionAcceptance');
    const pixels = Buffer.from([0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255]);
    const image = { toBitmap: () => pixels };
    assert.equal(uniformColor(image, [0, 255, 0]), true);
    pixels.set([255, 0, 255, 255], 0);
    assert.equal(uniformColor(image, [0, 255, 0]), false);
    assert.equal(uniformColor({ toBitmap: () => Buffer.alloc(0) }, [0, 255, 0]), false);
    assert.equal(uniformColor({ toBitmap: () => Buffer.from([0, 255, 0, 0]) }, [0, 255, 0]), false);
});

test('documented future HTTP 529 uses bounded recovery without replacing the selected model', async t => {
    const { geminiFixture } = require('./helpers/gemini-fixture');
    const fixture = geminiFixture(); t.after(() => fixture.close());
    let calls = 0, now = 1000; const waits = [];
    const result = await fixture.api.runGeminiRequest(async () => {
        if (++calls < 3) throw { status: 529, message: 'OVERLOADED' };
        return 'recovered';
    }, { operation: 'screen', model: 'selected-model', now: () => now, random: () => 0,
        wait: async ms => { waits.push(ms); now += ms; } });
    assert.equal(result, 'recovered'); assert.equal(calls, 3);
    assert.deepEqual(waits, [1000, 2000]);
});

test('capture acceptance must reject a leaked pixel outside its median sample points', async () => {
    const { loadMain } = require('./helpers/native-boundary');
    const image = (rgb, leak = false) => {
        const pixels = Buffer.alloc(64 * 64 * 4);
        for (let offset = 0; offset < pixels.length; offset += 4) pixels.set([rgb[2], rgb[1], rgb[0], 255], offset);
        if (leak) pixels.set([255, 0, 255, 255], 0);
        const value = { getSize: () => ({ width: 64, height: 64 }), toBitmap: () => pixels, toPNG: () => Buffer.from('synthetic'),
            isEmpty: () => false, crop: () => value };
        return value;
    };
    let captures = 0;
    const display = { id: 1, bounds: { x: 0, y: 0, width: 100, height: 100 } };
    class ControlWindow { async loadURL() {} showInactive() {} moveTop() {} destroy() {} isDestroyed() { return false; } }
    const { verifyCaptureExclusion } = loadMain('src/utils/captureExclusionAcceptance.js', {
        'node:fs': { readFileSync: () => Buffer.from('public fixture exe'), writeFileSync() {}, mkdirSync() {} },
        'node:timers/promises': { setTimeout: async () => {} }, electron: {
            BrowserWindow: ControlWindow, screen: { getDisplayMatching: () => display, getAllDisplays: () => [display] },
            app: { getVersion: () => '0.9.0', getPath: () => '/synthetic.exe' },
            desktopCapturer: { getSources: async () => [{ display_id: '1', thumbnail: captures++ === 0 ? image([255, 0, 255]) : image([0, 255, 0], true) }] },
        },
    }, { process: { platform: 'win32', argv: ['--ci-smoke-test', '--capture-exclusion-test'], versions: { electron: 'fixture' }, env: {} } });
    const window = { isContentProtected: () => true, getBounds: () => ({ x: 10, y: 10, width: 80, height: 80 }),
        show() {}, setAlwaysOnTop() {}, moveTop() {}, webContents: { executeJavaScript: async () => {}, capturePage: async () => image([255, 0, 255]) } };
    await assert.rejects(verifyCaptureExclusion(window, '/synthetic-evidence'), /did not disappear/);
});
