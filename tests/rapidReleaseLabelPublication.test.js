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

test('publication preserves a same-build note and reads back the exact insert', async () => {
  const prior = { title: 'First release', changes: ['A reviewed change.'] };
  let observed;
  let writes = 0;
  const db = { async query(sql, params) {
    if (sql.startsWith('select notes')) return { rows: [{ notes: prior }] };
    if (sql.startsWith('select')) return { rows: observed ? [observed] : [] };
    assert.match(sql, /\$6::jsonb/);
    assert.deepEqual(JSON.parse(params[5]), prior);
    writes++;
    observed = { ...row, notes: prior };
    return { rows: [] };
  } };
  const options = { db, expected, notes: { title: 'FCOS update', changes: ['Another default.'] }, assertWrite: async () => {} };
  await publishReleaseLabelRecord(options);
  await publishReleaseLabelRecord(options);
  assert.equal(writes, 1);
});

test('audit notes bind to the live build and provide bounded automatic summaries', async () => {
  const { releaseAuditNotes } = await import('../scripts/lib/rapid-release/release-label-publication.mjs');
  const receipt = { commit: 'a', buildId: 'b', sourceDigest: 'c' };
  const manifest = { candidate: { sha: 'a', sourceDigest: 'c' }, build: { buildId: 'b' },
    paths: ['src/app.jsx', 'api/something.js'], selection: { database: false, salesforce: false } };
  assert.deepEqual(releaseAuditNotes(receipt, manifest), { title: 'FCOS update',
    changes: ['Updated the FCOS workspace.', 'Updated FCOS server functionality.'] });
  const copy = { title: 'Edited notes', changes: ['A reviewed detail.'] };
  assert.deepEqual(releaseAuditNotes({ ...receipt, releaseNotes: copy }, manifest), copy);
  const hktCopy = { title: '版本記錄', changes: ['保留版本記錄。'] };
  assert.deepEqual(releaseAuditNotes({ ...receipt, releaseNotes: hktCopy }, manifest), hktCopy);
  assert.throws(() => releaseAuditNotes({ ...receipt, releaseNotes: { ...copy, changes: Array(12).fill('版'.repeat(350)) } }, manifest), /NOTES_INVALID/);
  assert.throws(() => releaseAuditNotes({ ...receipt, buildId: 'stale' }, manifest), /SOURCE_MISMATCH/);
  assert.throws(() => releaseAuditNotes({ ...receipt, releaseNotes: { ...copy, title: 'a\u0000b' } }, manifest), /NOTES_INVALID/);
});

test('exact closeout keeps the witnessed time and notes even if a same-build row exists', async () => {
  const notes = { title: 'Original release', changes: ['A witnessed change.'] };
  let observed;
  let writes = 0;
  const db = { async query(sql, params) {
    if (sql.startsWith('select')) {
      assert.deepEqual(params, [expected[0]]);
      return { rows: observed ? [observed] : [] };
    }
    assert.match(sql, /values \(\$1,\$2,\$3,\$4,\$5,\$5,\$6::jsonb\)/);
    assert.deepEqual(params, [...expected, JSON.stringify(notes)]);
    writes++;
    observed = { ...row, notes, released_at: expected[4] };
    return { rows: [] };
  } };
  const input = { db, expected, notes, preserveOriginal: true, assertWrite: async () => {} };
  await publishReleaseLabelRecord(input);
  await publishReleaseLabelRecord(input);
  assert.equal(writes, 1);
  observed = { ...observed, released_at: row.released_at };
  await assert.rejects(publishReleaseLabelRecord(input), /RELEASE_LABEL_RECORD_CONFLICT/);
  assert.equal(writes, 1);
});
