const fs = require('fs');
const { randomBytes, randomUUID } = require('node:crypto');
const { readSseJson } = require('./sse');
const { assertChatCompletionOutcome } = require('./chatCompletionOutcome');
const { screenFollowUp, isReviewedScreen, reviewedScreenInstruction, runSessionRequest, cancelSessionRequests, assertCurrentRequest, requestIsCurrent, getRequestMetadata, getRequestSignal, markRequestStage, markFirstResponse, recordRequestUsage } = require('./sessionRequests');
const parakeetModel = require('./parakeetModel.json');
const { whisperTranscriptText } = require('./whisperTranscript');
const { localClarification } = require('./localFollowUp');
const { getLocalSystemPrompt } = require('./prompts');
const { sendToRenderer, publishLocalTranscript, initializeNewSession, saveConversationTurn, saveScreenAnalysis } = require('./gemini');
const {
    ensureNativeBinary,
    ensureLlamaModel,
    ensureWhisperModel,
    getAvailablePort,
    startNativeServer,
    stopNativeServer,
    waitForServer,
} = require('./native-ai-runtime');

let llamaProcess = null;
let llamaBaseUrl = null;
let llamaApiKey = null;
let llamaModel = null;
let whisperProcess = null;
let whisperBaseUrl = null;
let parakeet = null;
let speechModel = '';
let instantVoice = false;
const pendingTranscriptions = new Set();
let localConversationHistory = [];
let currentSystemPrompt = null;
let currentLanguage = 'en';
let isLocalActive = false;
let transcriptHandler = null;
let initializationController = null;
let initializationWork = null;
const stoppingRunners = new Set();
let localRuntime = null;
let initializationFailure = null;

let isSpeaking = false;
let speechBuffers = [];
let silenceFrameCount = 0;
let speechFrameCount = 0;
let speechBytes = 0;

const LOCAL_MAX_HISTORY_MESSAGES = 8;
const LOCAL_MAX_HISTORY_CHARS = 9000;
const LOCAL_MAX_OUTPUT_TOKENS = 768;
const LOCAL_CONTEXT_TOKENS = 8192;
const LOCAL_FAST_CONTEXT_TOKENS = 4096;

// Analyse fixed 20 ms windows at 16 kHz, independently of capture packet size.
// Include quiet consonants and all the audio used to confirm a speech onset.
const VAD_FRAME_BYTES = 320 * 2;
const ONSET_FRAMES = 6;
const LEAD_IN_FRAMES = 15;
const END_SILENCE_FRAMES = 60;
const INSTANT_SILENCE_FRAMES = 50;
const SPEECH_LIMIT_BYTES = 16000 * 2 * 35;
let leadIn = [];
let vadRemainder = Buffer.alloc(0);
let resampleRemainder = Buffer.alloc(0);

function resample24kTo16k(inputBuffer) {
    // Three 24 kHz samples produce exactly two 16 kHz samples. Keep the
    // fractional phase (including a split int16) across arbitrary IPC packets.
    const combined = resampleRemainder.length ? Buffer.concat([resampleRemainder, inputBuffer]) : inputBuffer;
    const groups = Math.floor(combined.length / 6);
    const outputBuffer = Buffer.alloc(groups * 4);
    for (let input = 0, output = 0; input < groups * 6; input += 6, output += 4) {
        outputBuffer.writeInt16LE(combined.readInt16LE(input), output);
        const midpoint = (combined.readInt16LE(input + 2) + combined.readInt16LE(input + 4)) / 2;
        outputBuffer.writeInt16LE(Math.round(midpoint), output + 2);
    }
    resampleRemainder = Buffer.from(combined.subarray(groups * 6));
    return outputBuffer;
}

function calculateRms(pcm16Buffer) {
    const samples = pcm16Buffer.length / 2;
    if (samples === 0) return 0;

    let sumSquares = 0;
    for (let i = 0; i < samples; i++) {
        const sample = pcm16Buffer.readInt16LE(i * 2) / 32768;
        sumSquares += sample * sample;
    }

    return Math.sqrt(sumSquares / samples);
}

function resetUtterance() {
    isSpeaking = false;
    speechBuffers = [];
    speechBytes = 0;
    silenceFrameCount = 0;
    speechFrameCount = 0;
    leadIn = [];
}

function resetLocalAudio() {
    // Pause drops queued and in-flight speech. Answers already submitted
    // (including approved speech) and typed questions must keep streaming.
    for (const requestId of pendingTranscriptions) cancelSessionRequests('voice', requestId);
    pendingTranscriptions.clear();
    resetUtterance();
    vadRemainder = Buffer.alloc(0);
    resampleRemainder = Buffer.alloc(0);
}

function processVad(frame) {
    const isVoice = calculateRms(frame) > 0.02;
    if (!isSpeaking) {
        leadIn.push(frame);
        if (leadIn.length > LEAD_IN_FRAMES) leadIn.shift();
        speechFrameCount = isVoice ? speechFrameCount + 1 : 0;
        if (speechFrameCount < ONSET_FRAMES) return;
        isSpeaking = true;
        speechBuffers = leadIn;
        leadIn = [];
        speechBytes = speechBuffers.length * VAD_FRAME_BYTES;
        sendToRenderer('update-status', 'Listening... (speech detected)');
    } else {
        speechBuffers.push(frame);
        speechBytes += frame.length;
    }

    silenceFrameCount = isVoice ? 0 : silenceFrameCount + 1;
    if (silenceFrameCount < (instantVoice ? INSTANT_SILENCE_FRAMES : END_SILENCE_FRAMES) && speechBytes < SPEECH_LIMIT_BYTES) return;

    // Keep a short tail for Whisper without transcribing a long stretch of silence.
    // Preserve at least 500 ms, including padding, for very short questions.
    const trimFrames = Math.max(0, Math.min(silenceFrameCount - 10, speechBuffers.length - 25));
    const audio = Buffer.concat(speechBuffers, speechBytes - trimFrames * VAD_FRAME_BYTES);
    const silenceMs = silenceFrameCount * 20;
    resetUtterance();
    sendToRenderer('update-status', pendingTranscriptions.size ? 'Speech queued for transcription…' : 'Transcribing...');
    void handleSpeechEnd(audio, silenceMs);
}

function createWavBuffer(pcm16Buffer) {
    const header = Buffer.alloc(44);
    const byteRate = 16000 * 2;

    header.write('RIFF', 0);
    header.writeUInt32LE(36 + pcm16Buffer.length, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(16000, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(pcm16Buffer.length, 40);

    return Buffer.concat([header, pcm16Buffer]);
}

async function transcribeAudio(pcm16kBuffer) {
    if (parakeet) return parakeet.transcribe(pcm16kBuffer, getRequestSignal());
    if (!whisperBaseUrl) {
        throw new Error('Whisper server is not running');
    }

    const wavBuffer = createWavBuffer(pcm16kBuffer);
    const formData = new FormData();
    formData.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'speech.wav');
    formData.append('response_format', 'verbose_json');
    formData.append('temperature', '0.0');
    // The pinned server otherwise encodes 30 seconds even for a short question.
    // Keep ample silence after the spoken tail and reset the option on long turns.
    if (instantVoice && ['base.en', 'small.en'].includes(speechModel)) {
        // Base needed more context than Small for short technical questions.
        const shortContext = speechModel === 'base.en' ? '768' : '512';
        formData.append('audio_ctx', pcm16kBuffer.length <= 4 * 32000 ? shortContext : '0');
    }
    formData.append('language', currentLanguage || 'en');

    const response = await fetch(`${whisperBaseUrl}/inference`, {
        method: 'POST',
        signal: getRequestSignal(),
        body: formData,
    });

    if (!response.ok) {
        throw new Error(`Whisper server returned HTTP ${response.status}`);
    }

    return whisperTranscriptText(await response.json());
}

function handleSpeechEnd(audioData, silenceMs) {
    const requestId = randomUUID();
    pendingTranscriptions.add(requestId);
    return runSessionRequest('voice', () => handleSpeechEndNow(audioData, requestId), { requestId, timeoutMs: 180000, silenceMs }).catch(error => {
        if (error.name !== 'AbortError') sendToRenderer('update-status', error.message);
    }).finally(() => pendingTranscriptions.delete(requestId));
}

async function handleSpeechEndNow(audioData, requestId) {
    if (!isLocalActive) return;

    if (audioData.length < 16000) {
        console.log('[LocalAI] Audio too short, skipping');
        sendToRenderer('update-status', 'Listening...');
        return;
    }

    let transcribed = false;
    try {
        markRequestStage('transcribing');
        const transcription = await transcribeAudio(audioData);
        markRequestStage('transcript');
        assertCurrentRequest();

        if (!transcription || transcription.length < 2) {
            console.log('[LocalAI] Empty transcription, skipping');
            sendToRenderer('update-status', 'Listening...');
            return;
        }

        transcribed = true;
        pendingTranscriptions.delete(requestId);
        if (parakeet) publishLocalTranscript(transcription);
        sendToRenderer('update-status', 'Generating response...');
        if (transcriptHandler) await transcriptHandler(transcription);
        else await sendToLlama(transcription);
    } catch (error) {
        if (!requestIsCurrent()) return;
        const stage = transcribed ? 'Voice answer' : 'Transcription';
        console.warn('[LocalAI] ' + stage + ' error');
        sendToRenderer('update-status', stage + ' error: ' + error.message);
    }
}

async function readStreamingResponse(response, onText) {
    let fullText = '';
    let finishReason;
    for await (const event of readSseJson(response.body, getRequestSignal())) {
        assertCurrentRequest();
        if (finishReason && event.choices?.[0]?.delta?.content) throw new Error('Unexpected local text after completion');
        finishReason = event.choices?.[0]?.finish_reason || finishReason;
        recordRequestUsage({ inputTokens: event.usage?.prompt_tokens, outputTokens: event.usage?.completion_tokens, totalTokens: event.usage?.total_tokens });
        assertChatCompletionOutcome(finishReason, 'local');
        const token = event.choices?.[0]?.delta?.content || '';
        if (token) {
            fullText += token;
            if (fullText.trim()) { markFirstResponse(); onText(fullText); }
        }
    }
    assertCurrentRequest();
    assertChatCompletionOutcome(finishReason, 'local', true);
    if (!fullText.trim()) throw new Error('Local model returned no text. Try a shorter prompt or another model.');
    return fullText;
}

function trimLocalHistory(history) {
    let chars = 0;
    const kept = [];
    for (let index = history.length - 1; index >= 0 && kept.length < LOCAL_MAX_HISTORY_MESSAGES; index--) {
        const message = history[index];
        const content = typeof message?.content === 'string' ? message.content : JSON.stringify(message?.content || '');
        if (kept.length && chars + content.length > LOCAL_MAX_HISTORY_CHARS) break;
        if (!kept.length && content.length > LOCAL_MAX_HISTORY_CHARS) {
            // Trim older history, never the question the user actually asked.
            kept.unshift(message);
            break;
        }
        chars += content.length;
        kept.unshift(message);
    }
    // A character or message limit can cut between a question and its answer.
    if (kept[0]?.role === 'assistant') kept.shift();
    return kept;
}

async function requestLlama(messages, onText) {
    if (!llamaBaseUrl) {
        throw new Error('Llama server is not running');
    }

    const response = await fetch(`${llamaBaseUrl}/v1/chat/completions`, {
        contextHaloContextTokens: localContextTokens(llamaModel),
        method: 'POST',
        signal: getRequestSignal(),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${llamaApiKey}` },
        body: JSON.stringify({
            model: 'local',
            messages,
            stream: true,
            max_tokens: LOCAL_MAX_OUTPUT_TOKENS,
            cache_prompt: true,
            chat_template_kwargs: {
                enable_thinking: false,
            },
        }),
    });

    if (!response.ok || !response.body) {
        void response.body?.cancel().catch(() => {});
        throw Object.assign(new Error('Llama server returned HTTP ' + response.status + '. Check the local runner and retry.'),
            { code: 'LOCAL_RUNNER', httpStatus: response.status });
    }

    return readStreamingResponse(response, onText);
}

async function sendToLlama(transcription) {
    const screen = screenFollowUp.instruction(transcription);
    let requestHistory = localConversationHistory.filter(screenFollowUp.canReplay);
    requestHistory.push({
        role: 'user',
        content: transcription.trim(),
    });

    requestHistory = trimLocalHistory(requestHistory);

    try {
        const messages = [{ role: 'system', content: (currentSystemPrompt || 'You are a helpful assistant.') + screen }, ...requestHistory];

        let isFirst = true;
        const voice = getRequestMetadata()?.kind === 'voice';
        const clarification = !screen && localClarification(transcription);
        if (clarification) sendToRenderer('new-response', clarification, getRequestMetadata());
        const fullText = clarification || await requestLlama(messages, text => {
            sendToRenderer(isFirst ? 'new-response' : 'update-response', text, { ...getRequestMetadata(), model: llamaModel, ...(voice && { incomplete: true }) });
            isFirst = false;
        });

        assertCurrentRequest();
        if (fullText.trim()) {
            const answer = { role: 'assistant', content: fullText.trim() };
            screenFollowUp.link(requestHistory.at(-1), answer);
            localConversationHistory = trimLocalHistory([...localConversationHistory, requestHistory.at(-1), answer]);
            saveConversationTurn(transcription, fullText);
            if (voice && !clarification) sendToRenderer('update-response', fullText, { ...getRequestMetadata(), model: llamaModel, incomplete: false });
        }

        sendToRenderer('update-status', 'Listening...');
        return clarification ? { text: fullText } : { text: fullText, model: llamaModel };
    } catch (error) {
        console.warn('[LocalAI] Llama error:');
        sendToRenderer('update-status', 'Local AI error: ' + error.message);
        throw error;
    }
}

function formatDownloadStatus(label, progress) {
    if (!progress.expectedBytes) {
        return `Downloading ${label}...`;
    }

    const percentage = Math.floor((progress.downloadedBytes / progress.expectedBytes) * 100);
    return `Downloading ${label}... ${percentage}%`;
}

function sendDownloadProgress(label, progress = null) {
    const percentage = progress?.expectedBytes ? Math.min(100, Math.floor((progress.downloadedBytes / progress.expectedBytes) * 100)) : null;
    sendToRenderer('local-ai-download-progress', {
        active: true,
        label,
        percentage,
    });
}

async function prepareNativeFiles(llamaModelReference, whisperModel, signal, onStage, runtimeOptions, audioEnabled, speechOnly) {
    const binaryProgress = label => progress => {
        signal.throwIfAborted();
        onStage(label);
        sendToRenderer('update-status', formatDownloadStatus(label, progress));
        sendDownloadProgress(label, progress);
    };

    let llamaBinaryPath;
    if (!speechOnly) {
        sendDownloadProgress('Checking Llama runner');
        onStage('Llama runner');
        llamaBinaryPath = await ensureNativeBinary('llama', binaryProgress('Llama runner'), signal, runtimeOptions);
        signal.throwIfAborted();
    }

    let whisperBinaryPath;
    let whisperModelPath;
    let parakeetPaths;
    if (audioEnabled && whisperModel === parakeetModel.id) {
        const stage = 'Parakeet v3 model';
        sendDownloadProgress(stage);
        onStage(stage);
        parakeetPaths = await require('./parakeet').prepareParakeet(signal, runtimeOptions.offline, binaryProgress(stage));
        signal.throwIfAborted();
    } else if (audioEnabled) {
        sendDownloadProgress('Checking Whisper runner');
        onStage('Whisper runner');
        whisperBinaryPath = await ensureNativeBinary('whisper', binaryProgress('Whisper runner'), signal, runtimeOptions);
        signal.throwIfAborted();

        sendToRenderer('whisper-downloading', true);
        try {
            sendDownloadProgress('Checking Whisper model');
            onStage('Whisper model');
            whisperModelPath = await ensureWhisperModel(whisperModel, binaryProgress('Whisper model'), signal, runtimeOptions);
        } finally {
            if (!signal.aborted) sendToRenderer('whisper-downloading', false);
        }
        signal.throwIfAborted();
    }

    if (speechOnly) return { whisperBinaryPath, whisperModelPath, parakeetPaths };
    sendDownloadProgress('Checking language model');
    onStage('Language model');
    const llamaFiles = await ensureLlamaModel(llamaModelReference, binaryProgress('Language model'), binaryProgress('Vision model'), signal, runtimeOptions);
    return {
        llamaBinaryPath,
        whisperBinaryPath,
        whisperModelPath,
        parakeetPaths,
        llamaModelPath: llamaFiles.modelPath,
        projectorPath: llamaFiles.projectorPath,
    };
}

function validatePreparedNativeFiles(nativeFiles, audioEnabled, speechOnly) {
    const requiredFiles = speechOnly ? [] : [
        ['Llama runner', nativeFiles.llamaBinaryPath],
        ['Language model', nativeFiles.llamaModelPath],
        ['Vision model', nativeFiles.projectorPath],
    ];
    if (audioEnabled && !nativeFiles.parakeetPaths) {
        requiredFiles.push(['Whisper runner', nativeFiles.whisperBinaryPath], ['Whisper model', nativeFiles.whisperModelPath]);
    }

    for (const [label, filePath] of requiredFiles) {
        if (!filePath || !fs.existsSync(filePath)) {
            throw new Error(`${label} path is invalid: ${filePath}`);
        }
    }
}

async function startWhisperServer(executablePath, modelPath, signal) {
    const port = await getAvailablePort();
    signal.throwIfAborted();
    // The pinned Whisper server has no authentication; keep all routes behind an unguessable session path.
    const requestPath = '/' + randomBytes(24).toString('hex');
    whisperBaseUrl = `http://127.0.0.1:${port}${requestPath}`;
    whisperProcess = startNativeServer({
        executablePath,
        arguments: ['-m', modelPath, '--host', '127.0.0.1', '--port', String(port), '--request-path', requestPath],
        name: 'Whisper',
    });

    await waitForServer(`${whisperBaseUrl}/health`, whisperProcess, 120000, signal);
}

function localContextTokens(modelReference) {
    return /Qwen3\.5-(?:0\.8B|2B)-/i.test(String(modelReference || '')) ? LOCAL_FAST_CONTEXT_TOKENS : LOCAL_CONTEXT_TOKENS;
}

async function startLlamaServer(executablePath, modelPath, projectorPath, signal, cpuOnly) {
    if (!modelPath || !fs.existsSync(modelPath)) {
        throw new Error(`Language model path is invalid: ${modelPath}`);
    }
    if (!projectorPath || !fs.existsSync(projectorPath)) {
        throw new Error(`Vision model path is invalid: ${projectorPath}`);
    }

    const port = await getAvailablePort();
    signal.throwIfAborted();
    const argumentsList = [
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--cors-origins',
        'localhost',
        '--alias',
        'local',
        '-c',
        String(localContextTokens(llamaModel)),
        '-m',
        modelPath,
        '--mmproj',
        projectorPath,
        '--cache-reuse',
        '256',
    ];

    if (cpuOnly) argumentsList.push('--n-gpu-layers', '0');
    llamaBaseUrl = `http://127.0.0.1:${port}`;
    llamaApiKey = randomBytes(32).toString('hex');
    llamaProcess = startNativeServer({
        executablePath,
        arguments: argumentsList,
        name: 'Llama',
        environment: { LLAMA_API_KEY: llamaApiKey },
    });

    await waitForServer(`${llamaBaseUrl}/health`, llamaProcess, 30 * 60 * 1000, signal);
}

function initializeLocalSession(...args) {
    const work = runLocalInitialization(...args).finally(() => {
        if (initializationWork === work) initializationWork = null;
    });
    initializationWork = work;
    return work;
}

async function runLocalInitialization(model, whisperModel, profile, customPrompt, language = 'en-US', { offline = false, cpuOnly = false, audioEnabled = true, onTranscript = null, responseMode = 'balanced' } = {}) {
    const speechOnly = audioEnabled && typeof onTranscript === 'function';
    console.log('[LocalAI] Initializing native local session:', { model, whisperModel, profile, language: currentLanguage });
    sendToRenderer('session-initializing', true);
    closeLocalSession();
    const controller = new AbortController();
    initializationController = controller;
    initializationFailure = null;
    let stage = 'Configuration';

    try {
        currentLanguage = String(language || 'en').split('-')[0].toLowerCase() || 'en';
        speechModel = whisperModel;
        instantVoice = responseMode === 'instant';
        if (audioEnabled && whisperModel === parakeetModel.id && !parakeetModel.languages.includes(currentLanguage)) {
            throw new Error('Unsupported Parakeet language');
        }
        if (audioEnabled && /\.en$/.test(whisperModel) && currentLanguage !== 'en') throw new Error('The selected local Whisper model is English-only. Select English or use Gemini/Groq for this language.');
        currentSystemPrompt = getLocalSystemPrompt(profile, customPrompt);
        llamaModel = model;

        const nativeFiles = await prepareNativeFiles(model, whisperModel, controller.signal, value => { stage = value; }, { offline, cpuOnly }, audioEnabled, speechOnly);
        controller.signal.throwIfAborted();
        validatePreparedNativeFiles(nativeFiles, audioEnabled, speechOnly);

        if (nativeFiles.parakeetPaths) {
            stage = 'Parakeet v3 startup';
            sendDownloadProgress(stage);
            sendToRenderer('update-status', 'Starting Parakeet v3...');
            parakeet = require('./parakeet').createParakeet();
            await parakeet.load(nativeFiles.parakeetPaths, controller.signal);
            controller.signal.throwIfAborted();
        } else if (audioEnabled) {
            sendToRenderer('update-status', 'Starting Whisper...');
            stage = 'Whisper startup';
            sendDownloadProgress('Starting Whisper');
            await startWhisperServer(nativeFiles.whisperBinaryPath, nativeFiles.whisperModelPath, controller.signal);
            controller.signal.throwIfAborted();
        }

        if (speechOnly) {
            transcriptHandler = onTranscript;
            isLocalActive = true;
            initializationController = null;
            sendToRenderer('local-ai-download-progress', { active: false });
            sendToRenderer('session-initializing', false);
            return true;
        }

        let vulkan = /(?:^|[\\/])llama-b[0-9]+-vulkan(?:[\\/]|$)/i.test(nativeFiles.llamaBinaryPath);
        let fallback = !cpuOnly && !vulkan ? 'vulkan-unavailable' : null;
        stage = vulkan ? 'Vulkan model startup' : 'CPU model startup';
        sendToRenderer('update-status', vulkan
            ? 'Loading the Vulkan-capable local runner; device use depends on your GPU and driver...'
            : 'Loading local language model on CPU. Select a smaller model in Home for faster replies.');
        sendDownloadProgress('Loading language model');
        try {
            await startLlamaServer(nativeFiles.llamaBinaryPath, nativeFiles.llamaModelPath, nativeFiles.projectorPath, controller.signal, !vulkan);
        } catch (error) {
            controller.signal.throwIfAborted();
            if (!vulkan) throw error;
            // Download success does not prove that the GPU backend can start.
            // Stop the failed process before trying the verified CPU runner.
            stopLocalRunner(llamaProcess);
            llamaProcess = null;
            llamaBaseUrl = null;
            sendToRenderer('update-status', 'The Vulkan runner could not start. Loading the same local model with the verified CPU runner.');
            fallback = 'vulkan-start-failed';
            vulkan = false;
            stage = 'CPU fallback';
            const cpuBinary = await ensureNativeBinary('llama', undefined, controller.signal, { cpuOnly: true, offline });
            controller.signal.throwIfAborted();
            await startLlamaServer(cpuBinary, nativeFiles.llamaModelPath, nativeFiles.projectorPath, controller.signal, true);
        }
        controller.signal.throwIfAborted();

        resetLocalAudio();
        localConversationHistory = [];

        localRuntime = { runner: vulkan ? 'vulkan' : 'cpu', offline, fallback,
            gpuLayers: vulkan ? llamaProcess?.gpuLayers || null : null };
        initializeNewSession(profile, customPrompt);
        isLocalActive = true;
        initializationController = null;
        sendToRenderer('local-ai-download-progress', { active: false });
        sendToRenderer('session-initializing', false);
        sendToRenderer('update-status', audioEnabled ? 'Local AI ready - Listening...' : 'Local AI ready for text and screenshots');
        console.log('[LocalAI] Native session initialized successfully');
        return true;
    } catch (error) {
        if (initializationController !== controller) return false;
        const wasCancelled = error.name === 'AbortError' || controller.signal.aborted;
        if (wasCancelled) {
            console.log('[LocalAI] Initialization cancelled');
        } else {
            console.warn('[LocalAI] Initialization error:');
        }
        if (!wasCancelled) initializationFailure = localInitializationFailure(error, stage);
        closeLocalSession();
        // Verified downloads remain cached. Only this attempt's temporary files
        // are removed by the downloader; cancelling must not delete unrelated files.
        sendToRenderer('local-ai-download-progress', { active: false });
        sendToRenderer('session-initializing', false);
        sendToRenderer('update-status', wasCancelled ? 'Local AI download cancelled' : initializationFailure.message);
        return false;
    }
}

function localInitializationFailure(error, stage) {
    const text = String(error?.message || '');
    const httpStatus = Number(text.match(/HTTP (\d{3})/)?.[1]) || null;
    const exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : null;
    if (error?.code === 'OFFLINE_CACHE_MISSING') {
        return { operation: 'initialization', category: 'local-setup', stage, code: error.code,
            message: `Local AI - ${stage}: ${error.message}` };
    }
    let reason = 'Setup could not finish. Retry setup; verified cached files are retained.';
    if (text === 'Unsupported Parakeet language') reason = 'Parakeet v3 does not support this language. Select a supported language or switch speech models.';
    else if (stage === 'Parakeet v3 startup') reason = 'The Parakeet runtime could not start. Check available memory or select Whisper.';
    else if (/English-only/.test(text)) reason = 'The selected Whisper model is English-only. Select English or a compatible transcription model.';
    else if (/out of memory|bad_alloc|not enough memory|failed to allocate/i.test(text)) reason = 'Not enough memory. Close other applications or explicitly select a smaller local model.';
    else if (exitCode !== null) reason = `The native runner exited (0x${(exitCode >>> 0).toString(16).padStart(8, '0')}). Check the verified runner bundle and available memory.`;
    else if (/checksum/i.test(text)) reason = 'A model or runner failed checksum verification. Retry setup to replace the invalid file.';
    else if (httpStatus) reason = `A setup download or metadata request failed (HTTP ${httpStatus}). Check network access and retry; verified cached files are retained.`;
    else if (/fetch failed|network|socket|timeout|timed out|deadline|stalled/i.test(text)) reason = 'A download or startup stalled or timed out. Check network access and available memory, then retry setup.';
    else if (/ENOENT|EACCES|EPERM/.test(error?.code || text)) reason = 'The native runner could not launch. Check folder permissions and the verified runner bundle.';
    else if (/projector|mmproj/i.test(text)) reason = 'The selected model needs a compatible vision projector. Retry setup to complete the matching model pair.';
    else if (/format|unsupported|unsafe|quant|GGUF|model reference/i.test(text)) reason = 'The selected local model is unsupported or invalid. Review the model selection and compatible GGUF files.';
    return { operation: 'initialization', category: 'local-setup', stage, httpStatus, exitCode, message: `Local AI — ${stage}: ${reason}` };
}

function processLocalAudio(monoChunk24k) {
    if (!isLocalActive || (!whisperBaseUrl && !parakeet)) return;

    const samples = resample24kTo16k(monoChunk24k);
    const pcm = vadRemainder.length ? Buffer.concat([vadRemainder, samples]) : samples;
    let offset = 0;
    while (offset + VAD_FRAME_BYTES <= pcm.length) {
        processVad(pcm.subarray(offset, offset + VAD_FRAME_BYTES));
        offset += VAD_FRAME_BYTES;
    }
    vadRemainder = pcm.subarray(offset);
}

function stopLocalRunner(child) {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
        const closed = new Promise(resolve => child.once('close', resolve));
        stoppingRunners.add(closed);
        void closed.then(() => stoppingRunners.delete(closed));
    }
    stopNativeServer(child);
}

async function waitForLocalShutdown() {
    await initializationWork;
    await Promise.all(stoppingRunners);
}

function closeLocalSession() {
    localRuntime = null;
    isLocalActive = false;
    transcriptHandler = null;
    initializationController?.abort();
    initializationController = null;
    stopLocalRunner(llamaProcess);
    stopLocalRunner(whisperProcess);
    if (parakeet) {
        const { closed } = parakeet;
        stoppingRunners.add(closed);
        void closed.then(() => stoppingRunners.delete(closed));
        parakeet.close();
        parakeet = null;
    }
    speechModel = '';
    instantVoice = false;
    llamaProcess = null;
    whisperProcess = null;
    llamaBaseUrl = null;
    llamaApiKey = null;
    whisperBaseUrl = null;
    llamaModel = null;
    resetLocalAudio();
    localConversationHistory = [];
    currentSystemPrompt = null;
    currentLanguage = 'en';
}

async function cancelLocalInitialization() {
    if (!initializationController) {
        return false;
    }

    closeLocalSession();
    sendToRenderer('local-ai-download-progress', { active: false });
    sendToRenderer('session-initializing', false);
    sendToRenderer('update-status', 'Local AI download cancelled');
    return true;
}

function isLocalSessionActive() {
    return isLocalActive;
}

async function sendLocalText(text) {
    if (!isLocalActive || !llamaProcess) {
        return { success: false, error: 'No active local session' };
    }

    try {
        const answer = await sendToLlama(text);
        return { success: true, ...answer };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

function localScreenFailure(error) {
    const timeout = error.name === 'TimeoutError' || /timed out|timeout/i.test(error.message);
    const cancelled = error.name === 'AbortError' && !timeout;
    let category = 'local-response';
    let message = 'Local AI could not finish analyzing the screen. Try a smaller area or restart Local AI.';
    if (cancelled) {
        category = 'cancelled';
        message = 'Screen analysis cancelled.';
    } else if (timeout) {
        category = 'local-timeout';
        message = 'Local screen analysis timed out. Attach a smaller area and retry.';
    } else if (error.code === 'LOCAL_CONTEXT_LIMIT') {
        category = 'local-context';
        message = 'The image and required instructions exceed the local context. Shorten the question or use a larger context model.';
    } else if (error.code === 'LOCAL_TOKENIZER') {
        category = 'local-tokenizer';
        message = 'Local AI could not measure the screen prompt. Restart Local AI and retry.';
    } else if (error.code === 'LOCAL_RUNNER' || error.cause?.code === 'ECONNREFUSED') {
        category = 'local-runner';
        message = 'The local runner could not process this image. Attach a smaller area or restart Local AI.';
    }
    const httpStatus = error.httpStatus;
    const failure = { operation: 'screen', category, message,
        ...(Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? { httpStatus } : {}) };
    return { success: false, cancelled, error: message, failure };
}

async function sendLocalImage(base64Data, prompt) {
    if (!isLocalActive || !llamaProcess) {
        return { success: false, error: 'No active local session' };
    }

    const userMessage = {
        role: 'user',
        content: [
            { type: 'text', text: prompt },
            {
                type: 'image_url',
                image_url: {
                    url: `data:image/jpeg;base64,${base64Data}`,
                },
            },
        ],
    };

    let requestHistory = localConversationHistory.filter(screenFollowUp.canReplay);
    requestHistory.push({ role: 'user', content: prompt });
    requestHistory = trimLocalHistory(requestHistory);

    try {
        sendToRenderer('update-status', 'Analyzing image...');
        const reviewed = isReviewedScreen();
        const messages = [
            { role: 'system', content: reviewed ? reviewedScreenInstruction() : currentSystemPrompt || 'You are a helpful assistant.' },
            ...(reviewed ? [] : requestHistory.slice(0, -1)),
            userMessage,
        ];

        let isFirst = true;
        const fullText = await requestLlama(messages, text => {
            sendToRenderer(isFirst ? 'new-response' : 'update-response', text, { ...getRequestMetadata(), model: llamaModel });
            isFirst = false;
        });

        assertCurrentRequest();
        if (fullText.trim()) {
            saveScreenAnalysis(prompt, fullText, llamaModel);
        }

        sendToRenderer('update-status', 'Listening...');
        return { success: true, text: fullText, model: llamaModel };
    } catch (error) {
        const result = localScreenFailure(error);
        if (!result.cancelled && requestIsCurrent()) sendToRenderer('update-status', result.error);
        return result;
    }
}

module.exports = {
    initializeLocalSession,
    getLocalRuntime: () => localRuntime,
    getLocalInitializationFailure: () => initializationFailure,
    cancelLocalInitialization,
    processLocalAudio,
    resetLocalAudio,
    waitForLocalShutdown,
    closeLocalSession,
    isLocalSessionActive,
    sendLocalText,
    sendLocalImage,
};
