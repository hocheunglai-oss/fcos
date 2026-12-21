import test from 'node:test';
import assert from 'node:assert/strict';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { NOM_B_BRIDGE_CANDIDATE, NOM_B_BRIDGE_SOURCE_TREE, NOM_B_BRIDGE_COMPONENTS, NOM_B_BRIDGE_SCHEMA_COMPONENTS, NOM_B_REPAIRED_SCHEMA, verifyNomBSchemaSandboxPlan } from '../scripts/lib/rapid-release/outlook-nom-b-schema-sandbox-plan.mjs';

const hash = character => character.repeat(64);
function fixture() {
  const expected = { candidateSha: NOM_B_BRIDGE_CANDIDATE, controllerSha: 'a'.repeat(40),
    reviewedFingerprint: hash('1'), sourceTreeHash: NOM_B_BRIDGE_SOURCE_TREE, bridgeSourceSha: NOM_B_BRIDGE_CANDIDATE, convertedPackageSha256: hash('3'), bootstrapSha256: hash('4') };
  const environment = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce').environments.find(item => item.key === 'devee');
  return { expected, admission: { ...expected, phase: 'sandbox', assignments: false, production: false },
    actualPackageSha256: expected.convertedPackageSha256,
    target: { key: environment.key, orgId: environment.orgId, isSandbox: true },
    reviewed: { fingerprint: expected.reviewedFingerprint, manifest: [...NOM_B_BRIDGE_COMPONENTS],
      binding: { sourceTreeHash: expected.sourceTreeHash, bootstrapSha256: expected.bootstrapSha256, permissionSets: [], testPlan: { level: 'RunLocalTests' } },
      finalInventory: { sourceTreeHash: expected.sourceTreeHash },
      review: { bootstrap: { components: [...NOM_B_BRIDGE_SCHEMA_COMPONENTS], permissionSets: [] } } } };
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

test('the repaired candidate admits only the pinned 27 members and unchanged bootstrap', () => {
  const input = fixture();
  const reviewed = NOM_B_REPAIRED_SCHEMA;
  Object.assign(input.expected, reviewed, { bridgeSourceSha: reviewed.candidateSha });
  Object.assign(input.admission, input.expected);
  input.actualPackageSha256 = reviewed.convertedPackageSha256;
  input.reviewed.fingerprint = reviewed.reviewedFingerprint;
  input.reviewed.binding.sourceTreeHash = reviewed.sourceTreeHash;
  input.reviewed.binding.bootstrapSha256 = reviewed.bootstrapSha256;
  input.reviewed.finalInventory.sourceTreeHash = reviewed.sourceTreeHash;
  input.reviewed.manifest.push(...reviewed.testComponents);
  assert.equal(verifyNomBSchemaSandboxPlan(input).candidateSha, reviewed.candidateSha);
  for (const alter of [
    value => value.reviewed.manifest.pop(),
    value => value.reviewed.manifest.push('ApexClass:MovementCompanyQueueable'),
    value => { value.expected.convertedBootstrapSha256 = hash('0'); },
    value => { value.admission.production = true; },
  ]) {
    const changed = structuredClone(input);
    alter(changed);
    assert.throws(() => verifyNomBSchemaSandboxPlan(changed), /NOM_B_SCHEMA_SANDBOX_ADMISSION_REJECTED/);
  }
});

test('protected plan admits reviewed source only and cannot enter the Production phase', async () => {
  const { assertNomBSchemaSandboxPhase, verifySalesforceMetadataReleasePlan } = await import(
    '../scripts/lib/rapid-release/salesforce-metadata-release-plan.mjs');
  const { digest } = await import('../scripts/lib/rapid-release/contract.mjs');
  const manifest = {
    kind: 'fcos-salesforce-metadata-release/v1',
    releaseId: 'outlook-nom-b-sandbox-test',
    candidateSha: 'b'.repeat(40),
    controllerSha: 'c'.repeat(40),
    liveAppSha: 'd'.repeat(40),
    priorMirror: { pullRequest: 9, commit: 'e'.repeat(40), ownedSourceSha256: hash('0') },
    manifestPath: 'manifest/outlook-nom-b-pilot-bridge.xml',
    reviewPath: 'manifest/outlook-nom-b-pilot-review.json',
    reviewedFingerprint: hash('1'),
    ownedSourceSha256: NOM_B_BRIDGE_SOURCE_TREE,
    convertedPackageSha256: hash('3'),
    nomBSchemaSandbox: {
      bridgeSourceSha: NOM_B_BRIDGE_CANDIDATE,
      bootstrapManifestSha256: hash('4'),
      convertedBootstrapSha256: hash('5'),
    },
  };
  const verify = input => verifySalesforceMetadataReleasePlan({ manifest: input, manifestHash: digest(input),
    activeController: manifest.controllerSha, candidateSha: manifest.candidateSha });
  const sandbox = verify(manifest);
  assert.doesNotThrow(() => assertNomBSchemaSandboxPhase(sandbox, 'sandbox', null));
  assert.throws(() => assertNomBSchemaSandboxPhase(sandbox, 'production', 123), /SALESFORCE_NOM_B_SCHEMA_SANDBOX_PHASE_REQUIRED/);
  assert.throws(() => assertNomBSchemaSandboxPhase(sandbox, 'sandbox', 123), /SALESFORCE_NOM_B_SCHEMA_SANDBOX_PHASE_REQUIRED/);
  assert.throws(() => verify({ ...manifest, sandboxPreflightOnly: true }), /SALESFORCE_NOM_B_SCHEMA_PLAN_REFUSED/);
  assert.throws(() => verify({ ...manifest, nomBSchemaSandbox: { ...manifest.nomBSchemaSandbox, bridgeSourceSha: 'f'.repeat(40) } }),
    /SALESFORCE_NOM_B_SCHEMA_PLAN_REFUSED/);
});

test('explicit QAT continuation is pinned to the saved evidence and remains sandbox-only', async () => {
  const { NOM_B_QAT_CONTINUATION: pin } = await import('../scripts/lib/rapid-release/outlook-nom-b-schema-sandbox-plan.mjs');
  const { assertNomBSchemaSandboxPhase, verifySalesforceMetadataReleasePlan } = await import('../scripts/lib/rapid-release/salesforce-metadata-release-plan.mjs');
  const { digest } = await import('../scripts/lib/rapid-release/contract.mjs');
  const manifest = { kind: 'fcos-salesforce-metadata-release/v1', releaseId: 'nom-b-qat-invoice-fixture-continuation-dec21',
    candidateSha: pin.candidateSha, controllerSha: 'c'.repeat(40), liveAppSha: pin.liveAppSha,
    priorMirror: { pullRequest: 9, commit: '21466e6ce8ee823026f93fc0f8d26c1caf8647a7', ownedSourceSha256: NOM_B_REPAIRED_SCHEMA.sourceTreeHash },
    manifestPath: NOM_B_REPAIRED_SCHEMA.manifestPath, reviewPath: NOM_B_REPAIRED_SCHEMA.reviewPath,
    reviewedFingerprint: pin.reviewedFingerprint, ownedSourceSha256: pin.sourceTreeHash, convertedPackageSha256: pin.convertedPackageSha256,
    nomBSchemaSandbox: { bridgeSourceSha: NOM_B_REPAIRED_SCHEMA.candidateSha, bootstrapManifestSha256: NOM_B_REPAIRED_SCHEMA.bootstrapSha256,
      convertedBootstrapSha256: NOM_B_REPAIRED_SCHEMA.convertedBootstrapSha256 },
    nomBQatContinuation: { originalRun: pin.originalRun, originalClosure: pin.originalClosure, qatDiagnostic: pin.qatDiagnostic } };
  const verify = value => verifySalesforceMetadataReleasePlan({ manifest: value, manifestHash: digest(value), activeController: manifest.controllerSha, candidateSha: manifest.candidateSha });
  const binding = verify(manifest);
  assert.doesNotThrow(() => assertNomBSchemaSandboxPhase(binding, 'sandbox', null));
  assert.throws(() => assertNomBSchemaSandboxPhase(binding, 'production', null));
  for (const change of [
    m => { delete m.nomBQatContinuation; }, m => { m.nomBQatContinuation.originalClosure++; },
    m => { m.nomBQatContinuation.qatDiagnostic = 'other'; }, m => { m.nomBQatContinuation.extra = true; },
    m => { m.candidateSha = NOM_B_REPAIRED_SCHEMA.candidateSha; }, m => { m.priorMirror.commit = 'f'.repeat(40); },
    m => { m.reviewedFingerprint = hash('f'); }, m => { m.convertedPackageSha256 = hash('f'); },
    m => { m.ownedSourceSha256 = hash('f'); }, m => { m.liveAppSha = 'f'.repeat(40); },
    m => { m.liveAppSha = '927fc90ac98de7df25735d221336a4a113715c61'; },
    m => { m.sandboxPreflightOnly = true; }, m => { delete m.nomBSchemaSandbox; },
  ]) { const changed = structuredClone(manifest); change(changed); assert.throws(() => verify(changed)); }
  const input = fixture();
  Object.assign(input.expected, NOM_B_REPAIRED_SCHEMA, pin, { bridgeSourceSha: NOM_B_REPAIRED_SCHEMA.candidateSha });
  Object.assign(input.admission, input.expected, { nomBQatContinuation: true });
  input.actualPackageSha256 = pin.convertedPackageSha256;
  input.reviewed.fingerprint = pin.reviewedFingerprint;
  input.reviewed.binding.sourceTreeHash = pin.sourceTreeHash;
  input.reviewed.binding.bootstrapSha256 = NOM_B_REPAIRED_SCHEMA.bootstrapSha256;
  input.reviewed.finalInventory.sourceTreeHash = pin.sourceTreeHash;
  input.reviewed.manifest.push(...NOM_B_REPAIRED_SCHEMA.testComponents, 'ApexClass:InvoiceControllerTest');
  assert.equal(verifyNomBSchemaSandboxPlan(input).candidateSha, pin.candidateSha);
  for (const change of [x => { delete x.admission.nomBQatContinuation; }, x => x.reviewed.manifest.pop(),
    x => { x.admission.production = true; }, x => { x.expected.convertedBootstrapSha256 = hash('f'); }]) {
    const changed = structuredClone(input); change(changed); assert.throws(() => verifyNomBSchemaSandboxPlan(changed));
  }
});
