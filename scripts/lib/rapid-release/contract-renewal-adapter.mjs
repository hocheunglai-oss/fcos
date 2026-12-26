import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';
import { readTermsCatalog } from './terms-pilot-adapter.mjs';

export const migration = Object.freeze({
  path: 'supabase/migrations/20261226000100_terms_claim_renewal.sql',
  digest: 'bf0b7fdd28fd79597d4e101e5c280dae809183d131a39f1ce27c4f6afe758709',
});
const errorPrefix = 'CONTRACT_RENEWAL';
export async function readCatalog(db) {
  const base = await readTermsCatalog(db);
  requireCondition(base.state === 'migrated', 'CONTRACT_REGISTER_BASE_REQUIRED');
  const { rows } = await db.query(`select p.prosecdef, p.pronargs, p.proconfig, p.proretset, p.prolang=(select oid from pg_language where lanname='sql') as language_ok,
    encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') as body,
    p.prorettype='public.terms_jobs'::regtype as result,
    has_function_privilege('service_role',p.oid,'EXECUTE') as service,
    has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE') as exposed,
    not exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x
      where x.grantee not in (p.proowner,'service_role'::regrole::oid)) as restricted
    from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='terms_claim_renewal'`);
  const [r] = rows;
  requireCondition(!rows.length || (rows.length === 1 && r.pronargs === 0 && r.prosecdef && r.proretset &&
    r.language_ok && r.service && r.result && !r.exposed && r.restricted &&
    digest(r.proconfig) === digest(['search_path=""']) &&
    r.body === '5c68ecebc2572e9e35941adefee9a61f91ca39cb763e2fc943e8621b4d274e3e'), 'CONTRACT_RENEWAL_CATALOG_DRIFT');
  return {state: r ? 'migrated' : 'baseline', evidenceDigest:digest({base,rows})};
}
export const transactMigration = input => runReviewedMigrationTransaction(input, {
  reviewedMigrations:[migration], readCatalog, errorPrefix,
});
export const applyReviewedPrerequisites = reviewedMigrationAdapter({
  migrations:[migration], workflowPaths:['api/_termsManagement.js','api/_contractRegister.js',
    'src/pages/TermsManagement.jsx','src/components/terms/ContractRegister.jsx'],
  transactMigration, errorPrefix, credentialsPrefix:'CONTRACT_RENEWAL',
  purpose:'rapid_contract_renewal_migration', requiredModule:'terms_management',
});
