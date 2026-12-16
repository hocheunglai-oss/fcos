import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';

export const emailRouterDestinationMigration = Object.freeze({
  path: 'supabase/migrations/20261216103000_emailrouter_destination_checks.sql',
  digest: '698457261beadf04262baf05b99170ebc0e18c8808e3af8a014b830fa62ca161',
  transactionEnvelope: true,
});

const errorPrefix = 'EMAIL_ROUTER_DESTINATION_MIGRATION';
const definitions = [
  ['destinations_display_name_check', '((display_name IS NULL) OR ((char_length(btrim(display_name)) >= 1) AND (char_length(btrim(display_name)) <= 255)))'],
  ['destinations_email_address_check', String.raw`((email_address IS NULL) OR ((email_address = lower(btrim(email_address))) AND (email_address ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'::text)))`],
  ['destinations_provider_directory_id_check', '((provider_directory_id IS NULL) OR ((char_length(btrim(provider_directory_id)) >= 1) AND (char_length(btrim(provider_directory_id)) <= 512)))'],
];
const catalogSql = `select conname, pg_get_expr(conbin, conrelid) as expression
  from pg_constraint
  where conrelid = 'emailrouter.destinations'::regclass
    and contype = 'c' and convalidated and not connoinherit
    and conname = any($1::text[])
  order by conname collate "C"`;
const ledgerSql = `select exists (
  select 1 from supabase_migrations.schema_migrations where version = '20261213144000'
) as draft_installed, max(version) as latest
from supabase_migrations.schema_migrations`;

export async function readEmailRouterDestinationCatalog(db) {
  const { rows: constraints } = await db.query(catalogSql, [definitions.map(([name]) => name)]);
  const { rows: [ledger] } = await db.query(ledgerSql);
  requireCondition(ledger?.draft_installed === false
    && ['20261216000100', '20261216103000'].includes(ledger.latest)
    && digest(constraints.map(({ conname, expression }) => [conname, expression])) === digest(definitions),
  `${errorPrefix}_CATALOG_MISMATCH`);
  return { state: 'unchanged', evidenceDigest: digest(constraints) };
}

export function runEmailRouterDestinationMigration(input) {
  return runReviewedMigrationTransaction(input, {
    reviewedMigrations: [emailRouterDestinationMigration],
    readCatalog: readEmailRouterDestinationCatalog,
    schemaEffect: 'preserve',
    errorPrefix,
  });
}

export const applyReviewedPrerequisites = reviewedMigrationAdapter({
  migrations: [emailRouterDestinationMigration],
  workflowPaths: ['scripts/verify-migrations.mjs'],
  transactMigration: runEmailRouterDestinationMigration,
  errorPrefix,
  credentialsPrefix: 'EMAIL_ROUTER_DESTINATION',
  purpose: 'rapid_email_router_destination_migration',
  requiredModule: 'email_router',
});
