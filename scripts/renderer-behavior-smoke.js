// Runs inside the real sandboxed Electron renderer. Provider replies are mocked;
// storage, knowledge, practice and review IPC use their real main-process handlers.
const { extendedWindowsAcceptance } = require('./windows-acceptance');
async function rendererBehaviorSmoke() {
    const measurements = {};
    const checks = [];
    const verify = (condition, label) => { if (!condition) throw new Error(label); checks.push(label); };
    const settle = async element => { await element.updateComplete; await new Promise(resolve => setTimeout(resolve, 25)); };
    const waitUntil = async (condition, timeoutMs = 2000) => {
        for (let n=0;n<Math.ceil(timeoutMs/20);n++) { if (condition()) return; await new Promise(resolve=>setTimeout(resolve,20)); }
        const view=document.querySelector('context-halo-app')?.shadowRoot?.querySelector('assistant-view');
        const sizes=[...(view?.shadowRoot?.children || [])].filter(e=>e.tagName!=='STYLE').map(e=>[e.className,e.clientHeight]);
        throw new Error('Renderer condition did not settle after '+checks.join(', ')+'; viewport='+innerWidth+'x'+innerHeight+'; layout='+JSON.stringify(sizes));
    };
    // Exercise the real bundled worklet and MessagePort in sandboxed Electron,
    // using an oscillator rather than claiming physical microphone acceptance.
    const audio = new AudioContext({ sampleRate: 16000 });
    let oscillator;
    let processor;
    try {
        await audio.audioWorklet.addModule('./utils/audioCaptureWorklet.js');
        processor = new AudioWorkletNode(audio, 'context-halo-audio-capture', {
            processorOptions: { samplesPerChunk: 640 },
            channelCount: 1, channelCountMode: 'explicit',
        });
        let messages = 0;
        let bytes = 0;
        processor.port.onmessage = event => {
            messages++; bytes = event.data.pcm.byteLength;
            processor.port.postMessage({ ack: event.data.sequence });
        };
        oscillator = audio.createOscillator();
        oscillator.connect(processor); processor.connect(audio.destination);
        oscillator.start(); await audio.resume();
        await waitUntil(() => messages >= 2, 8000);
        verify(bytes === 1280, 'Real AudioWorklet emits acknowledged 40 ms / 16 kHz Gemini PCM chunks');
    } finally {
        try { oscillator?.stop(); oscillator?.disconnect(); processor?.disconnect(); } catch {}
        processor?.port.close(); await audio.close();
    }
    const app = document.querySelector('context-halo-app');
    const api = window.contextHalo;
    await waitUntil(()=>app._storageLoaded);
    app.currentView='assistant'; app._sessionStarted=true; app.providerState='ready';
    app.captureState={state:'ready',screen:true,audioReady:true,microphone:true};
    app._setLifecycle('active','Controlled renderer fixture - no live account or device'); await settle(app);
    const ipc=window.electronAPI;
    const call=async(channel,...args)=>{const result=await ipc.invoke(channel,...args);if(!result?.success)throw new Error(channel+': '+result?.error);return result.data;};
    const text='The data pipeline uses idempotent ingestion to prevent duplicate events. Atomic checkpoints record the last committed offset so interrupted jobs resume safely. Partitioned tables and bounded retries improve recovery without silently discarding records.';
    const knowledgeDoc=await call('knowledge:add-text','Smoke test data pipeline',text);
    const assistant=app.shadowRoot.querySelector('assistant-view');
    await settle(assistant);
    const root=assistant.shadowRoot;
    const input=root.querySelector('#textInput');
    const button=root.querySelector('.send-btn');
    verify(input?.tagName==='TEXTAREA' && button,'Multiline composer and Send button render');
    await assistant.openTools(); await settle(assistant);
    verify(root.querySelector('.tools-dialog').open, 'Secondary workspace is a native modal');
    verify(root.activeElement?.matches('.tools-tab[aria-pressed="true"]'), 'Tools focuses the current tab, keeping End off the Enter path');
    const beforeShortcut = assistant.handleScreenAnswer;
    let behindDialog = 0;
    try {
        assistant.handleScreenAnswer = () => { behindDialog++; };
        api.handleShortcut('ctrl+enter');
        verify(behindDialog === 0, 'Primary shortcut respects modal ownership');
    } finally { assistant.handleScreenAnswer = beforeShortcut; }
    assistant.toolsTab='actions'; await settle(assistant);
    verify(Boolean(root.querySelector('.phase3-capture-tools')), 'Capture actions remain reachable in their workspace');
    root.querySelector('.phase3-context-toggle').click(); await settle(assistant);
    verify(Boolean(root.querySelector('.phase3-context-inspector')), 'Context inspector remains independent of transcript rendering');
    root.querySelector('.phase3-transcript-toggle').click(); await settle(assistant);
    verify(Boolean(root.querySelector('.phase3-transcript-history')), 'Transcript controls remain reachable in a full panel');
    assistant.closeTools(); await settle(assistant);
    const setDraft=async text=>{ input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));await settle(assistant); };
    const original=api.sendTextMessage;
    try {
        let release;
        let calls=0;
        api.sendTextMessage=()=>{calls++;return new Promise(resolve=>{release=resolve;});};
        const targets = () => ['.attach-area', '.analyze-btn', '.copy-answer', '.tools-open', '#textInput', '.send-btn'].flatMap(selector => {
            const box = root.querySelector(selector).getBoundingClientRect();
            return [box.left + box.width / 2, box.top + box.height / 2];
        });
        app.addNewResponse('Earlier answer');
        await settle(app);
        const anchors = targets();
        const provider = app.providerMode;
        try {
            app.addNewResponse('Latest answer');
            app.providerMode = 'freeai';
            app.pendingSpeech = { requestId: 'held-example', text: 'Synthetic speech for review' };
            await settle(app);
            assistant.copyStatus = 'Copy failed';
            assistant.sending = assistant.isAnalyzing = true;
            await settle(assistant);
            verify(targets().every((value, i) => Math.abs(value - anchors[i]) <= 1),
                'Navigation, speech approval, cancellation and copy feedback preserve control positions');
        } finally {
            assistant.copyStatus = '';
            assistant.sending = assistant.isAnalyzing = false;
            app.providerMode = provider;
            app.pendingSpeech = null;
            await settle(app);
        }
        app.currentResponseIndex=0;
        await setDraft('First question'); button.click(); await settle(assistant);
        verify(app.currentResponseIndex===app.responses.length-1,'New typed question returns to the newest response');
        await waitUntil(()=>root.querySelector('#responseContainer').clientHeight>=100);
        verify(root.querySelector('#responseContainer').clientHeight>=100,'Default HUD reserves a usable answer area');
        verify(assistant.sending && !button.disabled && button.textContent.trim()==='Cancel message' && calls===1,'Pending send exposes Cancel message');
        app.addNewResponse('Unrelated voice answer',{requestId:'voice-smoke',kind:'voice'});
        await settle(app);
        verify(assistant.sending,'Voice output does not complete a typed request');
        input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
        verify(calls===1,'Repeated Enter cannot duplicate an active request');
        await setDraft('Next unsent draft'); release({success:true,text:'Response'}); await waitUntil(()=>!assistant.sending);await settle(assistant);
        verify(input.value==='Next unsent draft','In-flight response preserves a newer draft');
        const originalCancel = assistant.onCancelText;
        try {
            button.click(); await settle(assistant);
            assistant.onCancelText = async () => { release({ success:false, cancelled:true, error:'Request cancelled.' }); return { success:true }; };
            verify(root.querySelector('.turn-clock')?.textContent.includes('Esc'), 'An active request displays elapsed time and the cancel shortcut');
            window.dispatchEvent(new KeyboardEvent('keydown',{ key:'Escape', cancelable:true }));
            await waitUntil(()=>!assistant.sending); await settle(assistant);
            verify(!root.querySelector('.turn-clock'), 'The elapsed clock closes when a request is cancelled');
            verify(input.value==='Next unsent draft' && app._requestOwners.text.outcome==='cancelled' && !app.requestError, 'Cancel message preserves the draft and clears owned recovery');
        } finally { assistant.onCancelText = originalCancel; }
        api.sendTextMessage=async()=>({success:false,error:'Mock quota exceeded'});
        button.click();await waitUntil(()=>assistant.sendError);await settle(assistant);
        verify(input.value==='Next unsent draft' && assistant.sendError.includes('Mock quota exceeded') && app.requestError?.message.includes('Mock quota exceeded'),'Failed send retains draft and exposes its owned recovery error');
        api.sendTextMessage=async()=>{calls++;return {success:true,text:'Done',model:'controlled-test-model',metrics:{firstTextMs:10,totalMs:50,usage:{inputTokens:7,outputTokens:3}}};};
        const before=calls;
        input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',shiftKey:true,bubbles:true,cancelable:true}));
        input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}));
        verify(calls===before,'Shift+Enter and IME composition do not send');
        button.click();await waitUntil(()=>!assistant.sending && !assistant.draft);await settle(assistant);
        verify(input.value==='','Successful send clears the submitted draft');
        verify(!app.requestError && !assistant.sendError, 'Successful text retry removes the obsolete banner and Retry action');
        await app.openSessionDetails(); await settle(app);
        const diagnostics = app.shadowRoot.querySelector('.session-details').textContent;
        verify(diagnostics.includes('controlled-test-model') && diagnostics.includes('First text: 0.01 s') && diagnostics.includes('Provider-reported tokens:'), 'Session details show actual request timings and provider token metadata');
        app.closeSessionDetails(); await settle(app);
        const originalCapture = api.captureManualScreenshot;
        try {
            api.captureManualScreenshot = async () => ({success:false,error:'Controlled screen failure'});
            await assistant.handleScreenAnswer(); await settle(assistant);
            verify(app.requestError?.operation === 'screen' && assistant.analysisError.includes('Controlled screen failure'), 'Screen failure has screen-owned recovery');
            api.captureManualScreenshot = async () => ({success:true,text:'Controlled screen answer'});
            await app.retryRequest(); await settle(assistant);
            verify(!app.requestError && !assistant.analysisError, 'Successful screen Retry removes its obsolete banner and action');
        } finally { api.captureManualScreenshot = originalCapture; }
        const originalPreview = api.previewRegion;
        try {
            const frames = [], submissions = [];
            api.previewRegion = async provider => {
                const canvas = document.createElement('canvas');
                canvas.width = 320; canvas.height = 160;
                const context = canvas.getContext('2d');
                context.fillStyle = '#ffffff'; context.fillRect(0, 0, 320, 160);
                context.fillStyle = '#162638'; context.font = '16px sans-serif';
                context.fillText('Order #214     Total   $108', 20, 38);
                context.fillText('Order #214     Total   $108', 20, 68);
                const lifetime = new AbortController();
                frames.push(canvas);
                return { provider, canvas, signal: lifetime.signal, discard() { lifetime.abort(); canvas.width = 0; } };
            };
            api.captureManualScreenshot = async (_quality, options) => {
                submissions.push(options);
                return submissions.length === 1 ? { success: false, error: 'Controlled limit' } : { success: true, text: 'Done' };
            };
            await setDraft('Why use idempotent ingestion?');
            verify(root.querySelector('.attach-area').textContent.trim() === 'Preview area'
                && root.querySelector('.analyze-btn').textContent.trim() === 'Send screen now', 'Screen actions identify immediate submission');
            root.querySelector('.attach-area').click();
            await waitUntil(() => root.querySelector('.preview-dialog')?.open && !assistant.regionSelecting);
            const dialog = root.querySelector('.preview-dialog');
            verify(dialog.querySelector('textarea').value === input.value && frames.length === 1, 'Preview area shows one frame and the existing question');
            const canvas = frames[0];
            const sample = () => canvas.getContext('2d').getImageData(161, 81, 1, 1).data[0];
            canvas.focus();
            for (const key of [' ', 'ArrowRight', 'ArrowDown', ' ']) canvas.dispatchEvent(new KeyboardEvent('keydown', { key }));
            verify(sample() === 0, 'Keyboard mask changes the outgoing canvas pixels');
            dialog.querySelector('.preview-actions button').click();
            verify(sample() === 255, 'Reset masks restores the original crop');
            api.handleShortcut('ctrl+enter');
            verify(!submissions.length, 'Instant capture shortcut is blocked during preview');
            dialog.querySelector('header button').click();
            await waitUntil(() => dialog.querySelector('.source-hit'));
            dialog.querySelector('.source-hit').click();
            await waitUntil(() => dialog.querySelector('.source-text'));
            verify(dialog.querySelector('.source-text').textContent === text && dialog.querySelector('.preview-submit').disabled
                && !submissions.length, 'Find source previews a real local excerpt without sending the crop');
            dialog.querySelector('.source-picker .copy-btn').click();
            await settle(assistant);
            verify(!dialog.querySelector('.crop-pane').hidden && !assistant.attachment, 'Returning to the crop adds no source by default');
            dialog.querySelector('.question-pane .copy-btn').click();
            await settle(assistant);
            verify(!frames[0].width && !submissions.length && input.value.length, 'Cancel clears pixels locally and keeps the question');
            await assistant.attachArea();
            const question = root.querySelector('#area-question');
            question.value = 'Does order 214 appear twice?';
            question.dispatchEvent(new Event('input', { bubbles: true }));
            await assistant.submitPreview();
            await settle(assistant);
            verify(input.value === question.value && !frames[1].width && submissions[0].question === question.value, 'Failed crop requests keep the revised draft and release the frame');
            await app.retryRequest(); await settle(assistant);
            verify(submissions.length === 1 && frames.length === 3 && assistant.preview?.canvas === frames[2], 'Retry requires another reviewed crop before sending');
            await assistant.submitPreview(); await settle(assistant);
            verify(!input.value && !app.requestError && !frames[2].width, 'Successful crop question clears the draft and error');
        } finally { api.previewRegion = originalPreview; api.captureManualScreenshot = originalCapture; }
        app.addNewResponse('Typed start',{requestId:'text-smoke',kind:'text'});
        app.addNewResponse('Screen start',{requestId:'screen-smoke',kind:'screen'});
        app.updateCurrentResponse('Typed final',{requestId:'text-smoke'});
        app.updateCurrentResponse('Screen final',{requestId:'screen-smoke'});
        verify(app.responses.includes('Typed final') && app.responses.includes('Screen final'),'Concurrent response cards stay isolated');
        const interrupted = { requestId: 'freeai-partial', kind: 'text', incomplete: true };
        app.addNewResponse('Unconfirmed text', interrupted);
        app.currentResponseIndex = app.responses.length - 1;
        await settle(app); await settle(assistant);
        const copyButton = () => root.querySelector('.response-toolbar > .copy-btn:last-child');
        verify(root.querySelector('.unfinished')?.textContent.includes('Incomplete') && copyButton()?.disabled,
            'Unconfirmed streams label the current answer and disable Copy');
        app.updateCurrentResponse('Confirmed answer', { ...interrupted, incomplete: false,
            requestedModel: 'auto/chat:free', reportedModel: 'fixture/model' });
        await settle(app); await settle(assistant);
        verify(root.querySelector('.route-note')?.textContent.includes('Requested auto/chat:free · Reported fixture/model'),
            'Answer identifies the requested route and reported model separately');
        verify(!root.querySelector('.unfinished') && !copyButton().disabled, 'A confirmed answer enables Copy');
        app.addNewResponse('<script>window.__unsafe=true</script><img src=x onerror="window.__unsafe=true"><svg onload="window.__unsafe=true"></svg><a href="javascript:alert(1)" onclick="alert(1)">unsafe</a>\n\n**Safe**',{requestId:'sanitize-smoke'});
        app.currentResponseIndex=app.responses.length-1;await settle(app);await settle(assistant);
        const response=root.querySelector('#responseContainer');
        verify(!response.querySelector('script,img,svg,[onclick],[onerror],a[href^="javascript"]') && !window.__unsafe
            && response.textContent.includes('<script>') && response.querySelector('strong')?.textContent==='Safe', 'Rendered Markdown displays raw HTML as text and preserves Markdown formatting');
    } finally { api.sendTextMessage=original;app._sessionStarted=false;app._setLifecycle('idle','Fixture complete'); }
    // Exercise the real Home controls and persistence. Only the final provider
    // launch callback is controlled: smoke must not download models or use keys.
    const originalMode = (await api.storage.getPreferences()).providerMode;
    try {
        app.currentView = 'main'; await settle(app);
        let home = app.shadowRoot.querySelector('main-view');
        await waitUntil(() => home && !home._configurationLoading);
        await settle(home);
        const captureContext = await import(new URL('./utils/contextCaptureRenderer.js', document.baseURI).href);
        await captureContext.refreshCaptureSources();
        await settle(home);
        const originalSource = captureContext.selectionKey(captureContext.getContextState().captureState);
        const newSource = originalSource === 'primary-display' ? 'active-display' : 'primary-display';
        const chooseCapture = async key => {
            const picker = home.shadowRoot.querySelector('#captureSource');
            if (![...picker.options].some(option => option.value === key)) throw new Error('Capture dropdown is missing ' + key);
            picker.value = key;
            picker.dispatchEvent(new Event('change', { bubbles: true }));
            await waitUntil(() => captureContext.selectionKey(captureContext.getContextState().captureState) === key);
            await settle(home);
        };
        await chooseCapture(newSource);
        const savedSource = (await api.storage.getPreferences()).captureSource;
        verify(captureContext.selectionKey(savedSource) === newSource && home.shadowRoot.querySelector('#captureSource').value === newSource,
            'Home capture dropdown saves the selected display through sandboxed IPC');
        const missingSource = { kind: 'screen', displayId: '9000001', sourceId: 'screen:9000001:0', label: 'Disconnected monitor fixture' };
        const savedMissing = await window.electronAPI.invoke('context-capture:set-source', missingSource);
        await captureContext.refreshCaptureSources();
        await settle(home);
        const missingOption = home.shadowRoot.querySelector('#captureSource').selectedOptions[0];
        verify(savedMissing.success && missingOption?.value === 'screen:9000001' && missingOption.disabled && missingOption.textContent.includes('(unavailable)'),
            'Home visibly retains a disconnected display without selecting another source');
        await chooseCapture(originalSource);
        const select = home.shadowRoot.querySelector('#provider-choice');
        select.value = 'local'; select.dispatchEvent(new Event('change', { bubbles: true }));
        await home._configurationWrites; await settle(home);
        verify(home._mode === 'local' && (await api.storage.getPreferences()).providerMode === 'local', 'Home provider dropdown selects and persists Local AI without a platform shim');
        let starts = 0;
        home.onStart = () => { starts++; };
        home.shadowRoot.querySelector('.start-button').click();
        await waitUntil(() => starts === 1);
        verify(!home._keyError, 'Local AI Start reaches session launch without a cloud API key');
        app.currentView = 'help'; await settle(app);
        app.currentView = 'main'; await settle(app);
        home = app.shadowRoot.querySelector('main-view');
        await waitUntil(() => home && !home._configurationLoading); await settle(home);
        verify(home._mode === 'local', 'Home reload retains the Local AI provider choice');
        home.onStart = () => { starts++; };
        home.shadowRoot.querySelector('.start-button').click();
        await waitUntil(() => starts === 2);
        const providerChoice = home.shadowRoot.querySelector('#provider-choice');
        providerChoice.value = 'freeai'; providerChoice.dispatchEvent(new Event('change', { bubbles: true }));
        await home._configurationWrites; await settle(home);
        const speech = home.shadowRoot.querySelector('#freeai-speech');
        verify((await api.storage.getPreferences()).providerMode === 'freeai' && speech?.value === 'local'
            && home.shadowRoot.querySelector('#whisper-model') && home.shadowRoot.querySelector('#provider-api-key')?.type === 'password'
            && !home._freeaiShareContext, 'FreeAI defaults to local Whisper and private session notes');
        const guardPanel = home.shadowRoot.querySelector('.usage-guard');
        verify(guardPanel && getComputedStyle(guardPanel).backgroundColor === getComputedStyle(document.documentElement).getPropertyValue('--bg-app').trim(),
            'Cloud usage guidance retains a readable backing on transparent Home');
        const speechPicker = home.shadowRoot.querySelector('#whisper-model');
        const originalSpeech = speechPicker.value;
        speechPicker.value = 'parakeet-v3';
        speechPicker.dispatchEvent(new Event('change', { bubbles: true }));
        await home._configurationWrites; await settle(home);
        verify((await api.storage.getPreferences()).whisperModel === 'parakeet-v3'
            && home.shadowRoot.textContent.includes('672 MB'), 'Parakeet is an explicit, persisted selection before download');
        speechPicker.value = originalSpeech;
        speechPicker.dispatchEvent(new Event('change', { bubbles: true }));
        await home._configurationWrites; await settle(home);
        const routing = home.shadowRoot.querySelector('#freeai-route');
        const review = home.shadowRoot.querySelector('#freeai-review');
        verify(routing?.value === 'coding' && !review?.checked, 'FreeAI preserves Coding and the existing speech default');
        routing.value = 'smart'; routing.dispatchEvent(new Event('change', { bubbles: true }));
        review.click();
        await home._configurationWrites; await settle(home);
        const smart = await api.storage.getPreferences();
        verify(smart.freeaiRoute === 'smart' && smart.freeaiReviewSpeech && home.shadowRoot.textContent.includes('/reason')
            && !home.shadowRoot.querySelector('#freeai-vision') && home.shadowRoot.textContent.includes('Screenshots always use Coding'), 'Smart and transcript review persist without fetching models');
        const summary = home.shadowRoot.querySelector('.session-summary')?.textContent;
        verify(summary?.includes('FreeAI Smart') && summary.includes('Screens use Coding')
            && (summary.includes('Audio off') || summary.includes('with review')), 'Home summarizes the effective FreeAI model and audio path');
        routing.value = 'coding'; routing.dispatchEvent(new Event('change', { bubbles: true }));
        review.click();
        await home._configurationWrites; await settle(home);
        speech.value = 'groq'; speech.dispatchEvent(new Event('change', { bubbles: true }));
        await home._configurationWrites; await settle(home);
        verify((await api.storage.getPreferences()).freeaiSpeech === 'groq' && !home.shadowRoot.querySelector('#whisper-model'),
            'The explicit Groq speech choice persists through the sandboxed bridge');
        speech.value = 'local'; speech.dispatchEvent(new Event('change', { bubbles: true }));
        await home._configurationWrites; await settle(home);
        home._groqCatalogError = 'Groq catalog error fixture';
        providerChoice.value = 'mistral'; providerChoice.dispatchEvent(new Event('change', { bubbles: true }));
        await home._configurationWrites; await settle(home);
        verify(home._mode === 'mistral' && (await api.storage.getPreferences()).providerMode === 'mistral', 'Home selects and persists the independent Mistral provider');
        verify(home.shadowRoot.querySelector('#mistral-model')?.options.length === 5
            && [...home.shadowRoot.querySelector('#mistral-model').options].some(option => option.value === 'mistral-large-4-0')
            && !home.shadowRoot.querySelector('.advanced-models'), 'Mistral offers five explicit pinned text/vision models including Large 4 without a Groq catalog');
        const mistralChoice = home.shadowRoot.querySelector('#mistral-model');
        const originalMistralModel = (await api.storage.getConfig()).mistralModel;
        mistralChoice.value = 'ministral-8b-2512'; mistralChoice.dispatchEvent(new Event('change', { bubbles: true }));
        await home._configurationWrites; await home.updateComplete;
        verify((await api.storage.getConfig()).mistralModel === 'ministral-8b-2512', 'Explicit Mistral model choice persists through sandboxed IPC');
        home.sessionActive = true; await home.updateComplete;
        verify(home.shadowRoot.querySelector('#mistral-model').disabled, 'Mistral model selection is locked during a session');
        verify(home.shadowRoot.querySelector('#responseMode')?.disabled
            && home.shadowRoot.querySelector('.session-summary')?.textContent.includes('ministral-8b-2512'),
            'During a session the response style is locked and the chosen model stays visible');
        home.sessionActive = false; await home.updateComplete;
        await home._saveMistralModel(originalMistralModel);
        verify(home.shadowRoot.querySelector('#provider-api-key')?.type === 'password', 'Mistral key input remains masked');
        verify(!home.shadowRoot.textContent.includes('Groq catalog error fixture'), 'Mistral does not show another provider\'s catalog failure');
        app.requestError = { operation: 'screen', category: 'transient', model: 'gemini-3.8-flash', httpStatus: 503, message: 'Controlled provider error fixture' };
        await settle(app);
        const error = app.shadowRoot.querySelector('.request-error-message');
        verify(error?.textContent === 'Controlled provider error fixture' && !error.closest('details'), 'Provider request errors are readable without expanding details');
        app.requestError = null;
        const originalProvider = app.providerMode;
        const originalOpenLink = app.handleExternalLinkClick;
        try {
            app.providerMode = 'mistral';
            app.requestError = { operation: 'screen', category: 'rate-or-quota', httpStatus: 429, providerCode: '1300', providerType: 'rate_limited', rateLimits: { requestsPerMinute: 0, remainingRequestsPerMinute: 0 }, message: 'Controlled Mistral limit fixture' };
            let openedUrl = '';
            app.handleExternalLinkClick = async url => { openedUrl = url; };
            await settle(app);
            const details = app.shadowRoot.querySelector('.session-details');
            verify(details.textContent.includes('Provider code: 1300') && details.textContent.includes('rate_limited') && details.textContent.includes('reset time is unknown'), 'Mistral limit diagnostics preserve safe code and unknown retry time');
            verify(details.textContent.includes('Effective request limit: 0/min'), 'Mistral zero runtime allowance remains visible');
            verify(details.textContent.includes('Google Search is unavailable for Mistral') && !details.textContent.includes('Google decides'), 'Mistral session details exclude Gemini-only Search instructions');
            [...details.querySelectorAll('button')].find(button => button.textContent === 'Open Mistral limits').click();
            await settle(app);
            verify(openedUrl === 'https://admin.mistral.ai/plateforme/limits', 'Mistral limit recovery opens the official account limits page');
        } finally {
            app.providerMode = originalProvider;
            app.handleExternalLinkClick = originalOpenLink;
            app.requestError = null;
        }
    } finally {
        await api.storage.updatePreference('providerMode', originalMode || 'groq');
        app.currentView = 'assistant'; await settle(app);
    }
    const knowledgeStart = performance.now();
    const hits=await call('knowledge:search','idempotent ingestion');
    measurements.oneSourceKnowledgeIpcMs = performance.now() - knowledgeStart;
    verify(hits.some(hit=>hit.text.includes('idempotent')),'Knowledge add and retrieval use real IPC');
    const { documentId, chunkId } = hits[0];
    const { title, version } = await call('knowledge:excerpt', documentId, chunkId);
    app.addNewResponse('See [S1] or [S9]', { requestId: 'source-smoke', kind: 'text', sources: [{ documentId, chunkId, title, version }] });
    app.currentResponseIndex = app.responses.length - 1;
    await settle(app);
    const sourceView = app.shadowRoot.querySelector('assistant-view');
    await settle(sourceView);
    const sources = sourceView.shadowRoot.querySelector('.answer-sources');
    const detail = sources.querySelector('details');
    verify(sources.querySelectorAll('details').length === 1 && sources.textContent.includes('Cited [S1]') && sources.textContent.includes('source number'), 'Only the supplied reference can be opened');
    detail.open = true;
    await waitUntil(() => detail.textContent.includes('idempotent'));
    verify(detail.textContent.includes('Line 1'), 'The answer opens the original lines through real IPC');
    detail.open = false;
    const practice=await call('practice:generate',{sourceType:'knowledge',documentIds:[knowledgeDoc.id],count:2});
    verify(practice.questions.length>0,'Practice generation creates source-grounded questions');
    const grade=await call('practice:grade',practice.setId,practice.questions[0].id,text);
    verify(Number.isFinite(grade.score) && typeof grade.reference==='string','Practice grading returns score and reference');
    await call('knowledge:set-enabled',knowledgeDoc.id,false);
    detail.open = true;
    await waitUntil(() => detail.textContent.includes('Source unavailable'));
    verify(!detail.textContent.includes('idempotent'), 'A disabled source cannot be reopened on an older answer');
    verify((await call('knowledge:search','idempotent ingestion')).length===0,'Disabled knowledge is excluded from retrieval');
    const sessionId='1234567890123';
    await call('storage:save-session',sessionId,{profile:'meeting',liveTranscript:[{text,provider:'gemini',timestamp:1}],markers:[{type:'decision',timestamp:1,transcript:'Test the deployment.'}],sessionPack:{title:'Smoke session'}});
    await call('storage:save-session',sessionId,{conversationHistory:[{transcription:'What is next?',ai_response:'Test the deployment.'}]});
    const saved=await call('storage:get-session',sessionId);
    verify(saved.liveTranscript.length===1 && saved.markers.length===1 && saved.sessionPack.title==='Smoke session','Session updates preserve transcript, markers and context pack');
    const review=await call('review:get',sessionId);
    verify(Boolean(review && typeof review==='object'),'Session review reads persisted context');
    const historyStart = performance.now();
    app.navigate('history'); await app.updateComplete;
    const historyView = app.shadowRoot.querySelector('history-view');
    await waitUntil(() => !historyView.loading);
    await historyView.updateComplete;
    measurements.oneSessionHistoryOpenMs = performance.now() - historyStart;
    verify(historyView.sessions.some(session => session.title === 'Smoke session'), 'Saved titles arrive in History list metadata');
    historyView.searchQuery = 'Smoke session'; await settle(historyView);
    verify(historyView.shadowRoot.querySelector('.session-profile')?.textContent === 'Smoke session', 'History titles are primary labels and searchable');
    historyView.searchQuery = 'nonexistent session fixture'; await settle(historyView);
    verify(historyView.shadowRoot.textContent.includes('No sessions match'), 'Filtered-empty history is specific to the query');
    const originalHistoryRead = api.storage.getAllSessions;
    api.storage.getAllSessions = async () => { throw new Error('Controlled read failure'); };
    try {
        await historyView.loadSessions(); await settle(historyView);
        verify(historyView.sessions.length === 1 && Boolean(historyView.loadError), 'Transient History failure preserves the last loaded list');
    } finally { api.storage.getAllSessions = originalHistoryRead; }
    await historyView.loadSessions(); historyView.searchQuery = ''; await settle(historyView);
    await historyView.openSession(sessionId); await settle(historyView);
    verify(historyView.shadowRoot.querySelector('.back-btn')?.getAttribute('aria-label') === 'Back to session history', 'History Back has an accessible action name');
    verify((await ipc.invoke('storage:get-session','../escape')).success===false,'IPC rejects invalid session paths');
    app.navigate('main');await settle(app);
    const home=app.shadowRoot.querySelector('main-view'); await settle(home);
    const cloudOptions = [...home.shadowRoot.querySelectorAll('.cloud-context input')];
    verify(cloudOptions.length === 2 && cloudOptions.every(option => !option.checked), 'Hosted knowledge and clipboard sharing start off');
    const { renderModelPicker } = await import('./utils/dynamicModelRegistryRenderer.js');
    const { render } = await import('./assets/lit-core-3.3.3.min.js');
    const picker = document.createElement('div');
    render(renderModelPicker({}, { label: 'Model selection fixture', value: 'second',
        preferred: [{ id: 'first' }, { id: 'second' }], onSave() { throw new Error('Rendering must not save a model'); } }), picker);
    verify(picker.querySelector('select').value === 'second', 'Initial model picker displays the saved model rather than the first catalog option');
    const deprecated = { id: 'gemini-3.7-flash', capabilityLabel: 'Deprecated · Google routes requests to gemini-3.8-flash; select a current model explicitly' };
    render(renderModelPicker({}, { label: 'Model selection fixture', value: deprecated.id, currentModel: deprecated,
        preferred: [{ id: 'gemini-3.8-flash' }], onSave() { throw new Error('Rendering must not save a model'); } }), picker);
    verify(picker.querySelector('select').value === deprecated.id && picker.textContent.includes('Selected model: Deprecated'), 'Deprecated saved model stays selected and shows its provider redirect warning');
    render(renderModelPicker({}, { label: 'Model selection fixture', value: 'saved-private-model',
        preferred: [{ id: 'gemini-3.8-flash' }], onSave() { throw new Error('Rendering must not save a model'); } }), picker);
    const retainedModel = picker.querySelector('select');
    verify(retainedModel.value === 'saved-private-model' && retainedModel.selectedOptions[0].textContent.includes('(saved model)')
        && picker.querySelector('[role="status"]').textContent.includes('Refresh available models to check access'),
        'An out-of-catalog model stays selected and explains how to check access');
    render(home._renderProfileSelector.call({ selectedProfile: 'meeting', _handleProfileChange() {} }), picker);
    verify(picker.querySelector('select').value === 'meeting', 'Initial profile picker displays a saved nondefault profile');
    render(home.renderPreparation(), picker);
    const { getRealtimeState } = await import('./utils/realtimeContextRenderer.js');
    verify(picker.querySelector('#responseMode').value === getRealtimeState().responseMode, 'Initial response style picker matches the actual saved request mode');
    const customModel = home._useCustomLocalLlmModel;
    try {
        home._useCustomLocalLlmModel = true;
        render(home._renderLocalMode(), picker);
        verify(picker.querySelector('#local-model').value === 'custom', 'Initial Local AI picker preserves a custom model selection');
    } finally { home._useCustomLocalLlmModel = customModel; }
    const savedLocalSettings = await api.storage.getPreferences();
    const savedGeminiConfig = await api.storage.getConfig();
    const savedHttpModel = savedGeminiConfig.geminiHttpModel;
    const savedScreenModel = (await api.storage.getConfig()).geminiScreenModel;
    const savedScreenUi = { _geminiCatalog: home._geminiCatalog, _geminiScreenModel: home._geminiScreenModel, _geminiHttpModel: home._geminiHttpModel, _geminiLiveModel: home._geminiLiveModel };
    try {
        await api.storage.updateConfig('geminiHttpModel', 'gemini-2.5-flash-lite');
        verify((await api.storage.getConfig()).geminiHttpModel === 'gemini-2.5-flash-lite', 'Gemini HTTP selection survives a real storage round trip');
        home._geminiHttpModel = 'gemini-2.5-flash-lite';
        home._geminiScreenModel = 'same-as-text';
        home._geminiCatalog = { all: [{ id: 'gemini-4-live' }], screen: [], live: [{ id: 'gemini-4-live' }], textLive: [{ id: 'gemini-4-live' }], screenLive: [{ id: 'gemini-4-live' }] };
        render(home._renderHostedProvider('gemini'), picker);
        const screenModel = picker.querySelector('#screen-analysis-model');
        verify(screenModel?.value === 'same-as-text' && [...screenModel.options].some(option => option.value === 'gemini-4-live'), 'Gemini Live screen analysis is an explicit model choice');
        screenModel.value = 'gemini-4-live'; screenModel.dispatchEvent(new Event('change', { bubbles: true }));
        await home._configurationWrites;
        const screenConfig = await api.storage.getConfig();
        verify(screenConfig.geminiScreenModel === 'gemini-4-live' && screenConfig.geminiHttpModel === 'gemini-2.5-flash-lite', 'Screen model selection persists without changing typed requests');
        const textModel = picker.querySelector('#text-model');
        verify([...textModel.options].some(option => option.value === 'gemini-4-live'), 'Gemini Live is available for typed questions');
        textModel.value = 'gemini-4-live'; textModel.dispatchEvent(new Event('change', { bubbles: true }));
        await home._configurationWrites;
        verify((await api.storage.getConfig()).geminiHttpModel === 'gemini-4-live', 'Typed Live selection persists through the sandboxed preload');
        picker.querySelector('#use-gemini-live-models').click();
        await home._configurationWrites;
        const liveConfig = await api.storage.getConfig();
        verify(liveConfig.geminiLiveModel === 'gemini-4-live' && liveConfig.geminiHttpModel === 'gemini-4-live' && liveConfig.geminiScreenModel === 'same-as-text', 'Live preset atomically configures voice, typed questions and screens');
        const invalidModels = await ipc.invoke('storage:set-gemini-models', { geminiLiveModel: 'gemini-4-live-translate', geminiHttpModel: 'gemini-4-live', geminiScreenModel: 'same-as-text' });
        verify(invalidModels.success === false && (await api.storage.getConfig()).geminiLiveModel === 'gemini-4-live', 'Main process rejects a translation-only model without partial persistence');
        await api.storage.updatePreference('localBackend', 'cpu');
        await api.storage.updatePreference('localOffline', true);
        await api.storage.updatePreference('providerMode', 'local');
        const preferences = await api.storage.getPreferences();
        render(home._renderLocalRuntimeControls.call({ _localOffline: preferences.localOffline, _localBackend: preferences.localBackend }), picker);
        verify(picker.querySelector('#local-offline').checked && picker.querySelector('#local-backend').value === 'cpu', 'Local AI shows the persisted Offline and CPU settings');
        const update = await ipc.invoke('updates:check');
        verify(update.data?.status === 'offline', 'Offline skips release checks');
        const discovery = await ipc.invoke('provider-models:list', 'gemini', true);
        const hosted = await ipc.invoke('initialize-gemini', '', 'interview', 'en-US', 'byok');
        verify(discovery.code === 'OFFLINE_MODE', 'Offline blocks cloud discovery');
        verify(hosted.error !== 'Untrusted renderer', 'Packaged main frame can reach the session handler');
        verify(hosted.code === 'OFFLINE_MODE', 'Offline blocks cloud initialization');
        const emptyCache = await ipc.invoke('initialize-local', 'fixture/model:Q4', 'tiny.en', 'interview', '', 'en-US');
        verify(emptyCache.success === false && emptyCache.failure?.code === 'OFFLINE_CACHE_MISSING', 'Offline startup returns a missing-cache error on the isolated profile');
        render(app.renderLocalRuntimeDetails.call({ providerMode: 'local', _localRuntime: {
            runner: 'vulkan', offline: true, gpuLayers: { offloaded: 8, total: 12 }, fallback: null,
        } }), picker);
        verify(picker.textContent.includes('Offline session') && picker.textContent.includes('8 of 12 model layers'), 'Session details displays the Offline runner and reported GPU offload');
    } finally {
        await ipc.invoke('close-session');
        await api.storage.updatePreference('providerMode', savedLocalSettings.providerMode);
        await api.storage.updatePreference('localOffline', savedLocalSettings.localOffline);
        await api.storage.updatePreference('localBackend', savedLocalSettings.localBackend);
        await api.storage.updateConfig('geminiLiveModel', savedGeminiConfig.geminiLiveModel);
        await api.storage.updateConfig('geminiHttpModel', savedHttpModel);
        await api.storage.updateConfig('geminiScreenModel', savedScreenModel || 'same-as-text');
        Object.assign(home, savedScreenUi);
    }

    const settingsPrototype = customElements.get('customize-view').prototype;
    render(settingsPrototype.renderLanguageSection.call({ selectedLanguage: 'fr-FR', getLanguages: settingsPrototype.getLanguages }), picker);
    verify(picker.querySelector('#speech-language').value === 'fr-FR', 'Initial language picker displays the saved nondefault language');
    const theme = settingsPrototype.getThemes().at(-1).value;
    render(settingsPrototype.renderAppearanceSection.call({ theme, getThemes: settingsPrototype.getThemes, backgroundTransparency: 0.8, fontSize: 20 }), picker);
    verify(picker.querySelector('#theme').value === theme, 'Initial theme picker displays the saved nondefault theme');
    await waitUntil(()=>home.shadowRoot.querySelector('.page-title')?.getBoundingClientRect().top>=40);
    verify(home.shadowRoot.querySelector('.page-title').getBoundingClientRect().top>=40,'Home heading is below the draggable caption');
    verify(getComputedStyle(app.shadowRoot.querySelector('.sidebar-nav')).overflowY==='auto','Sidebar navigation remains scrollable in short windows');
    const previousLayout = app.layoutMode;
    for (const layout of ['normal', 'compact']) {
        app.layoutMode = layout; await settle(app);
        const content = app.shadowRoot.querySelector('.content-inner');
        verify(content.clientWidth >= 250 && getComputedStyle(content).overflowY === 'auto', `${layout} pages retain a usable scroll owner`);
        const settingsButton = [...app.shadowRoot.querySelectorAll('.nav-item')].find(element => element.title === 'Settings');
        verify(Boolean(settingsButton), `${layout} navigation retains Settings`);
        settingsButton.click(); await settle(app);
        verify(Boolean(app.shadowRoot.querySelector('customize-view')), `${layout} Settings opens`);
        app.navigate('main'); await settle(app);
    }
    app.layoutMode = previousLayout; await settle(app);
    for (const id of ['phase4-knowledge-nav','phase4-practice-nav','phase4-review-nav']) {
        await waitUntil(()=>app.shadowRoot.getElementById(id));
        app.shadowRoot.getElementById(id).click();
        await new Promise(resolve=>setTimeout(resolve,80));
        verify(app.shadowRoot.querySelector('.phase4-overlay')?.open,'Workspace opens: '+id);
        verify(app.shadowRoot.activeElement?.closest('.phase4-overlay'),'Workspace focus is inside the modal: '+id);
        const panel = app.shadowRoot.querySelector('.phase4-body');
        const button = label => [...panel.querySelectorAll('button')].find(item => item.textContent === label);
        if (id === 'phase4-knowledge-nav') {
            await call('knowledge:set-enabled', knowledgeDoc.id, true);
            try {
                await waitUntil(() => panel.querySelector('[aria-label="Test knowledge retrieval"]'));
                const searchField = panel.querySelector('[aria-label="Test knowledge retrieval"]');
                searchField.value = 'idempotent ingestion';
                searchField.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
                await waitUntil(() => panel.querySelector('.phase4-result summary'));
                panel.querySelector('.phase4-result summary').click();
                await waitUntil(() => panel.querySelector('.phase4-result details')?.textContent.includes('saved text · line 1'));
                verify(panel.querySelector('.phase4-result details .phase4-result-text').textContent === text,
                    'Knowledge search opens the matching span of saved text in the renderer');
                searchField.value = 'a different query';
                searchField.dispatchEvent(new Event('input', { bubbles: true }));
                verify(!panel.querySelector('.phase4-result'), 'Changing the query clears the previous knowledge result');
            } finally {
                await call('knowledge:set-enabled', knowledgeDoc.id, false);
            }
        }
        if (id === 'phase4-practice-nav') {
            await waitUntil(() => panel.querySelector('[aria-label="Practice source"]'));
            panel.querySelector('[aria-label="Practice source"]').value = 'track:sql';
            button('Start practice').click();
            const answerSelector = 'select[aria-label="Your practice answer"]';
            await waitUntil(() => panel.querySelector(answerSelector));
            panel.querySelector(answerSelector).value = '0';
            const attempts = (await call('practice:history')).length + 1;
            button('Check answer').click();
            await waitUntil(() => panel.querySelector('.phase4-feedback')?.textContent.includes('0% · Incorrect.'));
            verify(panel.querySelector('.phase4-feedback').textContent.includes('COUNT(column) skips NULL'),
                'Practice Lab explains a wrong SQL answer in the renderer');
            await waitUntil(() => !button('Check answer').disabled);
            verify(panel.textContent.includes(`${attempts} saved attempts.`), 'Practice history updates when an answer is saved');
            panel.querySelector(answerSelector).value = '1';
            button('Check answer').click();
            await waitUntil(() => panel.querySelector('.phase4-feedback')?.textContent.includes('100% · Correct.'));
        }
        if (id === 'phase4-review-nav') {
            await waitUntil(() => panel.querySelector('.phase4-source-button'));
            panel.querySelector('.phase4-source-button').click();
            await waitUntil(() => button('Practice this session') && !button('Practice this session').disabled);
            const draft = panel.querySelector('[aria-label="Edit Markdown before saving"]');
            draft.closest('details').open = true;
            await waitUntil(() => draft.value.includes('## '));
            draft.value = 'Contact user@example.org';
            draft.dispatchEvent(new Event('input'));
            button('Save Markdown').click();
            verify(!draft.value.includes('example.org') && draft.value.includes('[redacted email]'), 'Review shows additional redactions before saving manual edits');
            button('Practice this session').click();
            const select = () => panel.querySelector('[aria-label="Practice source"]');
            await waitUntil(() => select());
            verify(select().value === `session:${sessionId}` && !panel.querySelector('.phase4-practice-question'),
                'Session Review selects its session and clears the previous practice set');
            button('Start practice').click();
            await waitUntil(() => panel.querySelector('.phase4-progress')?.textContent.includes('Smoke session'));
        }
        app.shadowRoot.querySelector('.phase4-close')?.click();
    }
    await call('storage:delete-session',sessionId);
    // Real native controls and isolated provider attribution; no external account needed.
    app.navigate('assistant');await settle(app);
    const live=app.shadowRoot.querySelector('.live-bar');
    verify([...live.querySelectorAll('button')].some(b=>b.textContent==='Hide'),'Hide is a keyboard-accessible native button');
    const liveView=app.shadowRoot.querySelector('assistant-view'); await settle(liveView);
    liveView.grounding={sources:[{uri:'https://ai.google.dev/',title:'Fixture source'}],renderedContent:'<style>p{margin:4px}</style><p><a href="https://www.google.com/search?q=fixture">Google Search suggestion</a></p><script>window.__unsafe=true</script>'};
    await settle(liveView);const attribution=liveView.shadowRoot.querySelector('grounding-sources');await settle(attribution);
    verify(attribution.shadowRoot.querySelector('a')?.href==='https://ai.google.dev/','Grounding source links are usable HTTP(S) URLs');
    const suggestions=attribution.shadowRoot.querySelector('google-search-suggestions');
    await waitUntil(()=>suggestions?.content===liveView.grounding.renderedContent);
    verify(!attribution.shadowRoot.querySelector('iframe'),'Google Search suggestions are rendered without prohibited framing');
    verify(suggestions.content===liveView.grounding.renderedContent,'Google Search suggestions are passed to the isolated renderer without modification');
    verify(Boolean(suggestions.shadowRoot.querySelector('script')),'Provider Search suggestion markup is not rewritten');
    await new Promise(resolve=>setTimeout(resolve,50));
    verify(!window.__unsafe,'Provider Search suggestion scripts remain inert under exact rendering');
    const storedAlpha=(await api.storage.getPreferences()).backgroundTransparency ?? 0.8;
    await api.storage.updatePreference('backgroundTransparency',0.37);await api.theme.save('light');await api.theme.save('dark');await api.theme.load();
    verify(api.theme.currentAlpha===0.37,'Changing theme and reloading appearance preserve saved alpha');
    await api.storage.updatePreference('backgroundTransparency',storedAlpha);
    app.providerMode = 'byok';
    app.searchState={requested:true,liveEffective:false,status:'disabled-for-session'};app.setStatus('Listening...');await settle(app);
    verify(app.shadowRoot.querySelector('.search-state').textContent.includes('off (session)'),'Requested/effective Search remains visible independently of transient status');
    app.searchState={requested:true,liveEffective:false,httpEffective:true,status:'live-setup-fallback'};await settle(app);
    verify(app.shadowRoot.querySelector('.search-state').textContent.includes('text/screen only'),'Live fallback keeps HTTP Search visibly enabled');
    app.requestError={operation:'text',httpStatus:503,model:'gemini-3.8-flash',message:'Controlled service unavailable',retryAt:0};
    await app.openSessionDetails();await settle(app);
    verify(app.shadowRoot.querySelector('.session-details').textContent.includes('Text and screen Search: enabled'),'Session details distinguish Live and HTTP Search');
    verify(app.shadowRoot.querySelector('.session-details').textContent.includes('gemini-3.8-flash'),'Request recovery identifies the selected HTTP model');
    app.closeSessionDetails();app.requestError=null;
    app.navigate('customize'); await settle(app);
    const settings = app.shadowRoot.querySelector('customize-view'); await waitUntil(() => !settings.settingsLoading);
    const deletionButtons = [...settings.shadowRoot.querySelectorAll('.danger-surface button')];
    const scopes = [
        ['Delete personal data', 'personal'],
        ['Delete Local AI downloads', 'downloads'],
        ['Reset all local data', 'all'],
    ];
    const originalDeletion = api.storage.clearLocalData;
    try {
        for (const [label, scope] of scopes) {
            const button = deletionButtons.find(item => item.textContent.trim() === label);
            verify(Boolean(button), 'Settings shows the ' + label + ' scope');
            let selected;
            api.storage.clearLocalData = async requested => { selected = requested; return { success: true, cancelled: true }; };
            button.click();
            await waitUntil(() => selected === scope && !settings.isClearing);
            await settle(settings);
            verify(!settings.clearStatusMessage && settings.shadowRoot.activeElement === button, label + ' cancel restores button focus');
        }
        api.storage.clearLocalData = async () => { throw new Error('Fixture deletion failed. Retry.'); };
        const retry = deletionButtons.find(item => item.textContent.trim() === 'Delete personal data');
        retry.click();
        await waitUntil(() => !settings.isClearing && settings.clearStatusType === 'error');
        await settle(settings);
        verify(!retry.disabled && settings.shadowRoot.querySelector('.danger-surface [role=alert]')?.textContent.includes('Retry'), 'Failed deletion is announced and can be retried');
        api.storage.clearLocalData = async () => ({ success: true });
        retry.click();
        await waitUntil(() => !settings.isClearing && settings.clearStatusType === 'success');
        await settle(settings);
        verify(settings.shadowRoot.querySelector('.danger-surface [role=status]')?.textContent.includes('Selected data deleted'), 'Confirmed deletion is announced');
    } finally {
        api.storage.clearLocalData = originalDeletion;
        settings.clearStatusMessage = '';
        settings.clearStatusType = '';
    }
    const originalSave = api.storage.updatePreference;
    api.storage.updatePreference = async () => ({ success:false, error:'Controlled save failure' });
    try {
        await settings.handleAudioModeSelect({ target: { value:'mic_only' } }); await settle(settings);
        verify(settings.audioMode === 'mic_only' && settings.saveStates.audioMode === 'failed', 'Settings keeps unsaved edits and reports explicit unsuccessful writes');
    } finally { api.storage.updatePreference = originalSave; }
    await settings.retrySaves(); await settle(settings);
    verify(settings.saveStates.audioMode === 'saved', 'Settings Retry confirms persistence');
    await api.storage.updatePreference('audioMode', 'speaker_only');
    for (const page of ['main','customize','ai-customize','history','help','feedback','onboarding']) {
        app.navigate(page); await settle(app);
        const view = app.shadowRoot.querySelector(page === 'customize' ? 'customize-view' : page === 'main' ? 'main-view' : page === 'ai-customize' ? 'ai-customize-view' : `${page}-view`);
        await settle(view);
        const unnamed = [...view.shadowRoot.querySelectorAll('input,textarea,select')].filter(control => !control.labels?.length && !control.getAttribute('aria-label') && !control.getAttribute('aria-labelledby'));
        verify(unnamed.length === 0, `${page}: every form control has a programmatic label`);
    }
    app.navigate('assistant'); await settle(app);
    const reading = app.shadowRoot.querySelector('assistant-view');
    app.responses = [Array.from({length:60}, (_,n)=>`Paragraph ${n}: long fixture answer with readable text.`).join('\n\n'), 'Background card'];
    app.currentResponseIndex = 0; await settle(app); await settle(reading);
    const scroll = reading.shadowRoot.querySelector('#responseContainer');
    scroll.scrollTop = 90; const position = scroll.scrollTop;
    const body = scroll.querySelector('.response-body'); const oldNode = body.firstChild;
    app.responses = [app.responses[0], 'An updated background card']; await settle(app); await settle(reading);
    verify(scroll.scrollTop === position && body.firstChild === oldNode, 'Background responses preserve reading position and the current DOM');
    app.responses = [app.responses[0] + '\n\nAdditional streaming paragraph', app.responses[1]]; await settle(app); await settle(reading);
    verify(scroll.scrollTop === position, 'Streaming growth does not pull a reader away from older content');
    app.responses = [app.responses[0]]; app.currentResponseIndex = 0; await settle(app); await settle(reading);
    scroll.scrollTop = 90; const latestPosition = scroll.scrollTop;
    app.addNewResponse('A newly arrived voice answer', {requestId:'reading-voice-new',kind:'voice'});
    await settle(app); await settle(reading);
    verify(app.currentResponseIndex === 0 && scroll.scrollTop === latestPosition, 'A new voice card does not replace the latest answer while its earlier paragraphs are being read');
    return { checks, measurements };
}


function installWindowsSmokeCheck(window) {
    const { app } = require('electron');
    const { readCurrentRelease } = require('../src/utils/updateMain');

    const fs = require('node:fs');
    const path = require('node:path');
    const directory = path.resolve(process.env.CONTEXTHALO_QA_DIR || path.join(process.cwd(), 'qa-results'));
    fs.mkdirSync(directory, { recursive: true });
    const rendererErrors = [];
    window.webContents.on('console-message', (_event, ...details) => {
        const message = typeof details[0] === 'object' ? details[0] : { level: details[0], message: details[1] };
        if (message.level === 'error' || message.level === 3) rendererErrors.push(String(message.message).slice(0, 2000));
    });
    let finished = false;
    const finish = (success, detail) => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        const release = readCurrentRelease(app);
        fs.writeFileSync(path.join(directory, 'outcome.json'), JSON.stringify({ success, detail, packaged: app.isPackaged, version: app.getVersion(), releaseTag: release.tag, releaseCommit: release.commit, platform: process.platform, arch: process.arch, windowsRelease: require('node:os').release(), electron: process.versions.electron, commit: process.env.GITHUB_SHA || null, completedAt: new Date().toISOString() }, null, 2));
        console.log(success ? `[Windows smoke] PASS: ${detail}` : `[Windows smoke] FAIL: ${detail}`);
        setTimeout(() => app.exit(success ? 0 : 1), 50);
    };

    const timeout = setTimeout(() => finish(false, 'renderer did not become ready within 120 seconds'), 120000);

    window.webContents.once('did-fail-load', (_event, errorCode, errorDescription) => {
        finish(false, `load failed (${errorCode}): ${errorDescription}`);
    });
    window.webContents.once('render-process-gone', (_event, details) => {
        finish(false, `renderer process exited: ${details.reason}`);
    });
    window.webContents.once('did-finish-load', async () => {
        try {
            const result = await window.webContents.executeJavaScript(`
                (async () => {
                    await customElements.whenDefined('context-halo-app');
                    await customElements.whenDefined('main-view');
                    await customElements.whenDefined('assistant-view');
                    await customElements.whenDefined('customize-view');

                    const mainView = document.createElement('main-view');
                    mainView.style.display = 'none';
                    document.body.appendChild(mainView);
                    await mainView.updateComplete;
                    mainView.startError = 'Smoke test session failure';
                    mainView.requestUpdate();
                    await mainView.updateComplete;
                    const mainText = mainView.shadowRoot?.textContent || '';
                    const homeReady = Boolean(mainView.shadowRoot.querySelector('.start-button') && mainView.shadowRoot.querySelector('label[for="session-profile"]'));
                    const errorReady = Boolean(mainView.shadowRoot?.querySelector('.session-status.error'));

                    await customElements.whenDefined('customize-view');

                    const app = document.querySelector('context-halo-app');
                    for (let i = 0; i < 80 && app?._storageLoaded !== true; i++) {
                        await new Promise(resolve => setTimeout(resolve, 25));
                    }
                    app.currentView = 'main';
                    app.requestUpdate();
                    await app.updateComplete;
                    const content = app.shadowRoot?.querySelector('.content-inner');
                    const liveMain = app.shadowRoot?.querySelector('main-view');
                    const mainOverflow = liveMain ? getComputedStyle(liveMain).overflowY : '';
                    if (liveMain) liveMain.style.minHeight = '1800px';
                    await new Promise(resolve => requestAnimationFrame(resolve));
                    if (content) content.scrollTop = content.scrollHeight;
                    const parentCanScroll = Boolean(content && content.scrollTop > 0);
                    app.navigate('customize');
                    await app.updateComplete;
                    await new Promise(resolve => requestAnimationFrame(resolve));
                    let settingsInApp = null;
                    let settingsReady = false;
                    for (let attempt = 0; attempt < 200 && !settingsReady; attempt++) {
                        settingsInApp = app.shadowRoot?.querySelector('customize-view') || null;
                        const settingsText = settingsInApp?.shadowRoot?.textContent || '';
                        settingsReady = Boolean(settingsInApp?.shadowRoot?.querySelector('.unified-page')) &&
                            settingsText.includes('Session Defaults') &&
                            settingsText.includes('AI Provider & Models') &&
                            settingsText.includes('AI Behavior') &&
                            settingsText.includes('Keyboard Shortcuts');
                        if (!settingsReady) await new Promise(resolve => setTimeout(resolve, 25));
                    }
                    let settingsUpdateError = '';
                    if (settingsInApp) {
                        try {
                            const updateResult = await Promise.race([
                                settingsInApp.updateComplete.then(() => 'complete', error => { throw error; }),
                                new Promise(resolve => setTimeout(() => resolve('timeout'), 2000)),
                            ]);
                            if (updateResult === 'timeout') settingsUpdateError = 'updateComplete timed out after 2000ms';
                        } catch (error) { settingsUpdateError = String(error?.stack || error?.message || error).slice(0, 4000); }
                    }
                    const unifiedPage = settingsInApp?.shadowRoot?.querySelector('.unified-page');
                    const settingsOverflow = unifiedPage ? getComputedStyle(unifiedPage).overflowY : '';
                    const navigationReset = Boolean(content && content.scrollTop === 0);
                    const singleScrollOwner = mainOverflow !== 'auto' && settingsOverflow !== 'auto';

                    mainView.remove();

                    return {
                        bridge: Boolean(window.electronAPI && !window.require && !window.process),
                        app: Boolean(document.querySelector('context-halo-app')),
                        home: homeReady,
                        sessionError: errorReady,
                        settings: settingsReady,
                        settingsDebug: {
                            currentView: app?.currentView || null,
                            appConnected: Boolean(app?.isConnected),
                            present: Boolean(settingsInApp),
                            isConnected: Boolean(settingsInApp?.isConnected),
                            parentClass: settingsInApp?.parentElement?.className || null,
                            rootIsAppShadow: settingsInApp?.getRootNode?.() === app?.shadowRoot,
                            shadow: Boolean(settingsInApp?.shadowRoot),
                            childCount: settingsInApp?.shadowRoot?.childNodes?.length ?? -1,
                            text: String(settingsInApp?.shadowRoot?.textContent || '').slice(0, 2000),
                            html: String(settingsInApp?.shadowRoot?.innerHTML || '').slice(0, 4000),
                            updateError: settingsUpdateError,
                            constructorName: settingsInApp?.constructor?.name || null,
                            definedName: customElements.get('customize-view')?.name || null,
                        },
                        parentCanScroll,
                        navigationReset,
                        singleScrollOwner,
                    };
                })()
            `, true);

            const ready = result?.bridge === true &&
                process.platform === 'win32' &&
                process.arch === 'x64' &&
                result?.app === true &&
                result?.home === true &&
                result?.sessionError === true &&
                result?.settings === true &&
                result?.parentCanScroll === true &&
                result?.navigationReset === true &&
                result?.singleScrollOwner === true;
            if (!ready) throw new Error(`unexpected renderer state ${JSON.stringify(result)}`);
            
            const { monitorEventLoopDelay } = require('node:perf_hooks');
            const { aggregateProcessMetrics } = require('../src/utils/reliabilityAcceptanceMain');
            const loop = monitorEventLoopDelay({ resolution: 10 });
            app.getAppMetrics();
            await new Promise(resolve => setTimeout(resolve, 1000));
            const { totalCpuPercent, totalWorkingSetKb } = aggregateProcessMetrics(app.getAppMetrics());
            const idle = { sampleMs: 1000, totalCpuPercent, totalWorkingSetKb };
            let smoke;
            loop.enable();
            try {
                smoke = await window.webContents.executeJavaScript(`(${rendererBehaviorSmoke.toString()})()`, true);
            } finally {
                loop.disable();
            }
            const { checks, measurements } = smoke;
            const jpeg = await window.webContents.executeJavaScript(`(() => {
                const canvas = document.createElement('canvas'); canvas.width = 32; canvas.height = 24;
                canvas.getContext('2d').fillRect(0, 0, 32, 24);
                return canvas.toDataURL('image/jpeg').split(',')[1];
            })()`, true);
            const { validateScreenImage } = require('../src/utils/screenImage');
            if (!validateScreenImage(jpeg, require('electron').nativeImage)
                || validateScreenImage('!' + jpeg, require('electron').nativeImage)) throw new Error('Native screenshot JPEG validation failed');
            checks.push('native screenshot JPEG decoding and invalid-input rejection');
            const performanceEvidence = { ...measurements, idle, mainLoopP95Ms: loop.percentile(95) / 1e6 };
            console.log('[Windows behavior smoke] ' + JSON.stringify(checks));
            console.log('[Windows performance] ' + JSON.stringify(performanceEvidence));
            const fs = require('node:fs');
            const path = require('node:path');
            fs.mkdirSync(directory, { recursive: true });
            for (const view of ['main', 'customize', 'assistant']) {
                await window.webContents.executeJavaScript(`(async () => {
                    const app = document.querySelector('context-halo-app');
                    app.navigate(${JSON.stringify(view)});
                    if (${JSON.stringify(view)} === 'assistant') {
                        app.responses = ['## Session assistance ready\\n\\nTyped answers, live audio, and screen context stay separate.\\n\\nUse the composer below to ask a question.'];
                        app.currentResponseIndex = 0;
                    }
                    app.requestUpdate(); await app.updateComplete;
                    await new Promise(resolve => setTimeout(resolve, 150));
                })()`);
                fs.writeFileSync(path.join(directory, view + '.png'), (await window.webContents.capturePage()).toPNG());
            }
            // Capture actual Lit/native-window output, including alpha variants.
            const appearance = [];
            for (const theme of ['dark', 'light']) {
                for (const alpha of [0.25, 0.5, 0.8, 1]) {
                    const state = await window.webContents.executeJavaScript(`(async () => {
                        const app = document.querySelector('context-halo-app');
                        contextHalo.theme.apply(${JSON.stringify(theme)}, ${alpha});
                        app.navigate('assistant'); await app.updateComplete;
                        app.providerState = 'ready'; app.statusText = 'Controlled renderer fixture - no live account or device';
                        app.searchState = {requested:true,liveEffective:false,status:'disabled-for-session'};
                        await app.updateComplete; await new Promise(resolve=>setTimeout(resolve,100));
                        const shell=app.shadowRoot.querySelector('.app-shell');
                        return { theme:${JSON.stringify(theme)}, alpha:${alpha}, background:getComputedStyle(shell).backgroundColor, devicePixelRatio, width:innerWidth, height:innerHeight };
                    })()`);
                    appearance.push(state);
                    fs.writeFileSync(path.join(directory, `hud-${theme}-${alpha}.png`), (await window.webContents.capturePage()).toPNG());
                }
            }
            const { minimum, keyboard, accessibility, compositor } = await extendedWindowsAcceptance(window, directory);
            fs.writeFileSync(path.join(directory, 'checks.json'), JSON.stringify({ shell: result, behavior: checks, performance: performanceEvidence, appearance, minimum, keyboard, accessibility, compositor, rendererErrors, scaleMode: 'Chromium device scale factor; not physical Windows DPI acceptance' }, null, 2));
            if (rendererErrors.length) throw new Error('Renderer console errors: '+rendererErrors.join('; '));
            finish(true, 'sandboxed preload, navigation, typed composer, response routing, knowledge, practice and review verified');
        } catch (error) {
            try {
                const fs = require('node:fs');
                const path = require('node:path');
                    fs.mkdirSync(directory, { recursive: true });
                fs.writeFileSync(path.join(directory, 'failure.txt'), error.stack || error.message);
                fs.writeFileSync(path.join(directory, 'failure.png'), (await window.webContents.capturePage()).toPNG());
            } catch {}
            finish(false, error.message);
        }
    });
}

module.exports={rendererBehaviorSmoke,installWindowsSmokeCheck};
