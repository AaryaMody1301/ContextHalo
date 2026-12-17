const path = require('node:path');
const { pathToFileURL } = require('node:url');

const MAIN_PAGE_PATH = path.join(__dirname, '../index.html');
const MAIN_PAGE_URL = pathToFileURL(MAIN_PAGE_PATH).href;

// The region selector is another BrowserWindow. Its position in Electron's list
// must never decide where a provider answer, transcript or history write lands.
function mainRenderer(BrowserWindow) {
    for (const window of BrowserWindow.getAllWindows()) {
        if (!window || window.isDestroyed()) continue;
        const contents = window.webContents;
        if (contents && !contents.isDestroyed?.() && contents.getURL?.() === MAIN_PAGE_URL) return contents;
    }
    return null;
}

function trustedSessionSender(BrowserWindow, event) {
    const contents = mainRenderer(BrowserWindow);
    return Boolean(contents && event?.sender?.id === contents.id && event.senderFrame === contents.mainFrame);
}

// Validate before decoding or pairing. A truncated sample must never consume
// a valid frame from the other input in Windows mixed mode.
function validAudioFrame(payload) {
    const data = payload?.data;
    return typeof data === 'string' && data.length <= 262144 && data.length % 4 === 0
        && (!data || /^[A-Za-z0-9+/]+={0,2}$/.test(data)) && Buffer.byteLength(data, 'base64') % 2 === 0
        && typeof payload.mimeType === 'string' && /^audio\/pcm;rate=(16000|24000|48000)$/.test(payload.mimeType);
}

module.exports = { MAIN_PAGE_PATH, MAIN_PAGE_URL, mainRenderer, trustedSessionSender, validAudioFrame };
