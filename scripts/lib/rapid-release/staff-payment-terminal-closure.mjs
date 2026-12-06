import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { assertAuthorization, digest, isDigest, isSha, requireCondition as check, targets, validateManifest } from './contract.mjs';
import { DeploymentJournal, pendingOperations, validateChain } from './journal.mjs';
import { LOCAL_MIRROR_ENVIRONMENT } from './local-mirror-handoff.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';
import { assertTradeFxRuntimeDeployment } from './trade-fx-runtime-profile.mjs';

export const staffPaymentTerminalOriginal = Object.freeze({
  runId: 47644387125,
  attempt: 2,
  goLiveJobId: 146099349686,
  completedAt: '2026-12-06T13:58:17Z',
  repositoryId: 1278654816,
  ownerId: 265701760,
  botId: 41898282,
  environmentId: 23178773471,
  handoverId: 8325232769,
  controller: 'fe5dc494db57926537647bb7b1b9ad53eb64c536',
  workflowBlob: '0d6989e63a908e1d1c617a96d251dc80bb80fa18',
  approvalDigest: 'cd39e4184278e64545d41521f1c88229db949b60ca6560cc285530998d6b571a',
  candidate: 'e377f61efdbf83a911d43748cb7ccea0d6762fd4',
  releaseId: 'rapid-e377f61efdbf-fx-staff-payment-bootstrap-recovery',
  manifestHash: '3f0388b116dd551c33a1c93924f92838204e0beb26a3205d62e909beab0f6eba',
  chainLength: 64,
  chainHead: '5162fe212149a33d95151aa268e9b89e1169522aae03015295328673aad2ec0c',
  chainHeadId: 8327001244,
  stagedDeployment: 'dpl_13DjT57YoMZHERR4XLzRevSeApj3',
  prerequisitesId: 8326939885,
  prerequisitesHash: 'f549978a11662fe151e3cf1f1d5441799a6d399fb130beb500fbbc96e2aa0098',
  mirrorProofDigest: 'f740ad9cd55f462b5217d35179f41f0894accf57f8436ee49071db34cd00e784',
});

const original = staffPaymentTerminalOriginal;
export const terminalClosureWorkflow = '.github/workflows/fcos-rapid-staff-payment-terminal-closure.yml';
export const terminalClosureTitle = 'Close FCOS staff payment stage failure 47644387125 attempt 2';
export const terminalClosureJob = 'close-staff-payment-terminal-run';
export const terminalClosurePreflightStep = 'Read the original staff payment activation state';
export const terminalClosureStep = 'Verify original outcome and append terminal receipt';
export const terminalClosureEvent = 'release.terminated';
export const terminalClosureEnvironment = 'fcos-production-release';
const repository = '/repos/' + targets().repository;
const originalWorkflow = '.github/workflows/fcos-rapid-release.yml';
const journalEnvironment = 'fcos-release-journal-v1';
const journalScope = `&sha=${original.candidate}&per_page=100`;
const writerStepReadbackDelays = [400, 800, 1600, 2400, 3200];

export const failedTerminalClosureWriter = Object.freeze({
  runId: 47662094013,
  runAttempt: 1,
  source: '762378359d412510e3771cc331066f565724f189',
});
const failedTerminalClosureJob = 146121713954;
const failedTerminalClosureLogBytes = 14881;
const failedTerminalClosureLogDigest = 'b4b81ad9a9593aa7f1114bac8f85f00d0db7c78b9d295fa2e29c0c42340f949e';
const failedTerminalClosureBlobs = Object.freeze({
  [terminalClosureWorkflow]: '87ff1fa123a52006452a71fdeddeb847684d320d',
  'scripts/rapid-release-staff-payment-terminal-closure.mjs': 'a2f7a43705b00d69acdc373d7a17f12d192018fe',
  'scripts/lib/rapid-release/staff-payment-terminal-closure.mjs': '3b0fce06829e6740e4b3a1831c3fae27aebf3717',
  'scripts/lib/rapid-release/journal.mjs': '8a2a4cbc148683e57e7c2573bc762ff82aa09117',
});

const mirrorHistory = Object.freeze([
  [8326127896, 8326177992, 1, 'publish'],
  [8326385951, 8326412017, 1, 'check'],
  [8326709107, 8326735173, 2, 'check'],
  [8326776255, 8326812552, 2, 'check'],
  [8326830069, 8326852402, 2, 'check'],
  [8326898939, 8326935526, 2, 'check'],
]);

export const terminalClosureOwner = actor => actor?.id === original.ownerId && actor.login === targets().account;
const bot = actor => actor?.id === original.botId && actor.login === 'github-actions[bot]';
const approved = review => review.state === 'approved' && terminalClosureOwner(review.user)
  && review.environments?.some(env => env.id === original.environmentId && env.name === terminalClosureEnvironment);
const sameRepo = run => run.repository?.id === original.repositoryId && run.repository.full_name === targets().repository;
const protectedDispatch = run => sameRepo(run) && run.event === 'workflow_dispatch' && run.head_branch === 'main'
  && terminalClosureOwner(run.actor) && terminalClosureOwner(run.triggering_actor);

export function terminalClosureReceipt({ baselineDigest, failedStageDigest, activationObservedAt, observedAt, writer }) {
  check(isDigest(baselineDigest) && isDigest(failedStageDigest) && Number.isFinite(Date.parse(observedAt))
    && new Date(observedAt).toISOString() === observedAt && Date.parse(observedAt) >= Date.parse(original.completedAt)
    && isFreshTerminalActivationRead(activationObservedAt, Date.parse(observedAt))
    && writer && Object.keys(writer).length === 3 && Number.isSafeInteger(writer.runId) && writer.runId > 0
    && writer.runAttempt === 1 && isSha(writer.source), 'STAFF_PAYMENT_TERMINAL_RECEIPT_INVALID');
  return {
    originalRunId: original.runId,
    originalRunAttempt: original.attempt,
    originalGoLiveJobId: original.goLiveJobId,
    originalHead: original.chainHead,
    stagedDeploymentId: original.stagedDeployment,
    prerequisitesRecordId: original.prerequisitesId,
    prerequisitesRecordHash: original.prerequisitesHash,
    outcome: 'stage_failed_after_verified_prerequisites',
    baselineDigest, failedStageDigest, activationObservedAt, observedAt, writer,
  };
}

export function isFreshTerminalActivationRead(observedAt, now = Date.now()) {
  const time = Date.parse(observedAt);
  return Number.isFinite(time) && new Date(time).toISOString() === observedAt
    && time >= Date.parse(original.completedAt) && time <= now && now - time < 180_000;
}

export function assertTerminalActivationPrestate(state) {
  check(state?.settings?.staffPayment === false && state.schedule === null, 'STAFF_PAYMENT_TERMINAL_ACTIVATION_STATE_CHANGED');
}

export function assertTerminalClosureBaseline({ previous, stage, live, publicCommit, configurationDigest, schemaDigest, deployment, manifest }) {
  const pins = targets();
  check(live?.id === previous.deploymentId && live.sha === previous.sha && live.state === 'READY'
    && publicCommit === previous.sha && configurationDigest === previous.configurationDigest && schemaDigest === previous.schemaDigest,
  'STAFF_PAYMENT_TERMINAL_PRODUCTION_BASELINE_CHANGED');
  const meta = deployment?.meta;
  check(stage.id === original.stagedDeployment && deployment?.id === stage.id && deployment.projectId === pins.projectId
    && deployment.ownerId === pins.teamId && deployment.target === 'production' && deployment.readyState === 'READY'
    && deployment.aliasAssigned === false && `https://${deployment.url}` === stage.url
    && meta?.githubCommitSha === stage.sha && meta.fcosRapidBuildId === stage.buildId
    && meta.fcosRapidArtifactDigest === stage.artifactDigest && meta.fcosRapidManifestHash === original.manifestHash
    && meta.fcosRapidOperationId === stage.operationId, 'STAFF_PAYMENT_TERMINAL_STAGE_CHANGED');
  assertTradeFxRuntimeDeployment(manifest, { tradeFxRuntimeDigest: meta.fcosRapidTradeFxRuntimeDigest,
    tradeFxReporterDigest: meta.fcosRapidTradeFxReporterDigest });
  return { baselineDigest: digest(previous), failedStageDigest: digest(stage) };
}

function assertOriginalJournal(records) {
  const own = records.filter(row => row.payload?.releaseId === original.releaseId);
  const chain = validateChain(own, original.manifestHash, original.releaseId);
  const prefix = chain.slice(0, original.chainLength);
  const head = prefix.at(-1);
  check(own.length === chain.length && [original.chainLength, original.chainLength + 1].includes(chain.length)
    && prefix.every(record => bot(record.creator) && record.sha === original.candidate && record.environment === journalEnvironment)
    && head?.id === original.chainHeadId && head.payload.recordHash === original.chainHead
    && head.payload.event === 'obstacle.detected' && head.payload.data.code === 'UNCLASSIFIED_RELEASE_OBSTACLE'
    && head.payload.data.phase === 'promote' && pendingOperations(chain).length === 0
    && !prefix.some(({ payload }) => /^(?:staff_payment|promote|rollback)\./u.test(payload.event)
      || ['production.activated', 'release.complete', terminalClosureEvent].includes(payload.event)),
  'STAFF_PAYMENT_TERMINAL_ORIGINAL_JOURNAL_CHANGED');

  const get = name => prefix.find(row => row.payload.event === name);
  const manifest = get('release.prepared').payload.data.manifest;
  const build = get('build.passed').payload.data;
  const stageResult = get('stage.result').payload.data;
  const stage = stageResult.result;
  const approval = get('approval.accepted').payload.data;
  const prerequisites = get('prerequisites.passed');
  const smoke = get('prerequisites.smoke_passed').payload.data;
  check(validateManifest(manifest) === original.manifestHash && manifest.candidate.sha === original.candidate
    && manifest.controllerSha === original.controller && manifest.authorization.financialAuthority === false
    && manifest.selection.salesforce === true && manifest.selection.database === false
    && stageResult.outcome === 'applied' && stage.id === original.stagedDeployment && stage.sha === original.candidate
    && stage.manifestHash === original.manifestHash && stage.buildId === build.buildId && stage.artifactDigest === build.artifactDigest
    && prerequisites.id === original.prerequisitesId && prerequisites.payload.recordHash === original.prerequisitesHash
    && prerequisites.payload.data.passed === true && prerequisites.payload.data.salesforce?.mirrorVerified === true
    && approval.runId === original.runId && smoke.passed === true && smoke.businessWrites === 0 && smoke.normalRole === true
    && smoke.restrictedAccess === true && smoke.login === true && smoke.deploymentId === stage.id && smoke.buildId === stage.buildId
    && smoke.normalRoleEvidence?.reads?.some(row => row.module === 'cashflow_forecast' && row.dataVerified === true),
  'STAFF_PAYMENT_TERMINAL_ORIGINAL_SCOPE_CHANGED');
  assertAuthorization(approval, manifest, stage, Date.parse(original.completedAt));

  const receipt = chain[original.chainLength];
  if (receipt) {
    const { event, data } = receipt.payload;
    check(terminalClosureOwner(receipt.creator) && receipt.sha === original.candidate && receipt.environment === journalEnvironment
      && event === terminalClosureEvent && digest(data) === digest(terminalClosureReceipt(data))
      && data.baselineDigest === digest(manifest.previous) && data.failedStageDigest === digest(stage),
    'STAFF_PAYMENT_TERMINAL_RECEIPT_CHANGED');
  }
  return { manifest, chain, receipt, build, stage, prerequisites };
}

function assertOriginalMirror(records) {
  const requests = records.filter(row => row.payload?.manifestHash === original.manifestHash);
  check(requests.length === mirrorHistory.length, 'STAFF_PAYMENT_TERMINAL_MIRROR_CHANGED');
  for (const [requestId, receiptId, attempt, mode] of mirrorHistory) {
    const request = requests.find(row => row.id === requestId);
    const receipts = records.filter(row => row.payload?.requestId === requestId);
    const [receipt] = receipts;
    check(request?.payload.kind === 'fcos_local_mirror_request' && bot(request.creator)
      && request.sha === original.candidate && request.environment === LOCAL_MIRROR_ENVIRONMENT
      && request.payload.runId === original.runId && request.payload.runAttempt === attempt && request.payload.mode === mode
      && receipts.length === 1 && receipt.id === receiptId && terminalClosureOwner(receipt.creator)
      && receipt.sha === original.candidate && receipt.environment === LOCAL_MIRROR_ENVIRONMENT
      && receipt.payload.kind === 'fcos_local_mirror_receipt' && receipt.payload.requestHash === digest(request.payload)
      && receipt.payload.proofDigest === original.mirrorProofDigest && digest(receipt.payload.proof) === original.mirrorProofDigest
      && Date.parse(request.created_at) <= Date.parse(receipt.created_at)
      && Date.parse(receipt.created_at) < Date.parse(request.payload.expiresAt), 'STAFF_PAYMENT_TERMINAL_MIRROR_CHANGED');
  }
}

function assertOriginalRun(run, attempt, conclusion) {
  check(run?.id === original.runId && run.run_attempt === attempt && run.status === 'completed' && run.conclusion === conclusion
    && protectedDispatch(run) && run.head_sha === original.controller && nativeWorkflowPath(run) === originalWorkflow
    && run.display_title === `FCOS rapid resume ${original.manifestHash} ${original.candidate}`,
  'STAFF_PAYMENT_TERMINAL_ORIGINAL_RUN_CHANGED');
}

function assertOriginalJobs(response, expected, attempt) {
  check(response.total_count === 3 && response.jobs?.length === 3
    && Object.entries(expected).every(([name, [id, conclusion]]) => response.jobs.some(job => job.name === name
      && job.id === id && job.run_id === original.runId && job.run_attempt === attempt && job.status === 'completed'
      && job.conclusion === conclusion)), 'STAFF_PAYMENT_TERMINAL_ORIGINAL_JOBS_CHANGED');
  return Object.fromEntries(response.jobs.map(job => [job.name, job]));
}

export async function verifyTerminalClosureWriter(github, writer, { running = false, preflight = false, pause = sleep } = {}) {
  const path = `${repository}/actions/runs/${writer.runId}`;
  const expectedStep = preflight ? terminalClosurePreflightStep : terminalClosureStep;
  for (let read = 0; ; read++) {
    const [run, jobs, approvals] = await Promise.all([
      github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'), github.read(path + '/approvals'),
    ]);
    const job = jobs.jobs?.[0];
    check(run.id === writer.runId && run.run_attempt === 1 && writer.runAttempt === 1 && protectedDispatch(run)
      && run.head_sha === writer.source && nativeWorkflowPath(run) === terminalClosureWorkflow && run.display_title === terminalClosureTitle
      && jobs.total_count === 1 && jobs.jobs?.length === 1 && job.run_id === run.id && job.run_attempt === 1
      && job.name === terminalClosureJob && approvals.filter(approved).length === 1, 'STAFF_PAYMENT_TERMINAL_WRITER_CHANGED');
    const step = job.steps?.find(item => item.name === expectedStep);
    if (!running) {
      check(run.status === 'completed' && job.status === 'completed' && step?.status === 'completed'
        && ['success', 'failure', 'cancelled'].includes(step.conclusion), 'STAFF_PAYMENT_TERMINAL_WRITER_CHANGED');
      return { run, job, step };
    }
    check(run.status === 'in_progress' && job.status === 'in_progress'
      && (!step || ['queued', 'pending', 'in_progress'].includes(step.status)), 'STAFF_PAYMENT_TERMINAL_WRITER_CHANGED');
    if (step?.status === 'in_progress' && Number.isFinite(Date.parse(step.started_at))) return { run, job, step };
    check(read < writerStepReadbackDelays.length, 'STAFF_PAYMENT_TERMINAL_WRITER_STEP_READBACK_TIMEOUT');
    await pause(writerStepReadbackDelays[read]);
  }
}

export async function verifyFailedTerminalClosurePredecessor(github, readLogDigest) {
  const { run, job, step } = await verifyTerminalClosureWriter(github, failedTerminalClosureWriter);
  check(run.conclusion === 'failure' && job.id === failedTerminalClosureJob && job.conclusion === 'failure'
    && job.steps.some(row => row.name === terminalClosurePreflightStep && row.conclusion === 'success'
      && row.completed_at === '2026-12-06T14:40:36Z')
    && step.conclusion === 'failure' && step.started_at === '2026-12-06T14:40:36Z' && step.completed_at === '2026-12-06T14:40:37Z',
  'STAFF_PAYMENT_TERMINAL_APPEND_OUTCOME_UNCERTAIN');
  const [logDigest, ...blobs] = await Promise.all([
    readLogDigest(job.id), ...Object.keys(failedTerminalClosureBlobs).map(path =>
      github.read(`${repository}/contents/${path}?ref=${failedTerminalClosureWriter.source}`)),
  ]);
  // The pinned append step emitted WRITER_CHANGED. The reviewed source can emit it
  // after submission only after readback finds the exact durable receipt. A lost
  // acknowledgement with no visible receipt instead emits APPEND_OUTCOME_UNCERTAIN.
  check(logDigest === failedTerminalClosureLogDigest, 'STAFF_PAYMENT_TERMINAL_LOG_DIGEST_CHANGED');
  check(Object.values(failedTerminalClosureBlobs).every((sha, index) => blobs[index]?.type === 'file' && blobs[index].sha === sha),
    'STAFF_PAYMENT_TERMINAL_APPEND_OUTCOME_UNCERTAIN');
}

async function fetchClosureLog(fetchImpl, url, options, code) {
  try {
    return await fetchImpl(url, options);
  } catch {
    check(false, code);
  }
}

export async function readFailedTerminalClosureLogDigest(jobId, env = process.env, fetchImpl = fetch) {
  check(jobId === failedTerminalClosureJob, 'STAFF_PAYMENT_TERMINAL_LOG_JOB_CHANGED');
  const token = env.FCOS_CLOSURE_LOG_READ_TOKEN;
  check(typeof token === 'string' && token.length > 10 && !/\s/u.test(token), 'STAFF_PAYMENT_TERMINAL_LOG_CREDENTIAL_REQUIRED');
  const request = { method: 'GET', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(20000) };
  const upstream = await fetchClosureLog(fetchImpl, `https://api.github.com${repository}/actions/jobs/${jobId}/logs`, {
    ...request, redirect: 'manual', headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28' },
  }, 'STAFF_PAYMENT_TERMINAL_LOG_API_UNAVAILABLE');
  check(upstream.status === 302 && !upstream.redirected, 'STAFF_PAYMENT_TERMINAL_LOG_API_REFUSED');
  const location = upstream.headers.get('location');
  check(URL.canParse(location), 'STAFF_PAYMENT_TERMINAL_LOG_REDIRECT_INVALID');
  const download = new URL(location);
  check(download.protocol === 'https:' && /^productionresultssa[0-9]+\.blob\.core\.windows\.net$/u.test(download.hostname)
    && !download.port && !download.username && !download.password && !download.hash && download.search,
  'STAFF_PAYMENT_TERMINAL_LOG_REDIRECT_INVALID');
  // The signed URL carries its own authorization. Keep the GitHub token on the API request.
  const response = await fetchClosureLog(fetchImpl, download, { ...request, redirect: 'error' },
    'STAFF_PAYMENT_TERMINAL_LOG_DOWNLOAD_UNAVAILABLE');
  check(response.status === 200 && !response.redirected && response.body
    && response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() === 'text/plain',
  'STAFF_PAYMENT_TERMINAL_LOG_DOWNLOAD_REFUSED');
  const reportedLength = response.headers.get('content-length');
  check(reportedLength === null || reportedLength === String(failedTerminalClosureLogBytes), 'STAFF_PAYMENT_TERMINAL_LOG_SIZE_CHANGED');
  const hash = createHash('sha256');
  let bytes = 0;
  try {
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > failedTerminalClosureLogBytes) break;
      hash.update(chunk);
    }
  } catch {
    check(false, 'STAFF_PAYMENT_TERMINAL_LOG_DOWNLOAD_UNAVAILABLE');
  }
  check(bytes === failedTerminalClosureLogBytes, 'STAFF_PAYMENT_TERMINAL_LOG_SIZE_CHANGED');
  return hash.digest('hex');
}

export async function readStaffPaymentTerminalHistory(github, { executingWriter } = {}) {
  const path = `${repository}/actions/runs/${original.runId}`;
  const [run, first, second, firstJobs, secondJobs, reviews, records, mirrors, workflow] = await Promise.all([
    github.read(path), github.read(path + '/attempts/1'), github.read(path + '/attempts/2'),
    github.read(path + '/attempts/1/jobs?per_page=100'), github.read(path + '/attempts/2/jobs?per_page=100'),
    github.read(path + '/approvals'), github.pages(`${repository}/deployments?environment=${journalEnvironment}${journalScope}`),
    github.pages(`${repository}/deployments?environment=${LOCAL_MIRROR_ENVIRONMENT}${journalScope}`),
    assertFrozenWorkflow({ github, controllerSha: original.controller, dispatcherSha: original.controller }),
  ]);
  assertOriginalRun(first, 1, 'cancelled');
  assertOriginalRun(second, original.attempt, 'failure');
  assertOriginalRun(run, original.attempt, 'failure');
  const initialJobs = assertOriginalJobs(firstJobs, { quality: [146065840236, 'success'], 'stage-and-smoke': [146066084436, 'success'],
    'go-live': [146068099539, 'cancelled'] }, 1);
  const latestJobs = assertOriginalJobs(secondJobs, { quality: [146099348915, 'success'], 'stage-and-smoke': [146099350078, 'success'],
    'go-live': [original.goLiveJobId, 'failure'] }, original.attempt);
  check(['quality', 'stage-and-smoke'].every(name => latestJobs[name].started_at === initialJobs[name].started_at
    && latestJobs[name].completed_at === initialJobs[name].completed_at)
    && latestJobs['go-live'].completed_at === original.completedAt && workflow.blobSha === original.workflowBlob
    && reviews.filter(row => approved(row) && digest(row) === original.approvalDigest).length === 1,
  'STAFF_PAYMENT_TERMINAL_ORIGINAL_APPROVAL_CHANGED');
  assertOriginalMirror(mirrors);
  const history = assertOriginalJournal(records);
  if (history.receipt) {
    const { writer, observedAt } = history.receipt.payload.data;
    const running = Boolean(executingWriter && digest(executingWriter) === digest(writer));
    const { step } = await verifyTerminalClosureWriter(github, writer, { running });
    const createdAt = Date.parse(history.receipt.created_at);
    check(Date.parse(step.started_at) <= Date.parse(observedAt) && Date.parse(observedAt) <= createdAt + 1000
      && (running || createdAt <= Date.parse(step.completed_at)), 'STAFF_PAYMENT_TERMINAL_WRITER_WINDOW_CHANGED');
  }
  return history;
}

export function staffPaymentClosureJournal(github) {
  return new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.manifestHash,
    actorIds: [original.botId, original.ownerId] });
}
