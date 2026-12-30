const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {EventEmitter}=require('node:events');
const {loadMain, mainPageFixture}=require('./helpers/native-boundary');

function rendererModule(file,names,storage,invoke=async()=>({success:true,data:{}})) {
    const ipc=new EventEmitter(); ipc.invoke=invoke;
    const window=Object.assign(new EventTarget(),{electronAPI:ipc});
    class CustomEvent extends Event { constructor(type,init){super(type);this.detail=init?.detail;} }
    const text=fs.readFileSync(file,'utf8').replace(/^export \{.*\};\r?\n?/gm,'').replace(/^export /gm,'');
    const api=new Function('window','contextHalo','CustomEvent',text+'\nreturn {'+names.join(',')+'};')(window,{storage},CustomEvent);
    return {api,ipc,window};
}
test('transcripts and markers are retained after save failure and listeners have one owner',async()=>{
    const writes=[]; let fail=true;
    const storage={saveSession:async(id,value)=>{writes.push([id,value]);return {success:!fail};},getSession:async()=>({})};
    const f=rendererModule('src/utils/realtimeContextRenderer.js',['getRealtimeState','initRealtimeContext','flushSessionContext','addMarker'],storage);
    const dispose=f.api.initRealtimeContext(); f.ipc.emit('save-session-context',null,{sessionId:'one'});
    f.ipc.emit('live-transcript',null,{sessionId:'one',text:'A deterministic fixture, not a recording',provider:'gemini',final:true,timestamp:10});
    await f.api.addMarker('decision'); await assert.rejects(f.api.flushSessionContext(),/save/);
    assert.equal(f.api.getRealtimeState().transcriptEntries.length,1); assert.equal(f.api.getRealtimeState().markers.length,1);
    fail=false; await f.api.flushSessionContext(); assert.equal(writes.at(-1)[0],'one');
    f.ipc.emit('save-session-context',null,{sessionId:'two'}); await f.api.flushSessionContext();
    assert.equal(writes.at(-1)[0],'two'); assert.equal(writes.at(-1)[1].liveTranscript.length,0);
    assert.equal(writes[0][1].liveTranscript.length,1); dispose();
    assert.equal(f.ipc.listenerCount('live-transcript'),0); assert.equal(f.ipc.listenerCount('save-session-context'),0);
});
test('quick commands expand without mutating context; failed pack writes retain bounded edits',async()=>{
    let fail=true;const saves=[];
    const f=rendererModule('src/utils/contextCaptureRenderer.js',['loadContextState','setPackField','getContextState','saveSessionPack','expandQuickCommand','selectAndAnalyzeRegion'],{
        getPreferences:async()=>({sessionPack:{title:'Saved title'}}),updatePreference:async(key,value)=>{saves.push(value);return {success:!fail};}
    },async channel=>channel==='context-capture:select-region'?Promise.reject(Error('denied')):{success:true,data:{sources:[]}});
    await f.api.loadContextState();f.api.setPackField('notes','n'.repeat(7000));
    await assert.rejects(f.api.saveSessionPack(),/save/); assert.equal(f.api.getContextState().sessionPack.notes.length,6000);
    assert.match(f.api.expandQuickCommand('/shorter'),/previous answer/); assert.match(f.api.expandQuickCommand('/translate Hindi'),/Hindi/);
    assert.match(f.api.expandQuickCommand('/shorter keep both dates'), /keep both dates/);
    assert.equal(f.api.expandQuickCommand('ordinary draft'),null); fail=false;await f.api.saveSessionPack();assert.equal(saves.at(-1).title,'Saved title');
    const assistant={isConnected:true}; const result=await f.api.selectAndAnalyzeRegion(assistant);
    assert.equal(result.success,false); assert.match(assistant.analysisError,/choose a different screen/);assert.equal(assistant.regionSelecting,false);
});
test('capture selection includes monitors/windows but never the app; untrusted frames cannot change it',async()=>{
    const handlers=new Map();let capture;const prefs={captureSource:{kind:'screen',displayId:'2',sourceId:'screen:2:0'}};
    const frame={};const window={webContents:{id:1,mainFrame:frame},isDestroyed:()=>false,getBounds:()=>({}),getMediaSourceId:()=> 'window:own:0'};
    const screens=[{id:'screen:1:0',display_id:'1',name:'Primary'},{id:'screen:2:0',display_id:'2',name:'Second'},{id:'window:editor:0',name:'Editor'},{id:'window:own:0',name:'ContextHalo'}];
    const f=loadMain('src/utils/contextCaptureMain.js',{
        electron:{desktopCapturer:{getSources:async()=>screens},screen:{getPrimaryDisplay:()=>({id:1}),getDisplayMatching:()=>({id:1}),getAllDisplays:()=>[{id:1},{id:2}]},session:{defaultSession:{setDisplayMediaRequestHandler(fn){capture=fn;}}}},
        '../storage':{getPreferences:()=>prefs,updatePreference:(key,value)=>{prefs[key]=value;}}
    },{process:{platform:'win32'}});
    f.setupContextCaptureMain(window,{handle:(key,fn)=>handlers.set(key,fn),removeHandler(){}});
    const list=await f.listCaptureSources(window);assert.equal(list.sources.some(s=>s.sourceId==='window:own:0'),false);assert.equal(list.sources.some(s=>s.sourceId==='window:editor:0'),true);
    assert.equal((await handlers.get('context-capture:set-source')({sender:{id:1},senderFrame:{}},{kind:'primary-display'})).success,false);
    const selected=await new Promise(resolve=>capture({ frame, audioRequested: true },resolve));assert.equal(selected.video.id,'screen:2:0');assert.equal(selected.audio,'loopback');
});


test('rapid marker actions share the initial history read and never cross a session epoch', async () => {
    let release;
    let reads = 0;
    const f = rendererModule('src/utils/realtimeContextRenderer.js',
        ['getRealtimeState', 'initRealtimeContext', 'addMarker'], {
            getSession: async () => { reads++; return new Promise(resolve => { release = resolve; }); },
            saveSession: async () => ({ success: true }),
        }, async () => ({ success: true, data: { sessionId: 'one' } }));
    const dispose = f.api.initRealtimeContext();
    const first = f.api.addMarker('decision');
    const second = f.api.addMarker('important');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 1);
    release({ markers: [{ type: 'action', timestamp: 1, transcript: 'Stored fixture' }] });
    await Promise.all([first, second]);
    assert.deepEqual(f.api.getRealtimeState().markers.map(marker => marker.type), ['action', 'decision', 'important']);
    f.ipc.emit('save-session-context', null, {});
    const late = f.api.addMarker('question');
    await new Promise(resolve => setImmediate(resolve));
    f.ipc.emit('save-session-context', null, { sessionId: 'two' });
    release({ markers: [{ type: 'important', timestamp: 2, transcript: 'Old fixture' }] });
    await late;
    assert.equal(f.api.getRealtimeState().markers.length, 0);
    dispose();
});

test('missing explicitly selected monitor or window denies capture rather than sharing a different screen', async () => {
    let capture;
    const preferences = { captureSource: { kind: 'window', sourceId: 'window:closed:0' } };
    const mainWindow = { webContents: { id: 1, mainFrame: {} }, isDestroyed: () => false, getBounds: () => ({}) };
    const f = loadMain('src/utils/contextCaptureMain.js', {
        electron: {
            desktopCapturer: { getSources: async () => [{ id: 'screen:1:0', display_id: '1', name: 'Primary' }] },
            screen: { getPrimaryDisplay: () => ({ id: 1 }), getDisplayMatching: () => ({ id: 1 }) },
            session: { defaultSession: { setDisplayMediaRequestHandler(fn) { capture = fn; } } },
        },
        '../storage': { getPreferences: () => preferences },
    }, { process: { platform: 'win32' } });
    f.setupContextCaptureMain(mainWindow, { handle() {}, removeHandler() {} });
    for (const selection of [{ kind: 'window', sourceId: 'window:closed:0' }, { kind: 'screen', displayId: '2' }]) {
        preferences.captureSource = selection;
        const result = await new Promise(resolve => capture({ frame: mainWindow.webContents.mainFrame, audioRequested: true }, resolve));
        assert.deepEqual(result, {});
        assert.deepEqual(preferences.captureSource, selection);
    }
});

function contextSources(invoke) {
    const sources = ['1', '2', '3'].map(id => ({
        kind: 'screen', key: 'screen:' + id, sourceId: 'screen:' + id + ':0', displayId: id, label: 'Display ' + id,
    }));
    const initial = { kind: 'active-display', sourceId: null, displayId: null };
    const f = rendererModule('src/utils/contextCaptureRenderer.js',
        ['loadContextState', 'getContextState', 'refreshCaptureSources', 'setCaptureSource'],
        { getPreferences: async () => ({}) }, (channel, source) => invoke(channel, source, sources, initial));
    return { ...f, sources, initial };
}

test('rapid source picks reach the latest screen and ignore an old refresh', async () => {
    const first = Promise.withResolvers();
    const stale = Promise.withResolvers();
    const selected = [];
    let refreshes = 0;
    const f = contextSources(async (channel, source, sources, initial) => {
        if (channel === 'context-capture:list-sources') {
            return ++refreshes === 1 ? { success: true, data: { sources, selected: initial } } : stale.promise;
        }
        selected.push(source.displayId);
        return source.displayId === '1' ? first.promise : { success: true, data: source };
    });
    await f.api.loadContextState();
    const oldRefresh = f.api.refreshCaptureSources();
    const a = f.api.setCaptureSource(f.sources[0].key);
    const b = f.api.setCaptureSource(f.sources[1].key);
    const c = f.api.setCaptureSource(f.sources[2].key);
    first.resolve({ success: true, data: f.sources[0] });
    assert.equal((await c).success, true);
    assert.equal((await a).cancelled, true);
    assert.equal((await b).cancelled, true);
    stale.resolve({ success: true, data: { sources: f.sources, selected: f.initial } });
    await oldRefresh;
    assert.deepEqual(selected, ['1', '3']);
    assert.equal(f.api.getContextState().captureState.displayId, '3');
});

test('a rejected last capture selection leaves the last saved source selected', async () => {
    const first = Promise.withResolvers();
    const f = contextSources(async (channel, source, sources, initial) => {
        if (channel === 'context-capture:list-sources') return { success: true, data: { sources, selected: initial } };
        if (source.displayId === '1') return first.promise;
        throw new Error('Source is unavailable');
    });
    await f.api.loadContextState();
    const a = f.api.setCaptureSource(f.sources[0].key);
    const c = f.api.setCaptureSource(f.sources[2].key);
    first.resolve({ success: true, data: f.sources[0] });
    await a;
    assert.equal((await c).success, false);
    assert.equal(f.api.getContextState().captureState.displayId, '1');
    assert.match(f.api.getContextState().error, /Could not select/);
});

test('a superseded transcript flush cannot write into a replacement session', async t => {
    const oldHistory = Promise.withResolvers();
    const writes = [];
    const f = rendererModule('src/utils/realtimeContextRenderer.js',
        ['getRealtimeState', 'initRealtimeContext', 'flushSessionContext'], {
            getSession: () => oldHistory.promise,
            saveSession: async (id, snapshot) => { writes.push([id, snapshot]); return { success: true }; },
        }, async () => ({ success: true, data: { sessionId: '100' } }));
    t.after(f.api.initRealtimeContext());
    const superseded = f.api.flushSessionContext();
    await new Promise(resolve => setImmediate(resolve));
    f.ipc.emit('save-session-context', null, { sessionId: '200' });
    f.ipc.emit('live-transcript', null, { sessionId: '100', text: 'Obsolete text', final: true });
    f.ipc.emit('live-transcript', null, { sessionId: '200', text: 'Replacement text', final: true });
    oldHistory.resolve({ liveTranscript: [{ text: 'Old saved history' }] });
    await superseded;
    assert.deepEqual(writes, []);
    await f.api.flushSessionContext();
    assert.deepEqual(writes.map(([id, snapshot]) => [id, snapshot.liveTranscript.map(entry => entry.text)]),
        [['200', ['Replacement text']]]);
});

test('late transcription from a closed provider session is discarded', async () => {
    const late = Promise.withResolvers();
    const body = Promise.withResolvers();
    const sent = [];
    let owner = '100';
    let requests = 0;
    const responses = [late.promise, { ok: true, clone: () => ({ json: () => body.promise }) }, transcription('Current text')];
    const send = async () => responses[requests++];
    function transcription(text) {
        return { ok: true, clone: () => ({ json: async () => ({ text }) }) };
    }
    const { ipc } = mainPageFixture({ send: (event, data) => sent.push([event, data.sessionId, data.text]) });
    const { createProviderFetch } = loadMain('src/utils/providerRequestMain.js', {
        './mainWindowIpc': ipc,
        '../storage': { getPreferences: () => ({}) },
        './sessionRequests': { requestIsCurrent: () => true },
    });
    const fetch = createProviderFetch(send, () => owner);

    const inFlight = fetch('http://127.0.0.1/inference');
    owner = null;
    owner = '200';
    late.resolve(transcription('Old text'));
    await inFlight;
    await fetch('http://127.0.0.1/inference');
    owner = '300';
    body.resolve({ text: 'Stale response body' });
    await fetch('http://127.0.0.1/inference');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(sent, [['live-transcript', '300', 'Current text']]);
});

for (const [timestamp, expected] of [[200, 'Current unfinished statement'], [50, 'Previous completed statement']]) {
    test(`markers attach to the newest transcript when interim timestamp is ${timestamp}`, async () => {
        const f = rendererModule('src/utils/realtimeContextRenderer.js', ['initRealtimeContext', 'addMarker', 'getRealtimeState'], {
            saveSession: async () => ({ success: true }), getSession: async () => ({}),
        });
        const dispose = f.api.initRealtimeContext();
        try {
            f.ipc.emit('save-session-context', null, { sessionId: 'one' });
            f.ipc.emit('live-transcript', null, { sessionId: 'one', provider: 'gemini', text: 'Previous completed statement', timestamp: 100, final: true });
            f.ipc.emit('live-transcript', null, { sessionId: 'one', provider: 'gemini', text: 'Current unfinished statement', timestamp, final: false });
            await f.api.addMarker('decision');
            assert.equal(f.api.getRealtimeState().markers.at(-1).transcript, expected);
        } finally { dispose(); }
    });
}

for (const field of ['conversationHistory', 'screenAnalysisHistory']) {
    test(`session flush retries a failed last ${field} save and reports continued failures`, async () => {
        const { rendererFixture } = require('./helpers/renderer-fixture');
        const persisted = {};
        let fail = true;
        const renderer = rendererFixture({ invoke: (channel, id, data) => {
            if (channel !== 'storage:save-session') return;
            if (fail && data[field]) return Promise.resolve({ success: false, error: 'Storage is busy' });
            persisted[id] = { ...persisted[id], ...data };
            return Promise.resolve({ success: true });
        } });
        const f = rendererModule('src/utils/realtimeContextRenderer.js', ['initRealtimeContext', 'flushSessionContext'], renderer.api.storage);
        const dispose = f.api.initRealtimeContext();
        try {
            f.ipc.emit('save-session-context', null, { sessionId: '123' });
            const entries = field === 'conversationHistory' ? [{ transcription: 'Question', ai_response: 'Retain this answer' }]
                : [{ prompt: 'Screen question', response: 'Retain this screen answer' }];
            await assert.rejects(renderer.api.storage.saveSession('123', { [field]: entries }), /busy/);
            await assert.rejects(f.api.flushSessionContext(), /busy/);
            fail = false;
            await f.api.flushSessionContext();
            assert.equal(persisted['123'][field][0][field === 'conversationHistory' ? 'ai_response' : 'response'], entries[0][field === 'conversationHistory' ? 'ai_response' : 'response']);
            assert.ok(Array.isArray(persisted['123'].liveTranscript));
        } finally { dispose(); }
    });
}

test('a flush waiting on answer retries cannot save a replacement session', async () => {
    const pending = Promise.withResolvers();
    const writes = [];
    const f = rendererModule('src/utils/realtimeContextRenderer.js', ['initRealtimeContext', 'flushSessionContext'], {
        flushPendingSessions: () => pending.promise,
        saveSession: async (id, data) => { writes.push([id, data]); return { success: true }; },
        getSession: async () => ({}),
    });
    const dispose = f.api.initRealtimeContext();
    try {
        f.ipc.emit('save-session-context', null, { sessionId: 'old' });
        const flushing = f.api.flushSessionContext();
        f.ipc.emit('save-session-context', null, { sessionId: 'replacement' });
        pending.resolve();
        await flushing;
        assert.equal(writes.length, 0);
    } finally { dispose(); }
});

test('failed session-pack hydration cannot turn an empty fallback into a saved pack', async () => {
    let fail = true;
    const writes = [];
    const f = rendererModule('src/utils/contextCaptureRenderer.js', ['loadContextState', 'saveSessionPack', 'setPackField', 'getContextState'], {
        getPreferences: async () => { if (fail) throw Error('Preferences temporarily unavailable'); return { sessionPack: { title: 'Real saved title' } }; },
        updatePreference: async (_key, data) => { writes.push(data); return { success: true }; },
    });
    await assert.rejects(f.api.loadContextState(), /temporarily unavailable/);
    await assert.rejects(f.api.saveSessionPack(), /temporarily unavailable/);
    assert.equal(writes.length, 0);
    fail = false;
    await f.api.saveSessionPack();
    assert.equal(writes.length, 0, 'starting without edits must not rewrite the pack');
    f.api.setPackField('goal', 'New goal');
    await f.api.saveSessionPack();
    assert.equal(writes[0].title, 'Real saved title');
    assert.equal(writes[0].goal, 'New goal');
});

test('saving a pack awaits hydration and does not write the initial empty state', async () => {
    const preferences = Promise.withResolvers();
    const writes = [];
    const f = rendererModule('src/utils/contextCaptureRenderer.js', ['loadContextState', 'saveSessionPack', 'getContextState'], {
        getPreferences: () => preferences.promise,
        updatePreference: async (_key, data) => { writes.push(data); return { success: true }; },
    });
    const loading = f.api.loadContextState();
    const saving = f.api.saveSessionPack();
    await new Promise(resolve => setImmediate(resolve));
    const earlyWrites = writes.length;
    preferences.resolve({ sessionPack: { title: 'Saved context' } });
    await Promise.all([loading, saving]);
    assert.equal(earlyWrites, 0);
    assert.equal(writes.length, 0);
    assert.equal(f.api.getContextState().sessionPack.title, 'Saved context');
});

for (const lateFinal of [true, false]) {
    test(`a late ${lateFinal ? 'final' : 'interim'} cannot displace newer speech for a marker`, async () => {
        const f = rendererModule('src/utils/realtimeContextRenderer.js', ['initRealtimeContext', 'addMarker', 'getRealtimeState'], {
            saveSession: async () => ({ success: true }), getSession: async () => ({}),
        });
        const dispose = f.api.initRealtimeContext();
        try {
            f.ipc.emit('save-session-context', null, { sessionId: 'one' });
            f.ipc.emit('live-transcript', null, { sessionId: 'one', provider: 'gemini', text: 'Newest statement', timestamp: 200, final: false });
            f.ipc.emit('live-transcript', null, { sessionId: 'one', provider: 'gemini', text: 'Older statement', timestamp: 100, final: lateFinal });
            await f.api.addMarker('decision');
            assert.equal(f.api.getRealtimeState().markers.at(-1).transcript, 'Newest statement');
        } finally { dispose(); }
    });
}

test('transcript IPC sends only acknowledged suffixes and includes late and same-time events on retry', async () => {
    const writes = [];
    let fail = false;
    const f = rendererModule('src/utils/realtimeContextRenderer.js', ['initRealtimeContext', 'flushSessionContext'], {
        saveSession: async (id, snapshot) => { writes.push(snapshot.liveTranscript.map(entry => entry.text)); return { success: !fail }; },
    });
    const dispose = f.api.initRealtimeContext();
    try {
        f.ipc.emit('save-session-context', null, { sessionId: 'one' });
        const emit = (text, timestamp) => f.ipc.emit('live-transcript', null, { sessionId: 'one', provider: 'groq', text, timestamp });
        emit('one', 10);
        await f.api.flushSessionContext();
        emit('two', 20);
        fail = true;
        await assert.rejects(f.api.flushSessionContext());
        fail = false;
        emit('three', 30);
        await f.api.flushSessionContext();
        emit('also three', 30);
        await f.api.flushSessionContext();
        emit('late', 15);
        await f.api.flushSessionContext();
        assert.deepEqual(writes, [['one'], ['two'], ['two', 'three'], ['three', 'also three'], ['late', 'two', 'three', 'also three']]);
    } finally { dispose(); }
});

test('Whisper non-speech events cannot reach the saved transcript on either speech path', async () => {
    const events = [];
    const { ipc } = mainPageFixture({ send: (_event, value) => events.push(value.text) });
    const { observeTranscriptResponse } = loadMain('src/utils/realtimeContextMain.js', {
        './mainWindowIpc': ipc, './sessionRequests': { requestIsCurrent: () => true },
    });
    for (const provider of ['groq', 'local']) {
        for (const text of ['[BLANK_AUDIO]', '(upbeat music)', '[sighs]', '(phone ringing)', '[Music] [applause]', '♪ ♪', 'What is music?']) {
            observeTranscriptResponse(Response.json({ text }), provider, '100', () => '100');
        }
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, ['What is music?', 'What is music?']);
});

test('a final flush asks for a portable checkpoint even after the main process already closed', async () => {
    const writes = [];
    const f = rendererModule('src/utils/realtimeContextRenderer.js', ['initRealtimeContext', 'flushSessionContext'], {
        saveSession: async (id, data) => { writes.push(data); return { success: true }; },
    });
    const dispose = f.api.initRealtimeContext();
    try {
        f.ipc.emit('save-session-context', null, { sessionId: '101' });
        f.ipc.emit('live-transcript', null, { sessionId: '101', text: 'Before', timestamp: 1 });
        await f.api.flushSessionContext();
        f.ipc.emit('live-transcript', null, { sessionId: '101', text: 'At close', timestamp: 2 });
        await f.api.flushSessionContext({ finalize: true });
        assert.equal(writes[0].finalize, undefined);
        assert.equal(writes[1].finalize, true);
        assert.deepEqual(writes[1].liveTranscript.map(item => item.text), ['At close']);
    } finally { dispose(); }
});

test('ordered transcript append avoids rescanning previous entries and preserves rolling snapshots', () => {
    const { api } = rendererModule('src/utils/realtimeContextRenderer.js', ['mergeByTimestamp'], {});
    const first = Array.from({ length: 1000 }, (_, i) => ({ provider: 'local', text: 'line ' + i, timestamp: i }));
    const latest = { provider: 'local', text: 'current', timestamp: 5000 };
    const next = api.mergeByTimestamp(first, [latest]);
    assert.equal(first[0].timestamp, 0);
    assert.equal(next[0].timestamp, 1);
    assert.equal(next.length, 1000);
    assert.equal(api.mergeByTimestamp(next, [latest]), next);
    const older = api.mergeByTimestamp(next, [{ ...latest, text: 'late', timestamp: 4500 }]);
    assert.equal(older.at(-2).text, 'late');
});
