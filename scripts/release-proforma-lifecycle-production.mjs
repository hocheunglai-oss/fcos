import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { executeSharedMirror, preflightSharedMirrorPublication, sourceInventory } from './sync-salesforce-shared-repository.mjs';
import { canonical, digest, isDigest, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { applyExactReviewedMetadata } from './lib/rapid-release/exact-reviewed-metadata-operations.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { verifyProformaDateDeveeGithub, withProtectedProformaProductionOwner } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { liveSha } from './lib/rapid-release/proforma-date-devee-source.mjs';
import { assertQuietLifecycleOrg, readLifecycleNativeInventory } from './lib/rapid-release/proforma-lifecycle-native.mjs';
import { prepareLifecyclePromotionSource } from './lib/rapid-release/proforma-lifecycle-promotion-source.mjs';
import { assertLifecycleProductionRecoveryRun, lifecycleProductionDecision,
  lifecycleProductionWorkflow as workflow, readLifecycleQatReceipt } from './lib/rapid-release/proforma-lifecycle-qat-receipt.mjs';
import { fetchReviewedMirrorCommit, reviewedMirrorEnvironment } from './lib/rapid-release/proforma-pdf-mirror-source.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';

const releaseId = 'salesforce-buyer-proforma-lifecycle-production';
const id = value => /^[1-9]\d*$/u.test(value || '') && Number.isSafeInteger(Number(value));

async function readJournal(journal, fingerprint) {
  await journal.assertNoUnresolvedOtherRelease();
  const chain = await journal.read();
  check(chain.every(({ payload: { event, data } }, index) => event === 'release.prepared' && index === 0
    || event === 'salesforce.checkpoint' && data.fingerprint === fingerprint && data.stage === 'production'
      && ['validation', 'deployment'].includes(data.operation)), 'PROFORMA_LIFECYCLE_PRODUCTION_JOURNAL_CHANGED');
  check(pendingOperations(chain).every(({ data }) => data.job?.id), 'PROFORMA_LIFECYCLE_PRODUCTION_ORIGINAL_JOB_REQUIRED');
  return chain;
}

async function run(args, env, cwd) {
  check(!args.length || args.length === 1 && args[0] === '--preflight', 'PROFORMA_LIFECYCLE_PRODUCTION_COMMAND_REFUSED');
  check(id(env.FCOS_PROFORMA_LIFECYCLE_QAT_RUN) && id(env.FCOS_PROFORMA_LIFECYCLE_QAT_RECEIPT)
    && isDigest(env.FCOS_PROFORMA_LIFECYCLE_PRODUCTION_SCOPE), 'PROFORMA_LIFECYCLE_PRODUCTION_QAT_RECEIPT_REQUIRED');
  if (args.length) {
    check(!Object.keys(env).some(key => key.startsWith('FCOS_RAPID_SALESFORCE_')
      || key.startsWith('FCOS_RAPID_DATABASE_') || key === 'FCOS_RAPID_SUPABASE_ACCESS_TOKEN'),
    'PROFORMA_LIFECYCLE_PRODUCTION_PREFLIGHT_CREDENTIAL_SCOPE');
  }
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: liveSha, actions: true });
  await verifyProformaDateDeveeGithub(github, { actions: true });
  const adopted = await readLifecycleQatReceipt(github, {
    runId: Number(env.FCOS_PROFORMA_LIFECYCLE_QAT_RUN), receiptId: Number(env.FCOS_PROFORMA_LIFECYCLE_QAT_RECEIPT),
    revision: env.GITHUB_SHA,
  });
  const review = { kind: releaseId + '/v1', revision: env.GITHUB_SHA, adopted };
  const fingerprint = digest(review);
  check(fingerprint === env.FCOS_PROFORMA_LIFECYCLE_PRODUCTION_SCOPE, 'PROFORMA_LIFECYCLE_PRODUCTION_SCOPE_CHANGED');
  const journal = new DeploymentJournal({ github, releaseId, manifestHash: fingerprint,
    actorIds: [41898282], otherReleaseActorIds: [41898282, 265701760] });
  await readJournal(journal, fingerprint);
  if (args.length) return { review, fingerprint };
  return withProtectedProformaProductionOwner({ env, cwd, scope: {
    workflow, job: 'production', fingerprint, sandboxMirrorAndQat: false,
    ...lifecycleProductionDecision(fingerprint),
  }, execute: async ({ runId, handoverId, assertOwner, ownerDigest }) => {
    const chain = await readJournal(journal, fingerprint);
    const bound = { review, fingerprint, handoverId };
    const binding = { ...bound, runId, ownerDigest };
    if (chain.length) {
      const original = chain[0].payload.data;
      check(Object.entries(bound).every(([key, value]) => canonical(original[key]) === canonical(value))
        && Number.isSafeInteger(original.runId) && original.runId > 0 && original.runId < runId,
      'PROFORMA_LIFECYCLE_PRODUCTION_ORIGINAL_OWNER_REQUIRED');
      const route = '/repos/' + targets().repository + '/actions/runs/' + original.runId;
      const [run, jobs, reviews] = await Promise.all([github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'),
        github.read(route + '/approvals')]);
      assertLifecycleProductionRecoveryRun({ run, jobs, reviews, runId: original.runId, revision: env.GITHUB_SHA, fingerprint });
    }
    const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-proforma-lifecycle-production-'));
    try {
      preflightSharedMirrorPublication(adopted.mirror);
      const mirrorEnv = reviewedMirrorEnvironment(env);
      const predecessor = fetchReviewedMirrorCommit(directory, adopted.review.mirror.commit, mirrorEnv);
      const prepared = prepareLifecyclePromotionSource({ cwd, mirrorCheckout: predecessor, directory: join(directory, 'reviewed') });
      const { source, metadataRoot } = prepared;
      const checkSource = () => check(sourceInventory(metadataRoot).sourceTreeHash === adopted.review.mirror.after,
        'PROFORMA_LIFECYCLE_PRODUCTION_MIRROR_SOURCE_CHANGED');
      const verifyMirror = () => executeSharedMirror({ mode: 'check', metadataRoot,
        expectedHead: adopted.mirror, assertPublicationCurrent: checkSource, proofResolver: inventory => {
          check(inventory.sourceTreeHash === adopted.review.mirror.after, 'PROFORMA_LIFECYCLE_PRODUCTION_MIRROR_SOURCE_CHANGED');
          return { sourceTreeHash: inventory.sourceTreeHash, releaseMode: 'reviewed-composite-devee-inventory-v1',
            deploymentJobId: adopted.review.devee.quickDeploy };
        } });
      verifyMirror();
      const auth = authenticateHostedSalesforce({ cwd: source.cwd, directory, onlyProductionForSigningRead: true,
        requireMirrorCredential: false, env: { ...env, HOME: directory } });
      const production = fcosSalesforceEnvironment('production');
      const provider = cliSalesforceProvider({ cwd: source.cwd, commandEnvironment: auth });
      provider.verifyIdentity(production);
      const readInventory = phase => readLifecycleNativeInventory({ directory, source, environment: production, auth, phase });
      const verifyOwner = async () => {
        const current = await assertOwner();
        check(ownerDigest === current, 'PROFORMA_LIFECYCLE_PRODUCTION_OWNER_CHANGED');
        preflightSharedMirrorPublication(adopted.mirror);
        return current;
      };
      if (!chain.length) {
        check(readInventory('before') === adopted.review.beforeDigest, 'PROFORMA_LIFECYCLE_PRODUCTION_PREIMAGE_CHANGED');
        await verifyOwner();
        await journal.append('release.prepared', binding, { expectedPreviousHash: null });
      }
      const result = await applyExactReviewedMetadata({ journal, provider, environment: production, plan: source.plan,
        fingerprint, readInventory, expected: source.plan.manifest, reportTerminalValidation: true,
        beforeDigest: adopted.review.beforeDigest, afterDigest: adopted.review.afterDigest,
        packageSha256: adopted.review.packageSha256, now: () => new Date(), assertOwner: async () => {
          const current = await verifyOwner();
          assertQuietLifecycleOrg({ environment: production, cwd: source.cwd, auth });
          return current;
        } });
      verifyMirror();
      await verifyOwner();
      check(!pendingOperations(await readJournal(journal, fingerprint)).length, 'PROFORMA_LIFECYCLE_PRODUCTION_UNRESOLVED_OPERATION');
      const receipt = await journal.append('release.complete', { ...binding, ...result, state: 'production_metadata_verified' });
      return { receiptId: receipt.id, ...result };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  } });
}

run(process.argv.slice(2), process.env, process.cwd()).then(result => console.log(JSON.stringify(result))).catch(error => {
  const reason = error.code || error.message;
  console.error(/^PROFORMA_[A-Z0-9_]+$/u.test(reason) ? reason : 'PROFORMA_LIFECYCLE_PRODUCTION_REFUSED');
  process.exitCode = 1;
});
