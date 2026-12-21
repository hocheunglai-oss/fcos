import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';

export const pendingTraderMigration = Object.freeze({
  path: 'supabase/migrations/20261221170000_pending_fcuno_trader.sql',
  digest: '6e14019750e93bbdfaed7d2792e4ee6cb0c6025ded84b1826129a3dcda1eaab7',
  transactionEnvelope: true,
});

const errorPrefix = 'PENDING_TRADER_MIGRATION';
const functions = [
  ['fcos_consume_pending_trader', 'uuid, uuid, uuid', 'plpgsql', 'boolean', '2fa1496de4a291c2c148c0256fb5708c538c3064c52beca28e42fb9573be22f1', 'v'],
  ['fcos_pending_trader_admin_identities', '', 'sql', 'TABLE(id uuid, email text, full_name text, "pendingTrader" boolean)', 'd34e1a8347bc7f6771dfcabb2d812f6fd0026b30a1db41e2ccc23ef53a6b7cd9', 's'],
  ['fcos_pending_trader_reporting_identities', '', 'sql', 'TABLE(id uuid, email text, full_name text)', 'd61822f2f3063913ef269d6a8c8334ee7d5cbf83900a87fbfdcfb418bb558621', 's'],
  ['fcos_set_pending_trader', 'uuid, uuid, boolean', 'plpgsql', 'jsonb', '72a95145a47777243e4e1dd78412b632d643c854dcad53b9030ec60bf3396271', 'v'],
];
const columns = [
  ['identity_link_id', 'uuid', true, null], ['email', 'text', true, null],
  ['identity_revision', 'bigint', true, null], ['group_permissions', 'jsonb', true, null],
  ['group_capabilities', 'jsonb', true, null], ['assigned_by', 'uuid', false, null],
  ['assigned_at', 'timestamp with time zone', true, 'now()'],
];
const constraints = [
  'FOREIGN KEY (assigned_by) REFERENCES user_profiles(id) ON DELETE SET NULL',
  'FOREIGN KEY (identity_link_id) REFERENCES fcos_external_identity_links(id) ON DELETE RESTRICT',
  'PRIMARY KEY (identity_link_id)',
];

const catalogSql = `with t as (
  select c.* from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname='fcos_pending_trader_grants'
), f as (
  select p.*,l.lanname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  join pg_catalog.pg_language l on l.oid=p.prolang
  where n.nspname='public' and p.proname::text=any($1::text[])
)
select (
  to_regclass('public.user_profiles') is not null and to_regclass('public.user_permission_groups') is not null
  and to_regclass('public.fcos_external_identity_links') is not null and to_regclass('public.fcos_external_identity_sessions') is not null
  and to_regprocedure('public.fcos_assert_access_administrator(uuid)') is not null
  and exists(select 1 from public.permission_groups where id='operations' and label='Trader' and is_system and not is_legacy)
) as dependencies,
(select jsonb_build_object('kind',c.relkind,'rls',c.relrowsecurity,
  'private', not has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    and not has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
  'service',has_table_privilege('service_role',c.oid,'SELECT') and has_table_privilege('service_role',c.oid,'INSERT')
    and has_table_privilege('service_role',c.oid,'UPDATE') and has_table_privilege('service_role',c.oid,'DELETE'),
  'columns',(select jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,
      pg_get_expr(d.adbin,d.adrelid)) order by a.attnum)
    from pg_attribute a left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
    where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
  'constraints',(select jsonb_agg(pg_get_constraintdef(x.oid) order by pg_get_constraintdef(x.oid) collate "C")
    from pg_constraint x where x.conrelid=c.oid and x.contype<>'n' and x.convalidated),
  'unvalidated',(select count(*)::int from pg_constraint x where x.conrelid=c.oid and not x.convalidated),
  'customTriggers',(select count(*)::int from pg_trigger x where x.tgrelid=c.oid and not x.tgisinternal),
  'policies',(select count(*)::int from pg_policy x where x.polrelid=c.oid))
 from t c) as "grantTable",
(select coalesce(jsonb_agg(jsonb_build_array(p.proname,oidvectortypes(p.proargtypes),p.lanname,pg_get_function_result(p.oid),
    encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),p.provolatile::text,not p.prosecdef,p.proconfig=array['search_path=""'],
    has_function_privilege('service_role',p.oid,'EXECUTE'),
    not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('authenticated',p.oid,'EXECUTE'))
  order by p.proname::text collate "C",oidvectortypes(p.proargtypes)), '[]'::jsonb) from f p) as functions`;

export async function readPendingTraderCatalog(db) {
  const { rows: [row] } = await db.query(catalogSql, [functions.map(([name]) => name)]);
  requireCondition(row?.dependencies === true && Array.isArray(row.functions), `${errorPrefix}_DEPENDENCY_DRIFT`);
  const evidenceDigest = digest(row);
  if (row.grantTable === null && row.functions.length === 0) return { state: 'baseline', evidenceDigest };
  const expectedTable = { kind: 'r', rls: true, private: true, service: true, columns, constraints, unvalidated: 0, customTriggers: 0, policies: 0 };
  requireCondition(digest(row.grantTable) === digest(expectedTable)
    && digest(row.functions) === digest(functions.map(fn => [...fn, true, true, true, true])),
  `${errorPrefix}_CATALOG_DRIFT`);
  return { state: 'migrated', evidenceDigest };
}

export function runPendingTraderMigration(input) {
  return runReviewedMigrationTransaction(input, {
    reviewedMigrations: [pendingTraderMigration],
    readCatalog: readPendingTraderCatalog,
    errorPrefix,
  });
}

export const applyReviewedPrerequisites = reviewedMigrationAdapter({
  migrations: [pendingTraderMigration],
  workflowPaths: ['api/_fcunoIdentityFederation.js', 'api/_pendingTraderAccess.js', 'api/_missingNomBWeekly.js', 'src/pages/AdminControl.jsx'],
  transactMigration: runPendingTraderMigration,
  errorPrefix,
  credentialsPrefix: 'PENDING_TRADER',
  purpose: 'rapid_pending_trader_migration',
  requiredModule: 'admin',
});
