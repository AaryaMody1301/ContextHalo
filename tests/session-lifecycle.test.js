const test=require('node:test');
const assert=require('node:assert/strict');
const {appFixture,componentClass}=require('./helpers/component-fixture');
const turn=()=>new Promise(resolve=>setImmediate(resolve));

for (const mode of ['byok','groq','local']) test(`${mode}: preparation, capture-ready, active and end have one owner`,async()=>{
    const f=appFixture({mode}); const states=[];
    const original=f.app._setLifecycle;
    f.app._setLifecycle=function(state,message){states.push(state);return original.call(this,state,message);};
    const first=f.app.handleStart(); assert.equal(f.app.handleStart(),first);
    assert.equal((await first).success,true);
    assert.deepEqual(states,['preparing','connecting','preparing-capture','capture-ready','active']);
    assert.equal(f.app.isRecording,true); assert.equal(f.calls.filter(x=>x==='capture').length,1);
    f.app.sessionDraft='retained'; await f.app.endSession();
    assert.equal(f.app.isRecording,false); assert.equal(f.app.sessionActive,false); assert.equal(f.app.isInitializing,false);
    assert.equal(f.app.sessionDraft,'retained'); assert.equal(f.app._timerInterval,null);
});
test('cloud start uses credential presence without exposing raw key getters',async()=>{
    for(const mode of ['byok','groq']){
        const f=appFixture({mode});
        assert.equal(f.api.storage.getApiKey,undefined); assert.equal(f.api.storage.getGroqApiKey,undefined);
        assert.equal((await f.app.handleStart()).success,true); assert.ok(f.calls.includes('credential-status'));
        await f.app.endSession();
    }
});
for(const [mode,credentials,label] of [
    ['byok',{gemini:false,groq:true},'Gemini'],
    ['groq',{gemini:true,groq:false},'Groq'],
]) test(`${mode}: missing saved credential blocks provider initialization`,async()=>{
    const f=appFixture({mode,credentials}); const result=await f.app.handleStart();
    assert.equal(result.success,false); assert.match(f.app.startError,new RegExp(`No ${label} API key configured`));
    assert.equal(f.calls.includes('provider'),false);
});
test('failure then retry closes partial initialization without leaking the duplicate-start guard',async()=>{
    const f=appFixture({api:{startCapture:async()=>{throw new Error('Microphone denied');}}});
    assert.equal((await f.app.handleStart()).success,false);
    assert.match(f.app.startError,/Microphone denied/); assert.equal(f.app.isInitializing,false);
    assert.equal(f.calls.filter(x=>x==='close-session').length,1);
    f.api.startCapture=async()=>true;
    assert.equal((await f.app.handleStart()).success,true); await f.app.endSession();
});
test('end during pending initialization cannot activate the abandoned session',async()=>{
    let release; const f=appFixture({api:{initializeGemini:()=>new Promise(resolve=>{release=resolve;})}});
    const pending=f.app.handleStart(); await turn(); await f.app.endSession(); release(true);
    assert.equal((await pending).cancelled,true);
    assert.equal(f.calls.includes('capture'),false); assert.equal(f.app.sessionActive,false);
    assert.equal(f.app.lifecycleState,'idle');
});
test('capture/provider availability, not a Listening status string, determines recording state',async()=>{
    const f=appFixture(); await f.app.handleStart();
    f.app._captureChanged({state:'stopped',audioReady:false,screen:false}); f.app.setStatus('Listening...');
    assert.equal(f.app.isRecording,false); assert.doesNotMatch(f.app.statusText,/Listening/);
    assert.equal(f.app.lifecycleState,'capture-stopped');
    f.app.setProviderState({state:'reconnecting'}); assert.equal(f.app.isRecording,false);
    f.app._captureChanged({state:'ready',audioReady:true}); assert.equal(f.app.isRecording,false);
    f.app.setProviderState({state:'ready'}); assert.equal(f.app.isRecording,true);
    f.app.setProviderState({state:'failed',uiEpoch:f.app._uiSessionEpoch-1}); assert.equal(f.app.providerState,'ready');
    await f.app.endSession();
});
test('failed final save blocks next-session reset and can be retried without losing the draft',async()=>{
    let fail=false; const f=appFixture({globals:{flushSessionContext:async()=>{if(fail)throw Error('disk');}}});
    await f.app.handleStart(); f.app.sessionDraft='pending'; fail=true;
    assert.equal((await f.app.endSession()).success,false); assert.equal(f.app._unsavedSession,true);
    const calls=f.calls.filter(x=>x==='provider').length;
    assert.equal((await f.app.handleStart()).success,false); assert.equal(f.calls.filter(x=>x==='provider').length,calls);
    fail=false; assert.equal((await f.app.retrySave()).success,true); assert.equal(f.app._unsavedSession,false);
    assert.equal(f.app.sessionDraft,'pending'); await f.app.handleStart(); await f.app.endSession();
});
test('cleanup failure blocks starting another provider; retry clicks honor the cooldown',async()=>{
    const f=appFixture({ipc:async channel=>({success:channel!=='close-session'})});
    await f.app.handleStart(); await f.app.endSession();
    assert.equal((await f.app.handleStart()).success,false);
    const g=appFixture(); g.app.providerError={retryAt:Date.now()+60000,message:'Wait'};
    assert.equal((await g.app.handleStart()).success,false); assert.equal((await g.app.retryProvider()).success,false);
    assert.equal(g.calls.length,0);
});
test('model discovery leaves manual choices intact and late catalogs do not update detached forms',async()=>{
    const {Target,context}=componentClass('src/components/views/MainView.js','MainView');
    const view=Object.assign(Object.create(Target.prototype),{_geminiLiveModel:'manual-model',_catalogEpochs:{gemini:0},_keySavePromise:Promise.resolve(),isConnected:true,requestUpdate(){}});
    context.window.electronAPI.invoke=async()=>({success:true,data:{all:[{id:'different'}],live:[{id:'different'}],recommended:{live:'different'}}});
    await view._refreshProviderModels('gemini'); assert.equal(view._geminiLiveModel,'manual-model'); assert.match(view._geminiCatalogError,/absent from this account catalog/);
    const catalog=view._geminiCatalog; view.isConnected=false; await view._refreshProviderModels('gemini'); assert.equal(view._geminiCatalog,catalog);
});
test('failed credential writes block Start until a newer value is securely saved',async()=>{
    const writes=[]; let fail=true;
    const {Target}=componentClass('src/components/views/MainView.js','MainView',{contextHalo:{storage:{setApiKey:async value=>{writes.push(value);return {success:!fail};}}}});
    let starts=0; const view=Object.assign(Object.create(Target.prototype),{_mode:'byok',_geminiLiveModel:'live',_geminiHttpModel:'http',_catalogEpochs:{gemini:0},_catalogTimers:{},_keySavePromise:Promise.resolve(),downloadProgress:{active:false},requestUpdate(){},onStart(){starts++;}});
    await view._saveGeminiKey('fixture'); await view._handleStart(); assert.equal(starts,0); assert.equal(view._geminiKey,'fixture');
    fail=false; await view._saveGeminiKey('retry'); await view._handleStart(); assert.equal(starts,1); assert.deepEqual(writes,['fixture','retry']);
});

for (const phase of ['startup', 'restart']) test('source changes during capture ' + phase + ' dispose the obsolete stream and attach the latest', async t => {
    const { rendererFixture, stream } = require('./helpers/renderer-fixture');
    const permissions = Promise.withResolvers();
    const original = stream('video', 'audio');
    const obsolete = stream('video', 'audio');
    const latest = stream('video', 'audio');
    const streams = phase === 'startup' ? [permissions.promise, latest] : [original, permissions.promise, latest];
    let attempts = 0;
    const capture = rendererFixture({ display: async () => streams[attempts++] });
    const f = appFixture({ api: {
        startCapture: capture.api.startCapture, stopCapture: capture.api.stopCapture, getCaptureState: capture.api.getCaptureState,
    } });
    const subscriptions = new Map();
    f.context.window.electronAPI.on = (channel, cb) => subscriptions.set(channel, cb);
    f.app.connectedCallback();
    capture.window.addEventListener('capture-state-changed', event => f.app._captureChanged(event.detail));
    t.after(async () => { await f.app.endSession(); permissions.resolve(obsolete); });
    const invalidated = subscriptions.get('capture-source-invalidated');
    let pending = f.app.handleStart();
    if (phase === 'restart') {
        assert.equal((await pending).success, true);
        invalidated(null, { reason: 'selection-changed' });
        pending = f.app._captureRestartPromise;
    }
    await turn();
    const previousAttempts = phase === 'startup' ? 1 : 2;
    assert.equal(attempts, previousAttempts);

    invalidated(null, { reason: 'selection-changed' });
    await turn();
    assert.equal(attempts, previousAttempts + 1);
    const result = await pending;
    if (phase === 'startup') assert.equal(result.success, true);
    permissions.resolve(obsolete);
    await turn();
    assert.equal(capture.api.getCaptureState().state, 'ready');
    assert.equal(f.app.lifecycleState, 'active');
    if (phase === 'restart') assert.ok(original.getTracks().every(track => track.readyState === 'ended'));
    assert.ok(obsolete.getTracks().every(track => track.readyState === 'ended'));
    assert.ok(latest.getTracks().every(track => track.readyState === 'live'));
});

test('disconnecting a pinned display pauses capture while the provider stays active', async t => {
    const { rendererFixture, stream } = require('./helpers/renderer-fixture');
    const original = stream('video');
    const restored = stream('video');
    let attempts = 0;
    const capture = rendererFixture({ prefs: { providerMode: 'mistral' }, display: async () => attempts++ === 0 ? original : restored });
    const f = appFixture({
        mode: 'mistral', credentials: { mistral: true }, globals: { refreshCaptureSources: async () => {} },
        api: { startCapture: capture.api.startCapture, stopCapture: capture.api.stopCapture, getCaptureState: capture.api.getCaptureState },
    });
    const subscriptions = new Map();
    f.context.window.electronAPI.on = (channel, cb) => subscriptions.set(channel, cb);
    f.app.connectedCallback();
    capture.window.addEventListener('capture-state-changed', event => f.app._captureChanged(event.detail));
    t.after(() => f.app.endSession());

    assert.equal((await f.app.handleStart()).success, true);
    assert.match(f.app.sessionStatusSummary(), /Mistral session active.*audio off/);
    const invalidated = subscriptions.get('capture-source-invalidated');
    invalidated(null, { reason: 'selected-display-unavailable', displayId: null });
    assert.equal(f.app.lifecycleState, 'capture-stopped');
    assert.equal(f.app.providerState, 'ready');
    assert.equal(f.app.sessionActive, true);
    assert.match(f.app.sessionStatusSummary(), /Screen capture stopped/);
    assert.match(f.app.captureState.warning, /selected display disconnected/i);
    assert.equal(original.getVideoTracks()[0].readyState, 'ended');
    assert.equal(attempts, 1);

    invalidated(null, { reason: 'selected-display-restored', displayId: '2' });
    await f.app._captureRestartPromise;
    assert.equal(f.app.lifecycleState, 'active');
    assert.equal(restored.getVideoTracks()[0].readyState, 'live');
    assert.equal(attempts, 2);
});

test('a failed Home capture choice restores the displayed saved selection', async () => {
    const { Target } = componentClass('src/components/views/MainView.js', 'MainView', {
        setCaptureSource: async () => ({ success: false }),
        getContextState: () => ({ captureState: { key: 'active-display' } }),
        selectionKey: state => state.key,
    });
    const home = Object.create(Target.prototype);
    const select = { value: 'primary-display' };
    await home._changeCaptureSource(select);
    assert.equal(select.value, 'active-display');
});

test('session-scoped voice status reaches the renderer without blocking typed or screen requests', async () => {
    const f = appFixture({ mode: 'groq' });
    await f.app.handleStart();
    const listeners = new Map();
    f.context.window.electronAPI.on = (channel, handler) => { listeners.set(channel, handler); };
    f.app.connectedCallback();
    try {
        const receiver = listeners.get('voice-state');
        assert.equal(typeof receiver, 'function');
        const error = { operation: 'transcription', model: 'whisper-large-v3-turbo', message: 'Groq voice reached a rate limit', retryAt: Date.now() + 120000 };
        receiver(null, { provider: 'groq', uiEpoch: f.app._uiSessionEpoch, state: 'paused', error });
        assert.equal(f.app.voiceError.retryAt, error.retryAt);
        assert.match(f.app.sessionStatusSummary(), /voice.*paused/i);
        assert.match(f.app.renderSessionDetails(), /Voice transcription/);
        assert.equal(f.app.requestError, null);
        assert.equal(f.app.providerError, null);
        receiver(null, { provider: 'groq', uiEpoch: f.app._uiSessionEpoch - 1, state: 'ready' });
        assert.ok(f.app.voiceError);
        receiver(null, { provider: 'mistral', uiEpoch: f.app._uiSessionEpoch, state: 'ready' });
        assert.ok(f.app.voiceError);
        receiver(null, { provider: 'groq', uiEpoch: f.app._uiSessionEpoch, state: 'ready' });
        assert.equal(f.app.voiceError, null);
    } finally { await f.app.endSession(); f.app.disconnectedCallback(); }
});

test('screen help keeps capture silent across restart and returns to the normal session profile on end', async () => {
    const started = [], captured = [];
    const f = appFixture({ mode: 'byok', api: {
        initializeGemini: async (profile, _language, options) => { started.push([profile, options.screenOnly]); return true; },
        startCapture: async (_interval, _quality, options) => { captured.push(options.screenOnly); return true; },
    } });
    await turn();
    f.app.selectedProfile = 'meeting';
    try {
        assert.equal((await f.app.handleStart({ screenOnly: true })).success, true);
        await f.app.restartCapture();
        await f.app.endSession();
        assert.equal(f.app.selectedProfile, 'meeting');
        assert.equal((await f.app.handleStart()).success, true);
        assert.deepEqual(started, [['assistant', true], ['meeting', undefined]]);
        assert.deepEqual(captured, [true, true, false]);
    } finally { await f.app.endSession(); }
});

test('pausing stops capture and blocks source-driven restarts until explicit resume', async () => {
    const f = appFixture();
    await f.app.handleStart();
    f.app.toggleCapturePause();
    assert.equal(f.app.sessionActive, true);
    assert.match(f.app._captureStatus(), /paused/);
    const before = f.calls.filter(call => call === 'capture').length;
    await f.app.restartCapture();
    assert.equal(f.calls.filter(call => call === 'capture').length, before);
    await f.app.toggleCapturePause();
    assert.equal(f.calls.filter(call => call === 'capture').length, before + 1);
    await f.app.endSession();
    assert.equal(f.app.capturePaused, false);
});
