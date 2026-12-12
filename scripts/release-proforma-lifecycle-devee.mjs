import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { digest, isDigest, isSha, requireCondition as check } from './lib/rapid-release/contract.mjs';
import { applyExactReviewedMetadata } from './lib/rapid-release/exact-reviewed-metadata-operations.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { verifyProformaDateDeveeGithub, withProtectedProformaSandboxOwner } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { liveSha } from './lib/rapid-release/proforma-date-devee-source.mjs';
import { lifecycleDeveeDecision, verifyLifecycleDeveeRecovery } from './lib/rapid-release/proforma-lifecycle-recovery.mjs';
import { readLifecyclePdfProduction } from './lib/rapid-release/proforma-lifecycle-prerequisite.mjs';
import { assertProformaLifecycleNativeInventory, lifecycleNativeBeforeDigest, lifecycleNativeAfterDigest } from './lib/rapid-release/proforma-lifecycle-inventory.mjs';
import { lifecycleCandidateSha, lifecycleBaselineSha, lifecycleConvertedPackageSha256, lifecyclePlanFingerprint,
  prepareProformaLifecycleSource } from './lib/rapid-release/proforma-lifecycle-source.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';

const botId = 41898282;
const workflow = '.github/workflows/fcos-proforma-lifecycle-devee.yml';
const journalFor = (github, fingerprint) => new DeploymentJournal({ github,
  releaseId: 'salesforce-buyer-proforma-lifecycle-devee', manifestHash: fingerprint,
  actorIds: [botId], otherReleaseActorIds: [265701760, botId] });
const inputId = value => /^[1-9]\d*$/u.test(value || '') && Number.isSafeInteger(Number(value));

async function readReleaseJournal(journal, fingerprint) {
  await journal.assertNoUnresolvedOtherRelease();
  const chain = await journal.read();
  check(chain.every(({ payload: { event, data } }) => event === 'release.prepared' || event === 'release.waiting'
    || event === 'salesforce.checkpoint' && data.stage === 'devee'
      && data.fingerprint === fingerprint && ['validation', 'deployment'].includes(data.operation)),
  'PROFORMA_LIFECYCLE_DEVEE_JOURNAL_SCOPE_CHANGED');
  check(!chain.some(row => row.payload.event === 'release.waiting'), 'PROFORMA_LIFECYCLE_DEVEE_ALREADY_COMPLETE');
  check(pendingOperations(chain).every(({ data }) => data.job?.id), 'PROFORMA_LIFECYCLE_DEVEE_ORIGINAL_JOB_REQUIRED');
  return chain;
}

function sf(args, cwd, auth, timeout = 60_000) {
  let response;
  try {
    response = JSON.parse(execFileSync('sf', [...args, '--json'], { cwd, env: auth, stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout }));
  } catch {
    throw Object.assign(new Error('PROFORMA_LIFECYCLE_DEVEE_CLI_FAILED'), { code: 'PROFORMA_LIFECYCLE_DEVEE_CLI_FAILED' });
  }
  check(response.status === 0, 'PROFORMA_LIFECYCLE_DEVEE_CLI_FAILED');
  return response.result;
}

function readNativeInventory({ directory, source, environment, auth, phase }) {
  const target = mkdtempSync(join(directory, 'native-inventory-'));
  try {
    cpSync(join(source.cwd, 'sfdx-project.json'), join(target, 'sfdx-project.json'));
    cpSync(join(source.cwd, 'package.xml'), join(target, 'package.xml'));
    mkdirSync(join(target, 'force-app'));
    const result = sf(['project', 'retrieve', 'start', '--target-org', environment.alias, '--manifest', 'package.xml',
      '--target-metadata-dir', 'native', '--unzip', '--wait', '5'], target, auth, 330_000);
    check(result?.done === true && result.success === true && result.status === 'Succeeded'
      && /^09S[A-Za-z0-9]{15}$/u.test(result.id), 'PROFORMA_LIFECYCLE_NATIVE_RETRIEVAL_FAILED');
    const root = join(target, 'native');
    const manifests = readdirSync(root, { recursive: true }).filter(file => file.endsWith('/package.xml') || file === 'package.xml');
    check(manifests.length === 1 && /^(?:unpackaged\/){1,2}package\.xml$/u.test(manifests[0]),
      'PROFORMA_LIFECYCLE_NATIVE_MANIFEST_CHANGED');
    const resourceRoot = join(root, manifests[0].slice(0, -'package.xml'.length));
    return assertProformaLifecycleNativeInventory({ directory: resourceRoot, phase, messages: result.messages || [] }).inventoryDigest;
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
}

function assertQuietDevee(environment, cwd, auth) {
  const query = "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 2";
  const result = sf(['data', 'query', '--use-tooling-api', '--target-org', environment.alias, '--query', query], cwd, auth);
  check(result.done === true && result.totalSize === 0 && result.records?.length === 0, 'PROFORMA_LIFECYCLE_OTHER_DEVEE_DEPLOYMENT_ACTIVE');
}

async function run(env, mode, cwd) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_RUN_ATTEMPT === '1'
    && isSha(env.GITHUB_SHA) && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA
    && inputId(env.FCOS_PROFORMA_PDF_PRODUCTION_RUN) && inputId(env.FCOS_PROFORMA_PDF_PRODUCTION_RECEIPT)
    && isDigest(env.FCOS_PROFORMA_LIFECYCLE_DEVEE_SCOPE), 'PROFORMA_LIFECYCLE_DEVEE_INPUT_REQUIRED');
  if (mode === 'preflight') check(!Object.keys(env).some(key => key.startsWith('FCOS_RAPID_SALESFORCE_')
    || key.startsWith('FCOS_RAPID_DATABASE_') || key === 'FCOS_RAPID_SUPABASE_ACCESS_TOKEN'),
  'PROFORMA_LIFECYCLE_DEVEE_PREFLIGHT_CREDENTIAL_SCOPE');

  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: liveSha, actions: true });
  await verifyProformaDateDeveeGithub(github, { actions: true });
  const pdf = await readLifecyclePdfProduction(github, {
    runId: Number(env.FCOS_PROFORMA_PDF_PRODUCTION_RUN), receiptId: Number(env.FCOS_PROFORMA_PDF_PRODUCTION_RECEIPT),
  });
  const resumeRun = Number(env.FCOS_PROFORMA_LIFECYCLE_DEVEE_RESUME_RUN || 0);
  check(resumeRun === 0 || inputId(env.FCOS_PROFORMA_LIFECYCLE_DEVEE_RESUME_RUN), 'PROFORMA_LIFECYCLE_DEVEE_RESUME_RUN_INVALID');
  const review = { kind: 'salesforce-buyer-proforma-lifecycle-devee/v1', revision: env.GITHUB_SHA,
    candidate: lifecycleCandidateSha, baseline: lifecycleBaselineSha, pdf, sourceFingerprint: lifecyclePlanFingerprint,
    packageSha256: lifecycleConvertedPackageSha256, beforeDigest: lifecycleNativeBeforeDigest, afterDigest: lifecycleNativeAfterDigest };
  const fingerprint = digest(review);
  check(fingerprint === env.FCOS_PROFORMA_LIFECYCLE_DEVEE_SCOPE, 'PROFORMA_LIFECYCLE_DEVEE_SCOPE_CHANGED');
  const journal = journalFor(github, fingerprint);
  const decision = lifecycleDeveeDecision(fingerprint, resumeRun);
  const inspectRecovery = async chain => {
    if (!resumeRun) {
      check(!chain.length, 'PROFORMA_LIFECYCLE_DEVEE_ORIGINAL_RUN_REQUIRED');
      return null;
    }
    return verifyLifecycleDeveeRecovery({ github, chain, review, fingerprint, resumeRun, currentRun: Number(env.GITHUB_RUN_ID) });
  };
  await inspectRecovery(await readReleaseJournal(journal, fingerprint));
  if (mode === 'preflight') return { fingerprint, ...review };

  return withProtectedProformaSandboxOwner({ env, cwd, scope: { workflow, job: 'devee',
    ...decision,
    sandboxMirrorAndQat: false, fingerprint,
  }, execute: async ({ runId, revision, handoverId, ownerDigest, assertOwner }) => {
    const recoveryFrom = await inspectRecovery(await readReleaseJournal(journal, fingerprint));
    const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-proforma-lifecycle-devee-'));
    try {
      const source = prepareProformaLifecycleSource({ cwd, directory: join(directory, 'redesign') });
      const auth = authenticateHostedSalesforce({ cwd: source.cwd, directory, env: { ...env, HOME: directory },
        onlyDeveeForPreparation: true, requireMirrorCredential: false });
      const environment = fcosSalesforceEnvironment('devee');
      const provider = cliSalesforceProvider({ cwd: source.cwd, commandEnvironment: auth });
      provider.verifyIdentity(environment);
      const readInventory = phase => readNativeInventory({ directory, source, environment, auth, phase });
      const binding = { runId, revision, handoverId, ownerDigest, fingerprint, review };
      if (!recoveryFrom) {
        check(readInventory('before') === review.beforeDigest, 'PROFORMA_LIFECYCLE_DEVEE_PREIMAGE_CHANGED');
        check(await assertOwner() === ownerDigest, 'PROFORMA_LIFECYCLE_DEVEE_OWNER_CHANGED');
        await journal.append('release.prepared', binding, { expectedPreviousHash: null });
      }
      const result = await applyExactReviewedMetadata({ journal, provider, environment, plan: source.plan, fingerprint, readInventory,
        expected: source.plan.manifest, beforeDigest: review.beforeDigest, afterDigest: review.afterDigest,
        packageSha256: review.packageSha256, now: () => new Date(), reportTerminalValidation: true, assertOwner: async () => {
          const current = await assertOwner();
          check(current === ownerDigest, 'PROFORMA_LIFECYCLE_DEVEE_OWNER_CHANGED');
          assertQuietDevee(environment, source.cwd, auth);
          return current;
        } });
      check(await assertOwner() === ownerDigest, 'PROFORMA_LIFECYCLE_DEVEE_OWNER_CHANGED');
      check(!pendingOperations(await readReleaseJournal(journal, fingerprint)).length, 'PROFORMA_LIFECYCLE_DEVEE_PENDING_OPERATION');
      const receipt = await journal.append('release.waiting', { ...binding, ...result, ...(recoveryFrom && { recoveryFrom }), state: 'awaiting_native_lifecycle_acceptance' });
      return { receiptId: receipt.id, ...result };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  } });
}

const args = process.argv.slice(2);
const mode = args.length === 1 && args[0] === '--preflight' ? 'preflight' : args.length === 0 ? 'execute' : '';
if (!mode) {
  console.error('PROFORMA_LIFECYCLE_DEVEE_COMMAND_REFUSED');
  process.exitCode = 1;
} else {
  run(process.env, mode, process.cwd()).then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(error.code || 'PROFORMA_LIFECYCLE_DEVEE_REFUSED');
    process.exitCode = 1;
  });
}
