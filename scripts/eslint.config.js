const globals = require('globals');

module.exports = [
    { ignores: ['src/assets/**', 'node_modules/**', 'dist/**', 'out/**'] },
    {
        files: ['**/*.js'],
        languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: globals.node },
        rules: { 'no-undef': ['error', { typeof: true }] },
    },
    {
        files: ['src/components/**/*.js', 'src/utils/*Renderer.js', 'src/utils/renderer*.js', 'src/utils/audioCaptureWorklet.js', 'src/utils/regionSelector.js'],
        languageOptions: {
            sourceType: 'module',
            globals: { ...Object.fromEntries(Object.keys(globals.node).map(name => [name, 'off'])), ...globals.browser, contextHalo: 'readonly' },
        },
    },
    {
        // These Node scripts/tests also serialize callbacks to run in Chromium.
        files: ['tests/**/*.js', 'scripts/**/*.js'],
        languageOptions: { globals: globals.browser },
    },
    {
        files: ['src/utils/audioCaptureWorklet.js'],
        languageOptions: { globals: { AudioWorkletProcessor: 'readonly', registerProcessor: 'readonly', currentTime: 'readonly' } },
    },
];
