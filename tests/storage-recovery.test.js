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
    return { storage, failures, boundaryFs, file: name => path.join(directory, name) };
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

test('audio mode is cached across frames, refreshed on boundary and changed immediately on save', t => {
    const { storage, boundaryFs, failures } = fixture(t);
    storage.updatePreference('audioMode', 'mic_only');
    failures.add('preferences.json');
    assert.equal(storage.getAudioMode(), 'off');
    const read = boundaryFs.readFileSync;
    let reads = 0;
    boundaryFs.readFileSync = (...args) => { reads++; return read(...args); };
    for (let i = 0; i < 300; i++) assert.equal(storage.getAudioMode(), 'mic_only');
    assert.equal(reads, 1);
    storage.invalidateAudioMode();
    assert.equal(storage.getAudioMode(), 'mic_only');
    assert.equal(reads, 2);
    storage.updatePreference('audioMode', 'off');
    assert.equal(storage.getAudioMode(), 'off');
});

function append(storage, index, kind = 'turn', id = '123') {
    const value = kind === 'turn' ? { timestamp: index + 1, ai_response: 'answer ' + index } : { response: 'read ' + index };
    return storage.saveSession(id, { historyEntries: [{ kind, index, value }] });
}

test('a bounded checkpoint survives restart, repeated IPC, mixed entries and stale pending files', t => {
    const { storage, file } = fixture(t);
    const base = file('history/123.json');
    storage.saveSession('123', { profile: 'meeting' });
    const first = fs.readFileSync(base, 'utf8');
    assert.ok(append(storage, 0));
    assert.ok(append(storage, 0, 'screen'));
    assert.equal(fs.readFileSync(base, 'utf8'), first);
    const tail = fs.readFileSync(base + '.pending');
    assert.equal(storage.getAllSessions()[0].messageCount, 1);
    assert.equal(storage.getSession('123').screenAnalysisHistory[0].response, 'read 0');
    storage.initializeStorage();
    assert.equal(fs.existsSync(base + '.pending'), false);
    assert.equal(JSON.parse(fs.readFileSync(base)).conversationHistory.length, 1);
    // Simulate a crash after the checkpoint rename, before removing its tail.
    fs.writeFileSync(base + '.pending', tail);
    storage.initializeStorage();
    assert.ok(append(storage, 0));
    assert.ok(append(storage, 1));
    assert.ok(storage.saveSession('123', { rollingContext: true, markers: [] }));
    const result = storage.getSession('123');
    assert.equal(result.conversationHistory.length, 2);
    assert.equal(result.screenAnalysisHistory.length, 1);
    assert.equal(result.profile, 'meeting');
    assert.equal(fs.existsSync(base + '.pending'), false);
});

test('history checkpoints preserve the acknowledged prefix on a failed rename, gaps and unreadable tails', t => {
    const { storage, boundaryFs, file } = fixture(t);
    const tail = file('history/123.json.pending');
    storage.saveSession('123', { profile: 'meeting' });
    assert.ok(append(storage, 0));
    const original = fs.readFileSync(tail);
    boundaryFs.renameSync = () => { throw Error('disk full'); };
    assert.equal(append(storage, 1), false);
    assert.deepEqual(fs.readFileSync(tail), original);
    boundaryFs.renameSync = fs.renameSync;
    assert.throws(() => append(storage, 2));
    assert.equal(storage.getSession('123').conversationHistory.length, 1);
    fs.writeFileSync(tail, '{broken');
    assert.throws(() => storage.getSession('123'), { code: 'SESSION_UNREADABLE' });
    assert.throws(() => append(storage, 1));
    assert.equal(fs.readFileSync(tail, 'utf8'), '{broken');
    assert.ok(storage.deleteSession('123'));
    assert.equal(fs.existsSync(tail), false);
    assert.ok(append(storage, 0, 'turn', '456'));
    assert.ok(append(storage, 1, 'turn', '456'));
    assert.ok(storage.deleteAllSessions());
    assert.equal(fs.readdirSync(file('history')).length, 0);
});

test('250 sequential history appends stay bounded and retain every entry after restart', t => {
    const { storage, boundaryFs } = fixture(t);
    let bytes = 0, reads = 0;
    boundaryFs.writeFileSync = (path, data, options) => { bytes += Buffer.byteLength(data); fs.writeFileSync(path, data, options); };
    boundaryFs.readFileSync = (path, options) => { if (path.endsWith('123.json')) reads++; return fs.readFileSync(path, options); };
    for (let index = 0; index < 250; index++) {
        assert.ok(storage.saveSession('123', { historyEntries: [{ kind: 'turn', index, value: { timestamp: index + 1, ai_response: 'a'.repeat(2048) } }] }));
    }
    storage.initializeStorage();
    assert.equal(storage.getSession('123').conversationHistory.length, 250);
    assert.ok(bytes < 12000000, String(bytes));
    assert.ok(reads < 30, String(reads));
});
