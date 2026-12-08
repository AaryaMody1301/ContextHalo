const { abortable, deadlineSignal } = require('./requestDeadline');

async function createSyntheticScreenshot({ BrowserWindow = require('electron').BrowserWindow, timeoutMs = 15000, onStage = () => {} } = {}) {
    const window = new BrowserWindow({ show: false, skipTaskbar: true, width: 900, height: 600,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, allowRunningInsecureContent: false, backgroundThrottling: false } });
    const deadline = deadlineSignal(null, timeoutMs);
    try {
        window.setContentProtection(true);
        const html = '<!doctype html><html><body style="background:white;color:black;font:28px monospace;margin:40px"><h1>SYNTHETIC INVOICE</h1><p>Basic: $12</p><p>Plus: $30</p><p>TOTAL: $42</p><hr><pre>const RETRIES = 3;</pre><p>No customer or personal data.</p></body></html>';
        onStage('fixture-loading');
        await abortable(() => window.loadURL('data:text/html,' + encodeURIComponent(html)), deadline.signal);
        onStage('fixture-painting');
        await abortable(() => window.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'), deadline.signal);
        onStage('fixture-capturing');
        const image = await abortable(() => window.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true }), deadline.signal);
        const pixels = image.toBitmap();
        let dark = 0, light = 0;
        for (let offset = 0; offset + 3 < pixels.length; offset += 16) {
            if (pixels[offset] < 50 && pixels[offset + 1] < 50 && pixels[offset + 2] < 50) dark++;
            if (pixels[offset] > 240 && pixels[offset + 1] > 240 && pixels[offset + 2] > 240) light++;
        }
        if (dark < 30 || light < 100) throw new Error('Synthetic screenshot did not render readable dark text on a light background.');
        return image.toJPEG(90).toString('base64');
    } finally { deadline.close(); window.destroy(); }
}
module.exports = { createSyntheticScreenshot };
