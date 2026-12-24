import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { nomBOAuthRegistration } from '../scripts/lib/salesforce-nom-b-oauth-registration.mjs';
import { assertOriginalSalesforceProductionAbsent, assertSalesforceSandboxAvailable, elektraSandboxRecovery as elektra, invoiceOverviewSandboxRecovery as overview, salesforceSandboxEvidenceProof, verifyRoutineSalesforceMetadataScope, verifySalesforceMetadataReleasePlan } from
  '../scripts/lib/rapid-release/salesforce-metadata-release-plan.mjs';

const sha = value => value.repeat(40);
const hash = value => value.repeat(64);
const controller = sha('1');
function sample(overrides = {}) {
  return {
    kind: 'fcos-salesforce-metadata-release/v1', releaseId: 'schema-free-stem-layout-20261210',
    candidateSha: sha('a'), controllerSha: controller, liveAppSha: sha('b'),
    priorMirror: { pullRequest: 9, commit: sha('c'), ownedSourceSha256: hash('d') },
    manifestPath: 'manifest/stem-layout.xml', reviewPath: 'manifest/stem-review.json',
    reviewedFingerprint: hash('e'), ownedSourceSha256: hash('f'), convertedPackageSha256: hash('0'), ...overrides,
  };
}
const input = manifest => ({ manifest, manifestHash: digest(manifest), activeController: controller, candidateSha: manifest.candidateSha });

test('two exact routine releases can use the same independently activated controller', () => {
  const old = sample();
  const successor = sample({ candidateSha: sha('2'), reviewedFingerprint: hash('3'), ownedSourceSha256: hash('4'),
    releaseId: 'schema-free-stem-layout-20261211' });
  const first = verifySalesforceMetadataReleasePlan(input(old));
  const next = verifySalesforceMetadataReleasePlan(input(successor));
  assert.equal(first.controllerSha, next.controllerSha);
  assert.notEqual(first.candidateSha, next.candidateSha);
  assert.notEqual(first.manifestHash, next.manifestHash);
});

test('refuses a candidate-selected controller, a changed manifest, executable instructions and unscoped paths', () => {
  assert.throws(() => verifySalesforceMetadataReleasePlan(input(sample({ controllerSha: sha('8') }))), /PLAN_CHANGED/);
  assert.throws(() => verifySalesforceMetadataReleasePlan({ ...input(sample()), manifestHash: hash('8') }), /PLAN_CHANGED/);
  assert.throws(() => verifySalesforceMetadataReleasePlan(input(sample({ prepareCommand: 'node script.mjs' }))), /PLAN_CHANGED/);
  assert.throws(() => verifySalesforceMetadataReleasePlan(input(sample({ reviewPath: '../outside.json' }))), /PLAN_CHANGED/);
  assert.throws(() => verifySalesforceMetadataReleasePlan(input(sample({ priorMirror: { ...sample().priorMirror, pullRequest: 0 } }))),
    /MIRROR_REQUIRED/);
});

test('sandbox diagnostic requires an explicit immutable true flag and cannot adopt a deployment', () => {
  const base = sample();
  const probe = sample({ sandboxPreflightOnly: true });
  assert.equal(verifySalesforceMetadataReleasePlan(input(probe)).sandboxPreflightOnly, true);
  assert.equal(verifySalesforceMetadataReleasePlan(input(base)).sandboxPreflightOnly, undefined);
  assert.throws(() => verifySalesforceMetadataReleasePlan(input(sample({ sandboxPreflightOnly: false }))), /PLAN_CHANGED/);
  assert.throws(() => verifySalesforceMetadataReleasePlan(input({ ...probe, adoptedSandbox: {} })), /PLAN_CHANGED/);
  assert.throws(() => verifySalesforceMetadataReleasePlan({ ...input(probe), manifestHash: digest(base) }), /PLAN_CHANGED/);
});

test('reuses an original sandbox only for the identical reviewed package and source', () => {
  const original = sample({ controllerSha: sha('7') });
  const adoptedSandbox = { releaseId: original.releaseId, controllerSha: original.controllerSha,
    manifestHash: digest(original), sandboxReceiptId: 42 };
  const manifest = sample({ releaseId: 'schema-free-stem-layout-successor', adoptedSandbox });
  assert.deepEqual(verifySalesforceMetadataReleasePlan(input(manifest)).adoptedSandbox, adoptedSandbox);
  for (const change of [
    { candidateSha: sha('8') }, { reviewedFingerprint: hash('8') }, { convertedPackageSha256: hash('8') },
    { liveAppSha: sha('8') }, { priorMirror: { ...original.priorMirror, commit: sha('8') } },
    { releaseId: original.releaseId }, { adoptedSandbox: { ...adoptedSandbox, sandboxReceiptId: 0 } },
    { adoptedSandbox: { ...adoptedSandbox, manifestHash: hash('8') } },
  ]) assert.throws(() => verifySalesforceMetadataReleasePlan(input({ ...manifest, ...change })), /RECOVERY_SOURCE_CHANGED/);
});

test('requires sandbox evidence for the same native run, controller, package, receipt and mirror', () => {
  const scope = { ...verifySalesforceMetadataReleasePlan(input(sample())), sandboxReceiptId: 42 };
  const sandbox = { devee: { deploymentJob: 'devee' }, qat: { deploymentJob: 'qat' }, mirror: { commit: sha('8') } };
  const ownership = { runId: 56, dispatcherSha: sha('9'), handoverId: 101 };
  const proof = salesforceSandboxEvidenceProof({ scope, sandbox, ownership });
  for (const change of [
    { ownership: { ...ownership, runId: 57 } }, { ownership: { ...ownership, handoverId: 102 } },
    { ownership: { ...ownership, dispatcherSha: sha('a') } }, { scope: { ...scope, controllerSha: sha('a') } },
    { scope: { ...scope, sandboxReceiptId: 43 } }, { scope: { ...scope, manifestHash: hash('a') } },
    { sandbox: { ...sandbox, mirror: { commit: sha('a') } } },
    { sandbox: { ...sandbox, qat: { deploymentJob: 'another' } } },
  ]) assert.notEqual(salesforceSandboxEvidenceProof({ scope, sandbox, ownership, ...change }), proof);
});

test('an existing sandbox claim can resume only in that successor journal', () => {
  const scope = { ...verifySalesforceMetadataReleasePlan(input(sample())), sandboxReceiptId: 42 };
  const claim = { kind: 'fcos_rapid_release_event', event: 'release.prepared', releaseId: scope.releaseId,
    manifestHash: scope.manifestHash, data: { adoptedSandboxReceiptId: 42 } };
  assert.doesNotThrow(() => assertSalesforceSandboxAvailable([{ payload: claim }], scope));
  assert.doesNotThrow(() => assertSalesforceSandboxAvailable([{ payload: claim }], { ...scope, sandboxReceiptId: 43 }));
  assert.throws(() => assertSalesforceSandboxAvailable([{ payload: claim }],
    { ...scope, releaseId: 'another-production-successor' }), /SANDBOX_ALREADY_CLAIMED/);
  assert.throws(() => assertSalesforceSandboxAvailable([{ payload: claim }],
    { ...scope, manifestHash: hash('x') }), /SANDBOX_ALREADY_CLAIMED/);
});

test('matches the reviewed native plan and confines the routine lane to reviewed schema-free metadata', () => {
  const manifest = sample();
  const binding = verifySalesforceMetadataReleasePlan(input(manifest));
  const plan = {
    fingerprint: manifest.reviewedFingerprint, manifest: ['LightningComponentBundle:fcbStemExtraCosts'],
    finalInventory: { sourceTreeHash: manifest.ownedSourceSha256 },
    review: {},
    binding: { sourceTreeHash: manifest.ownedSourceSha256, baselineSourceTreeHash: manifest.priorMirror.ownedSourceSha256,
      permissionSets: [], testPlan: { level: 'RunSpecifiedTests', tests: ['StemExtraCostsTest'], minimumTests: 1 } },
  };
  assert.equal(verifyRoutineSalesforceMetadataScope(binding, plan), plan);
  assert.throws(() => verifyRoutineSalesforceMetadataScope(binding, { ...plan, fingerprint: hash('8') }), /SOURCE_CHANGED/);
  assert.throws(() => verifyRoutineSalesforceMetadataScope(binding, { ...plan, manifest: ['CustomField:Invoice__c.New__c'] }),
    /SPECIALIZED_SCOPE/);
  assert.throws(() => verifyRoutineSalesforceMetadataScope(binding, {
    ...plan, binding: { ...plan.binding, permissionSets: ['Trading_FX'] },
  }), /SPECIALIZED_SCOPE/);
  assert.throws(() => verifyRoutineSalesforceMetadataScope(binding, { ...plan, review: { bootstrap: {} } }), /SPECIALIZED_SCOPE/);
});

test('admits only the four exact install-only NOM B OAuth registration files', () => {
  const manifest = sample();
  const binding = verifySalesforceMetadataReleasePlan(input(manifest));
  const components = Object.keys(nomBOAuthRegistration);
  const entries = Object.values(nomBOAuthRegistration);
  const files = Object.fromEntries(entries.map(({ path, sha256 }) => [path, { sha256 }]));
  const plan = {
    fingerprint: manifest.reviewedFingerprint, manifest: components,
    baselineInventory: { files: {} },
    finalInventory: { sourceTreeHash: manifest.ownedSourceSha256, files },
    review: {},
    binding: { sourceTreeHash: manifest.ownedSourceSha256, baselineSourceTreeHash: manifest.priorMirror.ownedSourceSha256,
      permissionSets: [], testPlan: { level: 'RunSpecifiedTests', tests: ['InvoiceControllerTest'], minimumTests: 1 } },
  };
  assert.equal(verifyRoutineSalesforceMetadataScope(binding, plan), plan);
  assert.throws(() => verifyRoutineSalesforceMetadataScope(binding, { ...plan, manifest: components.slice(1) }), /SPECIALIZED_SCOPE/);
  assert.throws(() => verifyRoutineSalesforceMetadataScope(binding, {
    ...plan, manifest: [...components, 'PermissionSet:UnexpectedGrant'],
  }), /SPECIALIZED_SCOPE/);
  assert.throws(() => verifyRoutineSalesforceMetadataScope(binding, {
    ...plan, finalInventory: { ...plan.finalInventory, files: { ...files, [entries[0].path]: { sha256: hash('8') } } },
  }), /SPECIALIZED_SCOPE/);
  assert.throws(() => verifyRoutineSalesforceMetadataScope(binding, {
    ...plan, baselineInventory: { files: { [entries[0].path]: files[entries[0].path] } },
  }), /SPECIALIZED_SCOPE/);
  assert.throws(() => verifyRoutineSalesforceMetadataScope(binding, {
    ...plan, binding: { ...plan.binding, permissionSets: ['UnexpectedGrant'] },
  }), /SPECIALIZED_SCOPE/);
});

test('the existing protected review ref verifier admits a tracked routine manifest without executing candidate files', async t => {
  const { execFileSync } = await import('node:child_process');
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { dirname, join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { baselineGitInventory, loadReviewedSalesforcePlan } = await import('../scripts/deploy-salesforce-reviewed-manifest.mjs');
  const { readReviewedInventory } = await import('../scripts/lib/salesforce-reviewed-release.mjs');
  const { verifySalesforceReviewSource } = await import('../scripts/verify-salesforce-review-source.mjs');
  const cwd = mkdtempSync(join(tmpdir(), 'fcos-routine-review-source-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (file, data) => {
    const path = join(cwd, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  };
  const commit = message => {
    git('add', '--all');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet');
  const root = 'force-app/main/default', files = ['classes/Example.cls', 'classes/Example.cls-meta.xml'];
  write('vercel.json', '{"git":{"deploymentEnabled":false}}\n');
  write('sfdx-project.json', '{"namespace":"","packageDirectories":[{"path":"force-app","default":true}]}\n');
  write(root + '/' + files[0], 'class Example {}\n');
  write(root + '/' + files[1], '<ApexClass/>\n');
  const baselineCommit = commit('baseline');
  const baseline = baselineGitInventory(cwd, baselineCommit);
  write(root + '/' + files[0], 'class Example { String value; }\n');
  const manifestPath = 'manifest/release.xml', reviewPath = 'manifest/review.json';
  const xml = '<Package><types><members>Example</members><name>ApexClass</name></types><version>67.0</version></Package>\n';
  write(manifestPath, xml);
  const final = readReviewedInventory(join(cwd, root));
  write(reviewPath, JSON.stringify({
    schemaVersion: 1, releaseMode: 'reviewed-manifest-incremental-v1', baselineMode: 'read-only-owned-tree-inventory',
    baselineCommit, baselineSourceTreeHash: baseline.sourceTreeHash, baselineInventoryHash: baseline.inventoryHash,
    sourceTreeHash: final.sourceTreeHash, manifestSha256: digest(xml),
    components: [{ id: 'ApexClass:Example', files, dependsOn: [] }],
    dependencyReview: { complete: true, reviewer: 'fixture', evidence: 'exact package' },
    testPlan: { level: 'RunSpecifiedTests', tests: ['ExampleTest'], minimumTests: 1 },
  }));
  const candidateSha = commit('reviewed data and metadata only');
  const reviewed = loadReviewedSalesforcePlan({ cwd, manifestPath, reviewPath });
  const manifest = sample({ candidateSha, controllerSha: baselineCommit, manifestPath, reviewPath,
    ownedSourceSha256: reviewed.binding.sourceTreeHash, reviewedFingerprint: reviewed.fingerprint,
    priorMirror: { pullRequest: 9, commit: sha('b'), ownedSourceSha256: baseline.sourceTreeHash } });
  const args = { cwd, candidateSha, manifest, verifierDirectory: cwd };
  assert.equal(verifySalesforceReviewSource(args).salesforceFingerprint, reviewed.fingerprint);
  assert.throws(() => verifySalesforceReviewSource({ ...args, manifest: { ...manifest, reviewedFingerprint: hash('d') } }),
    /SALESFORCE_METADATA_RELEASE_SOURCE_CHANGED/);
  write('.github/workflows/fcos-rapid-release.yml', 'name: Protected release\n');
  const alignedSource = commit('refresh protected workflow only');
  assert.throws(() => verifySalesforceReviewSource(args), /SALESFORCE_REVIEW_SOURCE_DEPLOYMENT_DISABLED_REQUIRED/);
  const aligned = verifySalesforceReviewSource({ ...args, candidateSha: alignedSource,
    manifest: { ...manifest, candidateSha: alignedSource } });
  assert.equal(aligned.salesforceFingerprint, reviewed.fingerprint);
});


test('Invoice Overview recovery carries the exact historical package onto the current live app', () => {
  const manifest = {
    kind: 'fcos-salesforce-metadata-release/v1', releaseId: overview.recoveryReleaseId,
    candidateSha: overview.candidateSha, controllerSha: controller, liveAppSha: overview.liveAppSha,
    priorMirror: { pullRequest: 9, commit: '6190cf2aa4ee98bfe0145354a4ca89057c730270',
      ownedSourceSha256: '47f2fedda4fabae48837d1c249cd3f7399589a83bcf7ccea017ccdf858009a60' },
    manifestPath: 'manifest/invoicing-overview-recovery.xml', reviewPath: 'manifest/invoicing-overview-recovery-review.json',
    reviewedFingerprint: 'cbebf0111f5035afeb49e60246843ede29c33ce42e0ff1b445512912eff076af',
    ownedSourceSha256: '70efbc238b101c1a219f71bceb84d19ca906003de995934ea611917a4e4f074f',
    convertedPackageSha256: 'ea46285b233e3f9f0cc14276cc381ce2667b1c4bb178be71cc3608c919f29d0f',
    adoptedSandbox: { releaseId: overview.releaseId, controllerSha: overview.controllerSha, manifestHash: overview.manifestHash,
      sandboxReceiptId: overview.sandboxReceiptId },
  };
  const scope = verifySalesforceMetadataReleasePlan(input(manifest));
  assert.deepEqual(scope.adoptedSandbox, { ...manifest.adoptedSandbox, sandboxRunId: overview.sandboxRunId,
    originalProductionCheckSince: overview.originalProductionCheckSince });
  assert.equal(scope.liveAppSha, overview.liveAppSha);
  for (const change of [
    { liveAppSha: overview.originalLiveAppSha },
    { liveAppSha: sha('9') },
    { convertedPackageSha256: hash('8') },
    { ownedSourceSha256: hash('8') },
    { candidateSha: sha('9') },
    { priorMirror: { ...manifest.priorMirror, commit: sha('9') } },
    { adoptedSandbox: { ...manifest.adoptedSandbox, sandboxReceiptId: overview.sandboxReceiptId + 1 } },
  ]) assert.throws(() => verifySalesforceMetadataReleasePlan(input({ ...manifest, ...change })), /RECOVERY_SOURCE_CHANGED/);
});

test('ELEKTRA adoption retains the original manifest and binds the replacement live app', () => {
  const manifest = sample({
    releaseId: elektra.recoveryReleaseId, candidateSha: elektra.candidateSha, liveAppSha: elektra.liveAppSha,
    priorMirror: { pullRequest: 9, commit: '2c710c308fe0545d70c9768ad8e92afb333826d5',
      ownedSourceSha256: 'b723168aec07af59db92aa04b161d0156d05d50f11479e8cc9aed014b3a37982' },
    manifestPath: 'manifest/elektra-bdn.xml', reviewPath: 'manifest/elektra-bdn-review.json',
    reviewedFingerprint: '2b3e02f18a095f0a3909887e5705f4341f08da3bf05bedecd341f39db52eaada',
    ownedSourceSha256: 'f6109409f71300211fb69fafbcbf2fb943d4f6407ecf48c1ded0e9cd8e727a50',
    convertedPackageSha256: '2913a8603f4e13afc16b1cd6785a3a1c02b3403ccc5263a63f859c819ddef42c',
    adoptedSandbox: { releaseId: elektra.releaseId, controllerSha: elektra.controllerSha,
      manifestHash: elektra.manifestHash, sandboxReceiptId: elektra.sandboxReceiptId },
  });
  assert.deepEqual(verifySalesforceMetadataReleasePlan(input(manifest)).adoptedSandbox, elektra);
  for (const change of [
    { liveAppSha: elektra.originalLiveAppSha },
    { liveAppSha: '65878ea1e33af6fec0c59a0bcf748ccc51c6fbc3' },
    { releaseId: 'elektra-other-release' },
    { convertedPackageSha256: hash('8') },
    { candidateSha: sha('9') },
    { adoptedSandbox: { ...manifest.adoptedSandbox, sandboxReceiptId: 8656028662 } },
  ]) assert.throws(() => verifySalesforceMetadataReleasePlan(input({ ...manifest, ...change })), /RECOVERY_SOURCE_CHANGED/);
});

test('adoption refuses to proceed if the original Production run exists or history is incomplete', () => {
  const title = 'original production run';
  const other = { id: 123, display_title: 'another release' };
  assert.doesNotThrow(() => assertOriginalSalesforceProductionAbsent({ total_count: 1, workflow_runs: [other] }, title));
  for (const history of [
    { total_count: 1, workflow_runs: [{ id: 124, display_title: title, status: 'completed', conclusion: 'failure' }] },
    { total_count: 2, workflow_runs: [other] },
    { total_count: 2, workflow_runs: [other, other] },
    { total_count: 1, workflow_runs: [{ id: 124 }] },
  ]) assert.throws(() => assertOriginalSalesforceProductionAbsent(history, title), /ORIGINAL_PRODUCTION_RUN_PRESENT_OR_UNVERIFIED/);
});
