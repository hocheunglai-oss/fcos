import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';

export const releaseListMigration = Object.freeze({
  path: 'supabase/migrations/20261211090000_release_list.sql',
  digest: 'e4e9096e193529b4e9da1b162055cf1fbed8979b6cf100ea0f293b08cc5bdab9',
});

// The catalog projection deliberately excludes ordinary application rows and volatile OIDs.
// It includes every column, constraint, index, trigger, function body, owner, policy and ACL
// belonging to these objects. The immutable digest was captured from the reviewed SQL.
const catalogSql = `with t as (
 select c.* from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relname in ('fcos_release_list_entries','fcos_release_list_acceptances')
), f as (
 select p.* from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname in ('fcos_release_list_validate_targets','fcos_release_list_submit_acceptance')
)
select
 to_regclass('public.permission_access_catalog') is not null as dependency,
 (select count(*)::int from public.permission_access_catalog where id='release_list_qat_test') as capability_count,
 (select count(*)::int from public.permission_access_catalog where id='release_list_qat_test' and kind='capability') as capability_valid,
 (select coalesce(jsonb_agg(jsonb_build_object('name',c.relname,'kind',c.relkind,'rls',c.relrowsecurity,'forceRls',c.relforcerowsecurity,
   'owner',pg_get_userbyid(c.relowner), 'effective',jsonb_build_array(has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_any_column_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,REFERENCES'),has_any_column_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,REFERENCES'),has_table_privilege('service_role',c.oid,'SELECT'),has_table_privilege('service_role',c.oid,'INSERT'),has_table_privilege('service_role',c.oid,'UPDATE'),has_table_privilege('service_role',c.oid,'DELETE,TRUNCATE,REFERENCES,TRIGGER')),
   'acl',coalesce((select jsonb_agg(jsonb_build_array(coalesce(r.rolname,'PUBLIC'),a.privilege_type,a.is_grantable) order by coalesce(r.rolname,'PUBLIC'),a.privilege_type) from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a left join pg_roles r on r.oid=a.grantee where a.grantee<>c.relowner),'[]'::jsonb),
   'columns',(select jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid),a.attacl) order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
   'constraints',(select coalesce(jsonb_agg(jsonb_build_array(x.conname,pg_get_constraintdef(x.oid)) order by x.conname),'[]'::jsonb) from pg_constraint x where x.conrelid=c.oid and x.contype<>'n'),
   'indexes',(select coalesce(jsonb_agg(pg_get_indexdef(i.indexrelid) order by ic.relname),'[]'::jsonb) from pg_index i join pg_class ic on ic.oid=i.indexrelid where i.indrelid=c.oid),
   'triggers',(select coalesce(jsonb_agg(pg_get_triggerdef(g.oid) order by g.tgname),'[]'::jsonb) from pg_trigger g where g.tgrelid=c.oid and not g.tgisinternal),
   'policies',(select coalesce(jsonb_agg(jsonb_build_array(p.polname,p.polcmd,p.polpermissive,p.polroles::text,pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) order by p.polname),'[]'::jsonb) from pg_policy p where p.polrelid=c.oid)
 ) order by c.relname),'[]'::jsonb) from t c) as tables,
 (select coalesce(jsonb_agg(jsonb_build_object('name',p.proname,'definition',pg_get_functiondef(p.oid),'owner',pg_get_userbyid(p.proowner), 'effective',jsonb_build_array(has_function_privilege('anon',p.oid,'EXECUTE'),has_function_privilege('authenticated',p.oid,'EXECUTE'),has_function_privilege('service_role',p.oid,'EXECUTE')),
   'acl',coalesce((select jsonb_agg(jsonb_build_array(coalesce(r.rolname,'PUBLIC'),a.privilege_type,a.is_grantable) order by coalesce(r.rolname,'PUBLIC'),a.privilege_type) from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a left join pg_roles r on r.oid=a.grantee where a.grantee<>p.proowner),'[]'::jsonb)) order by p.proname,p.oid),'[]'::jsonb) from f p) as functions`;

// attnotnull above binds nullability on both PostgreSQL 17 and 18. PostgreSQL 18
// also represents NOT NULL in pg_constraint, so the projection skips that duplicate.
// This digest was verified on disposable PostgreSQL instances.
const expectedStructure = 'd2725a4a88649d8e4231e367a57233f9bfa34b1cfcf636cf75588a33e06377ff';
export async function readReleaseListCatalog(db) {
  const { rows: [s] } = await db.query(catalogSql);
  const check = ok => requireCondition(ok, 'RELEASE_LIST_CATALOG_MISMATCH');
  check(s?.dependency === true && Array.isArray(s.tables) && Array.isArray(s.functions)
    && Number.isInteger(s.capability_count) && Number.isInteger(s.capability_valid));
  if (!s.tables.length && !s.functions.length && s.capability_count === 0) return { state: 'baseline', evidenceDigest: digest(s) };
  check(s.capability_count === 1 && s.capability_valid === 1 && digest({ tables: s.tables, functions: s.functions }) === expectedStructure);
  const { rows: [seed] } = await db.query(`select count(*)::int as count from public.fcos_release_list_entries
    where id='1fd2548c-8936-4e44-bbb8-c323b85ea5e8' and title='Salesforce Invoices tab Deprecated change'
      and description='Production on hold.' and targets='[{"target":"salesforce","revision":null}]'::jsonb
      and created_by='system' and updated_by='system'`);
  check(seed?.count === 1);
  return { state: 'migrated', evidenceDigest: digest({ ...s, seed }) };
}
export function runReleaseListMigration(input) {
  return runReviewedMigrationTransaction(input, { reviewedMigrations: [releaseListMigration], readCatalog: readReleaseListCatalog, errorPrefix: 'RELEASE_LIST_MIGRATION' });
}
export const applyReviewedPrerequisites = reviewedMigrationAdapter({
  migrations: [releaseListMigration], workflowPaths: [], transactMigration: runReleaseListMigration,
  errorPrefix: 'RELEASE_LIST_MIGRATION', credentialsPrefix: 'RELEASE_LIST', purpose: 'rapid_release_list_migration', requiredModule: 'settings',
});
