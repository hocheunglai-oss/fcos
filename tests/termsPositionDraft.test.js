import test from 'node:test';
import assert from 'node:assert/strict';
import { positionDraft } from '../src/components/terms/positionDraft.js';

const assessment = { preferred: 'Net 30', wording: 'Combined preview including internal limits', minimum: 'Security', fallback: 'Escrow' };
const reference = { id: 'edition', kind: 'bimco', clauses: [
  { id: 'a', assessment },
  { id: 'b', assessment: { wording: 'Ordinary proposal' } },
  { id: 'c' },
] };

test('prefills separate values without importing the combined preview or changing policy', () => {
  const draft = positionDraft(reference, 'a');
  assert.deepEqual(draft.values, { wording: 'Net 30', minimum: 'Security', fallback: 'Escrow' });
  assert.equal(draft.approved, false);
  draft.values.wording = 'Edit';
  assert.equal(positionDraft(reference, 'a').values.wording, 'Net 30');
  assert.equal(reference.positions, undefined);
});

test('ordinary and missing proposals are safe and isolated by edition and clause', () => {
  assert.deepEqual(positionDraft(reference, 'b').values, { wording: 'Ordinary proposal', minimum: '', fallback: '' });
  assert.deepEqual(positionDraft(reference, 'c').values, { wording: '', minimum: '', fallback: '' });
  assert.equal(positionDraft(reference, 'unknown'), null);
  assert.equal(positionDraft({ ...reference, kind: 'gtc' }, 'a'), null);
  const key = positionDraft(reference, 'a').key;
  assert.notEqual(key, positionDraft({ ...reference, id: 'next' }, 'a').key);
  assert.notEqual(key, positionDraft(reference, 'b').key);
});

test('a later approval replaces stale edits and wins over AI proposals for that clause only', () => {
  const positions = [
    { clauseId: 'a', id: 'first', wording: 'Old' },
    { clauseId: 'a', id: 'second', wording: 'Final', minimum: 'Floor', fallback: 'Alternative' },
    { clauseId: 'b', id: 'other', wording: 'Different' },
  ];
  const draft = positionDraft({ ...reference, positions }, 'a');
  assert.equal(draft.approved, true);
  assert.deepEqual(draft.values, { wording: 'Final', minimum: 'Floor', fallback: 'Alternative' });
  assert.notEqual(draft.key, positionDraft(reference, 'a').key);
});
