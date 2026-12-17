const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

// Load main-process code in the normal JS realm with explicit native boundaries.
// This does not claim to test Electron itself; the Windows smoke does that.
function loadMain(file, mocks = {}, globals = {}) {
    const cache = new Map();
    function load(filename) {
        filename = path.resolve(filename);
        if (cache.has(filename)) return cache.get(filename).exports;
        const module = { exports: {} }; cache.set(filename, module);
        if (filename.endsWith('.json')) { module.exports = JSON.parse(fs.readFileSync(filename, 'utf8')); return module.exports; }
        const realRequire = createRequire(filename);
        const scopedRequire = name => {
            if (Object.hasOwn(mocks, name)) return mocks[name];
            if (name === 'electron') return {};
            if (name.startsWith('.')) return load(realRequire.resolve(name));
            return realRequire(name);
        };
        const run = new Function('require', 'module', 'exports', '__dirname', '__filename', ...Object.keys(globals), fs.readFileSync(filename, 'utf8'));
        run(scopedRequire,module,module.exports,path.dirname(filename),filename,...Object.values(globals));
        return module.exports;
    }
    return load(file);
}
// Exercise the real ownership and sender checks in an isolated app instance.
// The URL returned by Chromium need not have Node's spelling of the path.
function mainPageFixture(contents, url = 'file:///C:/Temp/Portable/resources/app.asar/src/index.html') {
    const { EventEmitter } = require('node:events');
    const ipc = loadMain('src/utils/mainWindowIpc.js');
    const webContents = Object.assign(new EventEmitter(), { getURL: () => url, isDestroyed: () => false }, contents);
    const window = Object.assign(new EventEmitter(), {
        webContents, isDestroyed: () => false,
    });
    ipc.registerMainWindow(window);
    webContents.emit('did-navigate', {}, url);
    return { ipc, window, webContents };
}

module.exports = { loadMain, mainPageFixture };
