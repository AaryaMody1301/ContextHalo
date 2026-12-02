const test = require('node:test');
const assert = require('node:assert/strict');
const { appFixture } = require('./helpers/component-fixture');

function boundary() {
    let blocked = false;
    let quits = 0;
    const sent = [];
    const controller = require('../src/utils/applicationClose').createApplicationCloseController({
        app: { quit: () => { quits++; } },
        getWindow: () => ({ isDestroyed: () => false, webContents: { send: channel => sent.push(channel), isDestroyed: () => false } }),
        blocksQuit: () => blocked,
    });
    return { controller, sent, quits: () => quits, block: value => { blocked = value; } };
}

test('native close waits for the renderer save/confirmation before approved quit', () => {
    const f = boundary();
    let prevented = 0;
    assert.equal(f.controller.request({ preventDefault: () => { prevented++; } }), false);
    assert.equal(prevented, 1);
    assert.deepEqual(f.sent, ['window-close-requested']);
    assert.equal(f.quits(), 0);
    assert.equal(f.controller.approveQuit().success, true);
    assert.equal(f.quits(), 1);
    assert.equal(f.controller.request({ preventDefault: () => { prevented++; } }), true);
    assert.equal(prevented, 1);
});

test('data erasure blocks close and approval until deletion is finished', () => {
    const f = boundary();
    f.block(true);
    let prevented = false;
    assert.equal(f.controller.request({ preventDefault: () => { prevented = true; } }), false);
    assert.equal(prevented, true);
    assert.equal(f.controller.approveQuit().success, false);
    assert.equal(f.quits(), 0);
    assert.deepEqual(f.sent, []);
    f.block(false);
    assert.equal(f.controller.approveQuit().success, true);
    assert.equal(f.quits(), 1);
});

test('native close uses the real renderer receiver and preserves unsaved history on failure', async () => {
    let fail = true;
    const f = appFixture();
    f.api.storage.flushPendingSessions = async () => { if (fail) throw Error('Disk unavailable'); };
    const listeners = new Map();
    f.context.window.electronAPI.on = (channel, handler) => { listeners.set(channel, handler); };
    f.app.connectedCallback();
    try {
        const close = listeners.get('window-close-requested');
        assert.equal(typeof close, 'function');
        await close();
        assert.equal(f.calls.includes('quit-application'), false);
        assert.equal(f.app._unsavedSession, true);
        fail = false;
        await close();
        assert.equal(f.calls.includes('quit-application'), true);
    } finally { f.app.disconnectedCallback(); }
});
