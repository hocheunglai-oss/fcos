import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { git, isSha, digest, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { lockOutlookDeveePilot, verifyOutlookDeveePilotCredentials } from './lib/rapid-release/outlook-devee-pilot-owner.mjs';
import { recoverOutlookDeveeExpiredScope } from './lib/rapid-release/outlook-devee-expired-scope-recovery.mjs';
import { outlookDeveeFixtureJournalId } from './lib/rapid-release/outlook-devee-pilot-lifecycle.mjs';
import { readOutlookPilotPlan } from './lib/rapid-release/outlook-devee-pilot-package.mjs';
import { outlookDeveeTransactionPlan } from './lib/rapid-release/outlook-devee-pilot-transaction.mjs';
import { verifyProformaDateDeveeGithub } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { assertPermanentHandover, githubClient, nativeWorkflowPath } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';

const controller = '379192cd4003f6b350dae3155a7d35d7b99afdd7';
const liveSha = '5add24401aa36a144452a3df217db0864ca150ce';
const releasePlanHash = '0fa44b24b6e51a4a6e2e4c2513f1161cd2a6091e12a0de266d4f73add766a816';
const fixtureHash = '5ff78f53d25078af6d835b444e813166158f8fa339c7c5746f55cdded86cac09';
const handover = 8642343796;
const handoverRun = 50129222577;
const originalRun = 50134462385;
const originalHead = '3f71190d3e967b2a64f8972cb0b345c4aa2102f4';
const fixtureId = 8642393765;
const caseId = 8642395356;
const scopeId = 'a18HF000002VEf3YAG';
const pilot = '005HF000006ZAaXYAW';
const expiry = Date.parse('2026-12-17T19:11:52.962Z');
const repositoryId = 1278654816;
const ownerId = 265701760;
const botId = 41898282;
const repo = '/repos/' + targets().repository;
const org = fcosSalesforceEnvironment('devee');
const work = '.github/workflows/fcos-outlook-devee-pilot-expired-scope.yml';
const originalWork = '.github/workflows/fcos-outlook-devee-pilot.yml';
const title = 'Clean up original FCOS DEVEE Outlook scope ' + fixtureId;
const gateName = 'fcos-salesforce-sandbox-release';
const owner = user => user?.id === ownerId && user.login === targets().account;

function verifyNativeRun({ run, jobs, branch, gate, reviews, contents, revision, blob, runId }) {
  const job = jobs?.jobs?.[0];
  check(run?.id === runId && run.repository?.id === repositoryId && run.repository.full_name === targets().repository
    && run.head_branch === 'main' && run.head_sha === revision && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && nativeWorkflowPath(run) === work && run.status === 'in_progress' && run.conclusion == null
    && run.display_title === title && owner(run.actor) && owner(run.triggering_actor)
    && jobs?.total_count === 1 && job?.name === 'cleanup-expired-scope' && job.run_id === runId
    && job.status === 'in_progress' && job.run_attempt === 1
    && branch?.protected === true && branch.commit.sha === revision
    && contents?.path === work && contents.type === 'file' && contents.sha === blob
    && gate?.name === gateName && Number.isSafeInteger(gate.id) && gate.id !== 23178773471
    && gate.can_admins_bypass === false && gate.deployment_branch_policy?.protected_branches === true
    && !gate.protection_rules?.some(rule => rule.type === 'required_reviewers') && Array.isArray(reviews) && reviews.length === 0,
  'OUTLOOK_EXPIRED_SCOPE_NATIVE_OWNER_CHANGED');
}

async function verifyOriginal(github, baseline, fixturePlan) {
  const path = repo + '/actions/runs/' + originalRun;
  const [run, jobs, contents, fixture, enrolled] = await Promise.all([
    github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'),
    github.read(repo + '/contents/' + originalWork + '?ref=' + originalHead),
    github.read(repo + '/deployments/' + fixtureId), github.read(repo + '/deployments/' + caseId),
  ]);
  check(run?.id === originalRun && run.repository?.id === repositoryId
    && run.head_sha === originalHead && run.head_branch === 'main' && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && nativeWorkflowPath(run) === originalWork && run.status === 'completed' && run.conclusion === 'failure'
    && run.display_title === 'FCOS Outlook DEVEE pilot arm ' + fixtureHash && owner(run.actor) && owner(run.triggering_actor)
    && contents.path === originalWork && contents.sha === git(baseline, ['rev-parse', controller + ':' + originalWork])
    && jobs.total_count === 2 && jobs.jobs.every(job => job.run_attempt === 1 && job.run_id === originalRun)
    && jobs.jobs.some(job => job.id === 154590681647 && job.name === 'pilot' && job.conclusion === 'failure'
      && job.steps?.some(step => step.name === 'Execute the exact protected DEVEE phase' && step.conclusion === 'failure')),
  'OUTLOOK_EXPIRED_SCOPE_ORIGINAL_RUN_CHANGED');
  check(fixture?.id === fixtureId && fixture.environment === 'fcos-outlook-devee-pilot-fixture-v1'
    && fixture.sha === liveSha && fixture.ref === liveSha && owner(fixture.creator)
    && fixture.payload.planHash === fixtureHash && fixture.payload.orgId === org.orgId && fixture.payload.pilotId === pilot
    && fixture.payload.expiresAt === expiry && fixture.payload.pilotWasActive === false && fixture.payload.cleanupPrepared === true
    && enrolled?.id === caseId && enrolled.environment === 'fcos-outlook-devee-rollback-case-v1'
    && enrolled.sha === liveSha && enrolled.ref === liveSha && owner(enrolled.creator) && enrolled.payload.fixtureReceiptId === fixtureId,
  'OUTLOOK_EXPIRED_SCOPE_ORIGINAL_RECEIPTS_CHANGED');
  const plan = outlookDeveeTransactionPlan(enrolled.payload.casePlan);
  check(digest(plan) === digest(enrolled.payload.casePlan) && plan.sourceKind === 'body' && plan.actorId === pilot
    && plan.expiresAt === expiry && plan.fixturePlanHash === fixtureHash && plan.bridgeDigest === fixturePlan.installedBridge,
  'OUTLOOK_EXPIRED_SCOPE_ORIGINAL_CASE_CHANGED');
  return plan;
}

async function main(env, cwd) {
  const revision = env.GITHUB_SHA, runId = Number(env.GITHUB_RUN_ID);
  const baseline = join(cwd, 'frozen-controller');
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_REPOSITORY_ID === String(repositoryId)
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_RUN_ATTEMPT === '1'
    && env.GITHUB_WORKFLOW_REF === targets().repository + '/' + work + '@refs/heads/main'
    && isSha(revision) && env.GITHUB_WORKFLOW_SHA === revision && Number.isSafeInteger(runId) && runId > 0
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true' && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(handover)
    && git(cwd, ['rev-parse', 'HEAD']) === revision && !git(cwd, ['status', '--porcelain', '--untracked-files=no'])
    && git(baseline, ['rev-parse', 'HEAD']) === controller && !git(baseline, ['status', '--porcelain', '--untracked-files=no']),
  'OUTLOOK_EXPIRED_SCOPE_PROTECTED_MAIN_REQUIRED');
  verifyOutlookDeveePilotCredentials(env);
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: liveSha, actions: true,
    fetchImpl: (url, options) => fetch(url, { ...options, cache: 'no-store' }) });
  await verifyProformaDateDeveeGithub(github, { actions: true });
  const root = join(baseline, 'scripts/lib/rapid-release/outlook-devee-pilot-payload');
  const fixturePlan = readOutlookPilotPlan(root);
  check(fixturePlan.hash === fixtureHash, 'OUTLOOK_EXPIRED_SCOPE_FROZEN_PACKAGE_CHANGED');
  const plan = await verifyOriginal(github, baseline, fixturePlan);
  const journal = new DeploymentJournal({ github, releaseId: outlookDeveeFixtureJournalId(fixturePlan, fixtureId),
    manifestHash: fixtureHash, actorIds: [botId], otherReleaseActorIds: [ownerId, botId] });
  const transactionJournal = new DeploymentJournal({ github, releaseId: 'outlook-devee-transaction-' + plan.hash.slice(0, 24),
    manifestHash: plan.hash, actorIds: [ownerId] });
  const blob = git(cwd, ['rev-parse', revision + ':' + work]);
  const { createOutlookPilotNative } = await import(pathToFileURL(join(baseline, 'scripts/lib/rapid-release/outlook-devee-pilot-native.mjs')).href);
  return withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    await lockOutlookDeveePilot(db);
    const verifyOwner = async () => {
      const path = repo + '/actions/runs/' + runId;
      const [run, jobs, branch, gate, reviews, contents, receipt, live] = await Promise.all([
        github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'), github.read(repo + '/branches/main'),
        github.read(repo + '/environments/' + gateName), github.read(path + '/approvals'),
        github.read(repo + '/contents/' + work + '?ref=' + revision), github.read(repo + '/deployments/' + handover),
        fetch(targets().origin + '/app-version.json', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) }),
      ]);
      verifyNativeRun({ run, jobs, branch, gate, reviews, contents, revision, blob, runId });
      check(receipt.id === handover && receipt.payload.planHash === releasePlanHash && receipt.payload.nativeReview.runId === handoverRun
        && live.ok && (await live.json()).commit === liveSha, 'OUTLOOK_EXPIRED_SCOPE_BASELINE_CHANGED');
      const coordinator = await verifyNativeHandoverDatabase(db, assertPermanentHandover(receipt, { controllerSha: controller }, ownerId));
      check(coordinator.databaseReceiptId === 298, 'OUTLOOK_EXPIRED_SCOPE_BASELINE_CHANGED');
      return digest({ controller, releasePlanHash, runId, revision, handover, scopeId, caseId });
    };
    await verifyOwner();
    await journal.assertNoUnresolvedOtherRelease();
    const directory = mkdtempSync(join(env.RUNNER_TEMP, 'outlook-devee-expired-scope-'));
    try {
      const commandEnvironment = authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory },
        onlyDeveeForPreparation: true, requireMirrorCredential: false });
      const native = createOutlookPilotNative({ root, cwd, commandEnvironment });
      native.verifyIdentity(org);
      const target = native.enrollmentProvider(org, pilot);
      const provider = {
        readIdentity: () => target.readIdentity(),
        readScopes: () => target.readScopes(),
        deleteScope: id => {
          check(id === scopeId, 'OUTLOOK_EXPIRED_SCOPE_ID_CHANGED');
          return target.deleteScope(id);
        },
      };
      const inventory = native.readInventory(org);
      check(inventory.bridgeDigest === fixturePlan.installedBridge && native.activeJobs().length === 0,
        'OUTLOOK_EXPIRED_SCOPE_DEVEE_PREIMAGE_CHANGED');
      const result = await recoverOutlookDeveeExpiredScope({ plan, journal, transactionJournal, provider, assertOwner: async () => {
        const ownerDigest = await verifyOwner();
        check(native.activeJobs().length === 0, 'OUTLOOK_EXPIRED_SCOPE_DEVEE_WRITER_ACTIVE');
        return ownerDigest;
      } });
      return { runId, originalRun, scopeId, deleted: true, receiptId: result.id };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.env, process.cwd()).then(value => console.log(JSON.stringify(value))).catch(error => {
    console.error(/^[A-Z_]+$/.test(error.code ?? '') ? error.code
      : /^[A-Z_]+$/.test(error.message ?? '') ? error.message : 'OUTLOOK_EXPIRED_SCOPE_RECOVERY_REFUSED');
    process.exitCode = 1;
  });
}
