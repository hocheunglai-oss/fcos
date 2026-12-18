import test from 'node:test';
import assert from 'node:assert/strict';
import { positionPriority } from '../src/components/terms/positionPriority.js';
import { visibleReference } from '../api/_termsManagement.js';

const pilot = { FCOS_TERMS_MODE: 'pilot', FCOS_TERMS_MANAGER_SHA256: 'bound' };
const agreement = { id: 'customer' };
const version = { id: 'v', sha256: 'master' };
const group = { title: 'Scope', refs: '1', note: 'Confirm scope', tier: 1, ids: ['b'] };
const reviewOrder = {
  agreementId: 'customer', versionId: 'v', versionHash: 'master', referenceId: 'r', referenceHash: 'edition',
  groups: [group, { ...group, tier: 2, ids: ['a'] }],
};
const reference = {
  kind: 'bimco', id: 'r', sha256: 'edition', clauses: [{ id: 'a' }, { id: 'b' }], reviewOrder,
  positions: [{ clauseId: 'b' }, { clauseId: 'b' }],
};
test('private priorities are omitted outside the bound pilot without changing stored data', () => {
  for (const [manager, env] of [[false, pilot], [true, {}], [true, { ...pilot, FCOS_TERMS_MODE: 'enabled' }]]) {
    assert.equal(visibleReference(reference, manager, env).reviewOrder, undefined);
  }
  assert.equal(visibleReference(reference, true, pilot).reviewOrder, reviewOrder);
});
test('review order preserves source IDs, counts approvals once and never reorders the library', () => {
  const rows = positionPriority(true, reference, agreement, version);
  assert.deepEqual(rows.map(r => [r.rank, r.clause.id, r.approved]), [[1, 'b', true], [2, 'a', false]]);
  assert.equal(reference.clauses[0].id, 'a');
});
test('wrong customer, version, edition or incomplete rankings fall back to the original library', () => {
  assert.equal(positionPriority(false, reference, agreement, version), null);
  assert.equal(positionPriority(true, reference, { id: 'other' }, version), null);
  assert.equal(positionPriority(true, reference, agreement, { ...version, id: 'new' }), null);
  for (const patch of [{referenceId:'other'}, {referenceHash:'new'}, {versionHash:'changed'},
    {groups:[group]}, {groups:[group, group]}, {groups:[{...group, ids:['b','x']}]}, {groups:[null]}]) {
    assert.equal(positionPriority(true, {...reference, reviewOrder:{...reviewOrder,...patch}}, agreement, version), null);
  }
});
