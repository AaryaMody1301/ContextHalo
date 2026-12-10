const path = require('node:path');
const { writeProviderBenchmark } = require('../src/utils/providerBenchmark');
// CLI uses environment keys only. The protected Windows EXE also offers
// --provider-benchmark to read locally encrypted app credentials in-process.
writeProviderBenchmark({ directory: path.resolve(process.argv[2] || 'qa-results/provider-benchmark') })
    .then(report => console.log(JSON.stringify({ completed: report.results.filter(row => row.status === 'completed').length,
        blocked: report.results.filter(row => row.status === 'blocked').length, releaseDecision: report.releaseDecision })))
    .catch(() => { console.error('Benchmark failed; credentials and raw provider errors are not logged.'); process.exitCode = 1; });
