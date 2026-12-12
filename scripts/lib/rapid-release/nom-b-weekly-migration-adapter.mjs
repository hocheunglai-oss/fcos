import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';

// Reviewed at application source cd45107b837ecc9642dfa78953c1f6f595338bde.
export const nomBWeeklyMigration = Object.freeze({
  path: 'supabase/migrations/20261201090000_missing_nom_b_weekly.sql',
  digest: 'a6930edeb46e3b721adeff1866f80d2317ca2c5c0b381c3c75c75bb4c4cfbd2b',
});

const catalogSql = `with target_tables as (
  select c.* from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname in ('missing_nom_b_weekly_snapshots','missing_nom_b_weekly_deliveries')
), target_functions as (
  select p.* from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('missing_nom_b_weekly_publish','missing_nom_b_weekly_claim','missing_nom_b_weekly_finish')
)
select
  to_regclass('public.email_sender_purposes') is not null
    and to_regclass('public.email_sender_routes') is not null
    and to_regclass('public.email_sender_mailboxes') is not null as dependencies,
  (select count(*)::int from public.email_sender_purposes where purpose_key='missing_nom_b_weekly') as purpose_count,
  (select count(*)::int from public.email_sender_routes where purpose_key='missing_nom_b_weekly') as route_count,
  (select count(*)::int from public.email_sender_purposes where purpose_key='missing_nom_b_weekly'
    and label='Missing Nom B weekly report' and description='Weekly internal report of missing Buyer Nom B files.'
    and module_id='dashboard' and sort_order=26) as purpose_valid,
  (select count(*)::int from public.email_sender_routes r where r.purpose_key='missing_nom_b_weekly'
    and (r.mailbox_id is null or exists (select 1 from public.email_sender_routes inherited
      join public.email_sender_mailboxes m on m.id=inherited.mailbox_id
      where inherited.purpose_key='missing_nom_b_reminders' and m.id=r.mailbox_id
        and m.active and m.verification_state='verified'))) as route_valid,
  (select coalesce(jsonb_object_agg(c.relname, jsonb_build_object(
    'ordinary',c.relkind='r', 'rls',c.relrowsecurity,
    'effectiveSafe', not exists(select 1 from unnest(array['anon','authenticated']) role_name
      where has_table_privilege(role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        or has_any_column_privilege(role_name,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))
      and has_table_privilege('service_role',c.oid,'SELECT')
      and not has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and not has_any_column_privilege('service_role',c.oid,'INSERT,UPDATE,REFERENCES'),
    'acl', coalesce((select jsonb_agg(jsonb_build_array(coalesce(r.rolname,'PUBLIC'),a.privilege_type,a.is_grantable)
      order by coalesce(r.rolname,'PUBLIC'),a.privilege_type) from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
      left join pg_roles r on r.oid=a.grantee where a.grantee<>c.relowner), '[]'::jsonb),
    'columnAclEmpty', not exists(select 1 from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped and a.attacl is not null),
    'policies', (select coalesce(jsonb_agg(jsonb_build_array(p.polname,p.polcmd,p.polpermissive,
      (select array_agg(coalesce(r.rolname,'PUBLIC') order by coalesce(r.rolname,'PUBLIC')) from unnest(p.polroles) roleid left join pg_roles r on r.oid=roleid),
      pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) order by p.polname),'[]'::jsonb)
      from pg_policy p where p.polrelid=c.oid)
  )), '{}'::jsonb) from target_tables c) as tables,
  (select coalesce(jsonb_agg(jsonb_build_object('name',p.proname,'args',oidvectortypes(p.proargtypes),
    'return',case when p.prorettype='boolean'::regtype then 'boolean'
      when p.prorettype=to_regtype('public.missing_nom_b_weekly_deliveries') then 'missing_nom_b_weekly_deliveries' else 'unexpected' end,
    'setReturning',p.proretset,'effectiveSafe',not has_function_privilege('anon',p.oid,'EXECUTE')
      and not has_function_privilege('authenticated',p.oid,'EXECUTE')
      and has_function_privilege('service_role',p.oid,'EXECUTE'), 'definer',p.prosecdef,'config',p.proconfig,
    'acl',coalesce((select jsonb_agg(jsonb_build_array(coalesce(r.rolname,'PUBLIC'),a.privilege_type,a.is_grantable)
      order by coalesce(r.rolname,'PUBLIC'),a.privilege_type) from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      left join pg_roles r on r.oid=a.grantee where a.grantee<>p.proowner),'[]'::jsonb)) order by p.proname,p.oid),'[]'::jsonb)
    from target_functions p) as functions`;

const names = ['missing_nom_b_weekly_snapshots', 'missing_nom_b_weekly_deliveries'];
const expectedFunctions = [
  ['missing_nom_b_weekly_claim', 'date, uuid, integer', 'missing_nom_b_weekly_deliveries'],
  ['missing_nom_b_weekly_finish', 'date, uuid, uuid, text, text', 'boolean'],
  ['missing_nom_b_weekly_publish', 'date, jsonb, jsonb', 'boolean'],
].map(([name, args, result]) => ({ name, args, return: result, setReturning: name === 'missing_nom_b_weekly_claim', effectiveSafe: true, definer: true,
  config: ['search_path=pg_catalog, public'], acl: [['service_role', 'EXECUTE', false]] }));

export async function readNomBWeeklyCatalog(db) {
  const { rows: [state] } = await db.query(catalogSql);
  const check = condition => requireCondition(condition, 'NOM_B_WEEKLY_CATALOG_MISMATCH');
  check(state?.dependencies === true && state.tables && Array.isArray(state.functions)
    && Number.isInteger(state.purpose_count) && Number.isInteger(state.route_count));
  if (Object.keys(state.tables).length === 0 && state.functions.length === 0
    && state.purpose_count === 0 && state.route_count === 0) {
    return { state: 'baseline', evidenceDigest: digest(state) };
  }
  check(Object.keys(state.tables).length === 2 && digest(state.functions) === digest(expectedFunctions)
    && state.purpose_count === 1 && state.purpose_valid === 1 && state.route_count === 1 && state.route_valid === 1);
  for (const name of names) {
    const table = state.tables[name];
    check(table?.ordinary === true && table.rls === true && table.effectiveSafe === true && table.columnAclEmpty === true
      && digest(table.acl) === digest([['service_role', 'SELECT', false]])
      && digest(table.policies) === digest([[`${name}_service_read`, 'r', true, ['service_role'], 'true', null]]));
  }
  return { state: 'migrated', evidenceDigest: digest(state) };
}

export function runNomBWeeklyMigration(input) {
  return runReviewedMigrationTransaction(input, {
    reviewedMigrations: [nomBWeeklyMigration], readCatalog: readNomBWeeklyCatalog, errorPrefix: 'NOM_B_WEEKLY_MIGRATION',
  });
}

export const applyReviewedPrerequisites = reviewedMigrationAdapter({
  migrations: [nomBWeeklyMigration], workflowPaths: [], transactMigration: runNomBWeeklyMigration,
  errorPrefix: 'NOM_B_WEEKLY_MIGRATION', credentialsPrefix: 'NOM_B_WEEKLY',
  purpose: 'rapid_nom_b_weekly_migration', requiredModule: 'dashboard',
});
