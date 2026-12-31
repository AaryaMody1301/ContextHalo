const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { samePolicy, governanceStatus, readPolicy } = require('../scripts/repository-governance');
const { pullRequestScope, validationScope } = require('../scripts/pr-validation-scope');

const read = path => fs.readFileSync(path, 'utf8');

function workflowJob(workflow, jobId) {
    return workflow.split(`\n  ${jobId}:\n`)[1]?.split(/\n  [\w-]+:\n/)[0] || '';
}

function workflowCondition(workflow, jobId) {
    const job = workflowJob(workflow, jobId);
    const expression = job.match(/^    if: >-\n((?:      .+\n)+)/m)?.[1]
        || job.match(/^    if: (.+)$/m)?.[1];
    assert.ok(expression, jobId + ' needs a release condition');
    return expression.trim().replace(/^\$\{\{\s*|\s*\}\}$/g, '').replace(/needs\.([\w-]+)/g, "needs['$1']");
}

test('Phase 8 policy protects main without making a solo repository require an outside reviewer or signed feature commits', () => {
    const policy = readPolicy();
    assert.equal(policy.repository, 'AaryaMody1301/ContextHalo');
    assert.equal(policy.immutableReleases, true);
    assert.deepEqual(policy.requiredStatusChecks, [
        'Check ContextHalo source and provenance',
        'Build ContextHalo Windows x64 EXE',
        'Verify protected Windows capture exclusion',
    ]);
    assert.equal(policy.mainRuleset.enforcement, 'active');
    assert.deepEqual(policy.mainRuleset.conditions.ref_name.include, ['~DEFAULT_BRANCH']);
    assert.equal(policy.mainRuleset.bypass_actors, undefined);

    const byType = Object.fromEntries(policy.mainRuleset.rules.map(rule => [rule.type, rule]));
    for (const type of ['deletion', 'non_fast_forward', 'pull_request', 'required_status_checks']) {
        assert.ok(byType[type], type);
    }
    assert.equal(byType.required_signatures, undefined);
    assert.equal(policy.signingPolicy.requiredSignatures, false);
    assert.match(policy.signingPolicy.decision, /head commits.*verified signatures/i);
    assert.deepEqual(byType.pull_request.parameters.allowed_merge_methods, ['merge', 'squash']);
    assert.equal(byType.pull_request.parameters.required_approving_review_count, 0);
    assert.equal(byType.pull_request.parameters.required_review_thread_resolution, true);
    assert.deepEqual(byType.required_status_checks.parameters.required_status_checks, [
        { context: 'Check ContextHalo source and provenance' },
        { context: 'Build ContextHalo Windows x64 EXE' },
        { context: 'Verify protected Windows capture exclusion' },
    ]);
    assert.equal(byType.required_status_checks.parameters.strict_required_status_checks_policy, true);
});

test('governance comparison ignores GitHub server metadata but detects policy drift', () => {
    const policy = readPolicy();
    const server = {
        id: 123,
        node_id: 'RRS_fixture',
        source_type: 'Repository',
        source: 'AaryaMody1301/ContextHalo',
        created_at: '2026-09-22T00:00:00Z',
        ...policy.mainRuleset,
    };
    assert.equal(samePolicy(server, policy.mainRuleset), true);

    const drifted = structuredClone(server);
    drifted.rules.find(rule => rule.type === 'required_status_checks')
        .parameters.required_status_checks[0].context = 'Some other check';
    assert.equal(samePolicy(drifted, policy.mainRuleset), false);
});

test('governance status requires both the exact main ruleset and immutable releases', () => {
    const policy = readPolicy();
    assert.equal(governanceStatus({ rulesets: [policy.mainRuleset], immutable: true }).compliant, true);
    assert.equal(governanceStatus({ rulesets: [policy.mainRuleset], immutable: false }).compliant, false);
    assert.equal(governanceStatus({ rulesets: [], immutable: true }).compliant, false);
});

test('governance application cannot run accidentally under the normal Actions token', () => {
    const script = read('scripts/repository-governance.js');
    const workflows = fs.readdirSync('.github/workflows')
        .filter(name => name.endsWith('.yml'))
        .map(name => read('.github/workflows/' + name))
        .join('\n');

    assert.match(script, /process\.env\.GH_ADMIN_TOKEN/);
    assert.doesNotMatch(script, /process\.env\.GITHUB_TOKEN|github\.token/);
    assert.doesNotMatch(workflows, /repository-governance\.js\s+--apply/);
});

test('PR validation runs portable checks when change scope requires them', () => {
    assert.equal(pullRequestScope(['README.md', 'docs/guide.md']), 'source');
    assert.equal(pullRequestScope(['tests/phase4-knowledge.test.js']), 'windows');
    assert.equal(pullRequestScope(['src/utils/practiceCore.js', 'README.md']), 'windows');
    assert.equal(pullRequestScope(['src/components/views/HistoryView.js']), 'windows');
    for (const file of ['package.json', 'package-lock.json', 'preload.js', 'src/index.js',
        'src/assets/logo.ico', 'src/utils/windowsRuntimeMain.js', 'scripts/check-source.js',
        '.github/workflows/build-windows.yml', 'docs/PHASE_8_REPOSITORY_GOVERNANCE.json']) {
        assert.equal(pullRequestScope(['docs/guide.md', file]), 'portable', file);
    }
    assert.equal(pullRequestScope([]), 'portable');
    assert.equal(validationScope('push'), 'portable');
    assert.equal(validationScope('workflow_dispatch'), 'portable');
    assert.equal(validationScope('pull_request', 'unavailable'), 'portable');
});

test('source and dependency checks gate the Windows build for pushes and PRs', () => {
    const workflow = read('.github/workflows/build-windows.yml').replace(/\r\n/g, '\n');
    assert.match(workflow, /^  push:\n    branches: \[main\]\n  pull_request:\n    branches: \[main\]$/m);

    const sourceCheck = workflowJob(workflow, 'source-check');
    assert.match(sourceCheck, /^    name: Check ContextHalo source and provenance$/m);
    assert.match(sourceCheck, /^        run: node --test tests\/repository-provenance\.test\.js$/m);
    assert.match(sourceCheck, /^        run: npm run check$/m);
    assert.match(sourceCheck, /scope: \$\{\{ steps\.scope\.outputs\.scope \}\}/);
    assert.ok(sourceCheck.includes("fetch-depth: ${{ github.event_name == 'push' && '0' || '2' }}"));
    assert.ok(sourceCheck.includes('PUSH_BASE_SHA: ${{ github.event.before }}'));
    assert.match(sourceCheck, /run: node scripts\/pr-validation-scope\.js/);

    const build = workflowJob(workflow, 'build');
    assert.match(build, /^    name: Build ContextHalo Windows x64 EXE$/m);
    assert.match(build, /^    needs: source-check$/m);
    assert.match(build, /^    if: needs\.source-check\.outputs\.scope != 'source' && !\(github\.event_name == 'workflow_dispatch' && inputs\.publish == true\)$/m);
    assert.match(build, /BUILD_PORTABLE: \$\{\{ needs\.source-check\.outputs\.scope != 'windows' \}\}/);
    assert.match(build, /npm test \| Tee-Object -FilePath/);
    assert.match(build, /npm audit --audit-level=high/);
    assert.doesNotMatch(build, /npm audit --omit=dev/);
    const benchmark = build.split('- name: Compare synthetic retrieval performance')[1]?.split('- name:')[0] || '';
    assert.match(benchmark, /git diff --name-only[^\n]*-- @benchmarkPaths/);
    assert.match(benchmark, /'src\/utils\/knowledgeCore\.js'/);
    assert.match(benchmark, /'src\/utils\/knowledgeRagMain\.js'/);
    assert.doesNotMatch(build, /- name: Run Electron behavior and layout smoke test\n        if:/);
    for (const step of ['Resolve release metadata', 'Build portable Windows EXE',
        'Verify portable EXE and record checksum', 'Record portable EXE Authenticode state',
        'Launch portable EXE at 100, 125, 150 and 200 percent Chromium scale', 'Record verified release candidate', 'Upload portable EXE artifact']) {
        assert.ok(build.includes('      - name: ' + step + '\n        if: env.BUILD_PORTABLE == \'true\'\n'), step);
    }
});

test('release workflow publishes verified main builds and retains explicit manual publication', () => {
    const workflow = read('.github/workflows/build-windows.yml').replace(/\r\n/g, '\n');
    assert.match(workflow, /^  workflow_dispatch:\n    inputs:\n      publish:\n(?:        [^\n]+\n)*        type: boolean\n        default: false\n      candidate_run_id:$/m);
    assert.match(workflow, /Attest validated release artifacts/);
    assert.match(workflow, /actions\/attest@1e69f48acb82d1966a394da916b4c1698aa569d6/);
    assert.match(workflow, /name: Attest ContextHalo Windows release/);
    const attest = workflowJob(workflow, 'attest-release');
    const publish = workflowJob(workflow, 'publish-release');
    assert.ok(publish.includes('id: verified_release'));
    assert.ok(publish.includes('body_path: ${{ steps.verified_release.outputs.notes }}'));
    const build = workflowJob(workflow, 'build');
    assert.match(build, /artifact_id: \$\{\{ steps\.portable_artifact\.outputs\.artifact-id \}\}/);
    assert.match(build, /name: Upload portable EXE artifact\n        if: env\.BUILD_PORTABLE == 'true'\n        id: portable_artifact/);
    assert.match(attest, /needs: \[source-check, build, capture-exclusion\]/);
    assert.match(attest, /name: Select verified main candidate\n        if: github\.event_name == 'workflow_dispatch'/);
    assert.match(attest, /run: node scripts\/verify-windows-release\.js select/);
    for (const job of [attest, publish]) {
        assert.match(job, /node scripts\/verify-windows-release\.js check-files release\/release-candidate\.json/);
        assert.match(job, /release\/ContextHalo-Windows-x64\.exe/);
        assert.match(job, /release\/SHA256SUMS\.txt/);
    }
    assert.match(attest, /artifact-ids: \$\{\{ steps\.candidate\.outputs\.artifact_id \|\| needs\.build\.outputs\.artifact_id \}\}/);
    const candidateRun = "github.event_name == 'push' && github.run_id || inputs.candidate_run_id";
    assert.ok(attest.includes('run-id: ${{ ' + candidateRun + ' }}'));
    assert.ok(attest.includes('CANDIDATE_RUN_ID: ${{ ' + candidateRun + ' }}'));
    assert.ok(attest.includes('run_id: ${{ ' + candidateRun + ' }}'));
    assert.match(attest, /CANDIDATE_RUN_NUMBER: \$\{\{ steps\.candidate\.outputs\.run_number \|\| github\.run_number \}\}/);
    assert.match(publish, /needs: attest-release/);
    assert.doesNotMatch(publish, /always\(\)/);
    assert.match(publish, /run-id: \$\{\{ needs\.attest-release\.outputs\.run_id \}\}/);
    assert.match(publish, /CANDIDATE_RUN_ID: \$\{\{ needs\.attest-release\.outputs\.run_id \}\}/);
    assert.match(publish, /artifact-ids: \$\{\{ needs\.attest-release\.outputs\.artifact_id \}\}/);
    assert.match(publish, /target_commitish: \$\{\{ needs\.attest-release\.outputs\.release_commit \}\}/);
    assert.match(publish, /overwrite_files: false/);
    assert.match(publish, /fail_on_unmatched_files: true/);
    assert.ok(publish.indexOf('preflight release/release-candidate.json') < publish.indexOf('uses: softprops/'));
    assert.match(publish, /node scripts\/verify-windows-release\.js verify release\/release-candidate\.json/);
});

test('automatic release gates reject PRs, forks, failed, cancelled and artifact-free builds', () => {
    const workflow = read('.github/workflows/build-windows.yml').replace(/\r\n/g, '\n');
    const expression = workflowCondition(workflow, 'attest-release');
    const allowed = ({ event = 'push', repository = 'AaryaMody1301/ContextHalo', ref = 'refs/heads/main',
        source = 'success', build = 'success', capture = 'success', artifact = '88', previous = '', version = '0.9.0', publish = false, cancelled = false } = {}) => {
        return vm.runInNewContext(expression, { github: { event_name: event, repository, ref }, inputs: { publish }, startsWith: (value, prefix) => value.startsWith(prefix),
            needs: { 'source-check': { result: source, outputs: { previous } }, build: { result: build, outputs: { artifact_id: artifact, version } }, 'capture-exclusion': { result: capture } },
            cancelled: () => cancelled });
    };
    assert.equal(allowed(), true, 'a successful maintenance push publishes its own tested artifact');
    assert.ok(workflowJob(workflow, 'build').includes('version: ${{ steps.release_metadata.outputs.version }}'));
    assert.equal(allowed({ version: '' }), false);
    assert.equal(allowed({ version: '1.0.0' }), false, 'a 1.0.0 main build awaits physical qualification');
    assert.equal(allowed({ version: '1.0.1' }), false, 'patch releases require explicit promotion');
    assert.equal(allowed({ version: '1.1.2' }), false, '1.1.2 requires explicit promotion');
    assert.equal(allowed({ version: '1.1.4' }), false, '1.1.4 requires explicit promotion');
    assert.equal(allowed({ version: '1.1.5' }), false, '1.1.5 requires explicit promotion');
    const merge = { previous: '1.1.7', version: '1.1.8' };
    assert.equal(allowed({ previous: '1.1.5', version: '1.1.6' }), false);
    assert.equal(allowed({ ...merge, previous: merge.version }), false, 'later pushes must not republish');
    assert.equal(allowed(merge), true);
    assert.equal(allowed({ ...merge, previous: '1.1.6' }), false, 'unexpected version jump');
    assert.equal(allowed({ ...merge, previous: '' }), false);
    assert.equal(allowed({ ...merge, version: '1.1.7' }), false);
    assert.ok(workflowJob(workflow, 'source-check').includes('previous: ${{ steps.scope.outputs.previous }}'));
    assert.equal(allowed({ version: '1.1.3' }), false, '1.1.3 requires explicit promotion');
    assert.equal(allowed({ version: '1.1.1' }), false, '1.1.1 requires explicit promotion');
    assert.equal(allowed({ version: '1.1.0' }), false, '1.1.0 requires explicit promotion');
    assert.equal(allowed({ version: '1.0.2' }), false, '1.0.2 requires explicit promotion');
    assert.equal(allowed({ version: '1.0.0', event: 'workflow_dispatch', publish: true, build: 'skipped', artifact: '' }), true);
    for (const options of [{ event: 'pull_request' }, { repository: 'contributor/fork' }, { ref: 'refs/heads/feature' },
        { source: 'failure' }, { capture: 'failure' }, { capture: 'skipped' }, { capture: 'cancelled' }, { build: 'failure' }, { build: 'cancelled' }, { build: 'skipped' },
        { artifact: '' }, { cancelled: true }, { event: 'workflow_dispatch', build: 'skipped' }]) {
        assert.equal(allowed(options), false, JSON.stringify(options));
        assert.equal(allowed({ ...merge, ...options }), false, JSON.stringify(options));
    }
    assert.equal(allowed({ event: 'workflow_dispatch', build: 'skipped', publish: true, artifact: '' }), true,
        'manual publication validates the selected completed main run');
    assert.equal(allowed({ event: 'workflow_dispatch', build: 'failure', publish: true }), false);
});

test('publication and maintenance require successful predecessor jobs even after a skipped manual build', () => {
    const workflow = read('.github/workflows/build-windows.yml').replace(/\r\n/g, '\n');
    const publish = workflowCondition(workflow, 'publish-release');
    const maintenance = workflowCondition(workflow, 'maintain-release');
    for (const event of ['push', 'workflow_dispatch']) {
        for (const result of ['success', 'failure', 'skipped', 'cancelled']) {
            const context = { github: { event_name: event, repository: 'AaryaMody1301/ContextHalo', ref: 'refs/heads/main' },
                inputs: { publish: true }, needs: { 'attest-release': { result }, 'publish-release': { result } }, cancelled: () => false };
            assert.equal(vm.runInNewContext(publish, context), result === 'success', event + ' publication after ' + result);
            assert.equal(vm.runInNewContext(maintenance, context), result === 'success', event + ' maintenance after ' + result);
        }
    }
    const context = { github: { event_name: 'pull_request', repository: 'AaryaMody1301/ContextHalo', ref: 'refs/heads/main' },
        inputs: { publish: true }, needs: { 'attest-release': { result: 'success' } }, cancelled: () => false };
    assert.equal(vm.runInNewContext(publish, context), false);
    context.github.event_name = 'workflow_dispatch';
    context.inputs.publish = false;
    assert.equal(vm.runInNewContext(publish, context), false);
    context.inputs.publish = true;
    context.cancelled = () => true;
    assert.equal(vm.runInNewContext(publish, context), false);
});

test('automatic release maintenance follows successful publication', () => {
    const workflow = read('.github/workflows/build-windows.yml').replace(/\r\n/g, '\n');
    const maintenance = read('.github/workflows/repository-maintenance.yml');
    const call = workflowJob(workflow, 'maintain-release');
    assert.match(call, /^    needs: publish-release$/m);
    assert.match(call, /^    uses: \.\/\.github\/workflows\/repository-maintenance\.yml$/m);
    assert.match(call, /^    with:\n      apply: true$/m);
    assert.doesNotMatch(call, /\balways\(\)/);
    assert.doesNotMatch(maintenance, /^\s*workflow_run:/m);
    assert.match(maintenance, /^  workflow_call:/m);
    assert.match(maintenance, /^  workflow_dispatch:/m);
    assert.match(maintenance, /default: false/);
});

test('electron-builder v27 is evaluated but intentionally excluded from the governance PR', () => {
    const policy = readPolicy();
    const pkg = JSON.parse(read('package.json'));
    assert.match(pkg.devDependencies['electron-builder'], /^\^26\./);
    assert.equal(policy.builderPolicy.evaluatedMajor, '27');
    assert.match(policy.builderPolicy.decision, /dedicated build-system PR/i);
});

test('verified release notes follow the exact portable version without a per-release workflow edit', () => {
    const { releaseNotesPath } = require('../scripts/verify-windows-release');
    for (const [version, file] of [
        ['0.9.0', 'PHASE_10_V0_9_RELEASE_NOTES'], ['1.0.0', 'RELEASE_1_0'],
        ['1.0.1', 'RELEASE_1_0_1'], ['1.0.2', 'RELEASE_1_0_2'], ['1.1.0', 'RELEASE_1_1'],
        ['1.1.1', 'RELEASE_1_1_1'], ['1.1.2', 'RELEASE_1_1_2'], ['1.1.3', 'RELEASE_1_1_3'], ['1.1.4', 'RELEASE_1_1_4'],
        ['1.1.5', 'RELEASE_1_1_5'], ['1.1.6', 'RELEASE_1_1_6'], ['1.1.7', 'RELEASE_1_1_7'], ['1.1.8', 'RELEASE_1_1_8'],
    ]) {
        const notes = releaseNotesPath('v' + version + '-portable.571');
        assert.equal(notes, 'docs/' + file + '.md');
        if (version.startsWith('1.1.') || version === '1.0.2') {
            assert.ok(read(notes).startsWith('# ContextHalo ' + version + ' for Windows x64'));
        }
    }
    assert.equal(releaseNotesPath('v1.1.998-portable.925'), '');
    for (const tag of ['v1.1.2-portable.1\nnotes=other', '../../private', '1.1.2', 'v1.1.2-qa.2']) {
        assert.throws(() => releaseNotesPath(tag));
    }
});

test('one-time publication reads only a real push base version', () => {
    const { previousVersion } = require('../scripts/pr-validation-scope');
    const base = 'a'.repeat(40);
    const readPackage = revision => {
        assert.equal(revision, base);
        return '{"version":"1.1.5"}';
    };
    assert.equal(previousVersion('push', base, readPackage), '1.1.5');
    assert.equal(previousVersion('push', base, () => '{"version":"1.1.6"}'), '1.1.6');
    assert.equal(previousVersion('push', base, () => '{"version":"1.1.5 invalid"}'), '');
    assert.equal(previousVersion('push', base, () => { throw new Error('missing'); }), '');
    for (const [event, sha] of [['pull_request', base], ['workflow_dispatch', base], ['push', '--help']]) {
        assert.equal(previousVersion(event, sha, readPackage), '');
    }
});
