// Dedicated utility process: never install the app's RAG/session-pack fetch
// middleware. Only public synthetic fixtures and selected credentials enter.
const { providersFromConfig, writeProviderBenchmark } = require('./providerBenchmark');
process.parentPort.once('message', async event => {
    try {
        const { config, keys, image, directory, localEnv } = event.data;
        const providers = providersFromConfig(config, keys, localEnv);
        const report = await writeProviderBenchmark({ providers, image, directory });
        process.parentPort.postMessage({ success: true, directory, completed: report.results.filter(row => row.status === 'completed').length,
            blocked: report.results.filter(row => row.status === 'blocked').length });
    } catch { process.parentPort.postMessage({ success: false, error: 'Benchmark could not complete. No account credentials are included in this message.' }); }
});
process.parentPort.postMessage({ type: 'ready' });
