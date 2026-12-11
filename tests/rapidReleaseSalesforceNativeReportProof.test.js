import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { matchesHistoricalRoutineSalesforceReport as matches, normalizeRoutineSalesforceReport as normalize } from '../scripts/lib/rapid-release/salesforce-native-report-proof.mjs';

const components = ['ApexClass:FcosBuyerInvoiceValuationV2Test', 'ApexClass:PaidAmountService', 'ApexClass:PaidAmountServiceTest'];
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const files = root => components.flatMap(component => {
  const name = component.slice('ApexClass:'.length);
  return ['.cls', '.cls-meta.xml'].map(extension => ({ fullName: name, type: 'ApexClass', state: 'Changed', filePath: `${root}/force-app/main/default/classes/${name}${extension}` }));
});
const report = (root, checkOnly = false) => ({ id: '0Af000000000001', status: 'Succeeded', checkOnly, files: files(root), numberComponentErrors: 0 });
const opts = checkOnly => ({ checkOnly, components });

test('normalization removes local CLI decoration without altering native data', () => {
  const a = report('/checkout/a');
  const b = report('/cache/b');
  assert.deepEqual(normalize(a), normalize(b));
  assert.equal(hash(normalize(a)), hash(normalize(b)));
  assert.equal(a.files.length, 6);
  assert.equal(matches(a, hash(a), opts(false)), true);
});

test('legacy validation reconstructs only the historical empty files digest', () => {
  const native = report('/local', true);
  const expected = hash(normalize(native));
  assert.equal(matches(native, expected, opts(true)), true);
  assert.equal(matches({ ...native, status: 'Failed' }, expected, opts(true)), false);
  assert.equal(matches(native, expected, opts(false)), false);
  assert.equal(matches(native, expected, { checkOnly: true, components: components.slice(1) }), false);
});

test('legacy quick deploy maps exact paths to the original runner while preserving all other evidence', () => {
  const expected = hash(report('/home/runner/work/fcos/fcos/candidate'));
  const native = report('/different/checkout');
  assert.equal(matches(native, expected, opts(false)), true);
  assert.equal(matches(report('/local/cache'), expected, opts(false)), true);
  assert.equal(matches({ ...native, numberComponentErrors: 1 }, expected, opts(false)), false);
  assert.equal(matches({ ...native, files: [...native.files.slice(0, 5), native.files[0]] }, expected, opts(false)), false);
  assert.equal(matches({ ...native, files: native.files.map((f, i) => i ? f : { ...f, filePath: '/wrong/Other.cls' }) }, expected, opts(false)), false);
  assert.equal(matches({ ...native, files: native.files.map((f, i) => i ? f : { ...f, extra: true }) }, expected, opts(false)), false);
});
