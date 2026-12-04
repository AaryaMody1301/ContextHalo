// Older optional installer tooling still resolves callback-based glob. Avoid
// the path trigger for GHSA-c6wh-w8c3-cv3g until that chain has a compatible fix.
if (/[{}]/.test(process.cwd())) {
    console.error('Build from a directory whose path contains no braces. This avoids an upstream packaging ignore-pattern issue.');
    process.exitCode = 1;
}
