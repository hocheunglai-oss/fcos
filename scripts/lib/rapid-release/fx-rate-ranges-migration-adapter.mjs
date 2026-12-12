import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';

// Reviewed at application source f88d67d2bcdf69cf262275c5a796320abfc0ae85.
export const fxRangeMigrations = Object.freeze([
  Object.freeze({
    path: 'supabase/migrations/20261130093753_company_fx_rate_ranges.sql',
    digest: 'c96643e00df8938dea0d7d8765d3421d34b36022113844c8e53584380d757f85',
    transactionEnvelope: true,
  }),
  Object.freeze({
    path: 'supabase/migrations/20261130094340_company_fx_warning_thresholds.sql',
    digest: '7bc041bb265d5b0bc989f1c24467d46721ef586dbda72c037b04797133c553d6',
    transactionEnvelope: true,
  }),
]);
const [rangesName, thresholdsName] = ['company_fx_rate_ranges', 'company_fx_warning_thresholds'];
const functionNames = [
  'company_fx_rate_ranges_check_actor', 'company_fx_rate_ranges_check_threshold',
  'company_fx_rate_ranges_protect', 'company_fx_warning_thresholds_append',
];
const rangeInputs = ['actor_user_id', 'effective_from', 'effective_to', 'id', 'pair', 'rate', 'reason',
  'reference_date', 'reference_rate', 'reference_status', 'warning_threshold_percent', 'warning_threshold_revision'];

const catalogSql = `with tables as (
  select c.* from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname::text=any($1::text[])
), functions as (
  select p.* from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname::text=any($2::text[])
)
select
  (select rolbypassrls from pg_roles where rolname='service_role')
    and has_column_privilege('service_role', to_regclass('public.user_profiles'), 'id', 'SELECT')
    and has_column_privilege('service_role', to_regclass('public.user_profiles'), 'active', 'SELECT')
    and has_any_column_privilege('service_role', to_regclass('public.user_profiles'), 'UPDATE') as "actorProfileAccess",
  (select coalesce(jsonb_object_agg(relname, jsonb_build_object(
    'ordinary', relkind='r', 'rls', relrowsecurity,
    'private', not exists(select 1 from unnest(array['anon','authenticated']) as roles(role)
      where has_table_privilege(role, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
         or has_any_column_privilege(role, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')),
    'serviceRead', has_table_privilege('service_role', c.oid, 'SELECT'),
    'serviceWriteDenied', not has_table_privilege('service_role', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
      and not has_any_column_privilege('service_role', c.oid, 'UPDATE, REFERENCES'),
    'columns', (select jsonb_object_agg(attname, attgenerated) from pg_attribute
      where attrelid=c.oid and attnum>0 and not attisdropped),
    'insertColumns', array(select attname::text from pg_attribute
      where attrelid=c.oid and attnum>0 and not attisdropped
        and has_column_privilege('service_role', c.oid, attnum, 'INSERT') order by attname),
    'constraints', (select jsonb_object_agg(conname, pg_get_constraintdef(oid)) from pg_constraint where conrelid=c.oid),
    'policies', (select count(*) from pg_policy where polrelid=c.oid),
    'lookupIndex', exists(select 1 from pg_index i join pg_class idx on idx.oid=i.indexrelid
      where i.indrelid=c.oid and idx.relname='company_fx_rate_ranges_pair_effective_from_idx'
        and i.indisvalid and i.indisready and pg_get_indexdef(i.indexrelid) like '% USING btree (pair, effective_from DESC)'),
    'triggers', (select jsonb_object_agg(t.tgname, jsonb_build_array(t.tgtype, t.tgenabled, n.nspname, p.proname))
      from pg_trigger t join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace
      where t.tgrelid=c.oid and not t.tgisinternal)
  )), '{}'::jsonb) from tables c) as tables,
  (select coalesce(jsonb_object_agg(proname, secure), '{}'::jsonb) from (
    select proname, count(*)=1 and bool_and(not prosecdef and pronargs=0 and prorettype='trigger'::regtype
      and proconfig=array['search_path=pg_catalog']
      and not has_function_privilege('anon', f.oid, 'EXECUTE')
      and not has_function_privilege('authenticated', f.oid, 'EXECUTE')
      and not has_function_privilege('service_role', f.oid, 'EXECUTE')) as secure
    from functions f group by proname
  ) verified) as functions`;

const expectedTriggers = {
  [rangesName]: {
    company_fx_rate_ranges_actor: [7, 'O', 'public', functionNames[0]],
    company_fx_rate_ranges_threshold: [7, 'O', 'public', functionNames[1]],
    company_fx_rate_ranges_immutable: [58, 'O', 'public', functionNames[2]],
  },
  [thresholdsName]: {
    company_fx_warning_thresholds_actor: [7, 'O', 'public', functionNames[0]],
    company_fx_warning_thresholds_append: [7, 'O', 'public', functionNames[3]],
    company_fx_warning_thresholds_immutable: [58, 'O', 'public', functionNames[2]],
  },
};
const expectedInputs = {
  [rangesName]: rangeInputs,
  [thresholdsName]: ['actor_user_id', 'previous_revision', 'threshold_percent'],
};
const expectedColumns = {
  [rangesName]: {
    ...Object.fromEntries([...rangeInputs, 'approved_at'].map(name => [name, ''])),
    variance_percent: 's', warning_triggered: 's',
  },
  [thresholdsName]: Object.fromEntries([...expectedInputs[thresholdsName], 'revision', 'changed_at'].map(name => [name, ''])),
};

export async function readFxRangeCatalog(db) {
  const { rows: [state] } = await db.query(catalogSql, [[rangesName, thresholdsName], functionNames]);
  const check = condition => requireCondition(condition, 'FX_RANGES_CATALOG_MISMATCH');
  check(state?.actorProfileAccess === true && state.tables && state.functions);
  if (Object.keys(state.tables).length === 0 && Object.keys(state.functions).length === 0) {
    return { state: 'baseline', evidenceDigest: digest(state) };
  }

  const { [rangesName]: ranges, [thresholdsName]: thresholds } = state.tables;
  check(ranges && thresholds && digest(state.functions) === digest(Object.fromEntries(functionNames.map(name => [name, true]))));
  for (const [name, table] of Object.entries(state.tables)) {
    check(table.ordinary && table.rls && table.private && table.serviceRead && table.serviceWriteDenied && table.policies === 0
      && digest(table.columns) === digest(expectedColumns[name])
      && digest(table.insertColumns) === digest(expectedInputs[name])
      && digest(table.triggers) === digest(expectedTriggers[name]));
  }
  for (const [name, pair] of [['eur_usd', 'EUR/USD'], ['usd_hkd', 'USD/HKD']]) {
    const definition = ranges.constraints?.[`company_fx_rate_ranges_${name}_no_overlap`];
    const [exclusion, predicate] = (definition || '').split(' WHERE ');
    check(exclusion === "EXCLUDE USING gist (daterange(effective_from, effective_to, '[]'::text) WITH &&)"
      && predicate?.replace(/^\(+|\)+$/gu, '') === `pair = '${pair}'::text`);
  }
  const boundToRevision = (definition, column) => definition?.replace('REFERENCES public.', 'REFERENCES ')
    === `FOREIGN KEY (${column}) REFERENCES company_fx_warning_thresholds(revision)`;
  check(ranges.lookupIndex && ranges.constraints?.company_fx_rate_ranges_pkey === 'PRIMARY KEY (id)'
    && boundToRevision(ranges.constraints?.company_fx_rate_ranges_warning_threshold_revision_fkey, 'warning_threshold_revision')
    && thresholds.constraints?.company_fx_warning_thresholds_pkey === 'PRIMARY KEY (revision)'
    && boundToRevision(thresholds.constraints?.company_fx_warning_thresholds_previous_revision_fkey, 'previous_revision'));
  return { state: 'migrated', evidenceDigest: digest(state) };
}

export function runFxRangeTransaction(input) {
  return runReviewedMigrationTransaction(input, {
    reviewedMigrations: fxRangeMigrations, readCatalog: readFxRangeCatalog, errorPrefix: 'FX_RANGES_MIGRATION',
  });
}

export const applyReviewedPrerequisites = reviewedMigrationAdapter({
  migrations: fxRangeMigrations, workflowPaths: [],
  transactMigration: runFxRangeTransaction, errorPrefix: 'FX_RANGES_MIGRATION',
  credentialsPrefix: 'FX_RANGES', purpose: 'rapid_fx_ranges_migration', requiredModule: 'settings',
});
