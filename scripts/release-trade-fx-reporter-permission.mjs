#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fcosConnectionIdentifier } from '../config/fcosConnections.js';
import { verifyTradeFxReporterPermissionRelease } from './qualify-trade-fx-reporter-permission.mjs';

const workflow = '.github/workflows/fcos-trade-fx-reporter-permission.yml';
const controllerSha = '87794fc3c863f8fcf56a20d12af78cd88d6b3b44';
const handoverId = 8302226111;
const repositoryId = 1278654816;
const workflowActorId = 41898282;
const environment = 'fcos-production-release';
const environmentId = 23178773471;
const approvalWindowMs = 86_400_000;
const releaseId = 'metadata-8d4529cc-trade-fx-reporter-permission';
const original = Object.freeze({
  runId: 47597245084,
  dispatcher: '0eeca84f184a48f1e7e3ce780d0b7a629337a4e7',
  manifestHash: 'fd3c5e83f864b2729c0c93c0ea39a10ad43dd209bd0e22f51115586d07771dbd',
  approvalId: 8319354890,
  intentId: 8319355057,
  deveeValidationId: 8319388834,
  deveeDeploymentId: 8319398916,
  mirrorIntentId: 8319407077,
  lastId: 8319418328,
  deploymentJob: '0AfHF000007N7ZR0A0',
  validationJob: '0AfHF000007N7Xp0AK',
  mirror: { commit: '8ce22beeb2648986e70c8dfc07fb9f7011e37e6c', pullRequest: 9 },
});
const candidatePin = {
  sha: '8d4529ccefe9b15ddab2bcaa93c4f633555f860f',
  sourceDigest: 'ec577e67f2f6ae2c53612f663eb650a5880bc5a11b4c947aa627569c9b9412ec',
  lockDigest: '9b3d6eb4824ea8688022b9ba249041e25c44b8cebc5443d59c55d8a2da5da378',
};
const baseline = {
  sha: '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead',
  buildId: '3db49929de1c347dc3e8c649eef0c8e35ddb718e8922d140471d81a6064d4197',
  deploymentId: 'dpl_CkxdTEzypv6R7L7HumJW6YvLrrAE',
  releaseId: 'rapid-61b883c04f0e-fx-runtime-continuation',
  manifestHash: '98d7c61e0c5c235547fe3fa4a28b7495119e15e11cae2175405ad900ae08fbd6',
  activationId: 8305031034,
  completionId: 8312522947,
  labelId: 8312554052,
};
const salesforceManifestPath = 'manifest/trade-fx-dedicated-cash-reporter/reader.xml';
const salesforceReviewPath = 'manifest/trade-fx-dedicated-cash-reporter/review.json';
const adapterId = 'salesforce-reviewed-manifest';
const writableStages = ['qat', 'production'];
const requiredProviderOperations = [
  'devee:validation', 'devee:deployment', 'shared_mirror:publication',
  'qat:validation', 'qat:deployment', 'production:validation', 'production:deployment',
];

export function requireReporterPermissionApproval({ run, jobs, gate, reviews, owner, dispatcher, runId, now }) {
  const isOwner = actor => actor?.id === owner.id && actor.login === owner.login;
  assert.ok(run.id === runId && run.run_attempt === 1 && run.head_sha === dispatcher
    && run.repository?.id === repositoryId && run.head_repository?.id === repositoryId
    && run.head_branch === 'main' && run.path?.split('@')[0] === workflow
    && run.status === 'in_progress' && run.event === 'workflow_dispatch'
    && isOwner(run.actor) && isOwner(run.triggering_actor), 'REPORTER_NATIVE_RUN_MISMATCH');
  assert.ok(jobs.total_count === 2 && jobs.jobs.length === 2
    && jobs.jobs.every(job => job.run_id === runId && job.run_attempt === 1 && job.head_sha === dispatcher)
    && jobs.jobs.some(job => job.name === 'qualify' && job.status === 'completed' && job.conclusion === 'success')
    && jobs.jobs.some(job => job.name === 'go-live-salesforce-only' && job.status === 'in_progress'),
  'REPORTER_NATIVE_JOB_MISMATCH');
  assert.ok(gate.id === environmentId && gate.name === environment && gate.can_admins_bypass === false
    && gate.protection_rules.some(rule => rule.type === 'required_reviewers'
      && rule.reviewers.some(entry => entry.type === 'User' && isOwner(entry.reviewer))), 'REPORTER_NATIVE_GATE_MISMATCH');
  assert.ok(reviews.some(review => review.state === 'approved' && isOwner(review.user)
    && review.environments.some(entry => entry.id === environmentId && entry.name === environment)),
  'REPORTER_NATIVE_APPROVAL_REQUIRED');
  const createdAt = Date.parse(run.created_at);
  assert.ok(createdAt <= now && now < createdAt + approvalWindowMs, 'REPORTER_APPROVAL_EXPIRED');
  return run.created_at;
}

export function requireReporterPermissionBaseline(chain, pendingOperations) {
  const activation = chain.find(row => row.id === baseline.activationId)?.payload;
  const completion = chain.find(row => row.id === baseline.completionId)?.payload;
  const label = chain.at(-1);
  assert.ok(activation?.event === 'production.activated' && activation.data.deploymentId === baseline.deploymentId
    && activation.data.buildId === baseline.buildId && activation.data.manifestHash === baseline.manifestHash
    && completion?.event === 'release.complete' && completion.data.deploymentId === baseline.deploymentId
    && completion.sequence > activation.sequence && label?.id === baseline.labelId
    && label.payload.event === 'label.published' && label.payload.sequence > completion.sequence
    && chain.every(row => row.creator?.id === workflowActorId && row.sha === baseline.sha), 'REPORTER_LIVE_JOURNAL_CHANGED');
  assert.deepEqual(label.payload.data, activation.data, 'REPORTER_LIVE_LABEL_CHANGED');
  assert.equal(pendingOperations(chain).length, 0, 'REPORTER_LIVE_OPERATION_UNRESOLVED');
}

export function isReporterPermissionOperation(binding, plan, orgIds) {
  return binding.fingerprint === plan.salesforceFingerprint
    && writableStages.includes(binding.stage) && binding.orgId === orgIds[binding.stage]
    && ['validation', 'deployment'].includes(binding.operation);
}

function assertReporterCheckpoint({ fingerprint, stage, operation }, plan) {
  assert.ok(fingerprint === plan.salesforceFingerprint
    && (requiredProviderOperations.includes(`${stage}:${operation}`)
      || ['devee', ...writableStages].includes(stage) && operation === 'inventory-checkpoint'
      || stage === 'production' && ['preparation', 'restoration-checkpoint'].includes(operation)),
  'REPORTER_SALESFORCE_CHECKPOINT_OUT_OF_SCOPE');
}

export function requireOriginalReporterMirrorRecovery(chain, run, pendingOperations) {
  const locate = id => chain.find(item => item.id === id)?.payload;
  const approval = locate(original.approvalId);
  const intent = locate(original.intentId);
  const deveeValidation = locate(original.deveeValidationId)?.data;
  const deveeDeployment = locate(original.deveeDeploymentId)?.data;
  const publication = locate(original.mirrorIntentId);
  assert.ok(run.id === original.runId && run.head_sha === original.dispatcher && run.run_attempt === 1
    && run.repository?.id === repositoryId && run.head_repository?.id === repositoryId
    && run.path?.split('@')[0] === workflow && run.event === 'workflow_dispatch'
    && run.status === 'completed' && run.conclusion === 'failure'
    && run.actor?.login === 'hocheunglai-oss' && run.actor?.id === 265701760
    && run.triggering_actor?.id === run.actor.id && run.triggering_actor?.login === run.actor.login,
  'REPORTER_RECOVERY_ORIGINAL_RUN_CHANGED');
  assert.ok(chain[0]?.id === original.approvalId && chain[1]?.id === original.intentId
    && chain.at(-1)?.id === original.lastId && chain.every(row => row.payload.manifestHash === original.manifestHash)
    && approval?.event === 'approval.accepted' && approval.data.runId === original.runId
    && approval.data.runAttempt === 1 && approval.data.nativeReviewVerified === true
    && intent?.event === 'prerequisites.intent' && intent.data.runId === original.runId
    && deveeValidation?.stage === 'devee' && deveeValidation.operation === 'validation'
    && deveeValidation.outcome === 'resolved' && deveeValidation.job?.id === original.validationJob
    && deveeDeployment?.stage === 'devee' && deveeDeployment.operation === 'deployment'
    && deveeDeployment.outcome === 'resolved' && deveeDeployment.job?.id === original.deploymentJob
    && deveeDeployment.job.validationId === original.validationJob
    && publication?.event === 'salesforce.checkpoint' && publication.data.stage === 'shared_mirror'
    && publication.data.operation === 'publication' && publication.data.outcome === 'pending',
  'REPORTER_RECOVERY_ORIGINAL_JOURNAL_CHANGED');
  const pending = pendingOperations(chain);
  assert.deepEqual(pending, [intent, publication].map(({ event, data }) => ({ event, data })),
    'REPORTER_RECOVERY_PENDING_SCOPE_CHANGED');
}

function verifyReporterPermissionResult(result, { manifestHash, plan }) {
  assert.ok(result.passed && result.manifestHash === manifestHash && result.backwardCompatible === true
    && result.salesforce.mirrorVerified === true && result.salesforce.fingerprint === plan.salesforceFingerprint
    && result.salesforce.sourceTreeHash === plan.salesforceSourceTreeHash
    && result.salesforce.order === 'devee-mirror-qat-production', 'REPORTER_SALESFORCE_RESULT_MISMATCH');
  const completed = result.completedOperations.map(operation => {
    assert.ok(operation.verified === true && operation.intentRecorded === true
      && /^[a-f0-9]{64}$/u.test(operation.evidenceDigest), 'REPORTER_SALESFORCE_RESULT_MISMATCH');
    return operation.operationId;
  });
  assert.deepEqual(completed, requiredProviderOperations.map(operation => `salesforce:${operation}`),
    'REPORTER_SALESFORCE_COMPLETION_SCOPE_MISMATCH');
}

export async function main(mode, env) {
  assert.ok(['qualify', 'apply'].includes(mode) && env.GITHUB_ACTIONS === 'true'
    && env.RUNNER_ENVIRONMENT === 'github-hosted', 'REPORTER_TRUSTED_ACTIONS_EXECUTION_REQUIRED');
  const controllerDirectory = resolve('controller');
  const candidateDirectory = resolve('salesforce-candidate');
  const controllerGit = args => execFileSync('git', args, { cwd: controllerDirectory, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  assert.equal(controllerGit(['rev-parse', 'HEAD']), controllerSha, 'REPORTER_CONTROLLER_SHA_MISMATCH');
  assert.equal(controllerGit(['status', '--porcelain']), '', 'REPORTER_CONTROLLER_DIRTY');
  const load = path => import(pathToFileURL(resolve(controllerDirectory, path)).href);
  const rapid = name => load(`scripts/lib/rapid-release/${name}.mjs`);
  const { digest, git, sourceSnapshot, targets } = await rapid('contract');
  const [providers, journals, salesforceSource] = await Promise.all([
    rapid('providers'), rapid('journal'), load('scripts/deploy-salesforce-reviewed-manifest.mjs'),
  ]);
  const { sha, sourceDigest, lockDigest } = sourceSnapshot(candidateDirectory);
  const candidate = { sha, sourceDigest, lockDigest };
  assert.deepEqual(candidate, candidatePin, 'REPORTER_CANDIDATE_MISMATCH');
  const reviewed = salesforceSource.loadReviewedSalesforcePlan({ cwd: candidateDirectory,
    manifestPath: salesforceManifestPath, reviewPath: salesforceReviewPath });
  const qualification = verifyTradeFxReporterPermissionRelease({ candidateSha: candidate.sha, reviewed });
  await salesforceSource.assertReviewedInputsUnchanged(reviewed, { cwd: candidateDirectory });
  salesforceSource.assertSalesforceProductionSettingCompatibility(candidateDirectory, reviewed);
  const plan = {
    salesforceManifestPath, salesforceReviewPath, salesforceFingerprint: qualification.packageFingerprint,
    salesforceSourceTreeHash: qualification.sourceTreeHash, backwardCompatible: true,
  };
  const registry = JSON.parse(readFileSync(resolve(controllerDirectory, 'config/rapid-release-adapters.json'), 'utf8'));
  const adapter = registry.adapters.find(entry => entry.id === adapterId);
  assert.ok(adapter?.status === 'qualified' && adapter.salesforce === true && adapter.database === false
    && adapter.path === 'scripts/lib/rapid-release/salesforce-reviewed-adapter.mjs'
    && digest(readFileSync(resolve(controllerDirectory, adapter.path))) === adapter.sourceDigest, 'REPORTER_ADAPTER_NOT_QUALIFIED');

  const pins = targets();
  const github = providers.githubClient({ token: env.GITHUB_TOKEN, candidateSha: candidate.sha, actions: true });
  const { user, repo } = await github.identity();
  assert.ok(env.GITHUB_REPOSITORY === pins.repository && env.GITHUB_REPOSITORY_ID === String(repositoryId)
    && repo.id === repositoryId && repo.default_branch === 'main' && repo.owner?.login === pins.account
    && user.id === workflowActorId && user.login === 'github-actions[bot]', 'REPORTER_REPOSITORY_MISMATCH');
  const dispatcher = git(resolve('.'), ['rev-parse', 'HEAD']);
  assert.equal(dispatcher, env.GITHUB_SHA, 'REPORTER_DISPATCHER_SHA_MISMATCH');
  const workflowBlob = git(resolve('.'), ['rev-parse', `${dispatcher}:${workflow}`]);
  assert.equal(git(resolve('.'), ['hash-object', workflow]), workflowBlob, 'REPORTER_DISPATCHER_WORKFLOW_CHANGED');
  const endpoint = `/repos/${pins.repository}`;
  const journalActors = { actorIds: [user.id], otherReleaseActorIds: [user.id, repo.owner.id] };
  const baselineJournal = new journals.DeploymentJournal({ ...journalActors, github: { ...github, candidateSha: baseline.sha },
    releaseId: baseline.releaseId, manifestHash: baseline.manifestHash });
  const verifyPublicLiveBuild = async () => {
    const response = await fetch(`${pins.origin}/app-version.json`, {
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000),
    });
    assert.equal(response.status, 200, 'REPORTER_LIVE_BUILD_READ_FAILED');
    const live = await response.json();
    assert.ok(live.commit === baseline.sha && live.buildId === baseline.buildId, 'REPORTER_LIVE_BUILD_CHANGED');
  };
  const [handover, liveChain] = await Promise.all([
    github.read(`${endpoint}/deployments/${handoverId}`), baselineJournal.read(), verifyPublicLiveBuild(),
  ]);
  assert.ok(handover.id === handoverId && handover.creator?.id === repo.owner.id, 'REPORTER_HANDOVER_MISMATCH');
  const permanentHandover = providers.assertPermanentHandover(handover, { controllerSha }, repo.owner.id);
  const nativeReview = permanentHandover.nativeReview;
  const handoverWorkflow = await github.read(`${endpoint}/contents/${nativeReview.workflowPath}?ref=${controllerSha}`);
  assert.equal(handoverWorkflow.sha, nativeReview.workflowBlobSha, 'REPORTER_HANDOVER_WORKFLOW_MISMATCH');
  requireReporterPermissionBaseline(liveChain, journals.pendingOperations);

  const originalWorkflow = await github.read(endpoint + '/contents/' + workflow + '?ref=' + original.dispatcher);
  assert.ok(originalWorkflow.type === 'file' && /^[a-f0-9]{40}$/u.test(originalWorkflow.sha),
    'REPORTER_RECOVERY_ORIGINAL_WORKFLOW_MISMATCH');
  const manifest = {
    kind: 'fcos-reviewed-trade-fx-reporter-permission/v1', releaseId, candidate, controllerSha, handoverId,
    baseline, dispatcher: original.dispatcher, workflow, workflowBlob: originalWorkflow.sha, environmentId, selection: { salesforce: true, database: false },
    prerequisites: { adapter: adapterId, plan },
    effect: 'deploy-reporter-permission-metadata-only',
  };
  const manifestHash = digest(manifest);
  const journal = new journals.DeploymentJournal({ ...journalActors, github, releaseId, manifestHash });
  assert.equal(manifestHash, original.manifestHash, 'REPORTER_RECOVERY_MANIFEST_CHANGED');
  const originalRun = await github.read(endpoint + '/actions/runs/' + original.runId);
  const verifyOriginal = chain => requireOriginalReporterMirrorRecovery(chain, originalRun, journals.pendingOperations);
  verifyOriginal(await journal.read());
  const scopeDigest = digest({ manifestHash, dispatcher, workflowBlob, original });
  if (mode === 'qualify') {
    appendFileSync(env.GITHUB_OUTPUT, `scope_digest=${scopeDigest}\n`);
    console.log(`Qualified ${qualification.component} at ${candidate.sha} with scope ${manifestHash}.`);
    return;
  }

  assert.ok(env.GITHUB_JOB === 'go-live' && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_WORKFLOW_REF === `${pins.repository}/${workflow}@refs/heads/main` && env.GITHUB_WORKFLOW_SHA === dispatcher
    && env.GITHUB_RUN_ATTEMPT === '1' && env.FCOS_RAPID_RELEASE_ENABLED === 'true'
    && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(handoverId) && env.TRADE_FX_REPORTER_QUALIFIED_SCOPE === scopeDigest,
  'REPORTER_PROTECTED_DISPATCH_REQUIRED');
  const runId = Number(env.GITHUB_RUN_ID);
  assert.ok(/^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID) && Number.isSafeInteger(runId), 'REPORTER_RUN_ID_MISMATCH');
  const runPath = `${endpoint}/actions/runs/${runId}`;
  const branch = await github.read(`${endpoint}/branches/main`);
  const nativeWorkflow = await github.read(`${endpoint}/contents/${workflow}?ref=${dispatcher}`);
  assert.ok(branch.name === 'main' && branch.protected === true && branch.commit?.sha === dispatcher
    && nativeWorkflow.type === 'file' && nativeWorkflow.sha === workflowBlob, 'REPORTER_PROTECTED_WORKFLOW_CHANGED');

  const requireNativeApproval = async () => {
    const [run, jobs, gate, reviews] = await Promise.all([
      github.read(runPath), github.read(`${runPath}/attempts/1/jobs?per_page=100`),
      github.read(`${endpoint}/environments/${environment}`), github.read(`${runPath}/approvals`),
    ]);
    return requireReporterPermissionApproval({ run, jobs, gate, reviews, owner: repo.owner, dispatcher, runId, now: Date.now() });
  };
  const approvedAt = await requireNativeApproval();
  const approval = {
    manifestHash, nativeReviewVerified: true, reviewer: repo.owner.login, approvedAt,
    runId, runAttempt: 1, environment, effect: manifest.effect, dispatcherSha: dispatcher,
    candidateSha: candidate.sha, fingerprint: plan.salesforceFingerprint,
  };
  const [compatibility, metadata, mirror] = await Promise.all([
    rapid('compatibility'), rapid('salesforce-reviewed-adapter'), load('scripts/sync-salesforce-shared-repository.mjs'),
  ]);
  assert.ok(!env.FCOS_RAPID_SUPABASE_ACCESS_TOKEN && env.FCOS_RAPID_DATABASE_URL
    && decodeURIComponent(new URL(env.FCOS_RAPID_DATABASE_URL).username)
      === fcosConnectionIdentifier('supabase', 'Database release read-only user'), 'REPORTER_READ_ONLY_DATABASE_CREDENTIAL_REQUIRED');
  assert.ok(env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN?.trim(), 'REPORTER_HOSTED_MIRROR_CREDENTIAL_REQUIRED');

  await compatibility.withPinnedReadOnlyDatabase({ env, lockStage: true }, async database => {
    const assertCurrent = async () => {
      const [observedApproval] = await Promise.all([
        requireNativeApproval(), compatibility.verifyNativeHandoverDatabase(database, permanentHandover), verifyPublicLiveBuild(),
      ]);
      assert.equal(observedApproval, approvedAt, 'REPORTER_NATIVE_APPROVAL_CHANGED');
    };
    await Promise.all([assertCurrent(), journal.assertNoUnresolvedOtherRelease()]);
    const chainBeforeRecovery = await journal.read();
    verifyOriginal(chainBeforeRecovery);
    const operationId = `${releaseId}-salesforce`;
    const intent = chainBeforeRecovery[1];
    const recovery = { originalRunId: original.runId, originalMirrorIntentId: original.mirrorIntentId,
      runId, runAttempt: 1, authorizedAt: approvedAt, scopeDigest };
    let mirrorProof;
    try {
      mirrorProof = mirror.executeSharedMirror({
        mode: 'check',
        metadataRoot: resolve(candidateDirectory, 'force-app/main/default'),
        expectedHead: original.mirror,
        proofResolver(inventory) {
          assert.equal(inventory.sourceTreeHash, plan.salesforceSourceTreeHash);
          return { releaseMode: 'reviewed-manifest-incremental-v1', deploymentJobId: original.deploymentJob };
        },
      });
    } catch {
      throw Object.assign(new Error('REPORTER_ORIGINAL_MIRROR_READBACK_FAILED'), { code: 'REPORTER_ORIGINAL_MIRROR_READBACK_FAILED' });
    }
    assert.ok(mirrorProof.commit === original.mirror.commit && mirrorProof.pullRequest?.number === original.mirror.pullRequest
      && mirrorProof.changed === false, 'REPORTER_ORIGINAL_MIRROR_CHANGED');
    await assertCurrent();
    verifyOriginal(await journal.read());
    // This receipt adopts the already-observed draft head. The pinned adapter
    // rechecks both DEVEE jobs and the mirror before it can operate on QAT.
    await journal.checkpoint({ fingerprint: plan.salesforceFingerprint, stage: 'shared_mirror', operation: 'publication',
      record: { status: 'Succeeded', result: mirrorProof, verifiedAt: new Date().toISOString(), recovery },
    });
    const salesforce = {
      ownership: {
        async assert(binding) {
          assert.ok(isReporterPermissionOperation(binding, plan, reviewed.binding.orgIds),
            'REPORTER_PROVIDER_OPERATION_OUT_OF_SCOPE');
          await assertCurrent();
          return { ...binding, receiptId: digest({ ...binding, runId, manifestHash, intentId: intent.id }),
            expiresAt: new Date(Math.min(Date.parse(approvedAt) + approvalWindowMs, Date.now() + 300_000)).toISOString() };
        },
      },
      journal: {
        readCheckpoints: () => journal.readSalesforceCheckpoints(plan.salesforceFingerprint),
        checkpoint(event) {
          assertReporterCheckpoint(event, plan);
          return journal.checkpoint(event);
        },
      },
    };
    const apply = metadata.prepareReviewedSalesforcePrerequisites({ manifest, approval, plan, salesforce,
      salesforceCandidateDirectory: candidateDirectory, env });
    const result = await apply();
    verifyReporterPermissionResult(result, { manifestHash, plan });
    await assertCurrent();
    const chain = await journal.read();
    const pending = journals.pendingOperations(chain);
    assert.ok(chain[1]?.id === intent.id && pending.length === 1 && pending[0].event === 'prerequisites.intent'
      && pending[0].data.operationId === operationId, 'REPORTER_OPERATION_OUTCOME_UNCERTAIN');
    const completed = await journal.append('prerequisites.result', { operationId, outcome: 'applied', result, recovery },
      { expectedPreviousHash: chain.at(-1).payload.recordHash });
    writeFileSync('trade-fx-reporter-permission-result.json', JSON.stringify({ runId, manifestHash,
      completionReceiptId: completed.id, result, baseline }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main(process.argv[2], process.env).catch(error => {
    const safe = error.code === 'ERR_ASSERTION' ? error.message.split('\n')[0] : error.code;
    console.error(/^[A-Z0-9_]+$/u.test(safe || '') ? safe : 'REPORTER_SALESFORCE_RELEASE_FAILED');
    process.exitCode = 1;
  });
}
