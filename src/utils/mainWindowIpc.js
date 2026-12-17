let owner;
let documentUrl;

// Pin the window we created and the initial local document it actually loaded.
// Windows can expand the portable EXE's short extraction path in Chromium.
// A selector, a second index.html, or a later navigation cannot take ownership.
function registerMainWindow(window) {
    owner = window;
    documentUrl = null;
    window.once('closed', () => {
        if (window === owner) { owner = null; documentUrl = null; }
    });
    window.webContents.once('did-navigate', (_event, url) => {
        if (window === owner && url.startsWith('file:///') && url.endsWith('/src/index.html')) documentUrl = url;
    });
}

function mainRenderer() {
    if (!documentUrl || !owner || owner.isDestroyed()) return null;
    const contents = owner.webContents;
    return !contents.isDestroyed() && contents.getURL() === documentUrl ? contents : null;
}

function trustedSessionSender(event) {
    const contents = mainRenderer();
    return Boolean(contents && event?.sender === contents && event.senderFrame === contents.mainFrame);
}

// Validate before decoding or pairing. A truncated sample must never consume
// a valid frame from the other input in Windows mixed mode.
function validAudioFrame(payload) {
    const data = payload?.data;
    return typeof data === 'string' && data.length <= 262144 && data.length % 4 === 0
        && (!data || /^[A-Za-z0-9+/]+={0,2}$/.test(data)) && Buffer.byteLength(data, 'base64') % 2 === 0
        && typeof payload.mimeType === 'string' && /^audio\/pcm;rate=(16000|24000|48000)$/.test(payload.mimeType);
}

module.exports = { registerMainWindow, mainRenderer, trustedSessionSender, validAudioFrame };
