import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { nomBProductionEvidence as sandbox } from '../scripts/lib/rapid-release/outlook-nom-b-production-evidence.mjs';
import { nomBOutlookProof as outlook } from '../scripts/lib/rapid-release/outlook-nom-b-production-pilot-proof.mjs';
import { NOM_B_QAT_CONTINUATION, NOM_B_REPAIRED_SCHEMA } from '../scripts/lib/rapid-release/outlook-nom-b-schema-sandbox-plan.mjs';
import { assertNomBSchemaSandboxPhase, salesforceMetadataManifestKind, verifySalesforceMetadataReleasePlan } from
  '../scripts/lib/rapid-release/salesforce-metadata-release-plan.mjs';

const activeController = 'a'.repeat(40);
const original = {
  kind: salesforceMetadataManifestKind, releaseId: sandbox.sourceSandboxReleaseId, candidateSha: sandbox.candidateSha,
  controllerSha: sandbox.controllerSha, liveAppSha: sandbox.liveAppSha,
  priorMirror: { pullRequest: 9, commit: '21466e6ce8ee823026f93fc0f8d26c1caf8647a7', ownedSourceSha256: NOM_B_REPAIRED_SCHEMA.sourceTreeHash },
  manifestPath: NOM_B_REPAIRED_SCHEMA.manifestPath, reviewPath: NOM_B_REPAIRED_SCHEMA.reviewPath,
  reviewedFingerprint: NOM_B_QAT_CONTINUATION.reviewedFingerprint, ownedSourceSha256: NOM_B_QAT_CONTINUATION.sourceTreeHash,
  convertedPackageSha256: NOM_B_QAT_CONTINUATION.convertedPackageSha256,
  nomBSchemaSandbox: { bridgeSourceSha: NOM_B_REPAIRED_SCHEMA.candidateSha,
    bootstrapManifestSha256: NOM_B_REPAIRED_SCHEMA.bootstrapSha256, convertedBootstrapSha256: NOM_B_REPAIRED_SCHEMA.convertedBootstrapSha256 },
  nomBQatContinuation: Object.fromEntries(['originalRun', 'originalClosure', 'qatDiagnostic'].map(key => [key, NOM_B_QAT_CONTINUATION[key]])),
};
const production = { ...original, controllerSha: activeController, releaseId: sandbox.releaseId,
  nomBProduction: { sandboxReceiptId: sandbox.sandboxReceiptId, outlookReceiptId: outlook.receiptId, outlookPayloadHash: outlook.payloadHash } };
const verify = manifest => verifySalesforceMetadataReleasePlan({ manifest, manifestHash: digest(manifest),
  activeController: manifest.controllerSha, candidateSha: manifest.candidateSha });

test('the original NOM B workflow stays sandbox-only and the successor requires its exact Production receipt', () => {
  assert.equal(digest(original), sandbox.sandboxManifestHash);
  const sandboxScope = verify(original);
  assert.doesNotThrow(() => assertNomBSchemaSandboxPhase(sandboxScope, 'sandbox', null));
  assert.throws(() => assertNomBSchemaSandboxPhase(sandboxScope, 'production', sandbox.sandboxReceiptId), /SCHEMA_SANDBOX_PHASE_REQUIRED/);
  const scope = verify(production);
  assert.doesNotThrow(() => assertNomBSchemaSandboxPhase(scope, 'production', sandbox.sandboxReceiptId));
  assert.throws(() => assertNomBSchemaSandboxPhase(scope, 'sandbox', null), /PRODUCTION_PHASE_REQUIRED/);
  assert.throws(() => assertNomBSchemaSandboxPhase(scope, 'production', sandbox.sandboxReceiptId + 1), /PRODUCTION_PHASE_REQUIRED/);
});

test('a new manifest digest cannot admit a changed source, baseline, package, or mailbox proof', () => {
  for (const manifest of [
    { ...production, candidateSha: 'b'.repeat(40) },
    { ...production, liveAppSha: 'b'.repeat(40) },
    { ...production, releaseId: 'other-release' },
    { ...production, controllerSha: original.controllerSha },
    { ...production, convertedPackageSha256: 'c'.repeat(64) },
    { ...production, nomBProduction: { ...production.nomBProduction, outlookReceiptId: outlook.receiptId + 1 } },
  ]) assert.throws(() => verify(manifest), /PRODUCTION_PLAN_REFUSED/);
});
