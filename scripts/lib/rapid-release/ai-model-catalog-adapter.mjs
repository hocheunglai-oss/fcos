import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';

export const aiModelCatalogMigration = Object.freeze({
  path: 'supabase/migrations/20261216103100_ai_model_catalog.sql',
  digest: '2babfe5935c72b085ae1655d4385e9941e123e542abc937b1f95c865f0487635',
  transactionEnvelope: true,
});

const errorPrefix = 'AI_MODEL_CATALOG_MIGRATION';
const legacyModels = ['gpt-4o-mini-2024-07-18', 'gpt-5-mini-2025-08-07', 'gpt-5.6-luna',
  'gpt-5.6-terra', 'gpt-5.6-sol', 'gpt-6-astra'];
const addedModels = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra'];
const tables = ['dashboard_ai_settings', 'dashboard_ai_usage_events'];
const tableAcl = '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}';
const catalogQuery = `
  select
    (select max(version) from supabase_migrations.schema_migrations) as latest,
    exists(select 1 from supabase_migrations.schema_migrations where version = '20261213133000') as draft_installed,
    (select jsonb_agg(jsonb_build_array(r.relname, pg_get_expr(c.conbin,c.conrelid)) order by r.relname collate "C")
      from pg_constraint c join pg_class r on r.oid = c.conrelid
      where r.oid in ('public.dashboard_ai_settings'::regclass, 'public.dashboard_ai_usage_events'::regclass)
        and c.conname = r.relname || '_model_id_check' and c.contype = 'c' and c.convalidated
        and r.relrowsecurity and r.relacl::text = $1) as constraints,
    (select encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') from pg_proc p
      where p.oid = 'public.dashboard_ai_usage_summary(date)'::regprocedure
        and not p.prosecdef and p.provolatile = 's' and p.proacl::text = '{postgres=X/postgres,service_role=X/postgres}'
    ) as function_digest`;

function expectedConstraints(models) {
  return tables.map((table, index) => {
    const allowed = index === 0 ? ['auto', ...models] : models;
    return [table, `(model_id = ANY (ARRAY[${allowed.map(model => `'${model}'::text`).join(', ')}]))`];
  });
}

const baseline = {
  constraints: expectedConstraints(legacyModels),
  function_digest: '902637e4c75f967916ba30a235bb141005ca23d82ad25689b074581e65fe3c6c',
};
const migrated = {
  constraints: expectedConstraints([...legacyModels, ...addedModels]),
  function_digest: 'ba77d4e50a70e3ae72c86e5a955d5c7e5886434714d24d6972d05d1a26aee02c',
};

export async function readAiModelCatalog(db) {
  const { rows: [row] } = await db.query(catalogQuery, [tableAcl]);
  const evidenceDigest = digest({ constraints: row?.constraints, function_digest: row?.function_digest });
  const predecessor = row?.latest === '20261216103000';
  requireCondition(row?.draft_installed === false && (predecessor || row.latest === '20261216103100'),
    `${errorPrefix}_LEDGER_DRIFT`);
  if (predecessor && evidenceDigest === digest(baseline)) return { state: 'baseline', evidenceDigest };
  requireCondition(evidenceDigest === digest(migrated), `${errorPrefix}_CATALOG_DRIFT`);
  return { state: 'migrated', evidenceDigest };
}

export function runAiModelCatalogMigration(input) {
  return runReviewedMigrationTransaction(input, {
    reviewedMigrations: [aiModelCatalogMigration],
    readCatalog: readAiModelCatalog,
    errorPrefix,
  });
}

export const applyReviewedPrerequisites = reviewedMigrationAdapter({
  migrations: [aiModelCatalogMigration],
  workflowPaths: ['api/_aiModelRouting.js', 'shared/aiModelCatalog.js'],
  transactMigration: runAiModelCatalogMigration,
  errorPrefix,
  credentialsPrefix: 'AI_MODEL_CATALOG',
  purpose: 'rapid_ai_model_catalog_migration',
  requiredModule: 'settings',
});
