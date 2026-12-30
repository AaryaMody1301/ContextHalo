const path = require('node:path');
const { utilityProcess } = require('electron');
const { getModelsDirectory, installVerifiedFile } = require('./native-ai-runtime');
const model = require('./parakeetModel.json');

async function prepareParakeet(signal, offline, onProgress) {
    const paths = {};
    const expectedBytes = Object.values(model.files).reduce((sum, file) => sum + file.bytes, 0);
    let verified = 0;
    for (const [key, file] of Object.entries(model.files)) {
        signal.throwIfAborted();
        paths[key] = await installVerifiedFile({
            url: 'https://huggingface.co/' + model.repository + '/resolve/' + model.revision + '/' + file.name,
            destinationPath: path.join(getModelsDirectory(), model.id, model.revision, file.name),
            sha256: file.sha256, maxBytes: file.bytes, signal, offline, artifact: 'Parakeet v3 files',
            onProgress: progress => onProgress({ expectedBytes, downloadedBytes: verified + progress.downloadedBytes }),
        });
        verified += file.bytes;
    }
    return paths;
}

// Native decoding is synchronous. Keep one model warm in an isolated process
// with no provider credentials, network listener or audio files.
function createParakeet() {
    const env = {};
    for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'SystemDrive']) {
        if (process.env[name]) env[name] = process.env[name];
    }
    const child = utilityProcess.fork(path.join(__dirname, 'parakeetWorker.js'), [], {
        serviceName: 'ContextHalo local transcription', stdio: 'ignore', env,
    });
    let nextId = 0;
    let pending;
    let stopped = false;
    const unavailable = () => new Error('Parakeet stopped. Restart the session or select Whisper.');
    const closed = new Promise(resolve => child.once('exit', () => {
        stopped = true;
        pending?.finish(unavailable());
        resolve();
    }));
    const close = () => {
        if (stopped) return;
        stopped = true;
        pending?.finish(unavailable());
        child.kill();
    };
    child.on('message', result => {
        if (!pending || result?.id !== pending.id) return;
        if (result.ok !== true) return pending.finish(unavailable());
        pending.finish(null, result.text);
    });

    function request(fields, signal, timeoutMs) {
        return new Promise((resolve, reject) => {
            signal.throwIfAborted();
            if (stopped || pending) throw unavailable();
            const id = ++nextId;
            const abort = () => finish(signal.reason);
            const timer = setTimeout(() => {
                finish(new Error('Parakeet timed out. Restart the session.'));
                close();
            }, timeoutMs);
            function finish(error, text) {
                if (pending?.id !== id) return;
                clearTimeout(timer);
                signal.removeEventListener('abort', abort);
                pending = null;
                if (error) reject(error);
                else resolve(text);
            }
            pending = { id, finish };
            signal.addEventListener('abort', abort, { once: true });
            try { child.postMessage({ id, ...fields }); } catch { close(); }
        });
    }

    return {
        async load(paths, signal) {
            try { await request({ paths }, signal, 120000); }
            catch (error) { close(); throw error; }
        },
        async transcribe(pcm, signal) {
            const text = await request({ pcm }, signal, 60000);
            if (typeof text !== 'string' || text.length > 32000) throw unavailable();
            return text.trim();
        },
        closed, close,
    };
}

module.exports = { prepareParakeet, createParakeet };
