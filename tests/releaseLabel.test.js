import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveReleaseLabel } from '../api/release-label.js';
import { datedAuditEntries, describeRelease, formatReleaseLabel, matchesEmbeddedBuild } from '../src/lib/releaseLabel.js';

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
  assert.deepEqual(dated[0], { ...releaseNotes, releasedAt: row.released_at, commit: identity.commit });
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
