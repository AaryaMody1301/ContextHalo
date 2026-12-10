const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const APPS = [
    ['Zoom', ['entire-display', 'window']], ['Teams desktop', ['entire-display', 'window']],
    ['Google Meet Chrome', ['entire-display', 'window', 'browser-tab']], ['Google Meet Edge', ['entire-display', 'window', 'browser-tab']],
    ['Slack', ['entire-display', 'window']], ['Discord', ['entire-display', 'window']], ['OBS', ['display-capture', 'window-capture']],
];
const SCENARIOS = ['startup-home', 'assistant-hud', 'settings-history', 'dialogs-region-selector', 'hide-show-resize', 'provider-reconnect', 'monitor-dpi-change'];
function createSharingMatrix(exeSha256) {
    if (!/^[a-f0-9]{64}$/.test(exeSha256)) throw new Error('An exact executable SHA-256 is required.');
    return { schemaVersion: 1, exeSha256, createdAt: new Date().toISOString(), releaseDecision: 'blocked',
        criterion: 'No ContextHalo content or black replacement rectangle visible in the remote receiver/recording. Test each sharing source independently. Automated compositor success is not a substitute.',
        cases: APPS.flatMap(([app, modes]) => modes.map(mode => ({ app, version: '', mode, windowsBuild: '', receiverEvidence: '',
            scenarios: SCENARIOS.map(scenario => ({ scenario, status: 'blocked', reason: 'Not tested on the target sharing app and exact executable.' })) }))) };
}
if (require.main === module) {
    const exe = process.argv[2], destination = process.argv[3];
    if (!exe || !destination) throw new Error('Usage: node scripts/pilot-sharing-matrix.js <test.exe> <report.json>');
    const hash = createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
    fs.mkdirSync(path.dirname(path.resolve(destination)), { recursive: true });
    fs.writeFileSync(destination, JSON.stringify(createSharingMatrix(hash), null, 2));
}
module.exports = { createSharingMatrix };
