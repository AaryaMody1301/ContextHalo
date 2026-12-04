const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('Mistral model migration preserves old selections and defaults new installs to Ministral 8B', { concurrency: false }, t => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-mistral-models-'));
    const originalHomedir = os.homedir;
    os.homedir = () => tempHome;
    const storagePath = require.resolve('../src/storage');
    delete require.cache[storagePath];
    const storage = require(storagePath);
    t.after(() => { delete require.cache[storagePath]; os.homedir = originalHomedir; fs.rmSync(tempHome, { recursive: true, force: true }); });
    storage.initializeStorage();
    assert.equal(storage.getConfig().mistralModel, 'ministral-8b-2512');
    const configFile = path.join(storage.getConfigDir(), 'config.json');
    fs.writeFileSync(configFile, JSON.stringify({ configVersion: 9, onboarded: true }));
    assert.equal(storage.getConfig().mistralModel, 'mistral-small-2603');
    for (const model of ['ministral-3b-2512', 'ministral-8b-2512', 'ministral-14b-2512', 'mistral-small-2603']) {
        storage.updateConfig('mistralModel', model);
        assert.equal(storage.getConfig().mistralModel, model);
    }
    assert.throws(() => storage.updateConfig('mistralModel', { id: 'ministral-8b-2512' }), /supported Mistral model/);
    assert.equal(storage.getConfig().mistralModel, 'mistral-small-2603');
    fs.writeFileSync(configFile, JSON.stringify({ configVersion: 10, mistralModel: 'unknown' }));
    assert.equal(storage.getConfig().mistralModel, 'mistral-small-2603');
});

test('explicit Gemini selections survive migration and restart', { concurrency: false }, t => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-gemini-selection-'));
    const originalHomedir = os.homedir;
    os.homedir = () => tempHome;
    const storagePath = require.resolve('../src/storage');
    delete require.cache[storagePath];
    const storage = require(storagePath);
    t.after(() => { delete require.cache[storagePath]; os.homedir = originalHomedir; fs.rmSync(tempHome, { recursive: true, force: true }); });
    storage.initializeStorage();
    assert.equal(storage.updateConfig('geminiHttpModel', 'gemini-2.5-flash-lite'), true);
    assert.equal(storage.updateConfig('geminiLiveModel', 'gemini-3.1-flash-live-preview'), true);
    storage.initializeStorage();
    assert.equal(storage.getAvailableModel(), 'gemini-2.5-flash-lite');
    assert.equal(storage.getConfig().geminiLiveModel, 'gemini-3.1-flash-live-preview');
});

test('storage v10 migration upgrades provider models without deleting user data', { concurrency: false }, t => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'context-halo-storage-'));
    const originalHomedir = os.homedir;
    os.homedir = () => tempHome;

    const storagePath = require.resolve('../src/storage');
    delete require.cache[storagePath];
    const storage = require(storagePath);

    t.after(() => {
        delete require.cache[storagePath];
        os.homedir = originalHomedir;
        fs.rmSync(tempHome, { recursive: true, force: true });
    });

    const configDir = storage.getConfigDir();
    const historyDir = path.join(configDir, 'history');
    fs.mkdirSync(historyDir, { recursive: true });

    fs.writeFileSync(
        path.join(configDir, 'config.json'),
        JSON.stringify({
            configVersion: 3,
            onboarded: true,
            layout: 'compact',
            geminiLiveModel: 'gemini-2.5-flash-native-audio-preview-09-2025',
            geminiHttpModel: 'gemini-2.0-flash',
            groqModel: 'qwen/qwen3.6-27b',
            groqImageModel: 'qwen/qwen3.6-27b',
        })
    );
    fs.writeFileSync(
        path.join(configDir, 'credentials.json'),
        JSON.stringify({ apiKey: 'gemini-secret', groqApiKey: 'groq-secret', cloudToken: '' })
    );
    fs.writeFileSync(
        path.join(configDir, 'preferences.json'),
        JSON.stringify({
            providerMode: 'groq',
            fontSize: 'medium',
            whisperModel: 'Xenova/whisper-tiny',
            googleSearchEnabled: 'true',
        })
    );
    fs.writeFileSync(path.join(historyDir, '123.json'), JSON.stringify({ sessionId: '123', conversationHistory: [] }));

    storage.initializeStorage();

    const config = storage.getConfig();
    assert.equal(config.configVersion, 10);
    assert.equal(config.geminiLiveModel, 'gemini-4-live');
    assert.equal(config.geminiHttpModel, 'gemini-4-live');
    assert.equal(config.groqModel, 'openai/gpt-oss-120b');
    assert.equal(config.groqImageModel, 'qwen/qwen3.8-27b');
    assert.equal(config.groqTranscriptionModel, 'whisper-large-v3-turbo');
    assert.equal(config.onboarded, true);
    assert.equal(config.layout, 'compact');

    const preferences = storage.getPreferences();
    assert.equal(preferences.providerMode, 'groq');
    assert.equal(preferences.fontSize, 20);
    assert.equal(preferences.whisperModel, 'tiny.en');
    assert.equal(preferences.googleSearchEnabled, true);

    assert.equal(storage.getAvailableModel(), 'gemini-4-live');
    assert.equal(storage.getApiKey(), 'gemini-secret');
    assert.equal(storage.getGroqApiKey(), 'groq-secret');
    assert.equal(fs.existsSync(path.join(historyDir, '123.json')), true);

    storage.updatePreference('providerMode', 'cloud');
    assert.equal(storage.getPreferences().providerMode, 'byok');
});

test('storage v10 migrates persisted Gemini 2.5 defaults and the old Local AI default', { concurrency: false }, t => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-storage-v8-'));
    const originalHomedir = os.homedir;
    os.homedir = () => tempHome;
    const storagePath = require.resolve('../src/storage');
    delete require.cache[storagePath];
    const storage = require(storagePath);
    t.after(() => {
        delete require.cache[storagePath];
        os.homedir = originalHomedir;
        fs.rmSync(tempHome, { recursive: true, force: true });
    });
    const configDir = storage.getConfigDir();
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(path.join(configDir, 'config.json'), JSON.stringify({
        configVersion: 6, onboarded: true,
        geminiLiveModel: 'gemini-2.5-flash-native-audio-preview-12-2025',
        geminiHttpModel: 'gemini-2.5-flash',
    }));
    fs.writeFileSync(path.join(configDir, 'preferences.json'), JSON.stringify({
        localLlmModel: 'unsloth/Qwen3.5-4B-GGUF:Q4_K_M',
    }));
    storage.initializeStorage();
    assert.equal(storage.getConfig().geminiLiveModel, 'gemini-2.5-flash-native-audio-preview-12-2025');
    assert.equal(storage.getConfig().geminiHttpModel, 'gemini-4-live');
    assert.equal(storage.getPreferences().localLlmModel, 'unsloth/Qwen3.5-2B-GGUF:Q4_K_M');
});

test('storage preserves a supported explicitly configured Gemini 3.7 model', { concurrency: false }, t => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'context-halo-storage-v6-'));
    const originalHomedir = os.homedir;
    os.homedir = () => tempHome;

    const storagePath = require.resolve('../src/storage');
    delete require.cache[storagePath];
    const storage = require(storagePath);

    t.after(() => {
        delete require.cache[storagePath];
        os.homedir = originalHomedir;
        fs.rmSync(tempHome, { recursive: true, force: true });
    });

    const configDir = storage.getConfigDir();
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(
        path.join(configDir, 'config.json'),
        JSON.stringify({
            configVersion: 5,
            onboarded: true,
            geminiLiveModel: 'gemini-3.1-flash-live-preview',
            geminiHttpModel: 'gemini-3.7-flash',
            groqModel: 'openai/gpt-oss-120b',
            groqImageModel: 'qwen/qwen3.6-27b',
            groqTranscriptionModel: 'whisper-large-v3-turbo',
        })
    );

    storage.initializeStorage();
    const config = storage.getConfig();
    assert.equal(config.configVersion, 10);
    assert.equal(config.geminiLiveModel, 'gemini-3.1-flash-live-preview', 'supported explicit Live selections survive migration');
    assert.equal(config.geminiHttpModel, 'gemini-3.7-flash');
});


test('storage v10 preserves an explicitly reselected enterprise Qwen 3.6 vision model', { concurrency: false }, t => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-storage-enterprise-'));
    const originalHomedir = os.homedir;
    os.homedir = () => tempHome;
    const storagePath = require.resolve('../src/storage');
    delete require.cache[storagePath];
    const storage = require(storagePath);
    t.after(() => {
        delete require.cache[storagePath];
        os.homedir = originalHomedir;
        fs.rmSync(tempHome, { recursive: true, force: true });
    });

    const configDir = storage.getConfigDir();
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(path.join(configDir, 'config.json'), JSON.stringify({
        configVersion: 8,
        groqImageModel: 'qwen/qwen3.6-27b',
    }));

    storage.initializeStorage();
    assert.equal(storage.getConfig().groqImageModel, 'qwen/qwen3.6-27b');
});

test('backend keeps providers isolated and routes screenshots to the matching provider', () => {
    const gemini = fs.readFileSync(path.join(process.cwd(), 'src', 'utils', 'gemini.js'), 'utf8');
    assert.match(gemini, /currentProviderMode = 'groq'/);
    assert.match(gemini, /geminiSessionRef\.current = null/);
    assert.match(gemini, /currentProviderMode === 'groq' \? await sendImageToGroq\(data, prompt\) : await sendImageToGemini\(data, prompt\)/);
    const audio = fs.readFileSync(path.join(process.cwd(), 'src', 'utils', 'runtimeHardeningMain.js'), 'utf8');
    assert.match(audio, /groqTranscriptionModel/);
    assert.match(audio, /whisper-large-v3-turbo/);
    assert.match(gemini, /const liveModel = normalizeGeminiModelId\(getConfig\(\)\.geminiLiveModel/);
    assert.match(gemini, /model: liveModel/);
});

test('screen model is independent of typed Gemini selection and rejects unsupported screen routes', t => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-screen-selection-'));
    const originalHomedir = os.homedir;
    os.homedir = () => tempHome;
    const storagePath = require.resolve('../src/storage');
    delete require.cache[storagePath];
    const storage = require(storagePath);
    t.after(() => { delete require.cache[storagePath]; os.homedir = originalHomedir; fs.rmSync(tempHome, { recursive: true, force: true }); });
    storage.initializeStorage();
    storage.updateConfig('geminiHttpModel', 'gemini-3.8-flash');
    assert.equal(storage.getConfig().geminiScreenModel, 'same-as-text');
    storage.updateConfig('geminiScreenModel', 'gemini-4-live');
    assert.equal(storage.getConfig().geminiScreenModel, 'gemini-4-live');
    assert.equal(storage.getAvailableModel(), 'gemini-3.8-flash');
    assert.throws(() => storage.updateConfig('geminiScreenModel', 'gemini-4-live-translate'), /supported screen/);
    assert.equal(storage.getConfig().geminiScreenModel, 'gemini-4-live');
    storage.updateConfig('geminiScreenModel', 'gemini-3.8-live');
    assert.equal(storage.getConfig().geminiScreenModel, 'gemini-3.8-live');
    assert.equal(storage.setGeminiModels({ geminiLiveModel: 'gemini-4-live', geminiHttpModel: 'gemini-4-live', geminiScreenModel: 'same-as-text' }), true);
    assert.throws(() => storage.setGeminiModels({ geminiLiveModel: 'gemini-4-live', geminiHttpModel: 'gemini-2.5-flash-native-audio-preview-12-2025', geminiScreenModel: 'same-as-text' }), /separate screen model/);
    const preset = storage.getConfig();
    assert.equal(preset.geminiHttpModel, 'gemini-4-live');
    assert.equal(preset.geminiLiveModel, 'gemini-4-live');
    assert.equal(preset.geminiScreenModel, 'same-as-text');
    for (const invalid of [null, {}, { ...preset },
        { geminiLiveModel: 'gemini-4-live-translate', geminiHttpModel: 'gemini-4-live', geminiScreenModel: 'same-as-text' },
        { geminiLiveModel: 'gemini-4-live', geminiHttpModel: 'gemini-3.5-transcribe-live', geminiScreenModel: 'same-as-text' },
        { geminiLiveModel: 'gemini-4-live', geminiHttpModel: 'gemini-4-live', geminiScreenModel: 'gemini-4-live-translate' }]) {
        assert.throws(() => storage.setGeminiModels(invalid), /Invalid|compatible/);
        assert.deepEqual(storage.getConfig(), preset, 'invalid batches cannot partially change saved models');
    }
});

test('supported Electron runtime and lockfile stay aligned', () => {
    const packageJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
    const lockfile = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package-lock.json'), 'utf8'));
    assert.equal(lockfile.packages[''].devDependencies.electron, packageJson.devDependencies.electron);
    assert.ok(require('semver').satisfies(lockfile.packages['node_modules/electron'].version, packageJson.devDependencies.electron));
});
