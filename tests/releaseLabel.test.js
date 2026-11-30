import test from 'node:test';
import assert from 'node:assert/strict';
import { readReleaseHistory, resolveReleaseLabel } from '../api/release-label.js';
import { datedAuditEntries, describeRelease, formatReleaseLabel, matchesEmbeddedBuild, mergePublishedAuditEntries, updateReleaseLabel } from '../src/lib/releaseLabel.js';
import { APP_VERSION_HISTORY } from '../src/lib/appVersion.js';

import { VERIFIED_DATED_NOTES } from '../src/lib/datedReleaseNotes.js';

const identity = { buildId: 'build-1', commit: 'a'.repeat(40), sourceDigest: 'b'.repeat(64) };
const row = { deployment_id: 'dpl_123', build_id: identity.buildId, commit_sha: identity.commit, released_at: '2026-11-30T01:15:00Z' };
function client(data = row, error = null) {
  return { from(table) { assert.equal(table, 'fcos_release_labels'); return { select() { return { eq(column, value) { assert.equal(column, 'deployment_id'); assert.equal(value, 'dpl_123'); return { async maybeSingle() { return { data, error }; } }; } }; } }; } };
}
const options = { client: client(), deploymentId: 'dpl_123', identity, safety: { canonical: true, readOnly: false }, vercel: true };
test('label binds the runtime deployment and receipt and formats Hong Kong time', async () => {
  const result = await resolveReleaseLabel(options);
  assert.equal(result.releasedAt, row.released_at);
  assert.equal(formatReleaseLabel(result.releasedAt), '30 Nov 2026 · 09:15 HKT');
  assert.equal(matchesEmbeddedBuild(result.build, identity), true);
  assert.equal(matchesEmbeddedBuild(result.build, { ...identity, buildId: 'old' }), false);
});
test('missing, mismatched and unavailable metadata fall back without claiming a release date', async () => {
  for (const c of [client(null), client({ ...row, build_id: 'old' }), client(row, new Error('unavailable'))]) {
    assert.equal((await resolveReleaseLabel({ ...options, client: c })).releasedAt, null);
  }
  assert.equal((await resolveReleaseLabel({ ...options, client: client(null) })).pending, true);
  assert.equal((await resolveReleaseLabel({ ...options, client: client(row, new Error('unavailable')) })).pending, undefined);
  assert.equal((await resolveReleaseLabel({ ...options, safety: { canonical: false, readOnly: true } })).environment, 'staging');
  assert.equal((await resolveReleaseLabel({ ...options, vercel: false })).environment, 'local');
});


test('the audit uses the verified HKT date and keeps dated archive entries', () => {
  const release = { environment: 'production', releasedAt: row.released_at, build: identity };
  const releaseNotes = { title: 'Audit trail', changes: ['Show dates alongside the original release notes.'] };
  const receipt = { ...identity, releaseNotes };
  assert.equal(describeRelease(release), '30 Nov 2026 · 09:15 HKT');
  const dated = datedAuditEntries(release, receipt, VERIFIED_DATED_NOTES);
  assert.deepEqual(dated[0], { ...releaseNotes, releasedAt: row.released_at, commit: identity.commit, buildId: identity.buildId });
  assert.deepEqual(dated.slice(1), VERIFIED_DATED_NOTES);
  assert.equal(formatReleaseLabel(dated[1].releasedAt), '29 Nov 2026 · 10:05 HKT');
});

test('the audit does not publish candidate notes for pending, staged or mismatched builds', () => {
  const receipt = { ...identity, releaseNotes: { title: 'Audit trail', changes: ['Show dates.'] } };
  const pending = { environment: 'production', pending: true, build: identity };
  const staging = { ...pending, environment: 'staging', releasedAt: row.released_at };
  const stale = { ...pending, releasedAt: row.released_at, build: { ...identity, buildId: 'stale' } };
  assert.equal(describeRelease(pending), 'Release verification pending');
  assert.equal(describeRelease(staging), 'Protected staging');
  assert.equal(describeRelease(null), null);
  for (const release of [pending, staging, stale]) {
    assert.equal(datedAuditEntries(release, receipt, VERIFIED_DATED_NOTES), VERIFIED_DATED_NOTES);
  }
});

test('history pages beyond the provider limit and fails closed on schema errors', async () => {
  const rows = Array.from({ length: 201 }, (_, i) => ({ deployment_id: `dpl_${String(999 - i)}`, build_id: `build-${i}`, commit_sha: `${i}`, released_at: row.released_at, notes: { title: `Release ${i}`, changes: ['Change'] } }));
  let call = 0;
  const client = { from() { return { select() { return { order() { return this; }, limit() { return this; }, or(value) { assert.match(value, /deployment_id\.lt\.dpl_800/); return this; }, then(resolve) { resolve({ data: call++ === 0 ? rows.slice(0, 200) : rows.slice(200), error: null }); } }; } }; } };
  assert.deepEqual((await readReleaseHistory(client)).map(entry => entry.title), rows.map(entry => entry.notes.title));
  const unavailable = { from() { return { select() { return { order() { return this; }, limit() { return Promise.resolve({ data: null, error: new Error('column missing') }); } }; } }; } };
  assert.equal(await readReleaseHistory(unavailable), null);
});

test('published history deduplicates build and commit and preserves archive and legacy history', () => {
  const archive = VERIFIED_DATED_NOTES[0];
  const recent = { buildId: 'new', commit: 'new-commit', releasedAt: row.released_at, title: 'New', changes: ['Done'] };
  const duplicate = { ...recent, releasedAt: '2026-11-29T00:00:00Z' };
  const anotherBuild = { ...recent, buildId: 'another', releasedAt: '2026-11-30T00:00:00Z' };
  const merged = mergePublishedAuditEntries(null, identity, VERIFIED_DATED_NOTES, [recent, duplicate, archive, anotherBuild]);
  assert.equal(merged.length, 4);
  assert.equal(merged[1].buildId, 'another');
  assert.equal(merged[0].title, 'New');
  assert.equal(merged[3].releasedAt, archive.releasedAt);
  assert.equal(APP_VERSION_HISTORY.length, 342);
  assert.deepEqual(mergePublishedAuditEntries(null, identity, VERIFIED_DATED_NOTES, null), [...VERIFIED_DATED_NOTES].reverse());
  const candidate = { ...identity, releaseNotes: { title: 'Unpublished', changes: ['Not released'] } };
  assert.ok(!mergePublishedAuditEntries({ environment: 'staging', build: identity, releasedAt: row.released_at }, candidate, VERIFIED_DATED_NOTES, []).some(entry => entry.title === 'Unpublished'));
});


test('update banners use only a matching verified Production release timestamp', () => {
  const live = { environment: 'production', build: identity, releasedAt: row.released_at };
  assert.equal(updateReleaseLabel(identity, live), '30 Nov 2026 · 09:15 HKT');
  assert.equal(updateReleaseLabel(identity, { ...live, environment: 'staging' }), null);
  assert.equal(updateReleaseLabel(identity, { ...live, releasedAt: null, pending: true }), null);
  assert.equal(updateReleaseLabel({ ...identity, sourceDigest: 'other' }, live), null);
  assert.equal(updateReleaseLabel({ ...identity, buildId: 'old' }, live), null);
  assert.equal(updateReleaseLabel({ version: '2.0.288' }, live), null);
});
