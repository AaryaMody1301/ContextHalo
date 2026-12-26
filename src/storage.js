const fs = require('fs');
const path = require('path');
const os = require('os');
const { randomUUID, createHash } = require('node:crypto');
const { sanitizeTranscriptHistory, sanitizeMarkers } = require('./utils/sessionData');
const { sanitizeConversationHistory, sanitizeScreenAnalysisHistory, sanitizeSessionProviderHistory } = require('./utils/providerHistoryPolicy');
const MISTRAL_MODELS = require('./utils/mistralModels.json');

const { validFreeAiSetting } = require('./utils/freeaiRouting');

const CONFIG_VERSION = 10;
const CREDENTIAL_FORMAT = 'windows-safe-storage-v1';
const DEFAULT_CONFIG = {
    configVersion: CONFIG_VERSION,
    onboarded: false,
    layout: 'normal',
    geminiLiveModel: 'gemini-4-live',
    geminiHttpModel: 'gemini-4-live',
    geminiScreenModel: 'same-as-text',
    groqModel: 'openai/gpt-oss-120b',
    groqImageModel: 'qwen/qwen3.8-27b',
    groqTranscriptionModel: 'whisper-large-v3-turbo',
    disableGroqThinking: true,
    mistralModel: MISTRAL_MODELS.find(model => model.recommended).id,
};
const DEFAULT_CREDENTIALS = { apiKey: '', groqApiKey: '', mistralApiKey: '', freeaiApiKey: '' };
let credentialCache = { ...DEFAULT_CREDENTIALS };
let credentialStorageReady = false;
let credentialStorageLocked = false;
let credentialWriteQueue = Promise.resolve();
const DEFAULT_PREFERENCES = {
    customPrompt: '',
    providerMode: 'groq',
    freeaiSpeech: 'local',
    freeaiRoute: 'coding',
    freeaiVisionModel: '',
    freeaiReviewSpeech: false,
    freeaiShareContext: false,
    selectedProfile: 'interview',
    selectedLanguage: 'en-US',
    selectedScreenshotInterval: '5',
    selectedImageQuality: 'medium',
    audioMode: 'speaker_only',
    fontSize: 20,
    backgroundTransparency: 0.8,
    usageGuard: false,
    cloudKnowledgeEnabled: false,
    cloudClipboardEnabled: false,
    googleSearchEnabled: false,
    localOffline: false,
    localBackend: 'auto',
    localLlmModel: 'unsloth/Qwen3.5-2B-GGUF:Q4_K_M',
    localModelDefaultVersion: 1,
    whisperModel: 'tiny.en',
};
const DEFAULT_KEYBINDS = null;
// Chromium may share this directory on Windows. Remove only app-managed files here.
const PERSONAL_ENTRIES = new Set([
    'config.json', 'credentials.json', 'preferences.json', 'keybinds.json', 'limits.json',
    'history', 'knowledge', 'practice', 'logs',
]);
const PERSONAL_TEMP_FILE = /^(?:config|credentials|preferences|keybinds|limits)\.json\.[0-9a-f-]{36}\.tmp$/;
const DOWNLOAD_DIRECTORIES = ['binaries', 'models'];
const DATA_SCOPES = new Set(['personal', 'downloads', 'all']);
let dataEraseInProgress = false;
const DEFAULT_LIMITS = { data: [] };

const RETIRED_GEMINI_LIVE_MODELS = new Set([
    'gemini-live-2.5-flash',
    'gemini-2.5-flash-native-audio-preview-09-2025',
    'gemini-2.0-flash-live-001',
]);
const RETIRED_GEMINI_HTTP_MODELS = new Set([
    'gemini-2.0-flash',
    'gemini-2.0-flash-001',
    'gemini-2.5-flash',
    'gemini-2.5-pro',
]);
const RETIRED_GROQ_MODELS = new Set([
    'groq/compound',
    'groq/compound-mini',
]);
const LEGACY_WHISPER_MODELS = {
    'Xenova/whisper-tiny': 'tiny.en',
    'Xenova/whisper-base': 'base.en',
    'Xenova/whisper-small': 'small.en',
};
const VALID_PROVIDER_MODES = new Set(['byok', 'groq', 'local', 'mistral', 'freeai']);

function getConfigDir() {
    if (os.platform() === 'win32') return path.join(os.homedir(), 'AppData', 'Roaming', 'ContextHalo');
    if (os.platform() === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'ContextHalo');
    return path.join(os.homedir(), '.config', 'ContextHalo');
}
function getLegacyConfigDir() {
    if (os.platform() !== 'win32') return null;
    const legacyName = Buffer.from([99, 104, 101, 97, 116, 105, 110, 103, 45, 100, 97, 100, 100, 121, 45, 99, 111, 110, 102, 105, 103]).toString('utf8');
    return path.join(os.homedir(), 'AppData', 'Roaming', legacyName);
}

function migratePreContextHaloConfigDir() {
    const legacyDir = getLegacyConfigDir();
    const currentDir = getConfigDir();
    if (!legacyDir || legacyDir === currentDir || fs.existsSync(currentDir) || !fs.existsSync(legacyDir)) return;
    try {
        fs.renameSync(legacyDir, currentDir);
        console.log('Migrated pre-ContextHalo configuration to the ContextHalo data directory.');
    } catch (error) {
        console.warn('Could not migrate the pre-ContextHalo configuration directory:', error.message);
    }
}

function getConfigPath() { return path.join(getConfigDir(), 'config.json'); }
function getCredentialsPath() { return path.join(getConfigDir(), 'credentials.json'); }
function getPreferencesPath() { return path.join(getConfigDir(), 'preferences.json'); }
function getKeybindsPath() { return path.join(getConfigDir(), 'keybinds.json'); }
function getLimitsPath() { return path.join(getConfigDir(), 'limits.json'); }
function getHistoryDir() { return path.join(getConfigDir(), 'history'); }

function readJsonFile(filePath, defaultValue, strict = false) {
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT') return defaultValue;
        console.warn(`Error reading ${filePath}:`, error.message);
        if (strict) throw Object.assign(new Error('Saved data could not be read. Existing files were not changed; retry after checking folder access.'), {
            code: 'STORAGE_UNREADABLE', cause: error,
        });
        return defaultValue;
    }
}

function writeJsonFile(filePath, data) {
    if (dataEraseInProgress) return false;
    const temporary = `${filePath}.${randomUUID()}.tmp`;
    try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(temporary, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(temporary, filePath);
        return true;
    } catch (error) {
        try { fs.unlinkSync(temporary); } catch {}
        console.error(`Error writing ${filePath}:`, error.message);
        return false;
    }
}

function normalizeCredentials(credentials) {
    return {
        apiKey: String(credentials?.apiKey || '').trim(),
        groqApiKey: String(credentials?.groqApiKey || '').trim(),
        freeaiApiKey: String(credentials?.freeaiApiKey || '').trim(),
        mistralApiKey: String(credentials?.mistralApiKey || '').trim(),
    };
}

function isPackagedWindows() {
    if (os.platform() !== 'win32') return false;
    try { return require('electron').app?.isPackaged === true; }
    catch { return false; }
}

async function getWindowsAsyncSafeStorage() {
    if (os.platform() !== 'win32') return null;
    try {
        const electron = require('electron');
        const safeStorage = electron && typeof electron === 'object' ? electron.safeStorage : null;
        if (!safeStorage
            || typeof safeStorage.isAsyncEncryptionAvailable !== 'function'
            || typeof safeStorage.encryptStringAsync !== 'function'
            || typeof safeStorage.decryptStringAsync !== 'function') return null;
        return await safeStorage.isAsyncEncryptionAvailable() ? safeStorage : null;
    } catch {
        return null;
    }
}

function isEncryptedCredentialFile(raw) {
    return raw?.format === CREDENTIAL_FORMAT && raw?.encrypted && typeof raw.encrypted === 'object';
}

async function encryptCredentialAsync(value, safeStorage) {
    if (!value) return '';
    return (await safeStorage.encryptStringAsync(String(value))).toString('base64');
}

async function decryptCredentialAsync(value, safeStorage) {
    if (!value) return { result: '', shouldReEncrypt: false };
    const decoded = await safeStorage.decryptStringAsync(Buffer.from(String(value), 'base64'));
    if (!decoded || typeof decoded.result !== 'string') throw new Error('Windows credential decryption returned an invalid result.');
    return { result: decoded.result, shouldReEncrypt: decoded.shouldReEncrypt === true };
}

async function decodeStoredCredentialsAsync(raw, safeStorage) {
    if (!isEncryptedCredentialFile(raw)) {
        return { credentials: normalizeCredentials(raw), shouldReEncrypt: false };
    }
    if (!safeStorage) return null;

    try {
        const [apiKey, groqApiKey, mistralApiKey, freeaiApiKey] = await Promise.all([
            decryptCredentialAsync(raw.encrypted.apiKey, safeStorage),
            decryptCredentialAsync(raw.encrypted.groqApiKey, safeStorage),
            decryptCredentialAsync(raw.encrypted.mistralApiKey, safeStorage),
            decryptCredentialAsync(raw.encrypted.freeaiApiKey, safeStorage),
        ]);
        return {
            credentials: normalizeCredentials({ apiKey: apiKey.result, groqApiKey: groqApiKey.result, mistralApiKey: mistralApiKey.result, freeaiApiKey: freeaiApiKey.result }),
            shouldReEncrypt: apiKey.shouldReEncrypt || groqApiKey.shouldReEncrypt || mistralApiKey.shouldReEncrypt || freeaiApiKey.shouldReEncrypt,
        };
    } catch (error) {
        console.error('Could not decrypt Windows credentials:', error.message);
        return null;
    }
}

async function writeCredentialsFileAsync(credentials, safeStorageOverride) {
    const normalized = normalizeCredentials(credentials);
    const safeStorage = safeStorageOverride === undefined ? await getWindowsAsyncSafeStorage() : safeStorageOverride;

    if (safeStorage) {
        const [apiKey, groqApiKey, mistralApiKey, freeaiApiKey] = await Promise.all([
            encryptCredentialAsync(normalized.apiKey, safeStorage),
            encryptCredentialAsync(normalized.groqApiKey, safeStorage),
            encryptCredentialAsync(normalized.mistralApiKey, safeStorage),
            encryptCredentialAsync(normalized.freeaiApiKey, safeStorage),
        ]);
        const saved = writeJsonFile(getCredentialsPath(), {
            format: CREDENTIAL_FORMAT,
            encrypted: { apiKey, groqApiKey, mistralApiKey, freeaiApiKey },
        });
        if (saved) {
            credentialCache = normalized;
            credentialStorageReady = true;
            credentialStorageLocked = false;
        }
        return saved;
    }

    if (isPackagedWindows()) {
        throw new Error('Windows credential encryption is unavailable. Existing keys were not changed.');
    }

    // Plain JSON remains only as a development/test fallback when Electron's
    // Windows DPAPI-backed async safeStorage API is unavailable.
    const saved = writeJsonFile(getCredentialsPath(), normalized);
    if (saved) {
        credentialCache = normalized;
        credentialStorageReady = true;
        credentialStorageLocked = false;
    }
    return saved;
}

async function initializeCredentialStorage() {
    let rawCredentials;
    try {
        rawCredentials = readJsonFile(getCredentialsPath(), {}, true);
    } catch {
        credentialCache = { ...DEFAULT_CREDENTIALS };
        credentialStorageReady = false;
        credentialStorageLocked = true;
        return false;
    }

    if (os.platform() !== 'win32') {
        credentialCache = isEncryptedCredentialFile(rawCredentials)
            ? { ...DEFAULT_CREDENTIALS }
            : normalizeCredentials({ ...DEFAULT_CREDENTIALS, ...rawCredentials });
        credentialStorageReady = true;
        credentialStorageLocked = isEncryptedCredentialFile(rawCredentials);
        return !credentialStorageLocked;
    }

    const safeStorage = await getWindowsAsyncSafeStorage();
    if (!safeStorage && isPackagedWindows()) {
        console.warn('Windows credential encryption is temporarily unavailable; existing API keys were left unchanged.');
        credentialCache = { ...DEFAULT_CREDENTIALS };
        credentialStorageReady = false;
        credentialStorageLocked = true;
        return false;
    }
    if (isEncryptedCredentialFile(rawCredentials)) {
        if (!safeStorage) {
            console.warn('Windows credential encryption is temporarily unavailable; encrypted API keys were left unchanged.');
            credentialCache = { ...DEFAULT_CREDENTIALS };
            credentialStorageReady = false;
            credentialStorageLocked = true;
            return false;
        }
        const decoded = await decodeStoredCredentialsAsync(rawCredentials, safeStorage);
        if (!decoded) {
            credentialCache = { ...DEFAULT_CREDENTIALS };
            credentialStorageReady = false;
            credentialStorageLocked = true;
            return false;
        }
        credentialCache = decoded.credentials;
        credentialStorageReady = true;
        credentialStorageLocked = false;
        if (decoded.shouldReEncrypt) {
            try {
                if (!await writeCredentialsFileAsync(decoded.credentials, safeStorage)) throw new Error('Could not save key rotation');
            } catch {
                console.warn('Windows credential key rotation could not be persisted; the decrypted keys remain available for this session.');
            }
        }
        return true;
    }

    const normalized = normalizeCredentials({ ...DEFAULT_CREDENTIALS, ...rawCredentials });
    try {
        return await writeCredentialsFileAsync(normalized, safeStorage);
    } catch {
        credentialCache = { ...DEFAULT_CREDENTIALS };
        credentialStorageReady = false;
        credentialStorageLocked = true;
        console.warn('Windows credential encryption could not complete; existing keys were left unchanged.');
        return false;
    }
}

function normalizeFontSize(value) {
    const legacy = { small: 16, medium: 20, large: 24 };
    if (typeof value === 'string' && legacy[value]) return legacy[value];
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric >= 12 && numeric <= 48 ? numeric : DEFAULT_PREFERENCES.fontSize;
}

function migrateConfig(rawConfig = {}) {
    const source = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
    const previousVersion = Number(source.configVersion) || 0;
    const config = { ...DEFAULT_CONFIG, ...source, configVersion: CONFIG_VERSION };

    if (typeof config.geminiLiveModel !== 'string' || !config.geminiLiveModel.trim()
        || (previousVersion < CONFIG_VERSION && RETIRED_GEMINI_LIVE_MODELS.has(config.geminiLiveModel))) {
        config.geminiLiveModel = DEFAULT_CONFIG.geminiLiveModel;
    }
    if (typeof config.geminiHttpModel !== 'string' || !config.geminiHttpModel.trim()
        || (previousVersion < CONFIG_VERSION && RETIRED_GEMINI_HTTP_MODELS.has(config.geminiHttpModel))) {
        config.geminiHttpModel = DEFAULT_CONFIG.geminiHttpModel;
    }
    if (previousVersion < 4 && source.groqModel === 'qwen/qwen3.6-27b') {
        config.groqModel = DEFAULT_CONFIG.groqModel;
    }
    if (!config.groqModel || RETIRED_GROQ_MODELS.has(config.groqModel)) config.groqModel = DEFAULT_CONFIG.groqModel;
    // Groq shut down Qwen 3.6 for Free/Developer on 2026-09-14 and names
    // Qwen 3.8 as its replacement. Migrate the old ContextHalo default once.
    // Enterprise catalogs may still expose 3.6, so the dynamic picker can
    // surface it again after this migration when the account reports access.
    if (previousVersion < 8 && source.groqImageModel === 'qwen/qwen3.6-27b') {
        config.groqImageModel = DEFAULT_CONFIG.groqImageModel;
    }
    if (!config.groqImageModel || RETIRED_GROQ_MODELS.has(config.groqImageModel)) config.groqImageModel = DEFAULT_CONFIG.groqImageModel;
    if (!config.groqTranscriptionModel) config.groqTranscriptionModel = DEFAULT_CONFIG.groqTranscriptionModel;
    // Previous releases pinned Small 4. Preserve that choice when adding the picker.
    if ((!Object.hasOwn(source, 'mistralModel') && Object.keys(source).length)
        || !MISTRAL_MODELS.some(model => model.id === config.mistralModel)) {
        config.mistralModel = MISTRAL_MODELS.find(model => model.legacyDefault).id;
    }

    return config;
}

function migratePreferences(rawPreferences = {}) {
    const source = rawPreferences && typeof rawPreferences === 'object' ? rawPreferences : {};
    const preferences = { ...DEFAULT_PREFERENCES, ...source };

    if (!['local', 'groq'].includes(preferences.freeaiSpeech)) preferences.freeaiSpeech = 'local';
    preferences.freeaiShareContext = preferences.freeaiShareContext === true;
    for (const key of ['freeaiRoute', 'freeaiVisionModel', 'freeaiReviewSpeech']) {
        if (!validFreeAiSetting(key, preferences[key])) preferences[key] = DEFAULT_PREFERENCES[key];
    }
    if (preferences.providerMode === 'cloud') preferences.providerMode = 'byok';
    if (!VALID_PROVIDER_MODES.has(preferences.providerMode)) preferences.providerMode = 'byok';

    preferences.fontSize = normalizeFontSize(preferences.fontSize);
    preferences.whisperModel = LEGACY_WHISPER_MODELS[preferences.whisperModel] || preferences.whisperModel || DEFAULT_PREFERENCES.whisperModel;
    // Qwen 3.5 4B was the old implicit default. Move only that old default to
    // the faster 2B preset once; custom/explicit alternatives remain untouched.
    if ((Number(source.localModelDefaultVersion) || 0) < 1
        && (!source.localLlmModel || source.localLlmModel === 'unsloth/Qwen3.5-4B-GGUF:Q4_K_M')) {
        preferences.localLlmModel = DEFAULT_PREFERENCES.localLlmModel;
    }
    preferences.localOffline = preferences.localOffline === true;
    preferences.localBackend = preferences.localBackend === 'cpu' ? 'cpu' : 'auto';
    preferences.localModelDefaultVersion = 1;

    preferences.usageGuard = preferences.usageGuard === true;
    preferences.cloudKnowledgeEnabled = preferences.cloudKnowledgeEnabled === true;
    preferences.cloudClipboardEnabled = preferences.cloudClipboardEnabled === true;

    if (typeof preferences.googleSearchEnabled === 'string') {
        preferences.googleSearchEnabled = preferences.googleSearchEnabled === 'true';
    } else {
        preferences.googleSearchEnabled = preferences.googleSearchEnabled === true;
    }

    return preferences;
}

function initializeStorage() {
    lastCheckpoint = null;
    invalidateAudioMode();
    migratePreContextHaloConfigDir();
    fs.mkdirSync(getConfigDir(), { recursive: true });
    for (const [file, migrate] of [[getConfigPath(), migrateConfig], [getPreferencesPath(), migratePreferences]]) {
        try {
            writeJsonFile(file, migrate(readJsonFile(file, {}, true)));
        } catch {
            // An unreadable existing file is not a new installation. Leave it for recovery.
        }
    }

    let rawCredentials;
    try { rawCredentials = readJsonFile(getCredentialsPath(), {}, true); } catch {}
    if (!rawCredentials || isEncryptedCredentialFile(rawCredentials)) {
        // Async safeStorage is initialized after app.ready. Never rewrite an
        // encrypted file from this synchronous bootstrap path.
        credentialCache = { ...DEFAULT_CREDENTIALS };
        credentialStorageReady = false;
        credentialStorageLocked = !rawCredentials || os.platform() !== 'win32';
    } else {
        credentialCache = normalizeCredentials({ ...DEFAULT_CREDENTIALS, ...rawCredentials });
        credentialStorageReady = os.platform() !== 'win32';
        credentialStorageLocked = false;
        if (os.platform() !== 'win32') writeJsonFile(getCredentialsPath(), credentialCache);
    }

    if (!fs.existsSync(getLimitsPath())) writeJsonFile(getLimitsPath(), DEFAULT_LIMITS);
    fs.mkdirSync(getHistoryDir(), { recursive: true });
    migrateProviderHistoryFiles();
}

function migrateProviderHistoryFiles(now = Date.now()) {
    let files = [];
    try {
        files = fs.readdirSync(getHistoryDir()).filter(file => /^\d{1,30}\.json$/.test(file));
    } catch {
        return;
    }
    for (const file of files) {
        const filePath = path.join(getHistoryDir(), file);
        try {
            readSessionFile(filePath, now, true);
        } catch {
            // Preserve unreadable files; History already surfaces them explicitly.
        }
    }
}

function getConfig(strict = false) { return migrateConfig(readJsonFile(getConfigPath(), {}, strict)); }
function setGeminiModels(models) {
    const { geminiModelRouteError, geminiModelPolicy } = require('./utils/geminiModelPolicy');
    const keys = ['geminiLiveModel', 'geminiHttpModel', 'geminiScreenModel'];
    if (!models || typeof models !== 'object' || Array.isArray(models) || Object.keys(models).length !== keys.length
        || keys.some(key => typeof models[key] !== 'string')) throw new Error('Invalid Gemini model settings');
    const previous = getConfig();
    if ((models.geminiLiveModel !== previous.geminiLiveModel && geminiModelRouteError(models.geminiLiveModel, 'live'))
        || (!geminiModelPolicy(models.geminiLiveModel)?.roles.includes('live') && models.geminiLiveModel !== previous.geminiLiveModel)
        || (geminiModelRouteError(models.geminiHttpModel, 'generate') && !geminiModelPolicy(models.geminiHttpModel)?.roles.includes('text'))
        || (models.geminiScreenModel !== 'same-as-text' && !geminiModelPolicy(models.geminiScreenModel)?.roles.includes('screen'))) {
        throw new Error('Choose compatible Gemini models in Home');
    }
    const effectiveScreen = models.geminiScreenModel === 'same-as-text' ? models.geminiHttpModel : models.geminiScreenModel;
    if (geminiModelPolicy(effectiveScreen)?.route === 'live' && !geminiModelPolicy(effectiveScreen).roles.includes('screen')) {
        throw new Error('Choose a separate screen model; the selected text model does not support screen analysis.');
    }
    return setConfig(Object.fromEntries(keys.map(key => [key, models[key]])));
}

function setConfig(config) { return writeJsonFile(getConfigPath(), migrateConfig({ ...readJsonFile(getConfigPath(), {}, true), ...config })); }
function updateConfig(key, value) {
    if (key === 'geminiScreenModel') {
        const { geminiModelPolicy } = require('./utils/geminiModelPolicy');
        const policy = geminiModelPolicy(value);
        if (value !== 'same-as-text' && (!policy?.roles.includes('screen') || policy.contextHaloCompatibility !== 'supported')) {
            throw new Error('Choose a supported screen analysis model.');
        }
    }
    if (key === 'mistralModel' && !MISTRAL_MODELS.some(model => model.id === value)) throw new Error('Choose a supported Mistral model.');
    return setConfig({ [key]: value });
}
function getCredentials() { return { ...credentialCache }; }
function setCredentials(credentials) {
    credentialWriteQueue = credentialWriteQueue.catch(() => {}).then(async () => {
        if (os.platform() === 'win32' && !credentialStorageReady) {
            await initializeCredentialStorage();
            if (!credentialStorageReady && credentialStorageLocked) {
                throw new Error('Windows credential encryption is unavailable. Existing keys were not changed.');
            }
        }
        return writeCredentialsFileAsync({ ...credentialCache, ...credentials });
    });
    return credentialWriteQueue;
}
function getApiKey() { return credentialCache.apiKey || ''; }
function setApiKey(apiKey) { return setCredentials({ apiKey }); }
function getGroqApiKey() { return credentialCache.groqApiKey || ''; }
function setGroqApiKey(groqApiKey) { return setCredentials({ groqApiKey }); }
function getFreeAiApiKey() { return credentialCache.freeaiApiKey || ''; }
function setFreeAiApiKey(freeaiApiKey) { return setCredentials({ freeaiApiKey }); }
function getMistralApiKey() { return credentialCache.mistralApiKey || ''; }
function setMistralApiKey(mistralApiKey) { return setCredentials({ mistralApiKey }); }
function getPreferences(strict = false) { return migratePreferences(readJsonFile(getPreferencesPath(), {}, strict)); }
// Only cache the single audio setting used by all three IPC layers. Never
// retain a preferences snapshot (it may include personal notes) across frames.
let audioMode;
function invalidateAudioMode() { audioMode = undefined; }
function getAudioMode() {
    try { return audioMode ??= (getPreferences(true).audioMode || 'speaker_only'); }
    catch { return 'off'; } // Drop this frame on a read failure and try again next frame.
}
function setPreferences(preferences) {
    const saved = writeJsonFile(getPreferencesPath(), migratePreferences({ ...readJsonFile(getPreferencesPath(), {}, true), ...preferences }));
    if (saved) invalidateAudioMode();
    return saved;
}
function updatePreference(key, value) { return setPreferences({ [key]: value }); }
function getKeybinds() { return readJsonFile(getKeybindsPath(), DEFAULT_KEYBINDS); }
function setKeybinds(keybinds) { return writeJsonFile(getKeybindsPath(), keybinds); }

// Provider limits are telemetry only. The API response is the source of truth for quota.
function getLimits() { return readJsonFile(getLimitsPath(), DEFAULT_LIMITS); }
function setLimits(limits) { return writeJsonFile(getLimitsPath(), limits); }
function getTodayDateString() { return new Date().toISOString().slice(0, 10); }
function getTodayLimits() {
    const limits = getLimits();
    const today = getTodayDateString();
    let entry = limits.data.find(item => item.date === today);
    if (!entry) {
        limits.data = [];
        entry = { date: today, providers: {} };
        limits.data.push(entry);
        setLimits(limits);
    }
    return entry;
}
function incrementLimitCount(model) {
    const limits = getLimits();
    const entry = getTodayLimits();
    entry.gemini = entry.gemini || {};
    entry.gemini[model] = (entry.gemini[model] || 0) + 1;
    const saved = limits.data.find(item => item.date === entry.date);
    if (saved) Object.assign(saved, entry);
    else limits.data = [entry];
    setLimits(limits);
    return entry;
}
function incrementCharUsage(provider, model, charCount) {
    const limits = getLimits();
    const entry = getTodayLimits();
    entry.providers = entry.providers || {};
    entry.providers[provider] = entry.providers[provider] || {};
    const usage = entry.providers[provider][model] || { chars: 0, requests: 0 };
    usage.chars += Math.max(0, Number(charCount) || 0);
    usage.requests += 1;
    entry.providers[provider][model] = usage;
    const saved = limits.data.find(item => item.date === entry.date);
    if (saved) Object.assign(saved, entry);
    else limits.data = [entry];
    setLimits(limits);
    return entry;
}
function getAvailableModel() { return getConfig().geminiHttpModel || DEFAULT_CONFIG.geminiHttpModel; }
function getSessionPath(sessionId) {
    if (typeof sessionId !== 'string' || !/^\d{1,30}$/.test(sessionId)) throw new Error('Invalid session ID');
    return path.join(getHistoryDir(), `${sessionId}.json`);
}
// The live HUD sends a bounded rolling window. Preserve the prefix on disk
// while replacing the overlapping suffix, so retries never append duplicates.
function mergeWindow(previous, incoming, rolling) {
    if (!rolling || !Array.isArray(previous)) return incoming;
    if (!incoming.length) return previous;
    const first = incoming[0].timestamp;
    return previous.filter(item => item.timestamp < first).concat(incoming);
}

// A small atomic tail amortizes full history rewrites. Cache only the latest
// checkpoint's version and counts, never a transcript. The regular JSON file
// is authoritative once its revision reaches the tail's lastUpdated value.
let lastCheckpoint = null;
const TAIL_LIMIT = 16;

const MAX_CONTEXT_TAIL = 64;

function windowDigest(items) {
    return createHash('sha256').update(JSON.stringify(items)).digest('hex');
}

// Keep a proof of the current rolling window, never the transcript itself.
// Older renderers may submit the entire window again, including the prefix
// already in the checkpoint. A changed or shifted prefix takes the full path.
function checkpointWindow(items, limit) {
    if (!items?.length) return { count: 0 };
    const window = items.slice(-limit);
    return { count: window.length, last: window.at(-1).timestamp, digest: windowDigest(window) };
}

function contextTail(base, previous, incoming) {
    if (!incoming.length) return previous || [];
    if (incoming.some((item, i) => i && item.timestamp < incoming[i - 1].timestamp)) return null;
    if (!base.count || incoming[0].timestamp > base.last) return mergeWindow(previous, incoming, true);
    if (incoming.length < base.count || windowDigest(incoming.slice(0, base.count)) !== base.digest) return null;
    const delta = incoming.slice(base.count);
    // Equal timestamps form one group. Never remove only part of that group.
    if (delta.length && delta[0].timestamp <= base.last) return null;
    return delta;
}

function fileVersion(file) {
    const stat = fs.statSync(file);
    return `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
}

function writeCheckpoint(file, session) {
    if (!writeJsonFile(file, session)) return false;
    lastCheckpoint = null;
    try {
        if (fs.existsSync(file + '.pending')) fs.unlinkSync(file + '.pending');
        lastCheckpoint = { file, version: fileVersion(file), updated: session.lastUpdated,
            liveTranscript: checkpointWindow(session.liveTranscript, 1000), markers: checkpointWindow(session.markers, 500),
            turn: session.conversationHistory.length, screen: session.screenAnalysisHistory.length };
    } catch {
        // The rename committed. A leftover tail is recognized on the next read.
    }
    return true;
}

function cleanEntry(entry) {
    if (!['turn', 'screen'].includes(entry?.kind) || !Number.isSafeInteger(entry.index) || entry.index < 0) throw historyReadError('SESSION_UNREADABLE');
    const clean = entry.kind === 'turn' ? sanitizeConversationHistory : sanitizeScreenAnalysisHistory;
    const [value] = clean([entry.value]);
    if (!value) throw historyReadError('SESSION_UNREADABLE');
    return { kind: entry.kind, index: entry.index, value };
}

function applyEntries(session, entries, retry = false) {
    if (!Array.isArray(entries)) throw historyReadError('SESSION_UNREADABLE');
    for (const entry of entries) {
        if (!retry && entry?.kind === 'context') {
            session.liveTranscript = mergeWindow(session.liveTranscript, entry.liveTranscript, true);
            session.markers = mergeWindow(session.markers, entry.markers, true);
            continue;
        }
        const { kind, index, value } = cleanEntry(entry);
        const list = kind === 'turn' ? session.conversationHistory : session.screenAnalysisHistory;
        if (retry && index < list.length && JSON.stringify(list[index]) === JSON.stringify(value)) continue;
        if (index !== list.length) throw historyReadError('SESSION_UNREADABLE');
        list.push(value);
    }
}

function readTail(file, updated) {
    const pending = readJsonFile(file + '.pending', undefined, true);
    if (pending === undefined) return null;
    if (pending?.session !== path.basename(file)) throw historyReadError('SESSION_UNREADABLE');
    if (!Number.isSafeInteger(pending.lastUpdated) || !Array.isArray(pending.entries)
        || !pending.entries.length || pending.entries.length >= TAIL_LIMIT) throw historyReadError('SESSION_UNREADABLE');
    if (pending.lastUpdated <= updated) return null;
    if (pending.base !== updated) throw historyReadError('SESSION_UNREADABLE');
    const contexts = pending.entries.filter(entry => entry?.kind === 'context');
    if (contexts.length > 1) throw historyReadError('SESSION_UNREADABLE');
    for (const { liveTranscript, markers } of contexts) {
        if (!Array.isArray(liveTranscript) || !Array.isArray(markers) || liveTranscript.length + markers.length > MAX_CONTEXT_TAIL
            || JSON.stringify(liveTranscript) !== JSON.stringify(sanitizeTranscriptHistory(liveTranscript))
            || JSON.stringify(markers) !== JSON.stringify(sanitizeMarkers(markers))) throw historyReadError('SESSION_UNREADABLE');
    }
    return pending;
}

function appendToCheckpoint(file, entry, context) {
    const base = lastCheckpoint;
    if (base?.file !== file || !fs.existsSync(file) || fileVersion(file) !== base.version) return;
    const tail = readTail(file, base.updated);
    const entries = tail?.entries || [];
    if (context) {
        const index = entries.findIndex(item => item.kind === 'context');
        const prior = entries[index];
        const liveTranscript = contextTail(base.liveTranscript, prior?.liveTranscript, sanitizeTranscriptHistory(context.liveTranscript));
        const markers = contextTail(base.markers, prior?.markers, sanitizeMarkers(context.markers));
        if (!liveTranscript || !markers || liveTranscript.length + markers.length > MAX_CONTEXT_TAIL) return;
        entries[index < 0 ? entries.length : index] = { kind: 'context', liveTranscript, markers };
    } else {
        const next = cleanEntry(entry);
        const expected = base[next.kind] + entries.filter(item => item.kind === next.kind).length;
        if (next.index !== expected) return; // Recheck retries against the complete history.
        entries.push(next);
    }
    if (entries.length >= TAIL_LIMIT) return;
    const lastUpdated = Math.max(Date.now(), (tail?.lastUpdated ?? base.updated) + 1);
    const pending = { session: path.basename(file), base: base.updated, lastUpdated, entries };
    if (Buffer.byteLength(JSON.stringify(pending)) > 512 * 1024) return;
    return writeJsonFile(file + '.pending', pending);
}

function saveSession(sessionId, data) {
    const file = getSessionPath(sessionId);
    sessionMetadata.delete(`${sessionId}.json`);
    if (Array.isArray(data.historyEntries) && data.historyEntries.length === 1 && Object.keys(data).length === 1) {
        const saved = appendToCheckpoint(file, data.historyEntries[0]);
        if (saved !== undefined) return saved;
    // A closing renderer can arrive after provider shutdown. Always checkpoint
    // its last save so the JSON file alone includes all final turns and speech.
    } else if (!data.finalize && data.rollingContext === true && Array.isArray(data.liveTranscript) && Array.isArray(data.markers)
        && Object.keys(data).length === 3) {
        const saved = appendToCheckpoint(file, null, data);
        if (saved !== undefined) return saved;
    }
    const existing = getSession(sessionId);
    const session = {
        ...(existing || {}),
        sessionId,
        createdAt: existing?.createdAt || Number(sessionId) || Date.now(),
        lastUpdated: Math.max(Date.now(), (Number(existing?.lastUpdated) || 0) + 1),
        profile: data.profile ?? existing?.profile ?? null,
        customPrompt: data.customPrompt ?? existing?.customPrompt ?? null,
        ...(Object.hasOwn(data, 'liveTranscript') ? { liveTranscript: mergeWindow(existing?.liveTranscript, sanitizeTranscriptHistory(data.liveTranscript), data.rollingContext === true) } : {}),
        ...(Object.hasOwn(data, 'markers') ? { markers: mergeWindow(existing?.markers, sanitizeMarkers(data.markers), data.rollingContext === true) } : {}),
        ...(Object.hasOwn(data, 'sessionPack') ? { sessionPack: require('./utils/sessionData').sanitizeSessionPack(data.sessionPack) } : {}),
        conversationHistory: sanitizeConversationHistory(data.conversationHistory || existing?.conversationHistory || []),
        screenAnalysisHistory: sanitizeScreenAnalysisHistory(data.screenAnalysisHistory || existing?.screenAnalysisHistory || []),
    };
    if (data.historyEntries !== undefined) applyEntries(session, data.historyEntries, true);
    return writeCheckpoint(file, session);
}

function readSessionFile(file, now, compact = false) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw historyReadError('SESSION_UNREADABLE');
    const tail = readTail(file, data.lastUpdated);
    if (tail) {
        applyEntries(data, tail.entries);
        data.lastUpdated = tail.lastUpdated;
    }
    const { session, changed } = sanitizeSessionProviderHistory(data, now);
    if (changed || (compact && fs.existsSync(file + '.pending'))) writeCheckpoint(file, session);
    return session;
}

function flushSessionHistory(sessionId) {
    const file = getSessionPath(sessionId);
    if (!fs.existsSync(file + '.pending')) return;
    try { readSessionFile(file, Date.now(), true); }
    catch { console.warn('History checkpoint deferred until restart.'); }
}
// History reads must distinguish missing data from denied or corrupt data. Never
// send filesystem paths or transcript contents to the renderer in an error.
function historyReadError(code = 'HISTORY_UNAVAILABLE') {
    const message = code === 'SESSION_UNREADABLE'
        ? 'This session could not be read. It may be damaged or inaccessible. Other sessions are unchanged.'
        : 'History could not be loaded. Check access to the ContextHalo data folder and retry.';
    return Object.assign(new Error(message), { code });
}
function getSession(sessionId) {
    const file = getSessionPath(sessionId);
    try {
        return readSessionFile(file, Date.now());
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw historyReadError('SESSION_UNREADABLE');
    }
}
// Cache list metadata only, not transcripts. Refresh a summary when the file
// changes; legacy session files need no migration or extra index on disk.
const sessionMetadata = new Map();
function getAllSessions() {
    let files;
    try { files = fs.readdirSync(getHistoryDir()).filter(file => /^\d{1,30}\.json$/.test(file)); }
    catch (error) { if (error.code === 'ENOENT') return []; throw historyReadError(); }
    const present = new Set(files);
    for (const name of sessionMetadata.keys()) if (!present.has(name)) sessionMetadata.delete(name);
    return files.sort((a, b) => Number(b.slice(0, -5)) - Number(a.slice(0, -5))).map(file => {
        const sessionId = file.slice(0, -5);
        try {
            const base = path.join(getHistoryDir(), file);
            const version = fileVersion(base) + (fs.existsSync(base + '.pending') ? '/' + fileVersion(base + '.pending') : '');
            const cached = sessionMetadata.get(file);
            if (cached?.version === version) return { ...cached.summary };
            const data = getSession(sessionId);
            if (!data) return null; // Deleted by another process during this read.
            const summary = {
                sessionId,
                title: String(data.sessionPack?.title || data.title || '').trim().slice(0, 160),
                createdAt: data.createdAt || Number(sessionId),
                lastUpdated: data.lastUpdated,
                messageCount: Array.isArray(data.conversationHistory) ? data.conversationHistory.length : 0,
                screenAnalysisCount: Array.isArray(data.screenAnalysisHistory) ? data.screenAnalysisHistory.length : 0,
                profile: data.profile || null,
            };
            if (sessionMetadata.size >= 2000) sessionMetadata.delete(sessionMetadata.keys().next().value);
            sessionMetadata.set(file, { version, summary });
            return { ...summary };
        } catch {
            // Do not silently drop an unreadable entry and imply history is empty.
            sessionMetadata.delete(file);
            return { sessionId, createdAt: Number(sessionId), title: '', unreadable: true,
                messageCount: 0, screenAnalysisCount: 0, profile: null };
        }
    }).filter(Boolean);
}
function deleteSession(sessionId) {
    try {
        const sessionPath = getSessionPath(sessionId);
        if (lastCheckpoint?.file === sessionPath) lastCheckpoint = null;
        sessionMetadata.delete(`${sessionId}.json`);
        if (fs.existsSync(sessionPath + '.pending')) fs.unlinkSync(sessionPath + '.pending');
        if (fs.existsSync(sessionPath)) fs.unlinkSync(sessionPath);
        return true;
    } catch (error) {
        console.error('Error deleting session:', error.message);
        return false;
    }
}
function deleteAllSessions() {
    lastCheckpoint = null;
    sessionMetadata.clear();
    try {
        if (fs.existsSync(getHistoryDir())) {
            for (const file of fs.readdirSync(getHistoryDir()).filter(name => name.endsWith('.json') || name.endsWith('.json.pending'))) {
                fs.unlinkSync(path.join(getHistoryDir(), file));
            }
        }
        return true;
    } catch (error) {
        console.error('Error deleting all sessions:', error.message);
        return false;
    }
}
async function localDataEntries() {
    const root = getConfigDir();
    try {
        const stat = await fs.promises.lstat(root);
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid local data directory');
        return await fs.promises.readdir(root);
    } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw new Error('Could not access the ContextHalo data folder. Check its location and permissions and retry.');
    }
}

async function directoryBytes(directory) {
    let stat;
    try {
        stat = await fs.promises.lstat(directory);
    } catch (error) {
        if (error.code === 'ENOENT') return 0;
        throw error;
    }
    if (stat.isFile()) return stat.size;
    if (!stat.isDirectory() || stat.isSymbolicLink()) return 0;
    let bytes = 0;
    for await (const entry of await fs.promises.opendir(directory)) {
        bytes += await directoryBytes(path.join(directory, entry.name));
    }
    return bytes;
}

async function getDownloadBytes() {
    const entries = await localDataEntries();
    let bytes = 0;
    for (const name of entries) {
        if (DOWNLOAD_DIRECTORIES.includes(name.toLowerCase())) bytes += await directoryBytes(path.join(getConfigDir(), name));
    }
    return bytes;
}

function setDataEraseInProgress(value) {
    invalidateAudioMode();
    dataEraseInProgress = value;
}

function clearLocalData(scope) {
    // Credential writes already in progress must finish before their files can be removed.
    const operation = credentialWriteQueue.catch(() => {}).then(async () => {
        if (!DATA_SCOPES.has(scope)) throw new Error('Choose a valid data deletion scope.');
        const entries = await localDataEntries();
        const selected = entries.filter(name => {
            const lower = name.toLowerCase();
            if (DOWNLOAD_DIRECTORIES.includes(lower)) return scope !== 'personal';
            return scope !== 'downloads' && (PERSONAL_ENTRIES.has(lower) || PERSONAL_TEMP_FILE.test(lower));
        });
        let failures = 0;
        for (const name of selected) {
            try {
                await fs.promises.rm(path.join(getConfigDir(), name), { recursive: true, force: true });
            } catch {
                failures += 1;
            }
        }
        if (scope !== 'downloads') {
            lastCheckpoint = null;
            sessionMetadata.clear();
            if (!fs.existsSync(getCredentialsPath())) {
                credentialCache = { ...DEFAULT_CREDENTIALS };
                credentialStorageReady = os.platform() !== 'win32';
                credentialStorageLocked = false;
            }
        }
        if (failures) {
            return { success: false, error: 'Some selected data could not be removed. Close any other ContextHalo instances, check folder permissions, and retry.' };
        }
        return { success: true };
    });
    credentialWriteQueue = operation;
    return operation;
}

async function clearAllData() {
    try {
        const result = await clearLocalData('all');
        if (result.success) initializeStorage();
        return result.success;
    } catch {
        return false;
    }
}

module.exports = {
    writeJsonFile,
    initializeStorage,
    initializeCredentialStorage,
    getConfigDir,
    getConfig,
    updateConfig,
    setGeminiModels,
    getApiKey,
    setApiKey,
    getGroqApiKey,
    setGroqApiKey,
    getFreeAiApiKey,
    setFreeAiApiKey,
    getMistralApiKey,
    setMistralApiKey,
    getPreferences,
    getAudioMode,
    invalidateAudioMode,
    updatePreference,
    getKeybinds,
    setKeybinds,
    incrementLimitCount,
    incrementCharUsage,
    getAvailableModel,
    saveSession,
    flushSessionHistory,
    getSession,
    getAllSessions,
    deleteSession,
    deleteAllSessions,
    clearLocalData,
    getDownloadBytes,
    setDataEraseInProgress,
    clearAllData,
};
