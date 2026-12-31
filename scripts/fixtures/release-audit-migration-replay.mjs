import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const releaseAuditMigrationName = '20261129172301_fcos_release_audit_notes.sql';
export const releaseAuditFixtureVersion = '20261129172300';
export const disputeSenderMigrationName = '20261231085500_dispute_settlement_handoffs.sql';
export const disputeSenderFixtureVersion = '20261231085459';
const migrationDigest = 'ba75eb6fb0a0214360a871d5296dd44f1ee24afea3f47183d3de8a29dab7d28c';

export function releaseAuditReplayFixture({ name, sql }) {
  if (name === disputeSenderMigrationName) {
    if (createHash('sha256').update(sql).digest('hex') !== '6b14f3bc9b4b03efab4d26198b1dcdb8084303b03fb2d162b91fbaf99d443bee') {
      throw new Error('Review the disposable dispute-sender fixture against the changed migration.');
    }
    return readFileSync(new URL('dispute-sender-migration-replay.sql', import.meta.url), 'utf8');
  }
  if (name !== releaseAuditMigrationName) return null;
  if (createHash('sha256').update(sql).digest('hex') !== migrationDigest) {
    throw new Error('Review the disposable release-audit fixture against the changed migration.');
  }
  return readFileSync(new URL('release-audit-migration-replay.sql', import.meta.url), 'utf8');
}
