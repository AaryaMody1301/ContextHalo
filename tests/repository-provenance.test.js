const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const read = path => fs.readFileSync(path, 'utf8');

test('portable package uses an explicit runtime allowlist', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.deepEqual(pkg.build.files, [
        'src/**/*',
        'preload.js',
        'scripts/renderer-behavior-smoke.js',
        'scripts/windows-acceptance.js',
        'scripts/windows-compositor-acceptance.js',
        'LICENSE',
        'CREDITS.md',
        'THIRD_PARTY_NOTICES.md',
    ]);
    for (const forbidden of ['**/*', 'tests/**', 'docs/**', '.github/**', 'scripts/check-source.js', 'scripts/repository-maintenance.js']) {
        assert.equal(pkg.build.files.includes(forbidden), false, forbidden + ' must not be part of the runtime allowlist');
    }
});

test('Phase 1 baseline inventory remains accounted for by current files or explicit retirement decisions', () => {
    const inventory = JSON.parse(read('docs/PHASE_1_FILE_INVENTORY.json'));
    const phase5 = JSON.parse(read('docs/PHASE_5_RENDERER_DEPENDENCIES.json'));
    const retired = new Set(phase5.retiredBaselinePaths);
    assert.equal(inventory.schemaVersion, 1);
    assert.equal(inventory.auditBaseline, '8b7b28e312d33c45ee9e3ca5909804ebb9e3b1ad');
    assert.equal(inventory.fileCount, 146);
    assert.equal(inventory.files.length, 146);
    assert.equal(new Set(inventory.files.map(item => item.path)).size, 146);
    for (const item of inventory.files) {
        assert.equal(typeof item.ownerClass, 'string');
        assert.ok(item.ownerClass.length > 0);
        assert.equal(fs.existsSync(item.path) || retired.has(item.path), true, item.path + ' disappeared without an explicit retirement decision');
    }
});

test('package dependency declarations match the lockfile root', () => {
    const pkg = JSON.parse(read('package.json'));
    const lock = JSON.parse(read('package-lock.json'));
    const lockedRoot = lock.packages[''];

    assert.deepEqual(lockedRoot.dependencies, pkg.dependencies, 'Sync the production declarations in package-lock.json.');
    assert.deepEqual(lockedRoot.devDependencies, pkg.devDependencies, 'Sync the development declarations in package-lock.json.');
});

test('machine-readable npm provenance matches the production lockfile', () => {
    const lock = JSON.parse(read('package-lock.json'));
    const provenance = JSON.parse(read('docs/THIRD_PARTY_PROVENANCE.json'));
    const expected = Object.entries(lock.packages || {})
        .filter(([path, pkg]) => path.startsWith('node_modules/') && pkg && pkg.dev !== true)
        .map(([path, pkg]) => ({
            package: path.replace(/^node_modules\//, ''),
            version: pkg.version || null,
            license: pkg.license || null,
            resolved: pkg.resolved || null,
            integrity: pkg.integrity || null,
            optional: pkg.optional === true,
        }))
        .sort((a, b) => a.package.localeCompare(b.package));

    assert.deepEqual(provenance.productionNpm, expected, 'Sync the production inventory in docs/THIRD_PARTY_PROVENANCE.json with package-lock.json.');
    assert.ok(provenance.productionNpm.some(item => item.package === '@google/genai'));
});

test('vendored and native provenance records point to owned artifacts', () => {
    const provenance = JSON.parse(read('docs/THIRD_PARTY_PROVENANCE.json'));
    const notices = read('THIRD_PARTY_NOTICES.md');
    const nativeRuntime = read('src/utils/native-ai-runtime.js');

    for (const item of provenance.vendoredRenderer) {
        assert.equal(fs.existsSync(item.path), true, item.path);
        assert.ok(item.version);
        assert.ok(item.license);
        assert.match(item.upstream, /^https:\/\/github\.com\//);
    }

    for (const item of provenance.nativeRuntime) {
        assert.match(item.sha256, /^[a-f0-9]{64}$/);
        assert.match(item.commit, /^[a-f0-9]{40}$/);
        assert.match(item.source, /^https:\/\/github\.com\/ggml-org\/(?:llama|whisper)\.cpp\/releases\/tag\//);
        assert.equal(item.status.includes('official'), true);
    }

    for (const item of provenance.whisperModels) {
        assert.match(item.sha256, /^[a-f0-9]{64}$/);
        assert.match(item.revision, /^[a-f0-9]{40}$/);
        assert.match(item.source, new RegExp(`^https://huggingface\\.co/ggerganov/whisper\\.cpp/resolve/${item.revision}/`));
        assert.match(nativeRuntime, new RegExp(`sha256: '${item.sha256}'`));
        assert.ok(nativeRuntime.includes(item.revision), item.revision + ' must match the runtime download revision');
    }

    const speech = JSON.parse(read(provenance.parakeetModel.manifest));
    assert.equal(speech.license, provenance.parakeetModel.license);
    assert.match(speech.revision, /^[a-f0-9]{40}$/);
    assert.ok(notices.includes(provenance.parakeetModel.source));
    assert.ok(notices.includes(speech.repository + '/tree/' + speech.revision));
    for (const item of Object.values(speech.files)) {
        assert.match(item.sha256, /^[a-f0-9]{64}$/);
        assert.match(item.name, /^[a-z0-9-]+(?:\.int8)?\.(?:onnx|txt)$/);
        assert.ok(Number.isSafeInteger(item.bytes) && item.bytes > 0);
    }
    assert.match(notices, /GPL-3\.0/);
    assert.match(notices, /Lit 3\.3\.3/);
    const lock = JSON.parse(read('package-lock.json'));
    for (const [component, name] of [['Electron', 'electron'], ['@google/genai', '@google/genai'], ['Marked', 'marked'],
        ['sherpa-onnx-node and sherpa-onnx-win-x64', 'sherpa-onnx-node']]) {
        const version = lock.packages[`node_modules/${name}`].version;
        assert.ok(notices.includes(`${component} | ${version} locked`), `Update THIRD_PARTY_NOTICES.md for ${component} ${version}.`);
    }
    assert.match(notices, /highlight\.js 11\.9\.0[^\n]*removed/i);
    assert.match(notices, /b12774/);
    assert.match(notices, /b5907/);
    assert.doesNotMatch(nativeRuntime, /resolve\/main|sohzm|llama-server-windows-x86_64|whisper-server-windows-x86_64/);
    assert.equal(provenance.ggufPolicy.downloadRevision, 'resolved immutable repository commit SHA');
});
