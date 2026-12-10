import { applyExactReviewedMetadata } from './lib/rapid-release/exact-reviewed-metadata-operations.mjs';
import { prepareProformaPdfFixtureSource } from './lib/rapid-release/proforma-pdf-qat-fixture-source.mjs';
import { readProformaPdfFixtureInventory } from './lib/rapid-release/proforma-pdf-qat-fixture-inventory.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { executeSharedMirror, preflightSharedMirrorPublication } from './sync-salesforce-shared-repository.mjs';
import { canonical, digest, isDigest, isSha, requireCondition as check } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { verifyProformaDateDeveeGithub, withProtectedProformaProductionOwner } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { prepareProformaDateSource, liveSha } from './lib/rapid-release/proforma-date-devee-source.mjs';
import { readProformaPdfProductionInventory } from './lib/rapid-release/proforma-pdf-inventory.mjs';
import { applyVerifiedMirrorOnlySource, readMirrorInputs } from './lib/rapid-release/proforma-pdf-mirror-source.mjs';
import { prepareProformaPdfProduction } from './lib/rapid-release/proforma-pdf-production-operations.mjs';
import { proformaPdfProductionReview, readApprovedPdfSource } from './lib/rapid-release/proforma-pdf-production-review.mjs';
import { prepareProformaPdfPromotionSource } from './lib/rapid-release/proforma-pdf-promotion-source.mjs';
import { proformaPdfTestPlan } from './lib/rapid-release/proforma-pdf-qat-receipt.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';

const botId = 41898282;
const journalFor = (github, fingerprint) => new DeploymentJournal({ github, releaseId: 'salesforce-buyer-proforma-pdf-production',
  manifestHash: fingerprint, actorIds: [botId], otherReleaseActorIds: [265701760, botId] });
const inputId = value => /^[1-9]\d*$/u.test(value || '') && Number.isSafeInteger(Number(value));

async function readReleaseJournal(journal, fingerprint) {
  await journal.assertNoUnresolvedOtherRelease();
  const chain = await journal.read();
  check(chain.every(({ payload: { event, data } }) => event === 'release.prepared'
    || event === 'release.complete'
    || event === 'salesforce.checkpoint' && data.stage === 'production'
      && data.fingerprint === fingerprint && ['validation', 'deployment'].includes(data.operation)),
  'PROFORMA_PDF_PRODUCTION_JOURNAL_SCOPE_CHANGED');
  check(!chain.some(row => row.payload.event === 'release.complete'), 'PROFORMA_PDF_PRODUCTION_ALREADY_COMPLETE');
  check(pendingOperations(chain).every(({ data }) => data.job?.id), 'PROFORMA_PDF_PRODUCTION_ORIGINAL_JOB_REQUIRED');
  return chain;
}

function assertQuietProduction(environment, cwd, auth) {
  const query = "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 2";
  const result = JSON.parse(execFileSync('sf', ['data', 'query', '--use-tooling-api', '--target-org', environment.alias,
    '--query', query, '--json'], { cwd, env: auth, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }));
  check(result.status === 0 && result.result?.done === true && result.result.totalSize === 0
    && result.result.records?.length === 0, 'PROFORMA_PDF_PRODUCTION_OTHER_DEPLOYMENT_ACTIVE');
}

async function run(env, mode, cwd) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_RUN_ATTEMPT === '1'
    && isSha(env.GITHUB_SHA) && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA
    && inputId(env.FCOS_PROFORMA_QAT_RUN) && inputId(env.FCOS_PROFORMA_QAT_RECEIPT)
    && isDigest(env.FCOS_PROFORMA_PRODUCTION_SCOPE), 'PROFORMA_PDF_PRODUCTION_INPUT_REQUIRED');
  if (mode === 'preflight') check(!Object.keys(env).some(key => key.startsWith('FCOS_RAPID_SALESFORCE_')
    || key.startsWith('FCOS_RAPID_DATABASE_') || key === 'FCOS_RAPID_SUPABASE_ACCESS_TOKEN'),
  'PROFORMA_PDF_PRODUCTION_PREFLIGHT_CREDENTIAL_SCOPE');
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: liveSha, actions: true });
  await verifyProformaDateDeveeGithub(github, { actions: true });
  const original = { runId: Number(env.FCOS_PROFORMA_QAT_RUN), receiptId: Number(env.FCOS_PROFORMA_QAT_RECEIPT), expectedRevision: env.GITHUB_SHA };
  const adoption = await readApprovedPdfSource(github, original);
  const review = proformaPdfProductionReview(adoption, env.GITHUB_SHA);
  const fingerprint = digest(review);
  check(fingerprint === env.FCOS_PROFORMA_PRODUCTION_SCOPE, 'PROFORMA_PDF_PRODUCTION_APPROVAL_SCOPE_CHANGED');
  const journal = journalFor(github, fingerprint);
  await readReleaseJournal(journal, fingerprint);
  if (mode === 'preflight') return { fingerprint, ...review };

  return withProtectedProformaProductionOwner({ env, cwd, scope: {
    workflow: '.github/workflows/fcos-proforma-pdf-production.yml',
    title: 'FCOS buyer proforma PDF Production ' + fingerprint, job: 'production',
    approval: 'Approve FCOS buyer proforma PDF Production scope ' + fingerprint,
    sandboxMirrorAndQat: false, maxRunAgeMs: 24 * 60 * 60 * 1000, fingerprint,
  }, execute: async ({ runId, revision, handoverId, ownerDigest, assertOwner }) => {
    const chain = await readReleaseJournal(journal, fingerprint);
    const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-proforma-pdf-production-'));
    try {
      preflightSharedMirrorPublication(adoption.mirror);
      const { mirrorEnv, ...inputs } = readMirrorInputs(directory, cwd, env);
      prepareProformaDateSource({ cwd, directory: join(directory, 'date-source') });
      const source = prepareProformaPdfPromotionSource({ cwd, directory: join(directory, 'pdf-source'), ...inputs });
      applyVerifiedMirrorOnlySource({ directory, mirrorEnv, approvedMirror: adoption.mirror.commit, metadataRoot: source.postRoot });
      const corrected = adoption.corrected ? prepareProformaPdfFixtureSource({ cwd, directory: join(directory, 'corrected'), originalSource: source }) : null;
      const plan = corrected ? corrected.plans.qat : source.plan;
      const metadataRoot = corrected ? corrected.mirrorRoot : source.postRoot;
      plan.binding.testPlan = proformaPdfTestPlan;
      const checkMirror = () => executeSharedMirror({ mode: 'check', metadataRoot, expectedHead: adoption.mirror,
        proofResolver: inventory => {
          check(inventory.sourceTreeHash === adoption.finalHash, 'PROFORMA_PDF_PRODUCTION_MIRROR_SOURCE_CHANGED');
          return { sourceTreeHash: adoption.finalHash, releaseMode: 'reviewed-composite-devee-inventory-v1',
            deploymentJobId: adoption.deveeDeploymentJob ?? adoption.date.deploymentJob };
        } });
      checkMirror();
      const auth = authenticateHostedSalesforce({ cwd: plan.cwd, directory, env: { ...env, HOME: directory },
        onlyProductionForSigningRead: true, requireMirrorCredential: false });
      const environment = fcosSalesforceEnvironment('production');
      const provider = cliSalesforceProvider({ cwd: plan.cwd, commandEnvironment: auth });
      const readInventory = phase => corrected
        ? readProformaPdfFixtureInventory({ directory, source: corrected, environment, auth, phase, cwd, stage: 'production' }).inventoryDigest
        : readProformaPdfProductionInventory({ directory, source, environment, auth, phase }).inventoryDigest;
      provider.verifyIdentity(environment);

      const binding = { runId, revision, handoverId, ownerDigest, fingerprint, review };
      const prepared = chain.filter(row => row.payload.event === 'release.prepared');
      check(prepared.length <= 1 && (prepared.length === 0
        ? chain.length === 0 : canonical(prepared[0].payload.data) === canonical(binding)),
      'PROFORMA_PDF_PRODUCTION_INTENT_OWNER_CHANGED');
      if (!prepared.length) {
        check(readInventory('before') === review.beforeDigest, 'PROFORMA_PDF_PRODUCTION_PREIMAGE_CHANGED');
        check(await assertOwner() === ownerDigest, 'PROFORMA_PDF_PRODUCTION_OWNER_CHANGED');
        await journal.append('release.prepared', binding, { expectedPreviousHash: null });
      }
      const assertCurrentOwner = async () => {
        const current = await assertOwner();
        check(current === ownerDigest, 'PROFORMA_PDF_PRODUCTION_OWNER_CHANGED');
        preflightSharedMirrorPublication(adoption.mirror);
        assertQuietProduction(environment, plan.cwd, auth);
        return current;
      };
      const operation = { journal, provider, environment, plan, fingerprint, beforeDigest: review.beforeDigest,
        readInventory, assertOwner: assertCurrentOwner };
      const result = corrected ? await applyExactReviewedMetadata({ ...operation, afterDigest: review.afterDigest,
        expected: review.components, packageSha256: review.packageSha256, now: () => new Date(), reportTerminalValidation: true })
        : await prepareProformaPdfProduction({ ...operation, qatReceipt: adoption });
      check(await assertOwner() === ownerDigest, 'PROFORMA_PDF_PRODUCTION_OWNER_CHANGED');
      checkMirror();
      check(!pendingOperations(await readReleaseJournal(journal, fingerprint)).length, 'PROFORMA_PDF_PRODUCTION_PENDING_OPERATION');
      const receipt = await journal.append('release.complete', { ...binding, ...result, state: 'production_metadata_verified' });
      return { receiptId: receipt.id, ...result };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  } });
}

const args = process.argv.slice(2);
const mode = args.length === 1 && args[0] === '--preflight' ? 'preflight' : args.length === 0 ? 'execute' : '';
if (!mode) {
  console.error('PROFORMA_PDF_PRODUCTION_COMMAND_REFUSED');
  process.exitCode = 1;
} else {
  run(process.env, mode, process.cwd()).then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(error.code || 'PROFORMA_PDF_PRODUCTION_REFUSED');
    process.exitCode = 1;
  });
}
