import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { verifyProformaPdfDeveeSource } from '../scripts/lib/rapid-release/proforma-pdf-devee-source.mjs';

const pin = JSON.parse(readFileSync(new URL('../config/proforma-pdf-devee-source.json', import.meta.url)));
const bytes = value => Buffer.from(value);
const input = git => ({ candidate: pin.candidate, git });

test('refuses a replacement candidate before reading Git', () => {
  assert.throws(() => verifyProformaPdfDeveeSource({ candidate: 'a'.repeat(40), git: assert.fail }),
    /PROFORMA_PDF_SOURCE_CANDIDATE_MISMATCH/);
});

test('refuses changed package XML before reading Git', () => {
  assert.throws(() => verifyProformaPdfDeveeSource({ ...input(assert.fail), manifestBytes: bytes('<Package/>') }),
    /PROFORMA_PDF_SOURCE_MANIFEST_MISMATCH/);
});

test('refuses a different baseline or Salesforce tree', () => {
  assert.throws(() => verifyProformaPdfDeveeSource(input(() => bytes(pin.candidate))),
    /PROFORMA_PDF_SOURCE_BASELINE_MISMATCH/);
  const git = ([name]) => bytes(name === 'rev-list' ? pin.candidate + ' ' + pin.predecessor : 'a'.repeat(40));
  assert.throws(() => verifyProformaPdfDeveeSource(input(git)), /PROFORMA_PDF_SOURCE_TREE_MISMATCH/);
});

test('refuses metadata changes outside the 13-component package', () => {
  const git = ([name]) => bytes({
    'rev-list': pin.candidate + ' ' + pin.predecessor,
    'rev-parse': pin.salesforceTree,
    diff: 'force-app/main/default/triggers/StemTrigger.trigger',
  }[name]);
  assert.throws(() => verifyProformaPdfDeveeSource(input(git)), /PROFORMA_PDF_SOURCE_SCOPE_MISMATCH/);
});
