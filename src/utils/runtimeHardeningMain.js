const { mainRenderer, trustedSessionSender, validAudioFrame } = require('./mainWindowIpc');
const { ipcMain } = require('electron');
const storage = require('../storage');
const { groqModelPolicy } = require('./groqModelPolicy');
const { groqVoiceError } = require('./usageGuard');
const { createHash, randomUUID } = require('node:crypto');
const { markRequestStage, runSessionRequest, speechReviewPending, assertCurrentRequest, getRequestSignal, cancelSessionRequests } = require('./sessionRequests');
const { groqHttpFailure, groqTranscriptText } = require('./groqRequestPolicy');

let runtimeProviderMode = 'byok';
let runtimeUiEpoch;
let screenOnlySession = false;
let groqTranscriptionOnly = false;
let instantVoice = false;
let groqVoiceScope = '';
const groqVoiceCooldowns = new Map();
let originalIpcHandle = null;
const registeredHandlers = new Map();

const GROQ_VAD = {
    energyThreshold: 0.012,
    speechStartMs: 100,
    minimumSpeechMs: 250,
    silenceMs: 1600,
    preRollMs: 500,
    maxUtteranceSeconds: 120,
};

let groqVadState = createGroqVadState();

function voiceScope(apiKey, model) {
    return createHash('sha256').update(apiKey || '').digest('hex') + ':' + model;
}

function voiceCooldown(scope = groqVoiceScope) {
    for (const [key, failure] of groqVoiceCooldowns) {
        if (!(failure.retryAt > Date.now())) groqVoiceCooldowns.delete(key);
    }
    return groqVoiceCooldowns.get(scope);
}

function publishVoiceState(error) {
    const renderer = mainRenderer();
    renderer?.send('voice-state', { provider: 'groq', uiEpoch: runtimeUiEpoch,
        state: error ? 'paused' : 'ready', error: error || null });
}

function createGroqVadState() {
    return {
        speaking: false,
        speechMs: 0,
        voicedMs: 0,
        silenceMs: 0,
        sampleRate: 0,
        preRoll: [],
        preRollMs: 0,
        chunks: [],
        bytes: 0,
        pending: false,
        continuation: null,
        transcript: '',
        transcribed: false,
        requestId: randomUUID(),
        tooLong: false,
    };
}

function resetGroqVad() {
    if (groqVadState.pending) cancelSessionRequests('voice', groqVadState.requestId);
    groqVadState = createGroqVadState();
}

function calculatePcmRms(buffer) {
    if (!buffer || buffer.length < 2) return 0;
    const sampleCount = Math.floor(buffer.length / 2);
    let sumSquares = 0;
    for (let i = 0; i < sampleCount; i++) {
        const sample = buffer.readInt16LE(i * 2) / 32768;
        sumSquares += sample * sample;
    }
    return Math.sqrt(sumSquares / sampleCount);
}

function parseSampleRate(mimeType) {
    const match = String(mimeType || '').match(/rate=(\d+)/i);
    return match ? Number(match[1]) : 24000;
}

function pcmToWavBuffer(pcm, sampleRate = 24000) {
    const header = Buffer.alloc(44);
    const channels = 1;
    const bitsPerSample = 16;
    const blockAlign = channels * bitsPerSample / 8;
    const byteRate = sampleRate * blockAlign;
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + pcm.length, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36);
    header.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([header, pcm]);
}

async function transcribeGroqUtterance(pcm, sampleRate) {
    if (groqTranscriptionOnly) {
        const { freeAiCooldown, classifyFreeAiFailure } = require('./freeai');
        const cooling = freeAiCooldown();
        if (cooling) throw Object.assign(cooling, { failure: classifyFreeAiFailure(cooling, 'text') });
    }
    const apiKey = storage.getGroqApiKey();
    if (!apiKey) throw new Error('No Groq API key configured');
    const config = storage.getConfig(true);
    const preferences = storage.getPreferences(true);
    const error = preferences.usageGuard === true && groqVoiceError(config, groqTranscriptionOnly);
    if (error) throw new Error(error);
    const model = config.groqTranscriptionModel || 'whisper-large-v3-turbo';
    const policy = groqModelPolicy(model);
    if (policy && !policy.roles.includes('transcription')) throw new Error('Choose a Groq Whisper model on Home. No audio was sent.');
    const scope = voiceScope(apiKey, model);
    assertCurrentRequest();
    groqVoiceScope = scope;
    const cooling = voiceCooldown(scope);
    if (cooling) throw Object.assign(new Error(cooling.message), { failure: cooling });

    const selectedLanguage = String(preferences.selectedLanguage || 'en-US').split('-')[0].toLowerCase();
    const language = selectedLanguage === 'cmn' ? 'zh' : /^[a-z]{2}$/.test(selectedLanguage) ? selectedLanguage : null;

    const result = await (async () => {
        const form = new FormData();
        form.append('model', model);
        form.append('response_format', 'verbose_json');
        form.append('temperature', '0');
        form.append('file', new Blob([pcmToWavBuffer(pcm, sampleRate)], { type: 'audio/wav' }), 'utterance.wav');
        if (language) form.append('language', language);

        try {
            const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
                method: 'POST',
                headers: { Authorization: `Bearer ${apiKey}` },
                body: form,
                redirect: 'error',
                contextHaloSingleAttempt: groqTranscriptionOnly,
                contextHaloAudioSeconds: pcm.length / (2 * sampleRate),
                signal: getRequestSignal(),
            });

            if (!response.ok) {
                return groqHttpFailure(response, 'transcription', form.get('model'));
            }
            return { success: true, text: groqTranscriptText(await response.json()) };
        } catch (error) {
            return { success: false, error: error?.message || String(error) };
        }
    })();

    assertCurrentRequest();
    if (!result?.success) {
        if (result.failure?.retryAt > Date.now()) groqVoiceCooldowns.set(scope, result.failure);
        throw Object.assign(new Error(result?.error || 'Groq transcription failed'), { failure: result.failure });
    }
    publishVoiceState(null);
    return result.text || '';
}

function queueGroqUtterance(event, state) {
    state.pending = true;

    runSessionRequest('voice', async () => {
            mainRenderer()?.send('voice-state', { provider: 'groq', uiEpoch: runtimeUiEpoch, state: 'transcribing' });
            markRequestStage('transcribing');
            const fragment = await transcribeGroqUtterance(Buffer.concat(state.chunks), state.sampleRate);
            assertCurrentRequest();
            if (!fragment) return;
            state.transcribed = true;
            state.transcript = [state.transcript, fragment].filter(Boolean).join(' ');
            markRequestStage('transcript');
            const textHandler = registeredHandlers.get('send-text-message');
            if (!textHandler) throw new Error('Groq text handler is not ready');
            const result = await textHandler(event, state.transcript);
            if (result?.success === false) throw Object.assign(new Error(result.error || 'Groq response failed'), { failure: result.failure, reported: true });
        }, { requestId: state.requestId, silenceMs: state.silenceMs })
        .catch(error => {
            if (state !== groqVadState) return;
            // Keep transcripts and provider-returned error bodies out of diagnostics.
            const renderer = mainRenderer();
            if (renderer) {
                if (error.failure?.operation === 'transcription') publishVoiceState(error.failure);
                else publishVoiceState(null);
                if (error.failure && !error.reported) renderer.send('provider-request-error', error.failure, { kind: 'voice', requestId: state.requestId, uiEpoch: runtimeUiEpoch });
                renderer.send('update-status', (groqTranscriptionOnly ? 'Voice error: ' : 'Groq voice error: ') + error.message);
            }
        })
        .finally(() => {
            // The answer may finish while the next speaker is still starting.
            if (state === groqVadState) groqVadState = state.continuation || createGroqVadState();
        });
}

function processGroqVadFrame(event, pcm, sampleRate) {
    let state = groqVadState;
    const durationMs = pcm.length / (sampleRate * 2) * 1000;
    const rms = calculatePcmRms(pcm);
    const voice = rms >= GROQ_VAD.energyThreshold;

    // Detect a new utterance independently. The previous question's speech
    // duration must never let a click or a single voiced frame cancel its answer.
    const pending = state.pending ? state : null;
    if (pending) {
        if (!voice && !pending.continuation) return;
        state = pending.continuation ??= createGroqVadState();
        state.sampleRate = sampleRate;
    }
    if (!state.speaking) {
        state.preRoll.push(pcm);
        state.preRollMs += durationMs;
        while (state.preRollMs > GROQ_VAD.preRollMs && state.preRoll.length > 1) {
            state.preRollMs -= state.preRoll.shift().length / (sampleRate * 2) * 1000;
        }
        state.speechMs = voice ? state.speechMs + durationMs : 0;
        if (state.speechMs >= GROQ_VAD.speechStartMs) {
            state.speaking = true;
            state.voicedMs = state.speechMs;
            state.chunks = state.preRoll;
            state.preRoll = [];
            state.bytes = state.chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        }
        return;
    }

    state.silenceMs = voice ? 0 : state.silenceMs + durationMs;
    if (voice) state.voicedMs += durationMs;
    if (!state.tooLong) {
        state.chunks.push(pcm);
        state.bytes += pcm.length;
        if (state.bytes > sampleRate * 2 * GROQ_VAD.maxUtteranceSeconds) {
            state.tooLong = true;
            state.chunks = [];
            state.bytes = 0;
        }
    }

    const endOfSpeech = state.silenceMs >= (instantVoice ? 1000 : GROQ_VAD.silenceMs);
    if (pending) {
        if (state.voicedMs < GROQ_VAD.minimumSpeechMs) {
            if (endOfSpeech) pending.continuation = null;
            return;
        }
        // Preserve a real Groq continuation. Once Whisper has returned, reuse
        // the transcript and upload only new audio. FreeAI always starts fresh.
        groqVadState = state;
        cancelSessionRequests('voice', pending.requestId);
        if (!groqTranscriptionOnly) {
            state.transcript = pending.transcript;
            if (!pending.transcribed) {
                state.chunks = pending.chunks.concat(state.chunks);
                state.bytes += pending.bytes;
                state.tooLong = state.bytes > sampleRate * 2 * GROQ_VAD.maxUtteranceSeconds;
            }
        }
    }
    if (endOfSpeech) {
        if (state.tooLong) {
            resetGroqVad();
            const renderer = mainRenderer();
            renderer?.send('update-status', 'Groq voice input exceeded two minutes. Please repeat a shorter question.');
        } else if (state.voicedMs < GROQ_VAD.minimumSpeechMs) resetGroqVad();
        else queueGroqUtterance(event, state);
    }
}

function processGroqVadChunk(event, data, mimeType) {
    if (groqTranscriptionOnly && speechReviewPending()) return { success: true, ignored: true };
    const retryAt = groqTranscriptionOnly && require('./freeai').freeAiRetryAt();
    if (retryAt) {
        // Discard pre-roll too. Silence after the cooldown must not upload it.
        if (!groqVadState.pending && (groqVadState.speaking || groqVadState.preRoll.length)) resetGroqVad();
        return { success: true, ignored: true, retryAt };
    }
    const wasCooling = groqVoiceCooldowns.has(groqVoiceScope);
    const cooling = voiceCooldown();
    if (cooling) {
        return { success: true, ignored: true, retryAt: cooling.retryAt };
    }
    if (wasCooling) publishVoiceState(null);
    if (!data) return { success: true };
    const pcm = Buffer.from(data, 'base64');
    if (pcm.length % 2) return { success: false, error: 'Invalid PCM audio' };
    const sampleRate = parseSampleRate(mimeType);
    if (groqVadState.sampleRate && groqVadState.sampleRate !== sampleRate) {
        resetGroqVad();
    }
    // Fixed 20 ms analysis windows make turn timing independent of IPC chunk size.
    const frameBytes = sampleRate * 2 / 50;
    for (let offset = 0; offset < pcm.length; offset += frameBytes) {
        groqVadState.sampleRate = sampleRate;
        processGroqVadFrame(event, pcm.subarray(offset, offset + frameBytes), sampleRate);
    }
    return { success: true };
}

function shouldForwardAudioChannel(channel) {
    if (screenOnlySession) return false;
    const mode = storage.getAudioMode?.() || storage.getPreferences().audioMode || 'speaker_only';
    if (mode === 'off') return false;

    if (runtimeProviderMode === 'groq' || groqTranscriptionOnly) {
        if (mode === 'mic_only') return channel === 'send-mic-audio-content';
        return channel === 'send-audio-content';
    }

    if (mode === 'mic_only') return channel === 'send-mic-audio-content';
    if (mode === 'both') return true;
    return channel === 'send-audio-content';
}

function wrapIpcHandler(channel, handler) {
    registeredHandlers.set(channel, handler);

    if (channel === 'close-session') {
        return async (event, ...args) => {
            resetGroqVad();
            const result = await handler(event, ...args);
            runtimeProviderMode = 'byok';
            groqTranscriptionOnly = false;
            return result;
        };
    }

    if (channel === 'send-audio-content' || channel === 'send-mic-audio-content') {
        return async (event, payload, ...rest) => {
            if (runtimeProviderMode === 'mistral') return { success: false, error: 'Mistral supports text and screenshots only.' };
            if (!shouldForwardAudioChannel(channel)) return { success: true, ignored: true };
            if (runtimeProviderMode === 'groq' || groqTranscriptionOnly) {
                return processGroqVadChunk(event, payload?.data || '', payload?.mimeType || 'audio/pcm;rate=24000');
            }
            return handler(event, payload, ...rest);
        };
    }

    return handler;
}

function prepareRuntimeProvider(mode, uiEpoch, screenOnly = false, speech = null) {
    groqTranscriptionOnly = mode === 'freeai' && speech === 'groq';
    instantVoice = !screenOnly && (mode === 'groq' || groqTranscriptionOnly) && storage.getPreferences().responseMode === 'instant';
    screenOnlySession = screenOnly;
    runtimeProviderMode = mode;
    runtimeUiEpoch = uiEpoch;
    if (mode === 'groq' || groqTranscriptionOnly) groqVoiceScope = voiceScope(storage.getGroqApiKey(), storage.getConfig().groqTranscriptionModel || 'whisper-large-v3-turbo');
    resetGroqVad();
    if ((mode === 'groq' || groqTranscriptionOnly) && !screenOnly) publishVoiceState(voiceCooldown());
}

function installIpcHandlerHardening() {
    if (originalIpcHandle) return () => {};

    originalIpcHandle = ipcMain.handle.bind(ipcMain);
    ipcMain.handle = (channel, handler) => {
        const wrapped = wrapIpcHandler(channel, handler);
        return originalIpcHandle(channel, (event, ...args) => {
            if (!trustedSessionSender(event)) {
                return { success: false, error: 'Untrusted renderer' };
            }
            if (channel === 'send-audio-content' || channel === 'send-mic-audio-content') {
                if (!validAudioFrame(args[0])) {
                    return { success: false, error: 'Invalid audio payload' };
                }
            }
            return wrapped(event, ...args);
        });
    };

    return () => {
        if (originalIpcHandle) {
            ipcMain.handle = originalIpcHandle;
            originalIpcHandle = null;
        }
    };
}

module.exports = {
    resetRuntimeAudio: resetGroqVad,
    prepareRuntimeProvider,
    installIpcHandlerHardening,
};
