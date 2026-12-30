const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { appFixture, componentClass } = require('./helpers/component-fixture');

function workspace(options) {
    const { app } = appFixture(options);
    app._sessionStarted = true;
    app._setLifecycle('active');
    app.captureState = { state: 'ready', screen: true };
    app.navigate = () => {};
    return app;
}

test('primary shortcut ignores covered surfaces, IME and repeated input, then works once', () => {
    const snippet = fs.readFileSync('src/utils/renderer.js', 'utf8').split('// Handle shortcuts based on current view')[1].split('// Create reference')[0];
    const app = workspace();
    let starts = 0, screens = 0, modal = false, nested = false;
    const view = { _handleStart() { starts++; }, handleScreenAnswer() { screens++; }, shadowRoot: { querySelector: () => nested } };
    app.shadowRoot.querySelector = s => s.includes('dialog') ? modal : view;
    const fire = vm.runInNewContext(snippet + '\nhandleShortcut', { contextHaloApp: app, performance });
    for (const surface of ['main', 'assistant']) {
        app.currentView = surface;
        modal = true;
        fire('ctrl+enter');
        modal = false;
        nested = true;
        fire('ctrl+enter');
        nested = false;
        app._composing = true;
        fire('ctrl+enter');
        app._composing = false;
    }
    view.regionSelecting = true;
    fire('ctrl+enter');
    view.regionSelecting = false;
    assert.equal(starts + screens, 0);
    fire('ctrl+enter');
    fire('ctrl+enter');
    assert.equal(screens, 1);
});

test('capture retries expire across source, DPI and generation changes, including unscoped screenshots', async () => {
    let generation = '4:1280:720';
    const app = workspace({ api: { captureIdentity: () => generation, captureManualScreenshot: async () => ({ success: false, error: 'Timeout' }) } });
    let reselects = 0;
    app.shadowRoot.querySelector = () => ({ attachArea: () => reselects++, handleScreenAnswer: () => assert.fail('stale capture') });
    for (const change of [() => app._captureSourceRevision++, () => { generation = '4:1920:1080'; }, () => { generation = '5:1920:1080'; }]) {
        await app.handleAnalyzeScreen(reselects ? {} : { region: { x: 0.4 } });
        change();
        await app.retryRequest();
    }
    assert.equal(reselects, 3);
});

test('pause blocks direct screenshot, shortcut and preview while retaining typed input', async () => {
    const app = workspace({ api: { captureManualScreenshot: () => assert.fail('captured while paused') } });
    app.capturePaused = true;
    assert.equal((await app.handleAnalyzeScreen()).cancelled, true);
    const { Target } = componentClass('src/components/views/AssistantView.js', 'AssistantView');
    const view = Object.assign(new Target(), { captureBlocked: true, draft: 'draft', onAnalyzeScreen: () => assert.fail('shortcut') });
    assert.equal((await view.handleScreenAnswer()).cancelled, true);
    await view.attachArea();
    assert.equal(view.draft, 'draft');
    assert.ok(!view.analysisError);
});
