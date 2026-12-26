import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';

export const postInvoiceGmReasonMigration = Object.freeze({
  path: 'supabase/migrations/20261224031850_post_invoice_gm_reason_optional.sql',
  digest: 'bc4af0f6302fd735ee7a9eb7534d8bb3aadcc14081b538fff42591debcb7b936',
});

const errorPrefix = 'POST_INVOICE_GM_REASON_MIGRATION';
const baselineBody = '9e06ca68cc2b007bd0f5eb5325976afad37412b2f781f54db477dda369e10463';
const migratedBody = 'a05819a60a9881f9e3293a12bfbb719b9f9e530ae19329762569c247c278188f';
const catalogQuery = `select
  encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') as function_body,
  not p.prosecdef as invoker,
  p.proconfig = array['search_path=public, pg_temp'] as safe_path,
  p.prorettype = 'jsonb'::regtype as returns_jsonb,
  p.pronargdefaults = 1 and pg_get_expr(p.proargdefaults, 0) = 'NULL::text' as optional_reason,
  p.proargnames = array['p_stem_id', 'p_resolution', 'p_reference', 'p_note', 'p_expected_revision',
    'p_operation_id', 'p_request_fingerprint', 'p_actor_user_id', 'p_actor_email', 'p_override_reason'] as named_arguments,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as service_execute,
  not has_function_privilege('anon', p.oid, 'EXECUTE') as anon_denied,
  not has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_denied,
  not exists (
    select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
    where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
  ) as public_denied
  from pg_proc p where p.oid = to_regprocedure(
    'public.resolve_variable_charge_post_invoice_change(text,text,text,text,bigint,uuid,text,uuid,text,text)'
  )`;

export async function readPostInvoiceGmReasonCatalog(db) {
  const { rows: [row] } = await db.query(catalogQuery);
  requireCondition(row?.invoker && row.safe_path && row.returns_jsonb && row.optional_reason
    && row.named_arguments && row.service_execute && row.anon_denied && row.authenticated_denied && row.public_denied,
  `${errorPrefix}_ROLE_OR_FUNCTION_DRIFT`);
  requireCondition([baselineBody, migratedBody].includes(row.function_body), `${errorPrefix}_CATALOG_DRIFT`);
  return { state: row.function_body === baselineBody ? 'baseline' : 'migrated', evidenceDigest: digest(row) };
}

export function runPostInvoiceGmReasonMigration(input) {
  return runReviewedMigrationTransaction(input, {
    reviewedMigrations: [postInvoiceGmReasonMigration],
    readCatalog: readPostInvoiceGmReasonCatalog,
    errorPrefix,
  });
}

export const applyReviewedPrerequisites = reviewedMigrationAdapter({
  migrations: [postInvoiceGmReasonMigration],
  workflowPaths: ['api/_variableCharges.js', 'src/components/payments/VariableCharges.jsx'],
  transactMigration: runPostInvoiceGmReasonMigration,
  errorPrefix,
  credentialsPrefix: 'POST_INVOICE_GM_REASON',
  purpose: 'rapid_post_invoice_gm_reason_migration',
  requiredModule: 'buyer_invoices',
});
