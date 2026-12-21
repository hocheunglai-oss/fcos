import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NOM_B_BRIDGE_CANDIDATE, NOM_B_BRIDGE_SOURCE_TREE, NOM_B_BRIDGE_COMPONENTS, NOM_B_BRIDGE_SCHEMA_COMPONENTS, NOM_B_REPAIRED_SCHEMA,
} from '../scripts/lib/rapid-release/outlook-nom-b-schema-sandbox-plan.mjs';
import { runNomBSchemaSandbox } from '../scripts/lib/rapid-release/outlook-nom-b-schema-sandbox.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { assertNomBBootstrapJournal, reconcileNomBBootstrap, verifyNomBRecoveryPredecessor } from '../scripts/lib/rapid-release/outlook-nom-b-schema-recovery.mjs';
import { executeNomBSchemaSandboxHosted } from '../scripts/lib/rapid-release/outlook-nom-b-schema-sandbox-hosted.mjs';
import { hasDeniedNomBRecoveryProfileWitness, reconstructNomBRecoveryProfile } from '../scripts/deploy-salesforce-reviewed-manifest.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import {
  assertNomBSchemaSandboxPhase, salesforceMetadataManifestKind, verifySalesforceMetadataReleasePlan,
} from '../scripts/lib/rapid-release/salesforce-metadata-release-plan.mjs';
import { salesforcePromotionHash } from '../scripts/lib/salesforce-promotion-journal.mjs';

const hash = value => value.repeat(64);
const blocked = { message: 'NOM_B_SCHEMA_SANDBOX_BOUNDARY_REFUSED' };

function fixture() {
  const expected = { candidateSha: NOM_B_BRIDGE_CANDIDATE, controllerSha: 'a'.repeat(40),
    reviewedFingerprint: hash('1'), sourceTreeHash: NOM_B_BRIDGE_SOURCE_TREE, bridgeSourceSha: NOM_B_BRIDGE_CANDIDATE, convertedPackageSha256: hash('3'),
    bootstrapSha256: hash('4'), convertedBootstrapSha256: hash('5') };
  const reviewed = {
    fingerprint: expected.reviewedFingerprint, manifest: [...NOM_B_BRIDGE_COMPONENTS],
    binding: { sourceTreeHash: expected.sourceTreeHash, bootstrapSha256: expected.bootstrapSha256,
      permissionSets: [], testPlan: { level: 'RunLocalTests' } },
    finalInventory: { sourceTreeHash: expected.sourceTreeHash },
    review: { bootstrap: { components: [...NOM_B_BRIDGE_SCHEMA_COMPONENTS], permissionSets: [] } },
  };
  const calls = [];
  function packageResult(stage, digest) {
    return {
      packageSha256: digest,
      async submit() { calls.push(['write', stage]); throw new Error('unexpected submission'); },
      async cleanup() { calls.push(['cleanup', stage]); },
    };
  }
  return {
    calls, expected, reviewed, admission: { ...expected, phase: 'sandbox', production: false, assignments: false },
    journal: { state: { fingerprint: reviewed.fingerprint, binding: reviewed.binding, stages: {} } },
    provider: {
      async prepareBootstrap(target) { calls.push(['bootstrap conversion', target.key]); return packageResult('bootstrap', expected.convertedBootstrapSha256); },
      async prepareValidation(target) { calls.push(['validation conversion', target.key]); return packageResult('validation', expected.convertedPackageSha256); },
      async verifyIdentity(target) { calls.push(['identity', target.key]); if (target.key === 'qat') throw new Error('stop after proving the sandbox identity list'); },
    },
    ownership: { async assert() { calls.push(['ownership']); } },
    externalJournal: { async checkpoint() { calls.push(['checkpoint']); }, async readCheckpoints() { return []; } },
    assertUnchanged() {},
  };
}

test('convert both exact packages then connect to DEVEE and QAT only', async () => {
  const scope = fixture();
  await assert.rejects(runNomBSchemaSandbox(scope), /stop after proving the sandbox identity list/);
  assert.deepEqual(scope.calls, [
    ['bootstrap conversion', 'devee'], ['cleanup', 'bootstrap'],
    ['validation conversion', 'devee'], ['cleanup', 'validation'],
    ['identity', 'devee'], ['identity', 'qat'],
  ]);
});

test('refuse a changed candidate package without submission', async () => {
  const scope = fixture();
  const original = scope.provider.prepareValidation;
  scope.provider.prepareValidation = async target => ({ ...await original(target), packageSha256: hash('f') });
  await assert.rejects(runNomBSchemaSandbox(scope), blocked);
  assert.deepEqual(scope.calls, [
    ['bootstrap conversion', 'devee'], ['cleanup', 'bootstrap'],
    ['validation conversion', 'devee'], ['cleanup', 'validation'],
  ]);
});

test('Production authority or checkpoints fail before native deployment', async () => {
  const local = fixture();
  local.journal.state.stages.production = { validation: { status: 'Succeeded' } };
  await assert.rejects(runNomBSchemaSandbox(local), blocked);
  assert.deepEqual(local.calls, []);

  const recorded = fixture();
  recorded.externalJournal.readCheckpoints = async () => [{ fingerprint: recorded.reviewed.fingerprint, stage: 'production', operation: 'validation' }];
  await assert.rejects(runNomBSchemaSandbox(recorded), blocked);
  assert.ok(recorded.calls.every(([operation]) => /conversion|cleanup/.test(operation)));

  const unknown = fixture();
  unknown.reconcile = { 'production.bootstrap': '0Af000000000000AAA' };
  await assert.rejects(runNomBSchemaSandbox(unknown), blocked);
  assert.deepEqual(unknown.calls, []);
});

const originalJob = {
  id: '0AfHF000007QZz00AG', packageSha256: '16d769a97195bd1304bb05dd8740d7a440285e03e1c26516df7ce7b630958250',
  submittedAt: '2026-12-18T19:30:21.133Z', validationId: null,
};
const originalScope = {
  manifestHash: 'bc48edb173bf56857f8b5a49b144956719b4827d95a84e42d7f2d95fa92111d2',
  candidateSha: '866b161c91c069199999a78260191b6e954635ba',
  controllerSha: 'a8b59a1dfa130f0ef0db2f87510b3eb766f1de7f', releaseId: 'nom-b-pilot-schema-sandboxes-20261218',
  reviewedFingerprint: hash('1'), ownedSourceSha256: NOM_B_BRIDGE_SOURCE_TREE,
  phase: 'sandbox', sandboxReceiptId: null, nomBSchemaSandbox: { convertedBootstrapSha256: originalJob.packageSha256 },
};

test('continuation admits only the original resolved DEVEE journal tip', () => {
  const chain = [8672742546, 8672757482, 8672766866, 8672780394, 8672781301, 8672783658].map(id => ({ id }));
  chain[0].payload = { event: 'release.prepared', data: { runId: 50371317778,
    dispatcherSha: '1c8002a28dfcae94edf4c0595dbfb0ea67af6245', fingerprint: originalScope.reviewedFingerprint } };
  chain[5].payload = { event: 'salesforce.checkpoint', recordHash: 'cf06f432691ac0b2b675afd0ca8204a4392d0e56e341a9017b46f871231696cc',
    data: { fingerprint: originalScope.reviewedFingerprint, stage: 'devee', operation: 'bootstrap', outcome: 'resolved', job: originalJob } };
  assert.equal(assertNomBBootstrapJournal(originalScope, chain).id, 8672783658);
  const refused = /SALESFORCE_NOM_B_ORIGINAL_BOOTSTRAP_CHANGED/;
  assert.throws(() => assertNomBBootstrapJournal(originalScope, [...chain, { id: 8672783659 }]), refused);
  assert.throws(() => assertNomBBootstrapJournal({ ...originalScope, phase: 'production' }, chain), refused);
  const altered = structuredClone(chain);
  altered[5].payload.data.job.id = '0AfHF000007QZz10AG';
  assert.throws(() => assertNomBBootstrapJournal(originalScope, altered), refused);
});

test('the repaired candidate cannot substitute its own journal or omit predecessor resolution', async () => {
  const read = () => assert.fail('Invalid ancestry must be rejected before reading workflow state');
  const refuse = /SALESFORCE_NOM_B_ORIGINAL_BOOTSTRAP_CHANGED/;
  await assert.rejects(verifyNomBRecoveryPredecessor({
    github: { candidateSha: originalScope.candidateSha, read }, scope: originalScope, chain: [],
  }), refuse);
  await assert.rejects(verifyNomBRecoveryPredecessor({
    github: { candidateSha: 'b'.repeat(40), read }, scope: originalScope, chain: [{ id: 8697365898 }],
  }), refuse);
});

test('the repaired sandbox executor requires the predecessor before opening provider credentials', async () => {
  const controllerSha = 'a'.repeat(40);
  const scope = { phase: 'sandbox', sandboxReceiptId: null, controllerSha,
    nomBSchemaSandbox: { bridgeSourceSha: NOM_B_REPAIRED_SCHEMA.candidateSha } };
  const assertLive = () => assert.fail('Refused recovery must stop before contacting providers');
  await assert.rejects(executeNomBSchemaSandboxHosted({
    scope, source: {}, ownership: { controllerSha }, journal: { read: async () => [] }, assertLive,
  }), /SALESFORCE_NOM_B_SCHEMA_ORIGINAL_RUN_REQUIRED/);
});

test('NOM B profile readback reconstructs only the pinned test denials with a separate witness', () => {
  const row = (name, enabled) => `    <classAccesses>\n        <apexClass>${name}</apexClass>\n        <enabled>${enabled}</enabled>\n    </classAccesses>\n`;
  const profile = (...rows) => Buffer.from('<Profile>\n' + rows.join('') + '</Profile>\n');
  const names = NOM_B_REPAIRED_SCHEMA.testComponents.map(id => id.split(':')[1]).sort();
  const denials = names.map(name => row(name, false));
  const raw = profile(row('Before', true), row('ZAfter', true));
  const restored = profile(row('Before', true), ...denials, row('ZAfter', true));
  const pin = { size: restored.length, sha256: salesforcePromotionHash(restored) };
  const fingerprint = NOM_B_REPAIRED_SCHEMA.reviewedFingerprint;
  assert.deepEqual(reconstructNomBRecoveryProfile(raw, pin, fingerprint), restored);
  assert.equal(reconstructNomBRecoveryProfile(raw, pin, hash('0')), null);
  assert.equal(reconstructNomBRecoveryProfile(profile(row('Before', false), row('ZAfter', true)), pin, fingerprint), null);
  assert.equal(reconstructNomBRecoveryProfile(profile(row('Before', true), row(names[0], true)), pin, fingerprint), null);
  assert.equal(hasDeniedNomBRecoveryProfileWitness(profile(...denials)), true);
  assert.equal(hasDeniedNomBRecoveryProfileWitness(profile(...denials.slice(1), row(names[0], true))), false);
  assert.equal(hasDeniedNomBRecoveryProfileWitness(profile(...denials, denials[0])), false);
});

test('QAT successor witnesses all ten omitted class denials without admitting an enabled class', async () => {
  const { NOM_B_QAT_CONTINUATION } = await import('../scripts/lib/rapid-release/outlook-nom-b-schema-sandbox-plan.mjs');
  const fingerprint = NOM_B_QAT_CONTINUATION.reviewedFingerprint;
  const profile = rows => Buffer.from('<Profile>\n' + rows.map(([name, enabled]) =>
    `    <classAccesses>\n        <apexClass>${name}</apexClass>\n        <enabled>${enabled}</enabled>\n    </classAccesses>\n`).join('') + '</Profile>\n');
  const classes = [...NOM_B_REPAIRED_SCHEMA.testComponents.map(id => id.split(':')[1]), 'InvoiceControllerTest'].sort();
  const denials = classes.map(name => [name, false]);
  const raw = profile([['Before', true], ['ZAfter', true]]);
  const expected = profile([['Before', true], ...denials, ['ZAfter', true]]);
  const pin = { size: expected.length, sha256: salesforcePromotionHash(expected) };
  assert.deepEqual(reconstructNomBRecoveryProfile(raw, pin, fingerprint), expected);
  assert.equal(reconstructNomBRecoveryProfile(raw, pin, NOM_B_REPAIRED_SCHEMA.reviewedFingerprint), null);
  assert.equal(hasDeniedNomBRecoveryProfileWitness(profile(denials), fingerprint), true);
  assert.equal(hasDeniedNomBRecoveryProfileWitness(profile(denials.filter(([name]) => name !== 'InvoiceControllerTest')), fingerprint), false);
  assert.equal(hasDeniedNomBRecoveryProfileWitness(profile(denials.map(([name]) => [name, name === 'InvoiceControllerTest'])), fingerprint), false);
  assert.equal(hasDeniedNomBRecoveryProfileWitness(profile([...denials, ['InvoiceControllerTest', false]]), fingerprint), false);
});

test('continuation reconciles exact all-or-none schema job through read-only provider methods', async () => {
  const { reviewed: plan } = fixture();
  plan.binding.manifestSha256 = hash('7');
  const environment = fcosSalesforceEnvironment('devee');
  const components = NOM_B_BRIDGE_SCHEMA_COMPONENTS.map(member => {
    const [componentType, fullName] = member.split(':');
    return { componentType, fullName, success: true };
  });
  const report = { id: originalJob.id, createdDate: '2026-12-18T19:30:22.000Z', completedDate: '2026-12-18T19:30:25.000Z',
    status: 'Succeeded', success: true, done: true, checkOnly: false, rollbackOnError: true,
    numberComponentsDeployed: components.length, numberComponentsTotal: components.length, numberTestsTotal: 0,
    numberTestsCompleted: 0, details: { componentSuccesses: components } };
  const called = [];
  const request = { scope: originalScope, environment, jobId: originalJob.id,
    context: { plan, operation: 'bootstrap', packageSha256: originalJob.packageSha256,
      submittedAt: originalJob.submittedAt, validationJobId: null },
    provider: {
      verifyIdentity(org) { called.push(org.key); },
      report(org, id) { called.push(id); return report; },
    },
  };
  const proof = await reconcileNomBBootstrap(request);
  assert.equal(proof.jobId, originalJob.id);
  assert.equal(proof.orgId, environment.orgId);
  assert.deepEqual(called, ['devee', originalJob.id]);
  await assert.rejects(reconcileNomBBootstrap({ ...request, environment: fcosSalesforceEnvironment('qat') }), /BOOTSTRAP_CHANGED/);
  await assert.rejects(reconcileNomBBootstrap({ ...request, context: { ...request.context, packageSha256: hash('f') } }), /BOOTSTRAP_CHANGED/);
  assert.deepEqual(called, ['devee', originalJob.id]);
  report.details.componentSuccesses = [...components, { componentType: 'CustomObject', fullName: 'Unreviewed__c', success: true }];
  await assert.rejects(reconcileNomBBootstrap(request), /BOOTSTRAP_CHANGED/);
});

test('the sandbox engine adopts a durable DEVEE bootstrap before considering a provider submission', async () => {
  const scope = fixture();
  scope.journal.update = (stage, operation, record) => ((scope.journal.state.stages[stage] ??= {})[operation] = record);
  scope.externalJournal.readCheckpoints = async () => [{ fingerprint: scope.reviewed.fingerprint,
    stage: 'devee', operation: 'bootstrap', outcome: 'resolved', job: { ...originalJob, packageSha256: scope.expected.convertedBootstrapSha256 } }];
  scope.provider.reconcile = async (environment, jobId, { operation }) => ({
    fingerprint: scope.reviewed.fingerprint, orgId: environment.orgId, operation, jobId,
    sourceTreeHash: scope.reviewed.binding.sourceTreeHash, manifestSha256: scope.reviewed.binding.manifestSha256,
    evidenceSha256: hash('8'), verifiedAt: new Date().toISOString(),
  });
  scope.provider.report = async (environment, jobId) => ({
    id: jobId, status: 'Succeeded', success: true, done: true, checkOnly: false, rollbackOnError: true,
    numberComponentsDeployed: NOM_B_BRIDGE_SCHEMA_COMPONENTS.length, numberComponentsTotal: NOM_B_BRIDGE_SCHEMA_COMPONENTS.length,
    numberTestsTotal: 0, numberTestsCompleted: 0, details: { componentSuccesses: NOM_B_BRIDGE_SCHEMA_COMPONENTS.map(member => {
      const [componentType, fullName] = member.split(':');
      return { componentType, fullName, success: true };
    }) },
  });
  await assert.rejects(runNomBSchemaSandbox(scope), /stop after proving the sandbox identity list/);
  assert.equal(scope.journal.state.stages.devee.bootstrap.jobId, originalJob.id);
  assert.equal(scope.journal.state.stages.devee.bootstrap.status, 'Succeeded');
  assert.ok(!scope.calls.some(([operation]) => ['write', 'ownership'].includes(operation)));
});


test('the exact review-ref successor keeps the original sandbox package and cannot authorize Production', () => {
  const pinned = NOM_B_REPAIRED_SCHEMA;
  const manifest = {
    kind: salesforceMetadataManifestKind, releaseId: 'nom-b-pilot-schema-fixture-recovery-dec20',
    candidateSha: pinned.reviewRefCandidateSha, controllerSha: 'a'.repeat(40), liveAppSha: 'b'.repeat(40),
    priorMirror: { pullRequest: 9, commit: '33784360eb00d57795fcf99c28c6daced8a30bf4', ownedSourceSha256: hash('1') },
    manifestPath: pinned.manifestPath, reviewPath: pinned.reviewPath, reviewedFingerprint: pinned.reviewedFingerprint,
    convertedPackageSha256: pinned.convertedPackageSha256, ownedSourceSha256: pinned.sourceTreeHash,
    nomBSchemaSandbox: { bridgeSourceSha: pinned.candidateSha, bootstrapManifestSha256: pinned.bootstrapSha256,
      convertedBootstrapSha256: pinned.convertedBootstrapSha256 },
  };
  const verify = value => verifySalesforceMetadataReleasePlan({ manifest: value, manifestHash: digest(value),
    activeController: manifest.controllerSha, candidateSha: value.candidateSha });
  const binding = verify(manifest);
  assert.equal(binding.candidateSha, pinned.reviewRefCandidateSha);
  assert.equal(binding.nomBSchemaSandbox.bridgeSourceSha, pinned.candidateSha);
  assert.doesNotThrow(() => assertNomBSchemaSandboxPhase(binding, 'sandbox', null));
  assert.throws(() => assertNomBSchemaSandboxPhase(binding, 'production', 1), /SANDBOX_PHASE_REQUIRED/);
  assert.throws(() => verify({ ...manifest, candidateSha: 'd'.repeat(40) }), /SCHEMA_PLAN_REFUSED/);
  assert.throws(() => verify({ ...manifest, convertedPackageSha256: hash('e') }), /SCHEMA_PLAN_REFUSED/);
});
