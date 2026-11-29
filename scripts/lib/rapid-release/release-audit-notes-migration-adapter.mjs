import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';

export const releaseAuditNotesMigration = Object.freeze({
  path: 'supabase/migrations/20261129172301_fcos_release_audit_notes.sql',
  digest: 'ba75eb6fb0a0214360a871d5296dd44f1ee24afea3f47183d3de8a29dab7d28c',
});

async function readCatalog(db) {
  const { rows: [catalog] } = await db.query(`select c.relrowsecurity as rls,
    has_table_privilege('anon',c.oid,'SELECT, INSERT, UPDATE, DELETE') as anon_access,
    has_table_privilege('authenticated',c.oid,'SELECT, INSERT, UPDATE, DELETE') as user_access,
    has_table_privilege('service_role',c.oid,'INSERT, UPDATE, DELETE, TRUNCATE') as service_write,
    has_column_privilege('service_role',c.oid,'released_at','SELECT') as release_read,
    not has_column_privilege('service_role',c.oid,'artifact_digest','SELECT') as private_digest,
    exists(select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='notes' and not a.attisdropped) as notes_column
    from pg_class c where c.oid=to_regclass('public.fcos_release_labels')`);
  requireCondition(catalog?.rls && !catalog.anon_access && !catalog.user_access && !catalog.service_write
    && catalog.release_read && catalog.private_digest, 'RELEASE_AUDIT_BASELINE_CATALOG_MISMATCH');
  if (!catalog.notes_column) return { state: 'baseline', evidenceDigest: digest(catalog) };
  const { rows: [proof] } = await db.query(`select
    has_column_privilege('service_role','public.fcos_release_labels','notes','SELECT') as notes_read,
    not has_column_privilege('anon','public.fcos_release_labels','notes','SELECT') as anon_denied,
    not has_column_privilege('authenticated','public.fcos_release_labels','notes','SELECT') as user_denied,
    (select count(*)::int from public.fcos_release_labels
      where deployment_id in ('dpl_8oZoEP9rWNU86kXaAWBhbk3h8Gu3','dpl_2niA89uicrZgQ22NZoxtjmoXg1TC')
      and notes is not null) as backfilled`);
  requireCondition(proof.notes_read && proof.anon_denied && proof.user_denied && proof.backfilled === 2,
    'RELEASE_AUDIT_MIGRATED_CATALOG_MISMATCH');
  return { state: 'migrated', evidenceDigest: digest({ ...catalog, ...proof }) };
}

export function runReleaseAuditNotesMigration(input) {
  return runReviewedMigrationTransaction(input, {
    reviewedMigrations: [releaseAuditNotesMigration], readCatalog, errorPrefix: 'RELEASE_AUDIT_MIGRATION',
  });
}

export const applyReviewedPrerequisites = reviewedMigrationAdapter({
  migrations: [releaseAuditNotesMigration], workflowPaths: [],
  transactMigration: runReleaseAuditNotesMigration,
  errorPrefix: 'RELEASE_AUDIT_MIGRATION', credentialsPrefix: 'RELEASE_LABELS',
  purpose: 'rapid_release_audit_notes_migration', requiredModule: 'dashboard',
});
