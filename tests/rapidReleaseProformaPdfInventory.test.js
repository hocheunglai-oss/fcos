import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { assertProformaPdfNativeFiles, inventoryPins } from '../scripts/lib/rapid-release/proforma-pdf-inventory.mjs';
import { readProformaPdfDatePrerequisite } from '../scripts/lib/rapid-release/proforma-pdf-adoption.mjs';
import { liveSha } from '../scripts/lib/rapid-release/proforma-date-devee-source.mjs';

test('matches the whole verified DEVEE package and rejects changed or additional resources', () => {
  const observed = inventoryPins.deveePostimage;
  assert.equal(assertProformaPdfNativeFiles(observed, [], 'after'), digest(observed));
  const file = Object.keys(observed)[0];
  assert.throws(() => assertProformaPdfNativeFiles({ ...observed, [file]: '0'.repeat(64) }, [], 'after'),
    /PROFORMA_PDF_NATIVE_INVENTORY_CHANGED/);
  assert.throws(() => assertProformaPdfNativeFiles({ ...observed, 'layouts/Payment.layout': '0'.repeat(64) }, [], 'after'),
    /PROFORMA_PDF_NATIVE_INVENTORY_CHANGED/);
});

test('requires the exact QAT missing-page observation before promotion', () => {
  const files = inventoryPins.qatPreimage;
  const warning = {
    fileName: 'unpackaged/package.xml',
    problem: "Entity of type 'ApexPage' named 'FcosBuyerProforma' cannot be found",
  };
  assert.equal(assertProformaPdfNativeFiles(files, [warning], 'before'), digest(files));
  assert.throws(() => assertProformaPdfNativeFiles(files, [], 'before'),
    /PROFORMA_PDF_NATIVE_INVENTORY_CHANGED/);
  assert.throws(() => assertProformaPdfNativeFiles(files, [warning], 'production'),
    /PROFORMA_PDF_NATIVE_PHASE_CHANGED/);
});

test('does not adopt an absent or different date journal', async () => {
  await assert.rejects(readProformaPdfDatePrerequisite({ candidateSha: '0'.repeat(40), pages: () => assert.fail() }),
    /PROFORMA_PDF_DATE_JOURNAL_TARGET_CHANGED/);
  await assert.rejects(readProformaPdfDatePrerequisite({ candidateSha: liveSha, pages: async () => [] }),
    /PROFORMA_PDF_DATE_PREREQUISITE_CHANGED/);
});

test('runs on the protected release queue with sandbox credentials only', () => {
  const workflow = readFileSync(new URL('../.github/workflows/fcos-proforma-pdf-qat.yml', import.meta.url), 'utf8');
  assert.match(workflow, /group: fcos-production-release\n  cancel-in-progress: false/u);
  assert.match(workflow, /environment: fcos-production-release/u);
  assert.match(workflow, /FCOS_RAPID_SALESFORCE_(?:QAT|DEVEE)_PRIVATE_KEY/u);
  assert.match(workflow, /FCOS_RAPID_SALESFORCE_MIRROR_TOKEN/u);
  assert.doesNotMatch(workflow, /FCOS_RAPID_SALESFORCE_PRODUCTION_|FCOS_RAPID_SUPABASE_ACCESS_TOKEN/u);
});
