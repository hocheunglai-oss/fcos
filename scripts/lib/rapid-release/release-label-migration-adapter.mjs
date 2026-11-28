import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';

export const releaseLabelMigration = Object.freeze({
  path: 'supabase/migrations/20261128180654_fcos_release_labels.sql',
  digest: '357f68473583a376845bb7d25b0a8cff7241bcea1e2bf682446bac146254e412',
});

async function readCatalog(db) {
  const { rows: [state] } = await db.query(`select
    c.relrowsecurity as rls,
    has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE') as anon_access,
    has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE') as user_access,
    has_table_privilege('service_role', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE') as service_write,
    has_column_privilege('service_role', c.oid, 'released_at', 'SELECT') as service_read,
    not has_column_privilege('service_role', c.oid, 'artifact_digest', 'SELECT') as artifact_private,
    (select array_agg(a.attname::text order by a.attnum) from pg_attribute a
      where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) as columns,
    exists(select 1 from pg_constraint where conrelid=c.oid and contype='p') as primary_key
    from pg_class c where c.oid=to_regclass('public.fcos_release_labels')`);
  if (!state) return { state: 'baseline', evidenceDigest: digest({ absent: true }) };
  requireCondition(state.rls && !state.anon_access && !state.user_access && !state.service_write
    && state.service_read && state.artifact_private && state.primary_key
    && digest(state.columns) === digest(['deployment_id','build_id','commit_sha','artifact_digest','activated_at','released_at']),
  'RELEASE_LABEL_CATALOG_MISMATCH');
  return { state: 'migrated', evidenceDigest: digest(state) };
}

export function runReleaseLabelMigration(input) {
  return runReviewedMigrationTransaction(input, {
    reviewedMigrations: [releaseLabelMigration], readCatalog, errorPrefix: 'RELEASE_LABEL_MIGRATION',
  });
}

export const applyReviewedPrerequisites = reviewedMigrationAdapter({
  migrations: [releaseLabelMigration], workflowPaths: [],
  transactMigration: runReleaseLabelMigration, errorPrefix: 'RELEASE_LABEL_MIGRATION',
  credentialsPrefix: 'RELEASE_LABELS', purpose: 'rapid_release_label_migration', requiredModule: 'dashboard',
});
