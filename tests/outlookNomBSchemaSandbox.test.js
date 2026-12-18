import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NOM_B_BRIDGE_CANDIDATE, NOM_B_BRIDGE_SOURCE_TREE, NOM_B_BRIDGE_COMPONENTS, NOM_B_BRIDGE_SCHEMA_COMPONENTS,
} from '../scripts/lib/rapid-release/outlook-nom-b-schema-sandbox-plan.mjs';
import { runNomBSchemaSandbox } from '../scripts/lib/rapid-release/outlook-nom-b-schema-sandbox.mjs';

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
