import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { assertSalesforceSandboxAvailable, salesforceSandboxEvidenceProof, verifyRoutineSalesforceMetadataScope, verifySalesforceMetadataReleasePlan } from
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
});
