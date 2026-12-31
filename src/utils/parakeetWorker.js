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
        // Windows x64 PCM is little endian. Read aligned frames directly,
        // keeping the byte bounds even for a view into a larger IPC buffer.
        const frames = pcm.byteOffset % 2 ? Uint8Array.from(pcm) : pcm;
        const input = new Int16Array(frames.buffer, frames.byteOffset, frames.byteLength / 2);
        const samples = new Float32Array(input.length);
        for (let i = 0; i < samples.length; i++) samples[i] = input[i] / 32768;
        const stream = recognizer.createStream();
        stream.acceptWaveform({ sampleRate: 16000, samples });
        recognizer.decode(stream);
        const text = recognizer.getResult(stream).text;
        process.parentPort.postMessage({ id, ok: true, text });
    } catch {
        process.parentPort.postMessage({ id, ok: false });
    }
});
