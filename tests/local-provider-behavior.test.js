const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {loadMain}=require('./helpers/native-boundary');
const requests=require('../src/utils/sessionRequests');

test('Local screen-only startup skips Whisper, including its language requirement', async t => {
    const checked = [], started = [], stopped = [], bodies = [];
    const native = {
        ensureNativeBinary: async type => { checked.push(type); return '/llama-server.exe'; },
        ensureWhisperModel: async () => assert.fail('Audio-off startup must not load a Whisper model'),
        ensureLlamaModel: async () => ({ modelPath: '/model', projectorPath: '/projector' }),
        getAvailablePort: async () => 1234, getModelsDirectory: () => '/models',
        startNativeServer: options => { started.push(options.executablePath); return options; },
        stopNativeServer: child => { if (child) stopped.push(child.executablePath); }, waitForServer: async () => {},
    };
    const api = loadMain('src/utils/localai.js', {
        fs: { existsSync: () => true, readdirSync: () => [] }, './native-ai-runtime': native, './sessionRequests': requests,
        './gemini': { sendToRenderer() {}, initializeNewSession: () => requests.resetSessionRequests(), saveScreenAnalysis() {} },
    }, { console: { log() {}, warn() {} }, fetch: async (url, init) => {
        assert.match(url, /\/chat\/completions$/);
        bodies.push(JSON.parse(init.body).messages);
        assert.ok(JSON.parse(init.body).messages.at(-1).content.some(part => part.type === 'image_url'));
        return new Response('data: {"choices":[{"delta":{"content":"Local screen answer"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    } });
    t.after(() => { requests.closeSessionRequests(); api.closeLocalSession(); });
    assert.equal(await api.initializeLocalSession('selected-model', 'tiny.en', 'assistant', '', 'fr-FR', { audioEnabled: false, offline: true }), true);
    assert.deepEqual(checked, ['llama']);
    assert.deepEqual(started, ['/llama-server.exe']);
    const result = await requests.runSessionRequest('screen', () => api.sendLocalImage('aW1hZ2U=', 'screen question'));
    assert.equal(result.text, 'Local screen answer');
    await requests.runSessionRequest('screen', () => api.sendLocalImage('aW1hZ2U=', 'Reviewed crop'), { reviewedScreen: true });
    assert.equal(bodies.at(-1).length, 2);
    assert.equal(bodies.at(-1)[0].content, requests.REVIEWED_SCREEN_INSTRUCTION);
    assert.doesNotMatch(JSON.stringify(bodies.at(-1)), /screen question|Local screen answer/);
    api.closeLocalSession();
    assert.deepEqual(stopped, ['/llama-server.exe']);
    assert.equal(await api.initializeLocalSession('selected-model', 'tiny.en', 'assistant', '', 'fr-FR'), false);
    assert.deepEqual(checked, ['llama']);
});

test('Local IPC uses the saved audio mode and holds its settings lock during startup and the session', async t => {
    const { geminiFixture } = require('./helpers/gemini-fixture');
    let release, startupOptions;
    const fixture = geminiFixture({ preferences: { audioMode: 'off' }, local: {
        initializeLocalSession: (...args) => {
            startupOptions = args.at(-1);
            return new Promise(resolve => { release = resolve; });
        },
    } });
    t.after(() => fixture.close());
    assert.equal(fixture.api.isLocalProviderBusy(), false);
    const start = fixture.call('initialize-local', 'selected-model', '', 'assistant', '', 'fr-FR', { audioEnabled: true });
    assert.equal(startupOptions.audioEnabled, false);
    assert.equal(fixture.api.isLocalProviderBusy(), true);
    release(true);
    assert.equal((await start).success, true);
    assert.equal(fixture.api.isLocalProviderBusy(), true);
    await fixture.close();
    assert.equal(fixture.api.isLocalProviderBusy(), false);
});

test('Local AI text and vision use successful history only and forward cancellation',async()=>{
    const bodies=[],turns=[],screens=[],stopped=[];let status=200;
    const native={ensureNativeBinary:async()=>'/runner',ensureWhisperModel:async()=>'/whisper',ensureLlamaModel:async()=>({modelPath:'/model',projectorPath:'/projector'}),getAvailablePort:async()=>1234,getModelsDirectory:()=>'/models',startNativeServer:()=>({}),stopNativeServer:p=>{if(p)stopped.push(p);},waitForServer:async()=>{}};
    const api=loadMain('src/utils/localai.js',{
        fs:{existsSync:()=>true,readdirSync:()=>[]},'./native-ai-runtime':native,'./sessionRequests':requests,
        './gemini':{sendToRenderer(){},initializeNewSession:()=>requests.resetSessionRequests(),saveConversationTurn:(question,answer)=>turns.push([question,answer]),saveScreenAnalysis:(question,answer,model)=>screens.push([question,answer,model])}
    },{console:{log(){},warn(){}},fetch:async(_url,init)=>{assert.ok(init.signal);bodies.push(JSON.parse(init.body));return new Response(status===200?'data: {"choices":[{"delta":{"content":"Local answer"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n':'private response body',{status});}});
    assert.equal(await api.initializeLocalSession('existing-model','tiny.en','interview','','en-US'),true);
    const run=fn=>requests.runSessionRequest('text',fn);
    const first=await run(()=>api.sendLocalText('first'));assert.equal(first.text,'Local answer');
    status=500;assert.equal((await run(()=>api.sendLocalText('failed'))).success,false);
    const failedScreen = await requests.runSessionRequest('screen', () => api.sendLocalImage('aW1hZ2U=', 'failed screen'));
    assert.equal(failedScreen.failure?.category, 'local-runner');
    assert.equal(failedScreen.failure.httpStatus, 500);
    assert.doesNotMatch(JSON.stringify(failedScreen), /private response body/);
    status=200;assert.equal((await requests.runSessionRequest('screen',()=>api.sendLocalImage('aW1hZ2U=','screen question'))).success,true);
    assert.equal(turns.length,1);assert.deepEqual(screens,[['screen question','Local answer','existing-model']]);assert.equal(JSON.stringify(bodies.at(-1)).includes('failed'),false);assert.equal(JSON.stringify(bodies.at(-1)).includes('first'),true);
    const before = bodies.length;
    const clarification = await run(() => api.sendLocalText('How many passes are left if I remove from 19?'));
    assert.equal(clarification.success, true);
    assert.equal(clarification.model, undefined);
    assert.match(clarification.text, /how many.*removed/i);
    assert.equal(bodies.length, before, 'incomplete quantity prompts do not call the model');
    assert.equal(turns.at(-1)[1], clarification.text);
    requests.closeSessionRequests();api.closeLocalSession();assert.equal(api.isLocalSessionActive(),false);assert.equal(stopped.length,2);
});


test('Local AI bounds repeated prompt work and output for interactive latency', async () => {
    const bodies=[];
    const native={ensureNativeBinary:async()=>'/runner',ensureWhisperModel:async()=>'/whisper',ensureLlamaModel:async()=>({modelPath:'/model',projectorPath:'/projector'}),getAvailablePort:async()=>1234,getModelsDirectory:()=>'/models',startNativeServer:()=>({}),stopNativeServer(){},waitForServer:async()=>{}};
    const api=loadMain('src/utils/localai.js',{
        fs:{existsSync:()=>true,readdirSync:()=>[]},'./native-ai-runtime':native,'./sessionRequests':requests,
        './gemini':{sendToRenderer(){},initializeNewSession:()=>requests.resetSessionRequests(),saveConversationTurn(){}}
    },{console:{log(){},warn(){}},fetch:async(_url,init)=>{bodies.push(JSON.parse(init.body));return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',{status:200});}});
    assert.equal(await api.initializeLocalSession('existing-model','tiny.en','interview','','en-US'),true);
    for (let index=0; index<12; index++) {
        const result=await requests.runSessionRequest('text',()=>api.sendLocalText('question-'+index+' '+('x'.repeat(1200))));
        assert.equal(result.success,true);
    }
    const last=bodies.at(-1);
    assert.equal(last.max_tokens,768);
    assert.equal(last.cache_prompt,true);
    assert.equal(last.messages[1].role, 'user', 'never start retained history with an orphaned answer');
    assert.ok(last.messages.at(-3).content.startsWith('question-10'));
    assert.ok(last.messages.length<=10, 'system plus bounded history stays small');
    assert.ok(JSON.stringify(last.messages).length<14000, 'prompt history remains bounded');
    requests.closeSessionRequests();api.closeLocalSession();
});

test('concurrent Local AI text and screen requests retain both successful turns', async t => {
    const bodies = [], pending = new Map();
    const native = { ensureNativeBinary: async () => '/runner', ensureWhisperModel: async () => '/whisper',
        ensureLlamaModel: async () => ({ modelPath: '/model', projectorPath: '/projector' }), getAvailablePort: async () => 1234,
        startNativeServer: () => ({}), stopNativeServer() {}, waitForServer: async () => {} };
    const api = loadMain('src/utils/localai.js', {
        fs: { existsSync: () => true }, './native-ai-runtime': native, './sessionRequests': requests,
        './gemini': { sendToRenderer() {}, initializeNewSession: () => requests.resetSessionRequests(), saveConversationTurn() {},
            saveScreenAnalysis(prompt, response) { requests.screenFollowUp.remember({ timestamp: Date.now(), prompt, response }); } },
    }, { console: { log() {}, warn() {} }, fetch: async (_url, init) => {
        const body = JSON.parse(init.body); bodies.push(body);
        const question = body.messages.at(-1).content;
        if (question !== 'follow-up' && question !== 'New topic. Discuss DNS.') await new Promise(resolve => pending.set(Array.isArray(question) ? 'screen' : 'text', resolve));
        const content = Array.isArray(question) ? 'Image answer ' + bodies.length : question === 'follow-up' ? 'Echo from image' : 'Typed answer';
        return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n');
    } });
    t.after(() => { requests.closeSessionRequests(); api.closeLocalSession(); });
    assert.equal(await api.initializeLocalSession('model', 'tiny.en', 'interview', '', 'en-US'), true);
    const text = requests.runSessionRequest('text', () => api.sendLocalText('typed question'));
    const screen = requests.runSessionRequest('screen', () => api.sendLocalImage('aW1hZ2U=', 'screen question'));
    await new Promise(resolve => setImmediate(resolve));
    pending.get('screen')(); assert.equal((await screen).success, true);
    pending.get('text')(); assert.equal((await text).success, true);
    assert.equal((await requests.runSessionRequest('text', () => api.sendLocalText('follow-up'))).success, true);
    assert.match(bodies.at(-1).messages[0].content, /Image answer 2/);
    assert.doesNotMatch(JSON.stringify(bodies.at(-1).messages.slice(1)), /screen question|Image answer|image_url|Echo from image/);
    assert.ok(bodies.at(-1).messages.some(message => message.content === 'typed question'));
    const secondText = requests.runSessionRequest('text', () => api.sendLocalText('second typed question'));
    const secondScreen = requests.runSessionRequest('screen', () => api.sendLocalImage('aW1hZ2U=', 'second screen question'));
    await new Promise(resolve => setImmediate(resolve));
    pending.get('text')(); assert.equal((await secondText).success, true);
    pending.get('screen')(); assert.equal((await secondScreen).success, true);
    await requests.runSessionRequest('text', () => api.sendLocalText('follow-up'));
    assert.ok(bodies.at(-1).messages.some(message => message.content === 'second typed question'));
    assert.match(bodies.at(-1).messages[0].content, /Image answer 5/);
    await requests.runSessionRequest('text', () => api.sendLocalText('New topic. Discuss DNS.'));
    assert.doesNotMatch(JSON.stringify(bodies.at(-1).messages), /screen question|Image answer|image_url|Echo from image/);
});

test('a Vulkan startup failure falls back once to the verified CPU runner without changing the selected model', async t => {
    const started = [], stopped = [], binaries = [], bodies = [];
    let gpuFails = true;
    const native = {
        ensureNativeBinary: async (type, _progress, _signal, options) => {
            binaries.push([type, options]);
            return type === 'llama' ? options?.cpuOnly ? '/binaries/llama-b12977-cpu/llama-server.exe' : '/binaries/llama-b12977-vulkan/llama-server.exe' : '/whisper.exe';
        },
        ensureWhisperModel: async () => '/whisper', ensureLlamaModel: async () => ({ modelPath: '/model', projectorPath: '/projector' }),
        getAvailablePort: async () => 1234, getModelsDirectory: () => '/models',
        startNativeServer: options => { started.push(options); return options; },
        stopNativeServer: process => { if (process) stopped.push(process); },
        waitForServer: async (_url, process) => {
            if (!process.executablePath.includes('vulkan')) return;
            if (gpuFails) throw new Error('GPU backend failed');
            process.gpuLayers = { offloaded: 8, total: 12 };
        },
    };
    const api = loadMain('src/utils/localai.js', {
        fs: { existsSync: () => true, readdirSync: () => [] }, './native-ai-runtime': native, './sessionRequests': requests,
        './gemini': { sendToRenderer() {}, initializeNewSession: () => requests.resetSessionRequests(), saveConversationTurn() {}, saveScreenAnalysis() {} },
    }, { console: { log() {}, warn() {} }, fetch: async (_url, init) => {
        assert.equal(init.headers.Authorization, `Bearer ${started.at(-1).environment.LLAMA_API_KEY}`);
        bodies.push(JSON.parse(init.body));
        return new Response('data: {"choices":[{"delta":{"content":"Answer"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    } });
    t.after(() => { requests.closeSessionRequests(); api.closeLocalSession(); });
    const start = options => api.initializeLocalSession('my-selected-model', 'tiny.en', 'interview', '', 'en-US', options);
    assert.equal(await start({ offline: true }), true);
    assert.deepEqual(api.getLocalRuntime(), { runner: 'cpu', offline: true, fallback: 'vulkan-start-failed', gpuLayers: null });
    assert.ok(binaries.every(([, options]) => options.offline));
    assert.deepEqual(started.map(item => item.executablePath), ['/whisper.exe', '/binaries/llama-b12977-vulkan/llama-server.exe', '/binaries/llama-b12977-cpu/llama-server.exe']);
    assert.deepEqual(started[0].arguments.slice(0, 6), ['-m', '/whisper', '--host', '127.0.0.1', '--port', '1234']);
    assert.equal(started[0].arguments[6], '--request-path');
    assert.match(started[0].arguments[7], /^\/[a-f0-9]{48}$/);
    assert.ok(started[1].arguments.includes('--alias') && started[1].arguments.includes('local'));
    assert.ok(started[1].arguments.includes('-m') && started[1].arguments.includes('/model'));
    assert.ok(started[1].arguments.includes('--mmproj') && started[1].arguments.includes('/projector'));
    assert.equal(started[1].arguments[started[1].arguments.indexOf('--cors-origins') + 1], 'localhost');
    assert.match(started[1].environment.LLAMA_API_KEY, /^[a-f0-9]{64}$/);
    assert.notEqual(started[1].environment.LLAMA_API_KEY, started[2].environment.LLAMA_API_KEY);
    assert.ok(started[1].arguments.includes('--cache-reuse') && started[1].arguments.includes('256'));
    assert.ok(started[2].arguments.includes('--cache-reuse') && started[2].arguments.includes('256'), 'official b12977 CPU fallback shares the audited CLI contract');
    assert.equal(stopped[0], started[1]);
    assert.equal(binaries[2][1].cpuOnly, true);
    const question = 'Preserve my leading instructions. ' + 'x'.repeat(10000);
    const result = await requests.runSessionRequest('text', () => api.sendLocalText(question));
    assert.equal(result.success, true);
    assert.equal(result.model, 'my-selected-model');
    assert.equal(bodies[0].messages.at(-1).content, question, 'a long current question must never be silently truncated');
    assert.equal(bodies[0].model, 'local');
    assert.equal(bodies[0].stream, true);
    assert.equal(bodies[0].max_tokens, 768);
    assert.equal(bodies[0].cache_prompt, true);
    assert.deepEqual(bodies[0].chat_template_kwargs, { enable_thinking: false });
    gpuFails = false;
    assert.equal(await start({ offline: true }), true);
    assert.deepEqual(api.getLocalRuntime(), { runner: 'vulkan', offline: true, fallback: null, gpuLayers: { offloaded: 8, total: 12 } });
    assert.equal(await start({ offline: true, cpuOnly: true }), true);
    assert.deepEqual(api.getLocalRuntime(), { runner: 'cpu', offline: true, fallback: null, gpuLayers: null });
    const cpuArguments = started.at(-1).arguments;
    assert.equal(cpuArguments[cpuArguments.indexOf('--n-gpu-layers') + 1], '0');
});


test('fast local presets use a smaller native context and current Vulkan cache reuse', () => {
    const source = fs.readFileSync('src/utils/localai.js', 'utf8');
    assert.match(source, /LOCAL_FAST_CONTEXT_TOKENS = 4096/);
    assert.ok(source.includes('Qwen3\\.5-(?:0\\.8B|2B)-'));
    assert.match(source, /'--cache-reuse',\s*'256'/);
});

test('ending the audio stream discards partial local speech without stopping the voice model', async t => {
    const { geminiFixture } = require('./helpers/gemini-fixture');
    const calls = [];
    const native = {
        ensureNativeBinary: async () => '/runner', ensureWhisperModel: async () => '/whisper',
        ensureLlamaModel: async () => ({ modelPath: '/model', projectorPath: '/projector' }),
        getAvailablePort: async () => 1234, getModelsDirectory: () => '/models', startNativeServer: () => ({}),
        stopNativeServer() {}, waitForServer: async () => {},
    };
    const local = loadMain('src/utils/localai.js', {
        fs: { existsSync: () => true, readdirSync: () => [] }, './native-ai-runtime': native, './sessionRequests': requests,
        './gemini': { sendToRenderer() {}, initializeNewSession: () => requests.resetSessionRequests() },
    }, { console: { log() {}, warn() {} }, fetch: async url => { calls.push(url); return Response.json({ text: '' }); } });
    const f = geminiFixture({ local });
    t.after(() => f.close());
    assert.equal((await f.start('local', { uiEpoch: 91 })).success, true);
    const frames = (count, value) => {
        for (let i = 0; i < count; i++) local.processLocalAudio(Buffer.alloc(4800, value));
    };
    frames(9, 20);
    await f.call('audio-stream-end', { uiEpoch: 91 });
    frames(12, 0);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 0, 'silence after resume cannot transcribe pre-pause samples');
    frames(9, 20);
    await f.call('audio-stream-end', { uiEpoch: 90 });
    frames(12, 0);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 1, 'a stale stop cannot drop speech from a fresh session');
});

for (const packetBytes of [40 * 48, 100 * 48, 10, 247]) {
    test('local speech retains the quiet onset and joins a short pause with ' + packetBytes + ' byte packets', async t => {
        const uploads = [];
        const local = loadMain('src/utils/localai.js', {
            fs: { existsSync: () => true },
            './native-ai-runtime': {
                ensureNativeBinary: async () => '/runner', ensureWhisperModel: async () => '/whisper',
                ensureLlamaModel: async () => ({ modelPath: '/model', projectorPath: '/projector' }),
                getAvailablePort: async () => 1234, startNativeServer: () => ({}),
                stopNativeServer() {}, waitForServer: async () => {},
            },
            './sessionRequests': requests,
            './gemini': { sendToRenderer() {}, initializeNewSession: () => requests.resetSessionRequests() },
        }, { console: { log() {}, warn() {} }, fetch: async (_url, init) => {
            uploads.push(init.body.get('file'));
            return Response.json({ text: '' });
        } });
        t.after(() => { requests.closeSessionRequests(); local.closeLocalSession(); });
        assert.equal(await local.initializeLocalSession('model', 'tiny.en', 'assistant', ''), true);
        const segment = (ms, byte) => Buffer.alloc(ms * 48, byte);
        const input = Buffer.concat([
            segment(400, 0), segment(80, 1), segment(100, 11), segment(500, 18),
            segment(1000, 0), segment(600, 21), segment(1400, 0),
        ]);
        for (let at = 0; at < input.length; at += packetBytes) local.processLocalAudio(input.subarray(at, at + packetBytes));
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(uploads.length, 1);
        const pcm = Buffer.from(await uploads[0].arrayBuffer()).subarray(44);
        if (packetBytes % 6 !== 0) {
            local.resetLocalAudio();
            local.processLocalAudio(input);
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(uploads.length, 2);
            const full = Buffer.from(await uploads[1].arrayBuffer()).subarray(44);
            assert.equal(pcm.equals(full), true, 'the same signal must produce identical PCM for any packet boundary');
        }
        assert.ok(pcm.includes(segment(40, 1)), 'retain low-energy speech before the first loud frame');
        assert.ok(pcm.includes(segment(60, 11)), 'retain the complete first voiced packet');
        assert.ok(pcm.includes(segment(300, 21)), 'the question after the pause belongs to the same utterance');
    });
}

test('Whisper-only sessions skip noise before review or answer generation and retain quiet speech', async t => {
    const reviewed = [];
    const responses = [
        { text: '[BLANK_AUDIO]' },
        { text: '(phone ringing)' },
        { text: 'Uncertain', segments: [{ text: 'Uncertain', no_speech_prob: 0.96, avg_logprob: -1.2 }] },
        { text: 'Hello', segments: [{ text: '(music)' }, { text: 'Hello', no_speech_prob: 0.81, avg_logprob: -0.4 }] },
        { text: 'Which (music) file?' },
    ];
    const startArgs = [];
    const formats = [];
    const local = loadMain('src/utils/localai.js', {
        fs: { existsSync: () => true },
        './native-ai-runtime': {
            ensureNativeBinary: async () => '/runner', ensureWhisperModel: async () => '/whisper',
            getAvailablePort: async () => 1234,
            startNativeServer: options => { startArgs.push(options.arguments); return {}; },
            stopNativeServer() {}, waitForServer: async () => {},
        },
        './sessionRequests': requests,
        './gemini': { sendToRenderer() {} },
    }, { console: { log() {}, warn() {} }, fetch: async (_url, init) => {
        formats.push(init.body.get('response_format'));
        return Response.json(responses.shift());
    } });
    t.after(() => { requests.closeSessionRequests(); local.closeLocalSession(); });
    requests.resetSessionRequests();
    const start = model => local.initializeLocalSession(null, model, 'assistant', 'Private meeting details', 'en-US',
        { onTranscript: text => reviewed.push(text) });
    assert.ok(await start('tiny.en'));
    for (let count = responses.length; count > 0; count--) {
        local.processLocalAudio(Buffer.alloc(48000, 15));
        local.processLocalAudio(Buffer.alloc(48000 * 1.4));
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.deepEqual(reviewed, ['Hello', 'Which (music) file?']);
    assert.deepEqual(formats, Array(5).fill('verbose_json'));
    assert.ok(await start('base.en'));
    assert.ok(!startArgs.some(args => args.join(' ').includes('Private meeting details')));
    assert.ok(!startArgs[1].includes('--prompt'));
});

test('local voice keeps partial answers provisional and distinguishes generation from transcription errors', async t => {
    const events = [], turns = [];
    let finish = 'length';
    const native = {
        ensureNativeBinary: async () => '/runner', ensureWhisperModel: async () => '/whisper',
        ensureLlamaModel: async () => ({ modelPath: '/model', projectorPath: '/projector' }),
        getAvailablePort: async () => 1234, getModelsDirectory: () => '/models', startNativeServer: () => ({}),
        stopNativeServer() {}, waitForServer: async () => {},
    };
    const local = loadMain('src/utils/localai.js', {
        fs: { existsSync: () => true, readdirSync: () => [] }, './native-ai-runtime': native, './sessionRequests': requests,
        './gemini': {
            sendToRenderer: (...args) => events.push(args), initializeNewSession: () => requests.resetSessionRequests(),
            saveConversationTurn: (_, text) => turns.push(text),
        },
    }, { console: { log() {}, warn() {} }, fetch: async url => {
        if (url.endsWith('/inference')) return Response.json({ text: 'What is the total?' });
        return new Response('data: {"choices":[{"delta":{"content":"Twelve"}}]}\n\ndata: {"choices":[{"finish_reason":"' + finish + '"}]}\n\ndata: [DONE]\n\n');
    } });
    t.after(() => { requests.closeSessionRequests(); local.closeLocalSession(); });
    assert.equal(await local.initializeLocalSession('existing-model', 'tiny.en', 'interview', '', 'en-US'), true);
    for (finish of ['length', 'stop']) {
        for (let i = 0; i < 24; i++) local.processLocalAudio(Buffer.alloc(4800, i < 9 ? 20 : 0));
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.deepEqual(turns, ['Twelve']);
    assert.ok(events.some(([name, text]) => name === 'update-status' && text.startsWith('Voice answer error')));
    const cards = events.filter(([name]) => ['new-response', 'update-response'].includes(name));
    assert.deepEqual(cards.map(([, , meta]) => meta.incomplete), [true, true, false]);
});
