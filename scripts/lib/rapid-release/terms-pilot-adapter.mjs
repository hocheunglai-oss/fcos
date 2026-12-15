import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';

export const migrations = Object.freeze([Object.freeze({
  path: 'supabase/migrations/20261216000100_terms_management.sql',
  digest: '172b8ec0733dc1bf9f90a9e0b97fe41f9988f3d18cb3030e9fd363da27364d41',
})]);

const sql = `with relations as (
  select c.oid,c.relname,c.relkind,c.relrowsecurity from pg_catalog.pg_class c
  where c.relnamespace='public'::regnamespace and c.relname in ('terms_records','terms_history','terms_jobs')
), routines as (
  select oid, proname, prosecdef, proconfig from pg_catalog.pg_proc
  where pronamespace='public'::regnamespace and proname in ('terms_commit','terms_claim')
), roles as (select unnest(array['anon','authenticated']) as who)
select
  (select count(*)::int from relations) as tables,
  (select count(*)::int from routines) as functions,
  (select count(*)::int from storage.buckets where id='terms-private' or name='terms-private') as buckets,
  (select count(*)::int from public.app_modules where id='terms_management' or path='/terms-management') as modules,
  (select count(*)::int from public.permission_access_catalog where id='terms_management') as permissions,
  (select count(*)::int from public.email_sender_purposes where purpose_key='terms_review') as purposes,
  exists(select from storage.buckets where id='terms-private' and name=id and public=false and file_size_limit=10485760)
  and exists(select from public.app_modules where id='terms_management' and path='/terms-management')
  and exists(select from public.permission_access_catalog where id='terms_management' and kind='module')
  and exists(select from public.email_sender_purposes where purpose_key='terms_review' and module_id='terms_management')
  and not exists(select from relations r cross join roles where r.relkind<>'r' or not r.relrowsecurity
    or not has_table_privilege('service_role',r.oid,'SELECT')
    or has_table_privilege(who,r.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    or has_any_column_privilege(who,r.oid,'SELECT,INSERT,UPDATE,REFERENCES')
    or exists(select from pg_catalog.pg_policy where polrelid=r.oid))
  and to_regprocedure('public.terms_commit(jsonb,uuid,uuid,text,jsonb)') is not null
  and to_regprocedure('public.terms_claim()') is not null
  and not exists(select from routines f cross join roles where not f.prosecdef
    or f.proconfig is distinct from array['search_path=""']
    or has_function_privilege(who,f.oid,'EXECUTE') or not has_function_privilege('service_role',f.oid,'EXECUTE'))
  as safe`;

export async function readTermsCatalog(db) {
  const { rows: [row] } = await db.query(sql);
  const counts = ['tables','functions','buckets','modules','permissions','purposes'].map(key => row?.[key]);
  const baseline = counts.every(value => value === 0);
  requireCondition(baseline || (row?.safe === true && digest(counts) === digest([3,2,1,1,1,1])), 'TERMS_CATALOG_DRIFT');
  return { state: baseline ? 'baseline' : 'migrated', evidenceDigest: digest(row) };
}

export function transactMigration(input) {
  return runReviewedMigrationTransaction(input, {
    reviewedMigrations: migrations, readCatalog: readTermsCatalog, errorPrefix: 'TERMS_PILOT',
  });
}

const apply = reviewedMigrationAdapter({
  migrations, workflowPaths: ['api/_termsManagement.js','src/pages/TermsManagement.jsx','api/_termsHandlers.js'],
  transactMigration, requiredModule: 'terms_management', errorPrefix: 'TERMS_PILOT',
  credentialsPrefix: 'TERMS_PILOT', purpose: 'rapid_terms_pilot_prerequisite',
});

// Only this new module depends on the pilot schema. The release engine requires
// the full authenticated smoke again after migration and before alias promotion.
export function pilotPlan() {
  const scope = { migrations, deferSchemaDependentSmoke: true, deferredModules: ['terms_management'] };
  return { ...scope, bootstrapFingerprint: digest(scope) };
}

function assertPilotPlan({ manifest, plan }) {
  const expected = digest(pilotPlan());
  requireCondition(manifest.selection?.database === true && manifest.selection.salesforce === false
    && manifest.selection.normalRole === true && manifest.selection.modules.includes('terms_management')
    && manifest.prerequisites?.adapter === 'terms-pilot-migration'
    && digest(plan ?? null) === expected && digest(manifest.prerequisites.plan ?? null) === expected,
  'TERMS_PILOT_REVIEWED_PLAN_MISMATCH');
}

export async function verifyPreBootstrapStage(input) {
  assertPilotPlan(input);
  const { runPreBootstrapSmoke } = await import('./smoke.mjs');
  return runPreBootstrapSmoke(input, pilotPlan().bootstrapFingerprint);
}

export async function applyReviewedPrerequisites(input) {
  assertPilotPlan(input);
  return apply({ ...input, plan: { migrations } });
}
