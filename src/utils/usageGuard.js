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

function allowedGroqModel(kind, model) {
    return MODELS[kind]?.includes(model) === true;
}

function groqVoiceError(config, transcriptionOnly = false) {
    if (!transcriptionOnly && !MODELS['groq-text'].includes(config.groqModel)) return 'Usage limits block the Groq answer model. Check your text selection before starting voice.';
    if (!MODELS['groq-transcription'].includes(config.groqTranscriptionModel || 'whisper-large-v3-turbo')) {
        return 'Usage limits block the Groq transcription model. Check your speech selection before starting voice.';
    }
    return '';
}

const WINDOWS = [
    [MINUTE, 'requests', 10, 'requests/min'], [DAY, 'requests', 100, 'requests/day'],
    [MINUTE, 'image', 3, 'images/min'], [HOUR, 'audio', 1800, 'audio seconds/hour'], [DAY, 'audio', 7200, 'audio seconds/day'],
];

function createGroqBudget() {
    const byModel = new Map();
    function reserve(kind, model, seconds = 0, now = Date.now()) {
        if (!allowedGroqModel(kind, model)) return { error: 'Choose a supported Groq model in Home before using usage limits.' };
        if (kind === 'groq-transcription' && (!Number.isFinite(seconds) || seconds <= 0 || seconds > 120)) {
            return { error: 'Could not verify the length of this audio clip.' };
        }
        const rows = (byModel.get(model) || []).filter(row => row.time > now - DAY);
        const image = kind === 'groq-image' ? 1 : 0;
        const audio = kind === 'groq-transcription' ? Math.max(10, Math.ceil(seconds)) : 0;
        // Find the first time all rolling limits admit this request.
        let retryAt = 0;
        const costs = { requests: 1, image, audio };
        for (const [period, field, limit] of WINDOWS) {
            const cost = costs[field];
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
    }
    reserve.snapshot = (now = Date.now()) => {
        const result = [];
        for (const [model, rows] of byModel) {
            for (const [period, field, limit, label] of WINDOWS) {
                const active = rows.filter(row => row[field] && row.time > now - period);
                if (!active.length) continue;
                const remaining = limit - active.reduce((sum, row) => sum + row[field], 0);
                result.push({ model, label, remaining, limit, nextAt: active[0].time + period });
            }
        }
        return result;
    };
    return reserve;
}

const runtimeGroqBudget = createGroqBudget();
module.exports = { allowedGroqModel, runtimeGroqBudget, createGroqBudget, groqVoiceError, allowedGeminiModel, GEMINI_LIMIT_ERROR };
