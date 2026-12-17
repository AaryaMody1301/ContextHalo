// These are conservative application limits, not the account's balance.
// Only times and durations are retained, across sessions until app exit.
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = HOUR * 24;
const MODELS = {
    'groq-transcription': ['whisper-large-v3-turbo', 'whisper-large-v3'],
    'groq-text': ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
    'groq-image': ['qwen/qwen3.8-27b'],
};

const GEMINI_MODELS = new Set(['gemini-4-live', 'gemini-3.8-flash', 'gemini-4-hydrogen']);
const GEMINI_LIMIT_ERROR = 'Usage limits block this Gemini selection. Check text, screen and live models on Home. Selections are unchanged.';

function allowedGeminiModel(model) {
    return GEMINI_MODELS.has(model);
}

function groqVoiceError(config) {
    if (!MODELS['groq-text'].includes(config.groqModel)) return 'Usage limits block the Groq answer model. Check your text selection before starting voice.';
    if (!MODELS['groq-transcription'].includes(config.groqTranscriptionModel || 'whisper-large-v3-turbo')) {
        return 'Usage limits block the Groq transcription model. Check your speech selection before starting voice.';
    }
    return '';
}

function createGroqBudget() {
    const byModel = new Map();
    return function reserve(kind, model, seconds = 0, now = Date.now()) {
        if (!MODELS[kind]?.includes(model)) return { error: 'Choose a supported Groq model in Home before using usage limits.' };
        if (kind === 'groq-transcription' && (!Number.isFinite(seconds) || seconds <= 0 || seconds > 120)) {
            return { error: 'Could not verify the length of this audio clip.' };
        }
        const rows = (byModel.get(model) || []).filter(row => row.time > now - DAY);
        const image = kind === 'groq-image' ? 1 : 0;
        const audio = kind === 'groq-transcription' ? Math.max(10, Math.ceil(seconds)) : 0;
        // Find the first time all rolling limits admit this request.
        let retryAt = 0;
        for (const [period, field, cost, limit] of [
            [MINUTE, 'requests', 1, 10], [DAY, 'requests', 1, 100],
            [MINUTE, 'image', image, 3], [HOUR, 'audio', audio, 1800], [DAY, 'audio', audio, 7200],
        ]) {
            if (!cost) continue;
            let total = cost;
            for (let i = rows.length - 1; i >= 0; i--) {
                const row = rows[i];
                if (row.time <= now - period) break;
                total += row[field];
                if (total > limit) { retryAt = Math.max(retryAt, row.time + period); break; }
            }
        }
        if (retryAt) return { error: 'ContextHalo paused this model at your local usage limit.', retryAt };
        rows.push({ time: now, requests: 1, image, audio });
        byModel.set(model, rows);
        return { allowed: true };
    };
}
module.exports = { createGroqBudget, groqVoiceError, allowedGeminiModel, GEMINI_LIMIT_ERROR };
