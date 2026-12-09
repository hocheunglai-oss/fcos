import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const releaseAuditMigrationName = '20261129172301_fcos_release_audit_notes.sql';
export const releaseAuditFixtureVersion = '20261129172300';
const migrationDigest = 'ba75eb6fb0a0214360a871d5296dd44f1ee24afea3f47183d3de8a29dab7d28c';

export function releaseAuditReplayFixture({ name, sql }) {
  if (name !== releaseAuditMigrationName) return null;
  if (createHash('sha256').update(sql).digest('hex') !== migrationDigest) {
    throw new Error('Review the disposable release-audit fixture against the changed migration.');
  }
  return readFileSync(new URL('release-audit-migration-replay.sql', import.meta.url), 'utf8');
}
