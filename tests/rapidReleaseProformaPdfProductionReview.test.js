import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { proformaPdfProductionReview, productionPreimage, readApprovedPdfSource } from '../scripts/lib/rapid-release/proforma-pdf-production-review.mjs';
import { candidateSha } from '../scripts/lib/rapid-release/proforma-pdf-promotion-source.mjs';
import { liveSha } from '../scripts/lib/rapid-release/proforma-date-devee-source.mjs';
import { inventoryPins, readProformaPdfNativeInventory, readProformaPdfProductionInventory } from '../scripts/lib/rapid-release/proforma-pdf-inventory.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';

test('the Production decision is bound to the QAT receipt and excludes the mirror-only native drift', () => {
  const adoption = { candidate: candidateSha, baseline: liveSha, receiptId: 17, runId: 18,
    receiptHash: '1'.repeat(64), packageSha256: '2'.repeat(64), installedDigest: '3'.repeat(64),
    mirror: { pullRequest: 9, commit: '4'.repeat(40) }, finalHash: '5'.repeat(64),
    validationJob: '0AfHF000007ODPu0AO', deploymentJob: '0AfHF000007OCoq0AG' };
  const revision = 'a'.repeat(40);
  const proof = proformaPdfProductionReview(adoption, revision);
  assert.equal(proof.environment.orgId, fcosSalesforceEnvironment('production').orgId);
  assert.equal(proof.components.length, 14);
  assert.ok(proof.components.every(value => !value.includes('StemTrigger')));
  assert.equal(proof.beforeDigest, productionPreimage);
  assert.equal(productionPreimage, digest(inventoryPins.qatPreimage));
  assert.notEqual(digest(proof), digest(proformaPdfProductionReview({ ...adoption, receiptId: 22 }, revision)));
  assert.throws(() => proformaPdfProductionReview({ ...adoption, mirror: { ...adoption.mirror, pullRequest: 10 } }, revision),
    /PROFORMA_PDF_PRODUCTION_REVIEW_INVALID/);
});

test('the read-only admission rejects an unowned QAT receipt before any mirror or Salesforce access', async () => {
  await assert.rejects(readApprovedPdfSource({ candidateSha: '1'.repeat(40), read: () => assert.fail() }, {
    runId: 1, receiptId: 2, expectedRevision: '0'.repeat(40),
  }), /PROFORMA_PDF_QAT_PROOF_REQUIRED/);
  await assert.rejects(readApprovedPdfSource({ candidateSha: liveSha, read: async () => ({}) }, {
    runId: 1, receiptId: 2, expectedRevision: '0'.repeat(40),
  }), /PROFORMA_PDF_QAT_CONTROLLER_INSTALLATION_CHANGED/);
});

test('sandbox and Production inventory readers enforce disjoint target identity', () => {
  assert.throws(() => readProformaPdfNativeInventory({ environment: fcosSalesforceEnvironment('production'), phase: 'before' }),
    /PROFORMA_PDF_NATIVE_INVENTORY_SCOPE_CHANGED/);
  assert.throws(() => readProformaPdfProductionInventory({ environment: fcosSalesforceEnvironment('qat'), phase: 'before' }),
    /PROFORMA_PDF_PRODUCTION_INVENTORY_SCOPE_CHANGED/);
});

test('the Production preflight has no Salesforce or coordinator credential and exact scope inputs', () => {
  const workflow = readFileSync(new URL('../.github/workflows/fcos-proforma-pdf-production.yml', import.meta.url), 'utf8');
  const [preflight, apply] = workflow.split('\n  production:\n');
  assert.match(preflight, /scope_digest:[\s\S]+qat_receipt|qat_receipt:[\s\S]+scope_digest/u);
  assert.match(preflight, /release-proforma-pdf-production\.mjs --preflight/u);
  assert.doesNotMatch(preflight, /secrets\./u);
  assert.match(apply, /environment: fcos-production-release/u);
  assert.match(apply, /FCOS_RAPID_SALESFORCE_PRODUCTION_PRIVATE_KEY/u);
  assert.doesNotMatch(apply, /FCOS_RAPID_SALESFORCE_(?:DEVEE|QAT)_|FCOS_RAPID_SUPABASE_ACCESS_TOKEN/u);
});
