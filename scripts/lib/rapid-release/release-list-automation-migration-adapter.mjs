import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';

export const releaseListAutomationMigration = Object.freeze({
  path: 'supabase/migrations/20261212160000_release_list_automation.sql',
  digest: '95248aa2b7843010bbf6a0c20d3ee5d598d26af7058eb3562b6f09dc107b1308',
});

const errorPrefix = 'RELEASE_LIST_AUTOMATION_MIGRATION';
const aclProjection = (acl, owner, type) => `coalesce((select jsonb_agg(
  jsonb_build_array(a.grantee, a.grantor, a.privilege_type, a.is_grantable)
  order by a.grantee, a.grantor, a.privilege_type, a.is_grantable)
  from (select case when x.grantee=0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end as grantee,
    pg_get_userbyid(x.grantor) as grantor,
    x.privilege_type, x.is_grantable from aclexplode(${type ? `coalesce(${acl}, acldefault('${type}', ${owner}))` : acl}) x
    where x.grantee <> ${owner}) a), '[]'::jsonb)`;

// Compare stable catalog data for the original objects as well as the new columns and cursor.
// Nullability comes from pg_attribute on both PostgreSQL 17 and 18.
const catalogSql = `with release_tables as (
  select c.* from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname in (
    'fcos_release_list_entries', 'fcos_release_list_acceptances', 'fcos_release_list_sync')
), release_functions as (
  select p.* from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in (
    'fcos_release_list_validate_targets', 'fcos_release_list_submit_acceptance')
)
select
  (select count(*)::int from public.permission_access_catalog where id='release_list_qat_test') as capability_count,
  (select count(*)::int from public.permission_access_catalog where id='release_list_qat_test' and kind='capability') as capability_valid,
  (select count(*)::int from public.fcos_release_list_entries
    where id='1fd2548c-8936-4e44-bbb8-c323b85ea5e8' and created_by='system') as seed_count,
  (select jsonb_agg(jsonb_build_object(
    'name', c.relname, 'kind', c.relkind, 'persistence', c.relpersistence,
    'rls', c.relrowsecurity, 'forceRls', c.relforcerowsecurity, 'owner', pg_get_userbyid(c.relowner),
    'acl', ${aclProjection('c.relacl', 'c.relowner', 'r')},
    'effective', (select jsonb_agg(jsonb_build_array(role, privilege, has_table_privilege(role, c.oid, privilege))
      order by role, privilege)
      from unnest(array['anon','authenticated','service_role']) role,
        unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) privilege),
    'columns', (select jsonb_agg(jsonb_build_array(a.attname, format_type(a.atttypid, a.atttypmod),
      a.attnotnull, a.attidentity, a.attgenerated, pg_get_expr(d.adbin, d.adrelid),
      ${aclProjection('a.attacl', 'c.relowner')},
      (select jsonb_agg(jsonb_build_array(role, privilege, has_column_privilege(role, c.oid, a.attnum, privilege))
        order by role, privilege)
        from unnest(array['anon','authenticated','service_role']) role,
          unnest(array['SELECT','INSERT','UPDATE','REFERENCES']) privilege)) order by a.attnum)
      from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
      where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
    'constraints', (select jsonb_agg(jsonb_build_array(k.conname, pg_get_constraintdef(k.oid), k.convalidated)
      order by k.conname) from pg_constraint k where k.conrelid=c.oid and k.contype<>'n'),
    'indexes', (select jsonb_agg(jsonb_build_array(pg_get_indexdef(i.indexrelid), i.indisvalid, i.indisready)
      order by ic.relname) from pg_index i join pg_class ic on ic.oid=i.indexrelid where i.indrelid=c.oid),
    'triggers', (select jsonb_agg(jsonb_build_array(pg_get_triggerdef(t.oid), t.tgenabled) order by t.tgname)
      from pg_trigger t where t.tgrelid=c.oid and not t.tgisinternal),
    'policies', (select count(*)::int from pg_policy p where p.polrelid=c.oid)
  ) order by c.relname) from release_tables c) as tables,
  (select jsonb_agg(jsonb_build_object(
    'name', p.proname, 'owner', pg_get_userbyid(p.proowner), 'definition', pg_get_functiondef(p.oid),
    'acl', ${aclProjection('p.proacl', 'p.proowner', 'f')},
    'effective', jsonb_build_array(has_function_privilege('anon',p.oid,'EXECUTE'),
      has_function_privilege('authenticated',p.oid,'EXECUTE'), has_function_privilege('service_role',p.oid,'EXECUTE'))
  ) order by p.proname, p.oid) from release_functions p) as functions`;

const expectedCatalog = {
  baseline: 'ef6547efce01be66e92142a126efe8ed839c7c25c0d4d73625fa6cb11d1ffe55',
  migrated: '58afbebd08892d88449e423d97f1fafd5d944c1341a941a4ccfa98c034ffcea2',
};

export async function readReleaseListAutomationCatalog(db) {
  const { rows: [catalog] } = await db.query(catalogSql);
  const check = condition => requireCondition(condition, 'RELEASE_LIST_AUTOMATION_CATALOG_MISMATCH');
  check(catalog?.capability_count === 1 && catalog.capability_valid === 1 && catalog.seed_count === 1);
  const catalogDigest = digest(catalog);
  if (catalogDigest === expectedCatalog.baseline) return { state: 'baseline', evidenceDigest: catalogDigest };
  check(catalogDigest === expectedCatalog.migrated);
  const { rows: [cursor] } = await db.query(`select count(*)::int as count,
    count(*) filter (where singleton and isfinite(checked_through))::int as valid
    from public.fcos_release_list_sync`);
  check(cursor?.count === 1 && cursor.valid === 1);
  return { state: 'migrated', evidenceDigest: digest({ catalogDigest, cursor }) };
}

export function runReleaseListAutomationMigration(input) {
  return runReviewedMigrationTransaction(input, {
    reviewedMigrations: [releaseListAutomationMigration], readCatalog: readReleaseListAutomationCatalog, errorPrefix,
  });
}

export const applyReviewedPrerequisites = reviewedMigrationAdapter({
  migrations: [releaseListAutomationMigration], workflowPaths: [],
  transactMigration: runReleaseListAutomationMigration, errorPrefix,
  credentialsPrefix: 'RELEASE_LIST', purpose: 'rapid_release_list_migration', requiredModule: 'settings',
});
