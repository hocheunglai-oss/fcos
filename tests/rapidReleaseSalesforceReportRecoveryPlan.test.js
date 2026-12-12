import assert from 'node:assert/strict';
import { test } from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import {
  proformaEmailSandboxRecovery as original,
  verifySalesforceMetadataReleasePlan,
} from '../scripts/lib/rapid-release/salesforce-metadata-release-plan.mjs';

const activeController = 'a'.repeat(40);
const candidateSha = original.candidateSha;
const recovery = {
  kind: 'fcos-salesforce-metadata-release/v1',
  releaseId: original.recoveryReleaseId,
  candidateSha,
  controllerSha: activeController,
  liveAppSha: 'aa715cdab5fedd6d9db501d2b0f00b8ca9dca393',
  priorMirror: {
    pullRequest: 9,
    commit: '8643db289a3c3d301221371bf36481a448f34e09',
    ownedSourceSha256: '54c67a6e9e861385c372885009d96a586fbcc943bc351a7bd4e54d5f27fb8090',
  },
  manifestPath: 'manifest/reviewed-apex.xml',
  reviewPath: 'manifest/proforma-email-review.json',
  reviewedFingerprint: 'c031c3152011bb13a9396dbc4431546dda6bfddd1447bd072d9584526401081a',
  ownedSourceSha256: '03b56c043835362dba9472556de966a8886616915b178f765dcf0cc39b2cfb89',
  convertedPackageSha256: '3c1e9c1598de3f08140ee164cf84c6ac0073e832fc862067eae3d314b995e51b',
  adoptedSandbox: {
    failedProductionRunId: original.failedProductionRunId,
    sandboxReceiptId: original.sandboxReceiptId,
    manifestHash: original.manifestHash,
  },
};
const verify = manifest => verifySalesforceMetadataReleasePlan({
  manifest, manifestHash: digest(manifest), activeController, candidateSha,
});

test('adopts exactly the proforma sandbox and failed Production run under a new manifest', () => {
  const bound = verify(recovery);
  assert.deepEqual(bound.adoptedSandbox, original);
  assert.equal(bound.reviewedFingerprint, recovery.reviewedFingerprint);
  assert.notEqual(bound.manifestHash, original.manifestHash);
});

test('refuses changes to the archived release scope or its identifiers', () => {
  const refused = { code: 'SALESFORCE_METADATA_RELEASE_RECOVERY_SOURCE_CHANGED' };
  assert.throws(() => verify({ ...recovery, releaseId: 'different-recovery-release' }), refused);
  assert.throws(() => verify({ ...recovery, convertedPackageSha256: '1'.repeat(64) }), refused);
  assert.throws(() => verify({ ...recovery, liveAppSha: 'a'.repeat(40) }), refused);
  assert.throws(() => verify({ ...recovery, priorMirror: { ...recovery.priorMirror, pullRequest: 10 } }), refused);
  assert.throws(() => verify({ ...recovery, adoptedSandbox: { ...recovery.adoptedSandbox, sandboxReceiptId: 1 } }), refused);
  assert.throws(() => verify({ ...recovery, adoptedSandbox: { ...recovery.adoptedSandbox, failedProductionRunId: 1 } }), refused);
});
