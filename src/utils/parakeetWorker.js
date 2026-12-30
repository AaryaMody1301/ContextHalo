// Only main can post here. Load the native binding in this utility process
// so a model failure cannot terminate Electron's main process.
const { OfflineRecognizer } = require('sherpa-onnx-node');
let recognizer;

process.parentPort.on('message', ({ data }) => {
    const { id, paths, pcm } = data;
    try {
        if (paths && !recognizer) {
            const { encoder, decoder, joiner, tokens } = paths;
            recognizer = new OfflineRecognizer({
                featConfig: { sampleRate: 16000, featureDim: 80 },
                modelConfig: { transducer: { encoder, decoder, joiner }, tokens,
                    numThreads: 4, debug: 0, provider: 'cpu', modelType: 'nemo_transducer' },
            });
            process.parentPort.postMessage({ id, ok: true });
            return;
        }
        if (!recognizer || !(pcm instanceof Uint8Array) || !pcm.byteLength
            || pcm.byteLength % 2 || pcm.byteLength > 16000 * 2 * 35) throw new Error('Invalid audio');
        const samples = new Float32Array(pcm.byteLength / 2);
        const input = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        for (let i = 0; i < samples.length; i++) samples[i] = input.getInt16(i * 2, true) / 32768;
        const stream = recognizer.createStream();
        stream.acceptWaveform({ sampleRate: 16000, samples });
        recognizer.decode(stream);
        const text = recognizer.getResult(stream).text;
        process.parentPort.postMessage({ id, ok: true, text });
    } catch {
        process.parentPort.postMessage({ id, ok: false });
    }
});
