import assert from 'node:assert/strict';
import test from 'node:test';
import { assessReleaseLane } from '../scripts/lib/rapid-release/release-lane-scope.mjs';

const origin = { predecessor: 'a'.repeat(40), candidate: 'b'.repeat(40) };
const stem = 'force-app/main/default/lwc/fcbStemExtraCosts/fcbStemExtraCosts';
const change = (path, status = 'M') => ({ path, status });
const scope = (...changes) => assessReleaseLane({ ...origin, changes });

test('one named existing component and its focused evidence qualify for review only', () => {
  const edits = [change(`${stem}.js`), change(`${stem}.html`), change('tests/stemExtraChargeFixedUnit.test.js', 'A')];
  const result = scope(...edits);
  assert.equal(result.lane, 'salesforce-component-review');
  assert.equal(result.mode, 'shadow');
  assert.equal(result.bundle, 'fcbStemExtraCosts');
  assert.equal(result.checks.salesforce, true);
  assert.equal(result.checks.database, false);
  assert.equal(result.scopeDigest, scope(...edits.toReversed()).scopeDigest);
  assert.notEqual(result.scopeDigest, assessReleaseLane({ ...origin, candidate: 'c'.repeat(40), changes: edits }).scopeDigest);
});

test('mixed, deleted, new, exposure, Apex and permission metadata stay on the broader path', () => {
  for (const path of [
    `${stem}.js-meta.xml`,
    'force-app/main/default/layouts/Payment__c-Payment Layout.layout-meta.xml',
    'force-app/main/default/classes/FcosTradeProformaService.cls',
    'force-app/main/default/permissionsets/Finance.permissionset-meta.xml',
    'supabase/migrations/20261201090000_missing_nom_b_weekly.sql',
    'force-app/main/default/lwc/anotherBundle/anotherBundle.js',
  ]) {
    assert.equal(scope(change(`${stem}.js`), change(path)).lane, 'salesforce-or-database-review');
  }
  for (const status of ['A', 'D', 'T']) {
    assert.equal(scope(change(`${stem}.js`, status)).lane, 'salesforce-or-database-review');
  }
});

test('controller edits and unknown application dependencies do not receive narrow routing', () => {
  const ordinary = 'src/components/dashboard/DashboardFilterBar.jsx';
  assert.equal(scope(change(ordinary)).lane, 'application-review');
  assert.equal(scope(change(ordinary), change('api/_handlerPolicyRegistry.js')).lane, 'standard-review');
  assert.equal(scope(change(ordinary), change('package-lock.json')).lane, 'standard-review');
  assert.equal(scope(change(ordinary), change('.github/workflows/fcos-rapid-release.yml')).lane, 'controller-or-configuration-review');
  assert.equal(scope(change(`${stem}.js`), change('config/fcosConnections.js')).lane, 'controller-or-configuration-review');
});

test('ambiguous and noncanonical input fails closed', () => {
  assert.throws(() => scope(change('../escaped')), { code: 'RELEASE_SCOPE_PATH_INVALID' });
  assert.throws(() => scope(change('src/file.js', 'R')), { code: 'RELEASE_SCOPE_PATH_INVALID' });
  assert.throws(() => scope(change(`${stem}.js`), change(`${stem}.js`, 'D')), { code: 'RELEASE_SCOPE_DUPLICATE_PATH' });
  assert.throws(() => scope(), { code: 'RELEASE_SCOPE_EMPTY' });
});
