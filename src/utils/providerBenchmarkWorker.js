// Dedicated utility process: never install the app's RAG/session-pack fetch
// middleware. Only public synthetic fixtures and selected credentials enter.
const { freeAiBenchmarkOptions, providersFromConfig, writeProviderBenchmark } = require('./providerBenchmark');
process.parentPort.once('message', async event => {
    try {
        // Exercise the packaged native add-on only in the offline CI fixture.
        if (event.data.fixtureOnly && require('sherpa-onnx-node').version !== require('../../package.json').dependencies['sherpa-onnx-node']) {
            throw new Error('Unexpected local speech runtime version');
        }
        const { config, keys, image, directory, localEnv } = event.data;
        const options = event.data.freeaiOnly === true
            ? freeAiBenchmarkOptions(event.data.key, event.data.usageGuard)
            : { providers: providersFromConfig(config, keys, localEnv) };
        const report = await writeProviderBenchmark({ ...options, image, directory });
        process.parentPort.postMessage({ success: true, directory, completed: report.results.filter(row => row.status === 'completed').length,
            blocked: report.results.filter(row => row.status === 'blocked').length });
    } catch { process.parentPort.postMessage({ success: false, error: 'Benchmark could not complete. No account credentials are included in this message.' }); }
});
process.parentPort.postMessage({ type: 'ready' });
