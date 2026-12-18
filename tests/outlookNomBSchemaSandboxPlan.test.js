import test from 'node:test';
import assert from 'node:assert/strict';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { NOM_B_BRIDGE_CANDIDATE, NOM_B_BRIDGE_COMPONENTS, verifyNomBSchemaSandboxPlan } from '../scripts/lib/rapid-release/outlook-nom-b-schema-sandbox-plan.mjs';

const hash = character => character.repeat(64);
function fixture() {
  const expected = { candidateSha: NOM_B_BRIDGE_CANDIDATE, controllerSha: 'a'.repeat(40),
    reviewedFingerprint: hash('1'), sourceTreeHash: hash('2'), convertedPackageSha256: hash('3'), bootstrapSha256: hash('4') };
  const environment = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce').environments.find(item => item.key === 'devee');
  return { expected, admission: { ...expected, phase: 'sandbox', assignments: false, production: false },
    actualPackageSha256: expected.convertedPackageSha256,
    target: { key: environment.key, orgId: environment.orgId, isSandbox: true },
    reviewed: { fingerprint: expected.reviewedFingerprint, manifest: [...NOM_B_BRIDGE_COMPONENTS],
      binding: { sourceTreeHash: expected.sourceTreeHash, bootstrapSha256: expected.bootstrapSha256, permissionSets: [], testPlan: { level: 'RunLocalTests' } },
      finalInventory: { sourceTreeHash: expected.sourceTreeHash },
      review: { bootstrap: { components: NOM_B_BRIDGE_COMPONENTS.filter(item => item.startsWith('CustomObject:')), permissionSets: [] } } } };
}
test('admits exact sandbox scope for each pinned sandbox', () => {
  const input = fixture();
  assert.equal(verifyNomBSchemaSandboxPlan(input).target.key, 'devee');
  const qat = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce').environments.find(item => item.key === 'qat');
  input.target = { key: qat.key, orgId: qat.orgId, isSandbox: true };
  assert.equal(verifyNomBSchemaSandboxPlan(input).target.key, 'qat');
});
test('rejects changed members, bootstrap, scope and environments', () => {
  for (const mutate of [
    x => x.reviewed.manifest.push('CustomObject:Other__c'),
    x => { x.reviewed.manifest[0] = x.reviewed.manifest[1]; },
    x => x.reviewed.review.bootstrap.components.push('PermissionSet:FCOS_Nomination_Filing'),
    x => x.reviewed.binding.permissionSets.push('FCOS_Nomination_Filing'),
    x => x.reviewed.review.bootstrap.permissionSets.push('FCOS_Nomination_Filing'),
    x => { x.admission.assignments = true; }, x => { x.admission.production = true; },
    x => { x.admission.phase = 'production'; }, x => { x.target.key = 'production'; },
    x => { x.target.orgId = 'wrong'; }, x => { x.target.isSandbox = false; },
    x => { x.reviewed.binding.testPlan.level = 'NoTestRun'; },
    x => { x.reviewed.paymentLayoutPlacement = {}; },
  ]) { const input = fixture(); mutate(input); assert.throws(() => verifyNomBSchemaSandboxPlan(input)); }
});
test('rejects any source, package, candidate or controller evidence mismatch', () => {
  for (const mutate of [
    x => { x.admission.candidateSha = 'b'.repeat(40); }, x => { x.admission.controllerSha = 'b'.repeat(40); },
    x => { x.reviewed.fingerprint = hash('a'); }, x => { x.reviewed.binding.sourceTreeHash = hash('a'); },
    x => { x.reviewed.finalInventory.sourceTreeHash = hash('a'); }, x => { x.actualPackageSha256 = hash('a'); },
    x => { x.reviewed.binding.bootstrapSha256 = hash('a'); }, x => { x.expected.sourceTreeHash = 'bad'; },
  ]) { const input = fixture(); mutate(input); assert.throws(() => verifyNomBSchemaSandboxPlan(input)); }
});
