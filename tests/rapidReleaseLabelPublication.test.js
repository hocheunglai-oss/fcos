import assert from 'node:assert/strict';
import test from 'node:test';
import { publishReleaseLabelRecord } from '../scripts/lib/rapid-release/release-label-publication.mjs';

const fields = ['deployment_id', 'build_id', 'commit_sha', 'artifact_digest', 'activated_at'];
const expected = ['dpl_Exact', 'a'.repeat(64), 'b'.repeat(40), 'c'.repeat(64), '2026-11-28T16:00:01.000Z'];
const row = { ...Object.fromEntries(fields.map((key, index) => [key, expected[index]])), released_at: '2026-11-28T15:00:00.000Z' };

test('publication reads back a lost insert acknowledgement without replaying it', async () => {
  let record, inserts = 0, authorized = 0;
  const db = { async query(sql, params) {
    if (sql.startsWith('select')) {
      assert.deepEqual(params, [expected[0]]);
      return { rows: record ? [record] : [] };
    }
    assert.deepEqual(params, expected);
    assert.match(sql, /on conflict \(deployment_id\) do nothing/);
    inserts++;
    record = row;
    throw Error('lost response');
  } };
  const input = { db, expected, assertWrite: async () => { authorized++; } };
  await publishReleaseLabelRecord(input);
  await publishReleaseLabelRecord(input);
  assert.equal(inserts, 1);
  assert.equal(authorized, 1);
});

test('existing projection with different artifact evidence fails without a write', async () => {
  const db = { query: async () => ({ rows: [{ ...row, artifact_digest: 'd'.repeat(64) }] }) };
  await assert.rejects(publishReleaseLabelRecord({ db, expected, assertWrite: async () => assert.fail('unexpected write') }),
    /RELEASE_LABEL_RECORD_CONFLICT/);
});
