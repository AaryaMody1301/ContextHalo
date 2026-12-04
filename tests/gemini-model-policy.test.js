const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const {
    GEMINI_MODEL_POLICY,
    GEMINI_SCREEN_MODEL_IDS,
    GEMINI_LIVE_SELECTABLE_IDS,
    GEMINI_LIVE_MAPPED_IDS,
    geminiModelPolicy,
    geminiCapabilityLabel,
    screenThinkingConfigForModel,
} = require('../src/utils/geminiModelPolicy');

test('Gemini policy covers current stable text, screen and Live model families', () => {
    assert.deepEqual(GEMINI_SCREEN_MODEL_IDS.filter(id => geminiModelPolicy(id).lifecycle === 'stable'), [
        'gemini-4-hydrogen',
        'gemini-4-carbon',
        'gemini-4-neon',
        'gemini-3.8-flash',
        'gemini-3.6-flash',
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
    ]);
    assert.deepEqual(geminiModelPolicy('gemini-4-hydrogen').thinkingLevels, ['low', 'medium', 'high', 'xhigh']);
    assert.deepEqual(GEMINI_LIVE_SELECTABLE_IDS, ['gemini-3.1-flash-live-preview', 'gemini-2.5-flash-native-audio-preview-12-2025', 'gemini-4-live', 'gemini-3.8-live', 'gemini-3.8-live-extended-thinking']);
    assert.deepEqual(GEMINI_LIVE_MAPPED_IDS, ['gemini-3.1-flash-live-preview', 'gemini-2.5-flash-native-audio-preview-12-2025', 'gemini-4-live', 'gemini-3.8-live', 'gemini-3.8-live-extended-thinking']);

    for (const id of GEMINI_SCREEN_MODEL_IDS.filter(id => geminiModelPolicy(id).lifecycle === 'stable')) {
        const policy = geminiModelPolicy(id);
        assert.equal(policy.lifecycle, 'stable', id);
        assert.equal(policy.route, 'generate', id);
        assert.ok(policy.roles.includes('screen'), id);
        assert.ok(policy.inputs.includes('image'), id);
        assert.equal(policy.search, true, id);
        assert.ok(policy.thinkingLevels.includes('low'), id);
        assert.equal(policy.inputTokenLimit, 1048576, id);
        assert.equal(policy.outputTokenLimit, 65536, id);
        assert.deepEqual(screenThinkingConfigForModel(id), { thinkingConfig: { thinkingLevel: 'low' } }, id);
    }
});

test('Gemini 2.5 Flash-Lite is offered for eligible projects and uses the legacy generation contract', () => {
    const id = 'gemini-2.5-flash-lite';
    assert.ok(GEMINI_SCREEN_MODEL_IDS.includes(id));
    assert.equal(geminiModelPolicy(id).lifecycle, 'legacy');
    assert.equal(geminiModelPolicy(id).route, 'generate');
    assert.match(geminiCapabilityLabel(id), /Legacy project access/);
    assert.deepEqual(screenThinkingConfigForModel(id), {});
});

test('deprecated Gemini aliases disclose provider redirects without changing saved selections', () => {
    for (const [id, replacement] of [['gemini-4-argon', 'gemini-4-carbon'], ['gemini-3.7-flash', 'gemini-3.8-flash'], ['gemini-3.5-flash', 'gemini-3.6-flash']]) {
        assert.equal(geminiModelPolicy(id).lifecycle, 'deprecated');
        assert.equal(geminiModelPolicy(id).replacement, replacement);
        assert.match(geminiCapabilityLabel(id), /Deprecated/);
        assert.ok(geminiCapabilityLabel(id).includes(replacement));
        assert.ok(!GEMINI_SCREEN_MODEL_IDS.includes(id));
        assert.deepEqual(screenThinkingConfigForModel(id), { thinkingConfig: { thinkingLevel: 'low' } });
    }
});

test('Gemini 4 Live exposes explicit screen support and Argon discloses its redirect date', () => {
    assert.equal(geminiModelPolicy('gemini-4-live').route, 'live');
    assert.ok(geminiModelPolicy('gemini-4-live').roles.includes('screen'));
    assert.match(geminiCapabilityLabel('gemini-4-live'), /Spoken-answer transcript/);
    assert.match(geminiCapabilityLabel('gemini-4-argon'), /2026-12-15/);
});

test('mapped Flash thinking options stay compatible with documented provider redirects', () => {
    for (const id of ['gemini-3.8-flash', 'gemini-3.7-flash']) {
        assert.deepEqual(geminiModelPolicy(id).thinkingLevels, ['low', 'medium', 'high']);
    }
    for (const id of ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']) {
        assert.ok(geminiModelPolicy(id).thinkingLevels.includes('minimal'), id);
    }
});

test('standard and Extended Thinking Live models remain distinct protocol contracts', () => {
    const standard = geminiModelPolicy('models/gemini-3.8-live');
    const extended = geminiModelPolicy('gemini-3.8-live-extended-thinking');

    assert.equal(standard.contextHaloCompatibility, 'supported');
    assert.deepEqual(standard.thinkingLevels, []);
    assert.equal(standard.defaultThinking, 'interleaved-fixed');
    assert.equal(standard.search, true);

    assert.equal(extended.contextHaloCompatibility, 'supported');
    assert.equal(extended.requiresInteractionStatus, true);
    assert.equal(extended.asyncFunctionsOnly, true);
    assert.deepEqual(extended.thinkingLevels, ['low', 'medium', 'high']);
    assert.equal(extended, GEMINI_MODEL_POLICY['gemini-3.8-live-extended-thinking']);
    assert.match(geminiCapabilityLabel('gemini-3.8-live-extended-thinking'), /Extended Thinking/);
    assert.match(geminiCapabilityLabel('gemini-4-neon'), /Paid tier/);
});

test('unknown, preview and specialized models do not inherit screen thinking support', () => {
    for (const id of ['gemini-3-flash-preview', 'gemini-3.1-pro-preview', 'gemini-3.1-flash-lite-image', 'gemini-omni-1.1-flash', 'custom-model']) {
        assert.deepEqual(screenThinkingConfigForModel(id), {}, id);
    }
});

test('model picker renders capability metadata returned by provider discovery', () => {
    const source = fs.readFileSync('src/utils/dynamicModelRegistryRenderer.js', 'utf8');
    assert.match(source, /model\.capabilityLabel/);
    const main = fs.readFileSync('src/components/views/MainView.js', 'utf8');
    assert.match(main, /Extended Thinking can continue reasoning/);
    assert.match(main, /Live models answer typed questions/);
});
