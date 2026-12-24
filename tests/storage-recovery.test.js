const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadMain } = require('./helpers/native-boundary');

function fixture(t, { available = true, encrypt = async value => Buffer.from(value), rotate = false } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'halo-storage-recovery-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const failures = new Set();
    const boundaryFs = Object.create(fs);
    boundaryFs.readFileSync = (file, ...args) => {
        if (failures.delete(path.basename(file))) throw Object.assign(new Error('File temporarily busy'), { code: 'EBUSY' });
        return fs.readFileSync(file, ...args);
    };
    const storage = loadMain('src/storage.js', {
        fs: boundaryFs, os: { platform: () => 'win32', homedir: () => root },
        electron: { app: { isPackaged: true }, safeStorage: {
            isAsyncEncryptionAvailable: async () => available,
            encryptStringAsync: encrypt,
            decryptStringAsync: async value => ({ result: value.toString(), shouldReEncrypt: rotate }),
        } },
    }, { console: { log() {}, warn() {}, error() {} } });
    const directory = storage.getConfigDir();
    fs.mkdirSync(directory, { recursive: true });
    return { storage, failures, file: name => path.join(directory, name) };
}

for (const name of ['preferences.json', 'config.json']) {
    test(`startup preserves ${name} after a temporary read failure`, t => {
        const f = fixture(t);
        const original = JSON.stringify({ configVersion: 10, onboarded: true, providerMode: 'local', sessionPack: { title: 'Keep my context' } });
        fs.writeFileSync(f.file(name), original);
        f.failures.add(name);
        f.storage.initializeStorage();
        assert.equal(fs.readFileSync(f.file(name), 'utf8'), original);
    });
}

test('a settings update does not overwrite an unreadable existing preference file', t => {
    const f = fixture(t);
    f.storage.initializeStorage();
    const original = fs.readFileSync(f.file('preferences.json'), 'utf8');
    f.failures.add('preferences.json');
    assert.throws(() => f.storage.updatePreference('fontSize', 24), { code: 'STORAGE_UNREADABLE' });
    assert.equal(fs.readFileSync(f.file('preferences.json'), 'utf8'), original);
    assert.equal(f.storage.updatePreference('fontSize', 24), true);
    assert.equal(f.storage.getPreferences().fontSize, 24);
});

test('startup preserves malformed preference files for recovery', t => {
    const f = fixture(t);
    fs.writeFileSync(f.file('preferences.json'), '{"sessionPack":');
    f.storage.initializeStorage();
    assert.equal(fs.readFileSync(f.file('preferences.json'), 'utf8'), '{"sessionPack":');
});

test('a credential read error locks storage without replacing encrypted keys', async t => {
    const f = fixture(t);
    f.storage.initializeStorage();
    const original = JSON.stringify({ format: 'windows-safe-storage-v1', encrypted: { apiKey: Buffer.from('synthetic-key').toString('base64') } });
    fs.writeFileSync(f.file('credentials.json'), original);
    f.failures.add('credentials.json');
    assert.equal(await f.storage.initializeCredentialStorage(), false);
    assert.equal(fs.readFileSync(f.file('credentials.json'), 'utf8'), original);
    assert.equal(await f.storage.initializeCredentialStorage(), true);
    assert.equal(f.storage.getApiKey(), 'synthetic-key');
});

test('first Windows launch can continue without encryption while key writes remain blocked', async t => {
    const f = fixture(t, { available: false });
    f.storage.initializeStorage();
    assert.equal(await f.storage.initializeCredentialStorage(), false);
    assert.equal(fs.existsSync(f.file('credentials.json')), false);
    await assert.rejects(f.storage.setApiKey('synthetic-key'), /encryption is unavailable/i);
    assert.equal(fs.existsSync(f.file('credentials.json')), false);
});

test('encryption rejection during legacy migration leaves startup recoverable and the file untouched', async t => {
    const f = fixture(t, { encrypt: async () => { throw Error('Encryption temporarily unavailable'); } });
    const original = JSON.stringify({ apiKey: 'synthetic-legacy-key' });
    fs.writeFileSync(f.file('credentials.json'), original);
    f.storage.initializeStorage();
    assert.equal(await f.storage.initializeCredentialStorage(), false);
    assert.equal(fs.readFileSync(f.file('credentials.json'), 'utf8'), original);
    await assert.rejects(f.storage.setApiKey('replacement'), /encryption is unavailable/i);
    assert.equal(fs.readFileSync(f.file('credentials.json'), 'utf8'), original);
});

test('failed key rotation preserves readable credentials without aborting startup', async t => {
    const f = fixture(t, { rotate: true, encrypt: async () => { throw Error('Encryption temporarily unavailable'); } });
    const original = JSON.stringify({ format: 'windows-safe-storage-v1', encrypted: { apiKey: Buffer.from('synthetic-rotating-key').toString('base64') } });
    fs.writeFileSync(f.file('credentials.json'), original);
    f.storage.initializeStorage();
    assert.equal(await f.storage.initializeCredentialStorage(), true);
    assert.equal(f.storage.getApiKey(), 'synthetic-rotating-key');
    assert.equal(fs.readFileSync(f.file('credentials.json'), 'utf8'), original);
});

for (const [name, getter] of [['preferences.json', 'getPreferences'], ['config.json', 'getConfig']]) {
    test(`editable ${getter} consumers receive a read error instead of defaults`, t => {
        const f = fixture(t);
        f.storage.initializeStorage();
        f.failures.add(name);
        assert.throws(() => f.storage[getter](true), { code: 'STORAGE_UNREADABLE' });
    });
}

test('FreeAI migrates existing profiles to Coding and rejects malformed routing and consent values', t => {
    const f = fixture(t);
    f.storage.initializeStorage();
    assert.equal(f.storage.getPreferences().freeaiRoute, 'coding');
    f.storage.updatePreference('freeaiRoute', 'smart');
    f.storage.updatePreference('freeaiVisionModel', 'vendor/vision');
    f.storage.updatePreference('freeaiReviewSpeech', true);
    assert.equal(f.storage.getPreferences().freeaiVisionModel, 'vendor/vision');
    assert.equal(f.storage.getPreferences().freeaiRoute, 'smart');
    assert.equal(f.storage.getPreferences().freeaiReviewSpeech, true);
    fs.writeFileSync(f.file('preferences.json'), JSON.stringify({
        freeaiRoute: 'unknown', freeaiVisionModel: '../invalid', freeaiReviewSpeech: 'no',
    }));
    const settings = f.storage.getPreferences();
    assert.equal(settings.freeaiRoute, 'coding');
    assert.equal(settings.freeaiVisionModel, '');
    assert.equal(settings.freeaiReviewSpeech, false);
});
