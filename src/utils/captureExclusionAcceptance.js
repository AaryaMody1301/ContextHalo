const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

function nearColor(rgb, expected, tolerance = 12) {
    return Array.isArray(rgb) && rgb.length === 3 && rgb.every((value, index) => Math.abs(value - expected[index]) <= tolerance);
}
function uniformColor(image, expected, tolerance = 12) {
    const bitmap = image.toBitmap();
    if (!bitmap.length || bitmap.length % 4) return false;
    for (let offset = 0; offset < bitmap.length; offset += 4) {
        if (bitmap[offset + 3] < 250 || Math.abs(bitmap[offset + 2] - expected[0]) > tolerance
            || Math.abs(bitmap[offset + 1] - expected[1]) > tolerance
            || Math.abs(bitmap[offset] - expected[2]) > tolerance) return false;
    }
    return true;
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
        // Check the whole interior, including off-center content. Leave the
        // rounded native perimeter to the physical sharing-app acceptance gate.
        const interior = { x: currentBounds.x + 16, y: currentBounds.y + 16, width: currentBounds.width - 32, height: currentBounds.height - 32 };
        if (interior.width <= 0 || interior.height <= 0 || interior.x < display.bounds.x || interior.y < display.bounds.y
            || interior.x + interior.width > display.bounds.x + display.bounds.width
            || interior.y + interior.height > display.bounds.y + display.bounds.height) throw new Error('Full capture interior is outside the target display');
        const rect = thumbnailCropForDipRect(display, source.thumbnail.getSize(), interior);
        if (!rect) throw new Error('Capture crop is outside the target display');
        const crop = source.thumbnail.crop(rect);
        fs.writeFileSync(path.join(directory, `${label}.png`), crop.toPNG());
        return crop;
    };
    fs.mkdirSync(directory, { recursive: true });
    try {
        await loadColor(backdrop, '#00ff00'); await loadColor(positive, '#ff00ff');
        backdrop.showInactive(); positive.showInactive(); positive.moveTop();
        const control = await capture('unprotected-positive-control');
        if (!uniformColor(control, [255, 0, 255])) throw new Error('Positive control is not visible; capture cannot prove exclusion');
        positive.destroy();
        for (const view of ['main', 'assistant', 'customize', 'history']) {
            window.show(); window.setAlwaysOnTop(true, 'screen-saver', 1); window.moveTop();
            await window.webContents.executeJavaScript(`(async()=>{const app=document.querySelector('context-halo-app');app.currentView=${JSON.stringify(view)};await app.updateComplete;let fixture=document.getElementById('capture-exclusion-fixture');if(!fixture){fixture=document.createElement('div');fixture.id='capture-exclusion-fixture';fixture.style='position:fixed;inset:0;background:#ff00ff;z-index:2147483647';document.body.append(fixture);}await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));})()`, true);
            if (!window.isContentProtected()) throw new Error(`Capture protection lost in ${view}`);
            window.show(); window.setAlwaysOnTop(true, 'screen-saver', 1); window.moveTop();
            await delay(600); // Let the newly injected fixture reach the compositor before sampling.
            const local = await window.webContents.capturePage();
            fs.writeFileSync(path.join(directory, `local-${view}.png`), local.toPNG());
            const localSize = local.getSize();
            const localInterior = local.crop({ x: 16, y: 16, width: localSize.width - 32, height: localSize.height - 32 });
            const localRgb = representativeRgb(localInterior), localUniform = uniformColor(localInterior, [255, 0, 255]);
            report.samples.push({ view, contentProtected: window.isContentProtected(), localRgb, localSize, localUniform, excluded: false });
            if (!localUniform) throw new Error('Protected fixture is not locally visible; exclusion evidence would be inconclusive');
            const captured = await capture(`protected-${view}`);
            const excluded = uniformColor(captured, [0, 255, 0]);
            Object.assign(report.samples.at(-1), { rgb: representativeRgb(captured), excluded, interiorPixelCheck: true });
            if (!excluded) throw new Error(`Protected ${view} did not disappear into the backdrop (black substitution also fails)`);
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
module.exports = { installCaptureExclusionCheck, verifyCaptureExclusion, nearColor, uniformColor };
