const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

function nearColor(rgb, expected, tolerance = 12) {
    return Array.isArray(rgb) && rgb.length === 3 && rgb.every((value, index) => Math.abs(value - expected[index]) <= tolerance);
}
async function verifyCaptureExclusion(window, directory) {
    const { BrowserWindow, desktopCapturer, screen, app } = require('electron');
    if (process.platform !== 'win32' || !process.argv.includes('--ci-smoke-test') || !process.argv.includes('--capture-exclusion-test')) {
        throw new Error('Capture exclusion acceptance requires the isolated protected Windows test profile.');
    }
    if (!window.isContentProtected()) throw new Error('Capture protection is disabled');
    const report = { schemaVersion: 1, kind: 'controlled-windows-capture-exclusion', status: 'failed',
        sourceCommit: require('../../package.json').releaseCommit || null,
        exeSha256: require('node:crypto').createHash('sha256').update(fs.readFileSync(process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe'))).digest('hex'),
        version: app.getVersion(), electron: process.versions.electron, os: require('node:os').release(),
        physicalSharingApps: 'blocked: remote receiver evidence required', samples: [] };
    const display = screen.getDisplayMatching(window.getBounds());
    const bounds = window.getBounds();
    const { representativeRgb, thumbnailCropForDipRect, selectScreenSource } = require('../../scripts/windows-compositor-acceptance')._test;
    // Only these synthetic test controls are unprotected. The actual app window
    // remains protected throughout; no user/account data is loaded in this profile.
    const options = { frame: false, show: false, skipTaskbar: true, focusable: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } };
    const backdrop = new BrowserWindow({ ...options, ...display.bounds });
    const positive = new BrowserWindow({ ...options, ...bounds });
    const loadColor = (target, color) => target.loadURL('data:text/html,' + encodeURIComponent(`<html style="margin:0;background:${color}"><body style="margin:0;background:${color}"></body></html>`));
    const capture = async label => {
        await delay(600); // SetWindowDisplayAffinity becomes effective at a DWM composition boundary.
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1920, height: 1080 } });
        const selected = selectScreenSource(sources, display, screen.getAllDisplays().length);
        const source = selected?.source;
        if (!source || source.thumbnail.isEmpty()) throw new Error('No verified screen source for the target display');
        const currentBounds = window.getBounds();
        const center = { x: currentBounds.x + currentBounds.width / 2 - 20, y: currentBounds.y + currentBounds.height / 2 - 20, width: 40, height: 40 };
        const rect = thumbnailCropForDipRect(display, source.thumbnail.getSize(), center);
        if (!rect) throw new Error('Capture crop is outside the target display');
        const crop = source.thumbnail.crop(rect);
        fs.writeFileSync(path.join(directory, `${label}.png`), crop.toPNG());
        return representativeRgb(crop);
    };
    fs.mkdirSync(directory, { recursive: true });
    try {
        await loadColor(backdrop, '#00ff00'); await loadColor(positive, '#ff00ff');
        backdrop.showInactive(); positive.showInactive(); positive.moveTop();
        const control = await capture('unprotected-positive-control');
        if (!nearColor(control, [255, 0, 255])) throw new Error('Positive control is not visible; capture cannot prove exclusion');
        positive.destroy();
        for (const view of ['main', 'assistant', 'customize', 'history']) {
            await window.webContents.executeJavaScript(`(async()=>{const app=document.querySelector('context-halo-app');app.currentView=${JSON.stringify(view)};await app.updateComplete;let fixture=document.getElementById('capture-exclusion-fixture');if(!fixture){fixture=document.createElement('div');fixture.id='capture-exclusion-fixture';fixture.style='position:fixed;inset:0;background:#ff00ff;z-index:2147483647';document.body.append(fixture);}await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));})()`, true);
            if (!window.isContentProtected()) throw new Error(`Capture protection lost in ${view}`);
            window.show(); window.setAlwaysOnTop(true, 'screen-saver', 1); window.moveTop();
            await delay(600); // Let the newly injected fixture reach the compositor before sampling.
            const local = await window.webContents.capturePage();
            fs.writeFileSync(path.join(directory, `local-${view}.png`), local.toPNG());
            const localSize = local.getSize();
            const localRgb = representativeRgb(local.crop({ x: Math.floor(localSize.width / 2) - 10, y: Math.floor(localSize.height / 2) - 10, width: 20, height: 20 }));
            report.samples.push({ view, contentProtected: window.isContentProtected(), localRgb, localSize, excluded: false });
            if (!nearColor(localRgb, [255, 0, 255])) throw new Error('Protected fixture is not locally visible; exclusion evidence would be inconclusive');
            const rgb = await capture(`protected-${view}`);
            Object.assign(report.samples.at(-1), { rgb, excluded: nearColor(rgb, [0, 255, 0]) });
            if (!nearColor(rgb, [0, 255, 0])) throw new Error(`Protected ${view} did not disappear into the backdrop (black substitution also fails)`);
        }
        report.status = 'passed-controlled-capture-only';
        return report;
    } catch (error) { report.error = error.message; throw error; }
    finally {
        for (const control of [positive, backdrop]) if (!control.isDestroyed()) control.destroy();
        fs.writeFileSync(path.join(directory, 'capture-exclusion.json'), JSON.stringify(report, null, 2));
    }
}
function installCaptureExclusionCheck(window) {
    const { app } = require('electron');
    window.webContents.once('did-finish-load', async () => {
        try {
            await verifyCaptureExclusion(window, process.env.CONTEXTHALO_CAPTURE_DIR || path.join(process.cwd(), 'qa-results', 'capture-exclusion'));
            app.exit(0);
        } catch (error) { console.error('Capture exclusion acceptance failed:', error.message); app.exit(1); }
    });
}
module.exports = { installCaptureExclusionCheck, verifyCaptureExclusion, nearColor };
