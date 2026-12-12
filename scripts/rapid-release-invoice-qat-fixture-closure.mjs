import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { fcosConnectionProvider } from '../config/fcosConnections.js';
import { cliSalesforceProvider, loadReviewedSalesforcePlan } from './deploy-salesforce-reviewed-manifest.mjs';
import { executeSharedMirror } from './sync-salesforce-shared-repository.mjs';
import { assertReviewedJobReport, reviewedCheckpointInventory, reviewedJobExpectations, verifyReviewedOrgInventory } from './lib/salesforce-reviewed-release.mjs';
import { assertNativeHandoverState, nativeCompatibilityReader } from './lib/rapid-release/compatibility.mjs';
import { assertAuthorization, digest, git, isDigest, requireCondition as check, targets, validateManifest } from './lib/rapid-release/contract.mjs';
import { assertSmokeProof } from './lib/rapid-release/engine.mjs';
import { DeploymentJournal, pendingOperations, validateChain } from './lib/rapid-release/journal.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';

export const invoiceQatFixtureOriginal = Object.freeze({
  id: 47154804747, attempt: 2, jobId: 144461595255, handoverId: 8262427878,
  dispatcher: 'a96711888d3cf54331e15a171ce467123e7a3a58',
  controller: 'a96711888d3cf54331e15a171ce467123e7a3a58',
  candidate: '20e5035ca645e20eeffb08614baa32de7c004aaf',
  manifestHash: '98249ddf357a7c5fa7212e38e524f1e04656176ddc3e53e9d0315dfb6babf6f0',
  releaseId: 'rapid-20e5035c-fx-uat-native-invoice-replacement-bootstrap-recovery-devee-recovery',
  journalHead: '5ff9d40219b027ebbc0368e22d34fe4354d8a54eb40193706e8f248363480eed',
  fingerprint: '48e3ca4e239df286ed2745775f698f44beb5e3d857fae5b1e1c0ce9353fac8fa',
  sourceTreeHash: '21a28e107a473a4ea6d0ef6e3deb01c12011127aeeea5a8d879ed2c7793ae11e',
  stagedDeployment: 'dpl_CEZ9HHuZG88enHzHewg8e9bWRShk',
  stagedArtifactDigest: '27cb3a0929d7dcf92add5fe049bb57ba2d755441a717f7310abc56060812cdbf',
  deveeAdoptionReceiptId: 8262096458,
  deveeBootstrapCheckpointId: 8264060264, deveeValidationCheckpointId: 8264070644, deveeDeploymentCheckpointId: 8264080921,
  qatBootstrapCheckpointId: 8264222461, failedQatValidationCheckpointId: 8264468509, mirrorCheckpointId: 8264191361,
  deveeBootstrapJobId: '0AfHF000007MVSZ0A4', deveeValidationJobId: '0AfHF000007MbuY0AS', deveeDeploymentJobId: '0AfHF000007MbOJ0A0',
  qatBootstrapJobId: '0AfBh000006p1oDKAQ', failedQatValidationJobId: '0AfBh000006p1ppKAA',
  mirrorPullRequest: 9, mirrorCommit: '8fbbfe2b990a9c03ec3290689379bc9349b0bfe5',
});
const original = invoiceQatFixtureOriginal;
const originalRecords = [
  8262545360, 8262545818, 8262553209, 8262555046, 8262584717, 8262888962, 8263546451, 8263555204,
  8263582584, 8263583210, 8263583705, 8263605827, 8263625951, 8263642493, 8263645641, 8263649914,
  8263669276, 8263669826, 8264060264, 8264070644, 8264080921, 8264101574, 8264117154, 8264133050,
  8264136280, 8264138695, 8264161831, 8264191361, 8264219155, 8264220010, 8264222461, 8264248194,
  8264249579, 8264468509, 8264468889,
];
const bootstrapPackage = 'fb369d925441a25035ea32e1d153f71599ef98a6baa050297cc4bd0b9f2903fb';
const validationPackage = 'dd3c60c9222b902feea960814abce7a5c7597e989adc5339c9b1765d414f7a60';
const journalEnvironment = 'fcos-release-journal-v1';
const repository = '/repos/' + targets().repository;
const repositoryId = 1278654816;
const ownerId = 265701760;
const actionsId = 41898282;
const environment = 'fcos-production-release';
const environmentId = 23178773471;
const workflow = '.github/workflows/fcos-rapid-invoice-qat-fixture-closure.yml';
const title = 'Close FCOS invoice QAT validation 47154804747';
const operationId = original.releaseId + '-prerequisites';
const owner = user => user?.id === ownerId && user.login === targets().account;
const bot = user => user?.id === actionsId && user.login === 'github-actions[bot]';
const same = (a, b) => digest(a) === digest(b);
const approved = reviews => Array.isArray(reviews) && reviews.some(review => review.state === 'approved'
  && owner(review.user) && review.environments?.some(row => row.id === environmentId && row.name === environment));

function closureResult(evidenceDigest) {
  return {
    operationId, outcome: 'invoice_fx_qat_fixture_validation_failed', originalRunId: original.id,
    salesforceFingerprint: original.fingerprint, deveeBootstrapCheckpointId: original.deveeBootstrapCheckpointId,
    qatBootstrapCheckpointId: original.qatBootstrapCheckpointId,
    failedQatValidationCheckpointId: original.failedQatValidationCheckpointId, mirrorCheckpointId: original.mirrorCheckpointId,
    evidenceDigest,
  };
}

function verifyOriginalRun(run, jobs, approvals) {
  const expectedTitle = `FCOS rapid resume ${original.manifestHash} ${original.candidate}`;
  check(run?.id === original.id && run.run_attempt === original.attempt && run.status === 'completed' && run.conclusion === 'failure'
    && run.head_sha === original.dispatcher && run.repository?.id === repositoryId && run.repository.full_name === targets().repository
    && run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.display_title === expectedTitle
    && owner(run.actor) && owner(run.triggering_actor) && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml',
  'INVOICE_QAT_FIXTURE_CLOSURE_ORIGINAL_RUN_MISMATCH');
  const job = jobs?.jobs?.find(job => job.name === 'go-live');
  check(jobs?.total_count === 3 && jobs.jobs.length === 3 && job?.id === original.jobId
    && job.run_id === original.id && job.run_attempt === original.attempt && job.head_sha === original.dispatcher
    && job.status === 'completed' && job.conclusion === 'failure' && Date.parse(job.started_at) <= Date.parse(job.completed_at)
    && jobs.jobs.filter(row => row.name === 'go-live').length === 1
    && ['quality', 'stage-and-smoke'].every(name => jobs.jobs.some(row => row.name === name
      && row.status === 'completed' && row.conclusion === 'success' && row.run_id === original.id && row.run_attempt === original.attempt))
    && approved(approvals), 'INVOICE_QAT_FIXTURE_CLOSURE_ORIGINAL_APPROVAL_OR_JOBS_MISMATCH');
  return job;
}

function checkpoint(chain, index, id, stage, operation, jobId, packageSha256, validationId = null) {
  const row = chain[index];
  const data = row?.payload.data;
  check(row?.id === id && row.payload.event === 'salesforce.checkpoint' && data.stage === stage && data.operation === operation
    && data.outcome === 'resolved' && data.fingerprint === original.fingerprint && isDigest(data.evidenceDigest)
    && (!jobId || (data.job?.id === jobId && data.job.validationId === validationId && data.job.packageSha256 === packageSha256
      && Number.isFinite(Date.parse(data.job.submittedAt)))), 'INVOICE_QAT_FIXTURE_CLOSURE_CHECKPOINT_MISMATCH');
  return row;
}

export function verifyInvoiceQatFixtureClosure({ run, jobs, approvals, records }) {
  const goLive = verifyOriginalRun(run, jobs, approvals);
  const own = records.filter(row => row.payload?.releaseId === original.releaseId);
  const chain = validateChain(own, original.manifestHash, original.releaseId);
  const prior = chain.slice(0, originalRecords.length);
  const receipt = chain[originalRecords.length];
  check(chain.length === own.length && [originalRecords.length, originalRecords.length + 1].includes(chain.length)
    && originalRecords.every((id, index) => prior[index]?.id === id && bot(prior[index].creator))
    && chain.every(row => row.sha === original.candidate && row.ref === original.candidate && row.task === 'fcos-release-journal'
      && row.environment === journalEnvironment)
    && prior.at(-1).payload.recordHash === original.journalHead,
  'INVOICE_QAT_FIXTURE_CLOSURE_ORIGINAL_HEAD_CHANGED');
  const first = prior[0], last = prior.at(-1);
  const manifest = first.payload.data.manifest;
  const locator = manifest?.prerequisites?.plan;
  check(first.payload.event === 'release.prepared' && validateManifest(manifest) === original.manifestHash
    && manifest.controllerSha === original.controller && manifest.candidate.sha === original.candidate
    && manifest.selection.salesforce === true && manifest.selection.database === false
    && manifest.prerequisites.adapter === 'salesforce-reviewed-manifest' && locator.salesforceFingerprint === original.fingerprint
    && locator.salesforceSourceTreeHash === original.sourceTreeHash && locator.deveePromotionAdoptionReceiptId === original.deveeAdoptionReceiptId,
  'INVOICE_QAT_FIXTURE_CLOSURE_ORIGINAL_MANIFEST_CHANGED');
  const staged = prior[3].payload.data.result;
  check(prior[3].payload.event === 'stage.result' && prior[3].payload.data.outcome === 'applied' && staged?.sha === original.candidate
    && staged.id === original.stagedDeployment && staged.artifactDigest === original.stagedArtifactDigest && prior[5].payload.event === 'smoke.passed',
  'INVOICE_QAT_FIXTURE_CLOSURE_ORIGINAL_STAGE_CHANGED');
  assertSmokeProof(prior[5].payload.data, manifest, staged);
  const accepted = prior[6], intent = prior[7];
  const authorization = assertAuthorization(accepted.payload.data, manifest, staged, Date.parse(goLive.started_at));
  const request = { candidateSha: original.candidate, planDigest: digest(manifest.prerequisites) };
  check(accepted.payload.event === 'approval.accepted' && authorization.runId === original.id
    && intent.payload.event === 'prerequisites.intent' && same(intent.payload.data, { operationId, request, requestHash: digest(request) })
    && Date.parse(authorization.approvedAt) <= Date.parse(accepted.created_at)
    && Date.parse(accepted.created_at) <= Date.parse(intent.created_at)
    && Date.parse(intent.created_at) <= Date.parse(goLive.started_at)
    && Date.parse(goLive.started_at) <= Date.parse(prior[18].created_at)
    && Date.parse(last.created_at) <= Date.parse(goLive.completed_at)
    && last.payload.event === 'salesforce.checkpoint' && last.payload.data.stage === 'production'
    && last.payload.data.operation === 'restoration-checkpoint' && last.payload.data.outcome === 'evidence'
    && last.payload.data.fingerprint === original.fingerprint
    && prior.every(({ payload }) => !/^(?:promote\.|rollback\.|live\.|release\.complete|prerequisites\.(?:passed|database_submitting))/u.test(payload.event)
      && (payload.event !== 'salesforce.checkpoint' || payload.data.stage !== 'production' || payload.data.outcome === 'evidence')
      && (payload.event !== 'salesforce.checkpoint' || payload.data.stage !== 'qat' || payload.data.operation !== 'deployment')),
  'INVOICE_QAT_FIXTURE_CLOSURE_ORIGINAL_INTENT_CHANGED');
  const deveeBootstrap = checkpoint(prior, 18, original.deveeBootstrapCheckpointId,
    'devee', 'bootstrap', original.deveeBootstrapJobId, bootstrapPackage);
  const deveeValidation = checkpoint(prior, 19, original.deveeValidationCheckpointId,
    'devee', 'validation', original.deveeValidationJobId, validationPackage);
  const deveeDeployment = checkpoint(prior, 20, original.deveeDeploymentCheckpointId,
    'devee', 'deployment', original.deveeDeploymentJobId, undefined, original.deveeValidationJobId);
  const mirror = checkpoint(prior, 27, original.mirrorCheckpointId, 'shared_mirror', 'publication');
  const qatBootstrap = checkpoint(prior, 30, original.qatBootstrapCheckpointId, 'qat', 'bootstrap', original.qatBootstrapJobId, bootstrapPackage);
  const failedQatValidation = checkpoint(prior, 33, original.failedQatValidationCheckpointId,
    'qat', 'validation', original.failedQatValidationJobId, validationPackage);
  check(same(mirror.payload.data.mirror, { commit: original.mirrorCommit, pullRequest: original.mirrorPullRequest })
    && [deveeDeployment, mirror, qatBootstrap, failedQatValidation].every((row, index, rows) =>
      index === 0 || Date.parse(rows[index - 1].created_at) <= Date.parse(row.created_at)),
  'INVOICE_QAT_FIXTURE_CLOSURE_ORIGINAL_PROMOTION_ORDER_CHANGED');
  const pending = pendingOperations(chain);
  if (receipt) {
    check(owner(receipt.creator) && receipt.payload.event === 'prerequisites.result' && pending.length === 0
      && Date.parse(receipt.created_at) >= Date.parse(goLive.completed_at) && isDigest(receipt.payload.data.evidenceDigest)
      && same(receipt.payload.data, closureResult(receipt.payload.data.evidenceDigest)),
    'INVOICE_QAT_FIXTURE_CLOSURE_RECEIPT_CHANGED');
  } else {
    check(pending.length === 1 && pending[0].event === 'prerequisites.intent' && pending[0].data.operationId === operationId,
    'INVOICE_QAT_FIXTURE_CLOSURE_PENDING_OPERATIONS_CHANGED');
  }
  return { manifest, receipt, deveeBootstrap, qatBootstrap, failedQatValidation, mirror, deveeValidation, deveeDeployment, goLive };
}

export async function readInvoiceQatFixtureClosure(github) {
  const path = `${repository}/actions/runs/${original.id}`;
  const [run, jobs, approvals, records] = await Promise.all([
    github.read(path + '/attempts/' + original.attempt),
    github.read(path + '/attempts/' + original.attempt + '/jobs?per_page=100'),
    github.read(path + '/approvals'),
    github.pages(`${repository}/deployments?environment=${journalEnvironment}&sha=${original.candidate}&per_page=100`),
  ]);
  return verifyInvoiceQatFixtureClosure({ run, jobs, approvals, records });
}

async function verifyExecution(env, github) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '')
    && env.GITHUB_RUN_ATTEMPT === '1', 'INVOICE_QAT_FIXTURE_CLOSURE_HOSTED_OWNER_REQUIRED');
  const { user, repo } = await github.identity();
  check(owner(user) && repo.id === repositoryId && repo.default_branch === 'main' && repo.permissions?.admin === true,
    'INVOICE_QAT_FIXTURE_CLOSURE_GITHUB_OWNER_MISMATCH');
  const runId = Number(env.GITHUB_RUN_ID);
  const path = `${repository}/actions/runs/${runId}`;
  const statuses = ['queued', 'in_progress', 'waiting', 'requested', 'pending'];
  for (let sample = 0; sample < 4; sample += 1) {
    const [run, ...active] = await Promise.all([github.read(path), ...statuses.map(status =>
      github.read(`${repository}/actions/runs?status=${status}&per_page=100`))]);
    check(run.id === runId && run.run_attempt === 1 && run.event === 'workflow_dispatch'
      && owner(run.actor) && owner(run.triggering_actor) && run.repository?.id === repositoryId
      && nativeWorkflowPath(run) === workflow && run.display_title === title && run.head_branch === 'main'
      && run.head_sha === env.GITHUB_SHA, 'INVOICE_QAT_FIXTURE_CLOSURE_NATIVE_RUN_MISMATCH');
    check(active.every(page => Number.isSafeInteger(page.total_count) && Array.isArray(page.workflow_runs)
      && page.total_count === page.workflow_runs.length && page.total_count < 100),
    'INVOICE_QAT_FIXTURE_CLOSURE_QUEUE_INCOMPLETE');
    const exclusive = active.every(page => page.workflow_runs.every(row => row.id === runId));
    if (run.status === 'in_progress' && run.conclusion == null && exclusive) break;
    check(run.conclusion == null && statuses.includes(run.status), 'INVOICE_QAT_FIXTURE_CLOSURE_NATIVE_RUN_STOPPED');
    if (sample === 3) {
      check(exclusive, 'INVOICE_QAT_FIXTURE_CLOSURE_COMPETING_WORKFLOW');
      check(false, 'INVOICE_QAT_FIXTURE_CLOSURE_NATIVE_RUN_NOT_LIVE');
    }
    await delay(5000);
  }
  const [reviews, gate, branch, handover, enabled] = await Promise.all([
    github.read(path + '/approvals'), github.read(`${repository}/environments/${environment}`),
    github.read(repository + '/branches/main'), github.read(repository + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
    github.read(repository + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
  ]);
  check(gate.id === environmentId && gate.name === environment && gate.can_admins_bypass === false
    && gate.protection_rules?.find(rule => rule.type === 'required_reviewers')?.reviewers?.some(row => owner(row.reviewer))
    && approved(reviews), 'INVOICE_QAT_FIXTURE_CLOSURE_REVIEW_MISMATCH');
  check(branch.protected && branch.commit.sha === env.GITHUB_SHA && git(process.cwd(), ['rev-parse', 'HEAD']) === env.GITHUB_SHA
    && handover.value === String(original.handoverId) && enabled.value === 'true',
  'INVOICE_QAT_FIXTURE_CLOSURE_PROTECTED_SOURCE_MISMATCH');
}

export function verifyInvoiceQatFailure(report, checkpoint, goLive) {
  const submitted = Date.parse(checkpoint.payload.data.job.submittedAt), created = Date.parse(report?.createdDate);
  const started = Date.parse(report?.startDate), completed = Date.parse(report?.completedDate);
  const failures = report?.details?.runTestResult?.failures;
  check(report?.id === original.failedQatValidationJobId && report.status === 'Failed'
    && report.done === true && report.success === false && report.checkOnly === true && report.rollbackOnError === true
    && report.numberComponentsTotal === 131 && report.numberComponentsDeployed === 131 && report.numberComponentErrors === 0
    && report.numberTestsTotal === 708 && report.numberTestsCompleted === 706 && report.numberTestErrors === 2
    && submitted - 30_000 <= created && created <= started && started <= completed && completed <= Date.parse(goLive.completed_at)
    && Array.isArray(failures) && failures.length === 2
    && failures.some(row => row.name === 'FcosTradeCurrencyV2InheritanceTest' && row.methodName === 'linkedChargeAndBdnRetainConfirmedFx'
      && row.message?.startsWith("System.QueryException: No such column 'Buyer_Invoice__c' on entity 'STEM_Extra_Cost__c'.")
      && row.stackTrace?.includes('Class.HongKongBasicCallingBundleService.synchronizeStemIds: line 85'))
    && failures.some(row => row.name === 'FcosTradeCurrencyV2Test' && row.methodName === 'fxEntryWithReadOnlyBuyerAccountCannotReviewOrConfirm'
      && row.message === 'System.AssertException: Assertion Failed: Expected: false, Actual: true'),
  'INVOICE_QAT_FIXTURE_CLOSURE_QAT_REPORT_MISMATCH');
  return { id: report.id, completedAt: report.completedDate, reportSha256: digest(report) };
}

async function phase(name, action) {
  console.log(JSON.stringify({ phase: name, status: 'checking' }));
  try {
    const result = await action();
    console.log(JSON.stringify({ phase: name, status: 'verified' }));
    return result;
  } catch (error) {
    if (typeof error?.code === 'string' && /^[A-Z][A-Z_]+$/u.test(error.code)) throw error;
    throw Error('INVOICE_QAT_FIXTURE_CLOSURE_' + name.toUpperCase() + '_FAILED');
  }
}

async function verifyPreimage({ env, github, history }) {
  const { manifest, deveeBootstrap, deveeValidation, deveeDeployment, qatBootstrap, failedQatValidation, goLive } = history;
  const baseline = await phase('live_baseline', async () => {
    const handover = assertPermanentHandover(await github.read(`${repository}/deployments/${original.handoverId}`), manifest, ownerId);
    const provider = vercelProvider({ manifest, env });
    const [live] = await Promise.all([
      nativeCompatibilityReader({ provider, env })({ manifest }),
      assertNativeHandoverState({ handover, env }),
      assertFrozenWorkflow({ github, controllerSha: original.controller, dispatcherSha: original.dispatcher }),
    ]);
    const { sha, currentDeploymentId: deploymentId, configurationDigest, schemaDigest } = live;
    const baseline = { sha, deploymentId, configurationDigest, schemaDigest };
    check(same(baseline, { sha: manifest.previous.sha, deploymentId: manifest.previous.deploymentId,
      configurationDigest: manifest.previous.configurationDigest, schemaDigest: manifest.previous.schemaDigest }),
    'INVOICE_QAT_FIXTURE_CLOSURE_LIVE_BASELINE_CHANGED');
    return baseline;
  });
  const cwd = join(process.cwd(), 'original-application');
  const policy = fcosConnectionProvider('salesforce');
  const plan = await phase('salesforce_source', () => {
    check(git(cwd, ['rev-parse', 'HEAD']) === original.candidate && !git(cwd, ['status', '--porcelain']),
      'INVOICE_QAT_FIXTURE_CLOSURE_APPLICATION_SOURCE_CHANGED');
    const locator = manifest.prerequisites.plan;
    const plan = loadReviewedSalesforcePlan({ cwd, policy, manifestPath: locator.salesforceManifestPath, reviewPath: locator.salesforceReviewPath });
    check(plan.fingerprint === original.fingerprint && plan.binding.sourceTreeHash === original.sourceTreeHash,
      'INVOICE_QAT_FIXTURE_CLOSURE_SALESFORCE_SOURCE_CHANGED');
    return plan;
  });
  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'invoice-qat-fixture-closure-'));
  try {
    const commandEnvironment = await phase('salesforce_identity', () =>
      authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory } }));
    const provider = cliSalesforceProvider({ cwd, policy, commandEnvironment });
    const [, qat, production] = policy.environments;
    const deveeProof = await phase('devee_jobs_and_final_inventory', async () => {
      const { verifySandboxPromotionJobs } = await import('./lib/rapid-release/salesforce-reviewed-adapter.mjs');
      const originals = [deveeBootstrap, deveeValidation, deveeDeployment];
      return verifySandboxPromotionJobs({ receipt: { id: original.id, sha: original.candidate,
        environment: journalEnvironment, payload: { kind: 'fcos_rapid_release_event', releaseId: original.releaseId,
          manifestHash: original.manifestHash } }, references: originals.map(row => row.id), originals, reviewed: plan,
        provider, now: () => new Date() });
    });
    const mirror = await phase('shared_mirror', () => {
      const report = executeSharedMirror({ mode: 'check', metadataRoot: join(cwd, policy.publication.sourceRoot),
        expectedHead: { commit: original.mirrorCommit, pullRequest: original.mirrorPullRequest }, proofResolver(inventory) {
          check(inventory.sourceTreeHash === plan.binding.sourceTreeHash,
            'INVOICE_QAT_FIXTURE_CLOSURE_MIRROR_SOURCE_CHANGED');
          return { sourceTreeHash: inventory.sourceTreeHash, deploymentJobId: original.deveeDeploymentJobId,
            verifiedAt: deveeProof.at(-1).record.verifiedAt };
        } });
      check(report.commit === original.mirrorCommit && report.pullRequest?.number === original.mirrorPullRequest
        && report.sourceTreeHash === original.sourceTreeHash && report.sourceDeploymentJobId === original.deveeDeploymentJobId,
      'INVOICE_QAT_FIXTURE_CLOSURE_MIRROR_CHANGED');
      return { commit: report.commit, pullRequest: report.pullRequest.number, sourceTreeHash: report.sourceTreeHash };
    });
    const qatJobs = await phase('qat_original_jobs', async () => {
      await provider.verifyIdentity(qat);
      for (const [prepare, originalJob] of [[provider.prepareBootstrap, qatBootstrap], [provider.prepareValidation, failedQatValidation]]) {
        const prepared = await prepare(qat, plan);
        try {
          check(prepared.packageSha256 === originalJob.payload.data.job.packageSha256,
            'INVOICE_QAT_FIXTURE_CLOSURE_QAT_PACKAGE_CHANGED');
        } finally { await prepared.cleanup(); }
      }
      const bootstrapReport = await provider.report(qat, original.qatBootstrapJobId);
      const bootstrap = assertReviewedJobReport(bootstrapReport, { environment: qat, jobId: original.qatBootstrapJobId,
        ...reviewedJobExpectations(plan, qat, 'bootstrap') });
      check(Date.parse(qatBootstrap.payload.data.job.submittedAt) - 30_000 <= Date.parse(bootstrap.completedAt)
        && Date.parse(bootstrap.completedAt) <= Date.parse(qatBootstrap.created_at),
      'INVOICE_QAT_FIXTURE_CLOSURE_QAT_BOOTSTRAP_TIMING_CHANGED');
      const failed = verifyInvoiceQatFailure(await provider.report(qat, original.failedQatValidationJobId), failedQatValidation, goLive);
      return { bootstrap: bootstrap.reportSha256, failed };
    });
    const inventories = {};
    for (const [target, expectedStage, phaseName] of [[qat, { bootstrap: { status: 'Succeeded' } }, 'qat_bootstrap_inventory'],
      [production, {}, 'production_baseline_inventory']]) {
      inventories[target.key] = await phase(phaseName, async () => {
        const proof = await verifyReviewedOrgInventory({ provider, environment: target, plan,
          expected: reviewedCheckpointInventory(plan, expectedStage, target.key) });
        return proof.evidenceSha256;
      });
    }
    return { baseline, devee: deveeProof.map(job => job.record.recoveredEvidenceDigest), mirror, qatJobs, inventories };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function main(env) {
  const github = githubClient({
    token: env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN, candidateSha: original.candidate, actions: false,
    fetchImpl: (url, options) => options.method === 'GET' ? fetch(url, { ...options, cache: 'no-store' }) : fetch(url, options),
  });
  await phase('protected_execution', () => verifyExecution(env, github));
  const history = await phase('original_journal', () => readInvoiceQatFixtureClosure(github));
  if (history.receipt) return { originalRunId: original.id, receiptId: history.receipt.id, journalWrites: 0, providerWrites: 0 };
  const proof = await verifyPreimage({ env, github, history });
  await phase('protected_recheck', () => verifyExecution(env, github));
  const checked = await phase('journal_recheck', () => readInvoiceQatFixtureClosure(github));
  if (checked.receipt) return { originalRunId: original.id, receiptId: checked.receipt.id, journalWrites: 0, providerWrites: 0 };
  const journal = new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.manifestHash, actorIds: [ownerId, actionsId] });
  const result = closureResult(digest(proof));
  try { await journal.append('prerequisites.result', result, { expectedPreviousHash: original.journalHead }); }
  catch { /* A lost append acknowledgement is reconciled by readback only. */ }
  const { receipt } = await phase('closure_receipt', () => readInvoiceQatFixtureClosure(github));
  check(receipt && same(receipt.payload.data, result), 'INVOICE_QAT_FIXTURE_CLOSURE_APPEND_UNCERTAIN');
  return { originalRunId: original.id, receiptId: receipt.id, journalWrites: 1, providerWrites: 0 };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.env).then(value => console.log(JSON.stringify(value))).catch(error => {
    const code = error?.code || error?.message;
    console.error(/^(?:INVOICE_QAT_FIXTURE_CLOSURE|JOURNAL|GITHUB|SALESFORCE)_[A-Z_]+$/u.test(code)
      ? code : 'INVOICE_QAT_FIXTURE_CLOSURE_READBACK_FAILED');
    process.exitCode = 1;
  });
}
