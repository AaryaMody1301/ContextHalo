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

test('retry on changed or cleared text focuses the editor, unchanged text can be explicitly retried', async () => {
    const app = workspace();
    let focus = 0, sends = 0;
    app.shadowRoot.querySelector = () => ({ shadowRoot: { querySelector: () => ({ focus() { focus++; } }) }, handleSendText() { sends++; } });
    const owner = app._beginRequest('text', { draft: 'question A', text: 'question A' });
    app._finishRequest(owner, { success: false, error: 'failed' });
    for (const draft of ['question B', '', 'question A']) {
        app.sessionDraft = draft;
        await app.retryRequest();
    }
    assert.equal(focus, 2);
    assert.equal(sends, 1);
});

test('both failures retain their own recovery even when completed out of order', async () => {
    const app = workspace();
    const text = app._beginRequest('text', { text: 'A' });
    const screen = app._beginRequest('screen', {});
    app._finishRequest(screen, { success: false, error: 'image issue' });
    app._finishRequest(text, { success: false, error: 'text issue' });
    assert.match(String(app.renderSessionDetails()), /text issue/);
    assert.match(String(app.renderSessionDetails()), /image issue/);
    app.shadowRoot.querySelector = () => ({ handleSendText: () => 'text', handleScreenAnswer: () => 'screen' });
    assert.equal(await app.retryRequest(false, 'text'), 'text');
    assert.equal(await app.retryRequest(false, 'screen'), 'screen');
});

test('clipboard completion is specific to one displayed answer and revision', async () => {
    let finish;
    const { Target } = componentClass('src/components/views/AssistantView.js', 'AssistantView', {
        navigator: { clipboard: { writeText: () => new Promise(resolve => { finish = resolve; }) } },
    });
    const view = Object.assign(new Target(), { responses: ['first', 'second'], currentResponseIndex: 0 });
    const pending = view.copyResponse();
    view.currentResponseIndex++;
    finish();
    await pending;
    assert.equal(view.copyStatus, '');
    const second = view.copyResponse();
    view.responses[1] += ' revised';
    finish();
    await second;
    assert.equal(view.copyStatus, '');
});

test('answer actions choose a specific completed turn and reject stale, private or grounded targets', () => {
    const { createScreenFollowUp } = require('../src/utils/screenFollowUp');
    let owner = {};
    const context = createScreenFollowUp(() => owner);
    const answer = (id, text, grounded = false) => {
        owner = { requestId: id };
        context.rememberAnswer({ ai_response: text, grounded });
    };
    answer('first', 'Monday');
    answer('second', 'Friday');
    answer('grounded', 'private', true);
    owner = {};
    assert.ok(context.selectAnswer('first'));
    const prompt = context.instruction('Rewrite');
    assert.match(prompt, /Monday/);
    assert.doesNotMatch(prompt, /Friday/);
    assert.equal(context.canReplay({}), false);
    assert.equal(context.selectAnswer('grounded'), false);
    let ticket;
    owner = { requestId: 'scan' };
    context.remember({ response: 'Tuesday', timestamp: Date.now() }, value => { ticket = value; });
    owner = { requestId: 'linked' };
    assert.ok(context.selectAnswer('scan'));
    assert.match(context.instruction('Rewrite'), /Tuesday/);
    context.rememberAnswer({ ai_response: 'Sensitive answer' });
    context.clear(ticket.id);
    owner = {};
    assert.equal(context.selectAnswer('scan'), false);
    assert.equal(context.selectAnswer('linked'), false);
    context.reset();
    assert.equal(context.selectAnswer('first'), false);
});

test('selected-answer IPC rejects unknown answers before asking the provider and excludes newer responses', async t => {
    const { geminiFixture } = require('./helpers/gemini-fixture');
    const f = geminiFixture({ model: 'gemini-4-hydrogen' });
    t.after(() => f.close());
    await f.start('byok', { uiEpoch: 7 });
    const send = (requestId, answerId) => f.call('send-text-message', 'Make it shorter', { uiEpoch: 7, requestId, answerId });
    const initial = await send('first');
    assert.equal(initial.success, true);
    const count = f.generated.length;
    assert.equal((await send('second', 'missing')).success, false);
    assert.equal((await send('third', {})).success, false);
    assert.equal(f.generated.length, count);
    assert.equal((await send('fourth', 'first')).success, true);
    assert.match(f.generated.at(-1).config.systemInstruction, /Selected answer/);
});

test('profile defaults are stable, do not send on launch, and silent sessions give no listening instructions', async () => {
    const { Target } = componentClass('src/components/views/AssistantView.js', 'AssistantView', { expandQuickCommand: text => text });
    const sent = [];
    for (const [profile, action] of Object.entries({ assistant: '/explain', interview: '/shorter', presentation: '/shorter', meeting: '/recap',
        sales: '/questions', negotiation: '/decisions', exam: '/explain' })) {
        const view = Object.assign(new Target(), { selectedProfile: profile, audioOff: true });
        assert.doesNotMatch(view.getCurrentResponse(), /live audio/i);
        assert.equal(view.primaryAction().command, action);
        Object.assign(view, { answerId: 'selected', draft: 'private draft', onSendText: async (text, _, intent) => {
            sent.push([text, intent.answerId]); return { success: true };
        } });
        await view.runQuickCommand(action);
        assert.deepEqual(sent.at(-1), [action, ['/shorter', '/explain'].includes(action) ? 'selected' : undefined]);
        assert.equal(view.draft, 'private draft');
    }
    assert.equal(sent.length, 7);
});

test('saved size is applied before the first answer without opening Settings', async () => {
    const styles = new Map();
    const { app, api } = appFixture({ globals: { document: { documentElement: { style: { setProperty: (k, v) => styles.set(k, v) } } } } });
    api.storage.getPreferences = async () => ({ fontSize: 28 });
    await app._loadFromStorage();
    assert.equal(styles.get('--response-font-size'), '28px');
});

test('listening, transcription, speech approval, paused capture and silent mode are distinct', () => {
    const app = workspace();
    app.providerState = 'ready';
    app.providerMode = 'freeai';
    app._freeaiSpeech = 'groq';
    Object.assign(app.captureState, { audioReady: true, microphone: true, system: true, audioMode: 'both' });
    assert.match(app.sessionStatusSummary(), /mic.*speaker/i);
    app.setVoiceState({ provider: 'groq', uiEpoch: 0, state: 'transcribing' });
    assert.match(app.sessionStatusSummary(), /transcribing/i);
    app.pendingSpeech = { text: 'test' };
    assert.match(app.sessionStatusSummary(), /transcription paused/i);
    app.capturePaused = true;
    assert.match(app.sessionStatusSummary(), /capture paused/i);
    app.capturePaused = false;
    app.pendingSpeech = null;
    app._screenOnly = true;
    assert.match(app.sessionStatusSummary(), /audio off/i);
});

test('Help describes all registered shortcuts and flags failed registration', async () => {
    const { Target } = componentClass('src/components/views/HelpView.js', 'HelpView', {
        unifiedPageStyles: [], contextHalo: { storage: { getShortcutState: async () => ({
            success: true, data: { nextStep: 'Alt+X', emergencyErase: 'Alt+Shift+E' }, conflicts: { nextStep: 'in use' },
        }) } },
    });
    const help = new Target();
    await help._loadKeybinds();
    const page = String(help.render());
    assert.match(page, /Emergency Erase/);
    assert.match(page, /Unavailable/);
    assert.match(page, />X</);
    assert.equal((page.match(/class="shortcut-row"/g) || []).length, 12);
});

test('ending a session keeps the unsent draft but releases modal and request state', async () => {
    const app = workspace();
    app.sessionDraft = 'Unsent user draft';
    app.workspaceTab = 'knowledge';
    app._detailMessage = { operation: 'text', message: 'Old issue' };
    assert.match(String(app.renderEndConfirmation()), /unsent/i);
    await app.endSession();
    assert.equal(app.sessionDraft, 'Unsent user draft');
    assert.equal(app.workspaceTab, null);
    assert.equal(app._detailMessage, null);
});

test('a failed review cannot be mistaken for a typed message after the user discards it', async () => {
    const { Target } = componentClass('src/components/views/AssistantView.js', 'AssistantView');
    const view = new Target();
    view.pendingSpeech = { text: 'draft', requestId: 'review' };
    view.onDismissSpeech = () => { view.pendingSpeech = null; };
    view.onSendText = async () => ({ success: false, error: 'Speech failed' });
    await view.sendReviewedSpeech();
    assert.equal(view.sendError, 'Speech failed');
    await view.discardSpeech(view.pendingSpeech);
    assert.equal(view.sendError, '');
    assert.equal(view.pendingSpeech, null);
});

test('an unrelated failure never labels a newly completed answer as previous', () => {
    const app = workspace();
    app.addNewResponse('Earlier answer', { requestId: 'one' });
    const text = app._beginRequest('text', { text: 'Question' });
    app._finishRequest(text, { success: false, error: 'Message timeout' });
    assert.equal(app.isPreviousAnswer, true);
    const screen = app._beginRequest('screen', {});
    app.addNewResponse('Fresh screen answer', screen);
    app._finishRequest(screen, { success: true });
    assert.equal(app.currentResponseIndex, 1);
    assert.equal(app.requestError.operation, 'text');
    assert.equal(app.isPreviousAnswer, false);
});

test('an answer-specific command stays on the selected answer until its own result arrives', async () => {
    const { app, context } = appFixture();
    app.addNewResponse('First', { requestId: 'one' });
    app.addNewResponse('Second', { requestId: 'two' });
    app.currentResponseIndex = 0;
    context.window.contextHalo = { sendTextMessage: async (_, metadata) => {
        assert.equal(app.currentResponseIndex, 0);
        assert.equal(metadata.answerId, 'one');
        app.addNewResponse('Shortened first', metadata);
        return { success: true };
    } };
    const result = await app.handleSendText('Shorten', undefined, { quick: true, answerId: 'one' });
    assert.equal(result.success, true);
    assert.equal(app.currentResponseIndex, 2);
});
