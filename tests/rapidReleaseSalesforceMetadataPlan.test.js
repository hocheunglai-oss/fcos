import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { verifyRoutineSalesforceMetadataScope, verifySalesforceMetadataReleasePlan } from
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
