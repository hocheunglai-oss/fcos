import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';

export const pairedGmReviewMigration = Object.freeze({
  path: 'supabase/migrations/20261218080000_variable_charge_paired_gm_review.sql',
  digest: '0aac4112a566c82cad42b4db563de9c7c78e70634f97291381d55187fea6758e',
});

const errorPrefix = 'VARIABLE_CHARGE_PAIRED_GM_MIGRATION';
const originalBody = '443efbf7c63ee346ba71d16d9d536c7e22995f9ee551c4b9efa8114b2e734bfc';
const migratedBody = 'e46ddc4361685ab58b9bc45f4259eaf75724974e42919064c1f600d58b927db5';
const eventTypes = [
  'synced', 'confirmation_invalidated', 'confirmed', 'gm_assignment_override',
  'post_invoice_change_detected', 'post_invoice_resolved', 'notification_state_changed',
  'side_assigned', 'side_taken_back', 'side_confirmed', 'side_invalidated', 'side_reopened',
];

const eventConstraint = (types) => `(event_type = ANY (ARRAY[${types.map((type) => `'${type}'::text`).join(', ')}]))`;
const catalogQuery = `select
  encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') as function_body,
  not p.prosecdef as invoker,
  p.proconfig = array['search_path=public, pg_temp'] as safe_path,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as service_execute,
  not has_function_privilege('anon', p.oid, 'EXECUTE') as anon_denied,
  not has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_denied,
  (select pg_get_expr(c.conbin, c.conrelid) from pg_constraint c
    where c.conrelid = 'public.variable_charge_events'::regclass
      and c.conname = 'variable_charge_events_event_type_check'
      and c.contype = 'c' and c.convalidated) as event_constraint
  from pg_proc p where p.oid = to_regprocedure(
    'public.record_variable_charge_side_confirmations(uuid,text,text,jsonb,uuid,text,text)'
  )`;

export async function readPairedGmReviewCatalog(db) {
  const { rows: [row] } = await db.query(catalogQuery);
  requireCondition(row?.invoker && row.safe_path && row.service_execute && row.anon_denied && row.authenticated_denied,
    `${errorPrefix}_ROLE_OR_FUNCTION_DRIFT`);
  const evidenceDigest = digest(row);
  if (row.function_body === originalBody && row.event_constraint === eventConstraint(eventTypes)) {
    return { state: 'baseline', evidenceDigest };
  }
  requireCondition(row.function_body === migratedBody
    && row.event_constraint === eventConstraint([...eventTypes, 'gm_review_both_started']),
  `${errorPrefix}_CATALOG_DRIFT`);
  return { state: 'migrated', evidenceDigest };
}

export function runPairedGmReviewMigration(input) {
  return runReviewedMigrationTransaction(input, {
    reviewedMigrations: [pairedGmReviewMigration],
    readCatalog: readPairedGmReviewCatalog,
    errorPrefix,
  });
}

export const applyReviewedPrerequisites = reviewedMigrationAdapter({
  migrations: [pairedGmReviewMigration],
  workflowPaths: ['api/_variableCharges.js', 'src/components/payments/VariableCharges.jsx'],
  transactMigration: runPairedGmReviewMigration,
  errorPrefix,
  credentialsPrefix: 'VARIABLE_CHARGE_PAIRED_GM',
  purpose: 'rapid_variable_charge_paired_gm_migration',
  requiredModule: 'buyer_invoices',
});
