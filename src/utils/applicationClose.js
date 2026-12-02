function createApplicationCloseController({ app, getWindow, blocksQuit }) {
    let approved = false;

    function request(event) {
        if (blocksQuit()) { event.preventDefault(); return false; }
        const window = getWindow();
        if (approved || !window || window.isDestroyed() || window.webContents.isDestroyed?.() || window.webContents.isCrashed?.()) return true;
        event.preventDefault();
        window.webContents.send('window-close-requested');
        return false;
    }

    function approveQuit() {
        if (blocksQuit()) return { success: false, error: 'Local data deletion is in progress.' };
        approved = true;
        app.quit();
        return { success: true };
    }

    return { request, approveQuit };
}

module.exports = { createApplicationCloseController };
