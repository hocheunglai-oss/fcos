import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest, git, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations, validateChain } from './lib/rapid-release/journal.mjs';
import { assertPermanentHandover, githubClient, nativeWorkflowPath } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';

const base = '/repos/' + targets().repository;
const devee = fcosSalesforceEnvironment('devee');
const workflow = '.github/workflows/fcos-stem-fixed-devee-quick-closure.yml';
const originalWorkflow = '.github/workflows/fcos-stem-fixed-devee-preparation.yml';
const gateName = 'fcos-production-release', gateId = 23178773471;
const repositoryId = 1278654816, ownerId = 265701760, botId = 41898282;
const owner = actor => actor?.id === ownerId && actor.login === targets().account;
const approved = reviews => reviews.some(row => row.state === 'approved' && owner(row.user)
  && row.environments?.some(e => e.id === gateId && e.name === gateName));
const same = (a, b) => digest(a ?? null) === digest(b ?? null);
const controller = '94486fd3e2063bb5d7319943a0f0c930c6d9631b';
const handoverId = 8357039956, originalRunId = 47891164852, jobId = 146881863873;
const releaseId = 'metadata-958a4853-devee-preparation-binding-recovery';
const manifestHash = '029ebac5dff5353ae260e3b3ae236582040f8edbd40eb2cddca3e79737b0ae77';
const oldHead = 'd29e01d074a706c35eacb7ad4e027d255a49637f3104047a0b5d2642143e134e';
const checkpointId = 8357157275, lowerBound = '2026-12-07T18:31:21Z';
const validationId = '0AfHF000007NIeY0AW', positiveId = '0AfHF000007NDrl0AG', interveningId = '0AfHF000007NPmT0AW';
const rejection = "Job ID can't be used for quick deployment. Possible reasons include the deployment hasn't been validated, has already been deployed, or the validation expired because you ran it more than 10 days ago.";
const errorAt = '2026-12-07T18:31:54.825Z';
const logBytes = 150173;
const logDigest = '3cd9845dc01a33507de0beee3f1f0e5f176b3835b9122817fd716dd19d21b63c';

function originalJournal(github) {
  return new DeploymentJournal({ github: { ...github, candidateSha: controller }, releaseId, manifestHash, actorIds: [botId], otherReleaseActorIds: [botId, ownerId] });
}
function validRun(run, id, sha, route) {
  return run?.id === id && run.run_attempt === 1 && run.repository?.id === repositoryId
    && run.head_branch === 'main' && run.head_sha === sha && nativeWorkflowPath(run) === route
    && run.event === 'workflow_dispatch' && owner(run.actor) && owner(run.triggering_actor);
}
export function verifyQuickRejection({ run, jobs, reviews, log }) {
  check(validRun(run, originalRunId, controller, originalWorkflow) && run.status === 'completed'
    && run.conclusion === 'failure' && approved(reviews), 'STEM_QUICK_ORIGINAL_RUN_CHANGED');
  const job = jobs.jobs?.find(row => row.id === jobId && row.name === 'prepare-devee-and-mirror');
  check(jobs.total_count === 2 && jobs.jobs?.length === 2
    && jobs.jobs.every(row => row.run_id === originalRunId && row.run_attempt === 1 && row.status === 'completed')
    && jobs.jobs.some(row => row.id === 146881512207 && row.name === 'qualify' && row.conclusion === 'success')
    && job?.conclusion === 'failure' && job.completed_at === '2026-12-07T18:31:57Z'
    && same(job.steps.filter(step => step.conclusion === 'failure').map(step => step.name),
      ['Prepare the exact DEVEE deployment and verify the shared mirror']), 'STEM_QUICK_ORIGINAL_JOB_CHANGED');
  // The job-log and run-log downloads differ in sub-millisecond timestamps.
  const lines = log.split(/\r?\n/u).filter(line => line.endsWith(' ' + rejection));
  check(lines.length === 1 && new Date(lines[0].split(' ')[0]).getTime() === Date.parse(errorAt)
    && lines[0].slice(lines[0].indexOf(' ') + 1) === rejection, 'STEM_QUICK_ORIGINAL_REJECTION_MISSING');
}

function completeRows(result, count) {
  check(result?.done === true && result.totalSize === count && result.records?.length === count,
    'STEM_QUICK_NATIVE_READ_INCOMPLETE');
  return result.records;
}
export function verifyQuickNativeEvidence({ organization, controls, recent, active }) {
  const [org] = completeRows(organization, 1);
  check(org.Id === devee.orgId && org.IsSandbox === true, 'STEM_QUICK_NATIVE_TARGET_MISMATCH');
  const rows = completeRows(controls, 3);
  const match = (id, at, actor, checkOnly, testLevel) => rows.some(row => row.Id === id && row.CreatedById === actor
    && Date.parse(row.CreatedDate) === Date.parse(at) && row.Status === 'Succeeded' && row.CheckOnly === checkOnly
    && row.RollbackOnError === true && row.TestLevel === testLevel);
  check(match(positiveId, '2026-12-06T16:53:51Z', '005HF000005Z2yYYAS', false, null)
    && match(validationId, '2026-12-07T06:54:22Z', '005HF000005Z2yYYAS', true, 'RunLocalTests')
    && match(interveningId, '2026-12-07T10:50:25Z', '0052x000002xQA1AAM', false, null),
  'STEM_QUICK_NATIVE_CONTROLS_CHANGED');
  completeRows(recent, 0);
  completeRows(active, 0);
}

function terminalData(original, { runId, revision, observedAt }) {
  check(Number.isSafeInteger(runId) && runId > originalRunId && isSha(revision) && revision !== controller
    && Number.isFinite(Date.parse(observedAt)) && new Date(observedAt).toISOString() === observedAt
    && Date.parse(observedAt) >= Date.parse('2026-12-07T18:31:57Z'), 'STEM_QUICK_CLOSURE_BINDING_INVALID');
  const evidence = { originalRunId, originalAttempt: 1, originalJobId: jobId, originalCheckpointId: checkpointId,
    originalCheckpointHash: oldHead, originalEvidenceDigest: original.evidenceDigest, handoverId, orgId: devee.orgId,
    validationId, positiveControlJobId: positiveId, interveningDeploymentId: interveningId, rejectedAt: errorAt,
    rejectionDigest: digest(rejection), deployRequestLowerBound: lowerBound, matchingRequests: 0, activeRequests: 0,
    runId, revision, observedAt };
  return { ...original, outcome: 'resolved', terminalOutcome: 'quick_deploy_rejected_no_job', evidence,
    evidenceDigest: digest(evidence) };
}

export function inspectQuickClosure(records) {
  const chain = validateChain(records, manifestHash, releaseId);
  check(chain.length === records.length && [3, 4].includes(chain.length)
    && chain.every(row => row.creator?.id === botId && row.creator.login === 'github-actions[bot]'
      && row.ref === controller && row.sha === controller && row.environment === 'fcos-release-journal-v1')
    && [8357131142, 8357149731, checkpointId].every((id, i) => chain[i].id === id)
    && chain[2].payload.recordHash === oldHead, 'STEM_QUICK_ORIGINAL_CHAIN_CHANGED');
  const original = chain[2].payload.data;
  check(same(pendingOperations(chain.slice(0, 3)), [{ event: 'salesforce.checkpoint', data: original }])
    && original.job.id === null && original.job.validationId === validationId
    && original.job.submittedAt === '2026-12-07T18:31:51.106Z' && original.outcome === 'pending'
    && original.stage === 'devee' && original.operation === 'deployment', 'STEM_QUICK_ORIGINAL_PENDING_CHANGED');
  const receipt = chain[3];
  if (receipt) {
    const { data, event } = receipt.payload;
    check(event === 'salesforce.checkpoint' && data.evidence && same(data, terminalData(original, data.evidence))
      && pendingOperations(chain).length === 0, 'STEM_QUICK_CLOSURE_RECEIPT_INVALID');
  }
  return { original, receipt };
}

async function verifyClosureRun(github, { runId, revision }, finished) {
  const path = base + '/actions/runs/' + runId;
  const [run, jobs, reviews, gate] = await Promise.all([github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'),
    github.read(path + '/approvals'), github.read(base + '/environments/' + gateName)]);
  check(validRun(run, runId, revision, workflow) && (finished ? run.status === 'completed' && run.conclusion === 'success'
    : run.status === 'in_progress' && run.conclusion == null), 'STEM_QUICK_CLOSURE_RUN_MISMATCH');
  const job = jobs.jobs?.[0];
  check(jobs.total_count === 1 && jobs.jobs?.length === 1 && job?.name === 'close-original-devee-quick'
    && job.run_id === runId && job.run_attempt === 1 && job.status === run.status && job.conclusion === run.conclusion,
  'STEM_QUICK_CLOSURE_JOB_MISMATCH');
  check(gate.name === gateName && gate.id === gateId && gate.can_admins_bypass === false && approved(reviews)
    && gate.protection_rules.some(rule => rule.type === 'required_reviewers' && rule.reviewers?.some(r => owner(r.reviewer))),
  'STEM_QUICK_CLOSURE_NATIVE_APPROVAL_REQUIRED');
  return run;
}

// Successor controllers may call this after the protected closure has finished.
export async function verifyStemFixedQuickClosure({ github }) {
  const { receipt } = inspectQuickClosure(await originalJournal(github).read());
  check(receipt, 'STEM_QUICK_ORIGINAL_CLOSURE_REQUIRED');
  const run = await verifyClosureRun(github, receipt.payload.data.evidence, true);
  const observed = Date.parse(receipt.payload.data.evidence.observedAt);
  check(Date.parse(run.run_started_at) <= observed && observed <= Date.parse(run.updated_at) + 1000,
    'STEM_QUICK_CLOSURE_TIME_INVALID');
  return { receiptId: receipt.id, evidenceDigest: receipt.payload.data.evidenceDigest };
}

export async function readOriginalLog(token, fetchImpl = fetch) {
  check(typeof token === 'string' && token.length > 10 && !/\s/u.test(token), 'STEM_QUICK_ORIGINAL_LOG_CREDENTIAL_REQUIRED');
  const request = { method: 'GET', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(20_000) };
  const read = async (url, options, code) => {
    try { return await fetchImpl(url, options); }
    catch { throw new Error(code); }
  };
  const upstream = await read('https://api.github.com' + base + '/actions/jobs/' + jobId + '/logs', {
    ...request, redirect: 'manual', headers: { authorization: 'Bearer ' + token,
      accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  }, 'STEM_QUICK_ORIGINAL_LOG_API_UNAVAILABLE');
  check(upstream.status === 302 && !upstream.redirected, 'STEM_QUICK_ORIGINAL_LOG_API_REFUSED');
  const location = upstream.headers.get('location');
  check(URL.canParse(location), 'STEM_QUICK_ORIGINAL_LOG_REDIRECT_INVALID');
  const url = new URL(location);
  check(url.protocol === 'https:' && /^productionresultssa[0-9]+\.blob\.core\.windows\.net$/u.test(url.hostname)
    && !url.port && !url.username && !url.password && !url.hash && url.search, 'STEM_QUICK_ORIGINAL_LOG_REDIRECT_INVALID');
  // The signed URL authorizes the download. The GitHub credential stays on the API request.
  const response = await read(url, { ...request, redirect: 'error' }, 'STEM_QUICK_ORIGINAL_LOG_DOWNLOAD_UNAVAILABLE');
  check(response.status === 200 && !response.redirected && response.body
    && response.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase() === 'text/plain',
  'STEM_QUICK_ORIGINAL_LOG_DOWNLOAD_REFUSED');
  const chunks = [];
  let length = 0;
  try {
    for await (const chunk of response.body) {
      length += chunk.byteLength;
      if (length > logBytes) break;
      chunks.push(Buffer.from(chunk));
    }
  } catch { throw new Error('STEM_QUICK_ORIGINAL_LOG_DOWNLOAD_UNAVAILABLE'); }
  const raw = Buffer.concat(chunks);
  check(length === logBytes && createHash('sha256').update(raw).digest('hex') === logDigest,
    'STEM_QUICK_ORIGINAL_LOG_DIGEST_CHANGED');
  return raw.toString('utf8');
}

function readNative(env) {
  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'stem-quick-devee-'));
  try {
    const commandEnvironment = authenticateHostedSalesforce({ directory, cwd: process.cwd(), env: { ...env, HOME: directory },
      onlyDeveeForPreparation: true, requireMirrorCredential: false });
    const query = (sql, tooling = true) => {
      const result = spawnSync('sf', ['data', 'query', '--target-org', devee.alias, ...(tooling ? ['--use-tooling-api'] : []),
        '--query', sql, '--json'], { env: commandEnvironment, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024 });
      check(result.status === 0, 'STEM_QUICK_NATIVE_READ_FAILED');
      const json = JSON.parse(result.stdout);
      check(json.status === 0, 'STEM_QUICK_NATIVE_READ_FAILED');
      return json.result;
    };
    const organization = query('SELECT Id, IsSandbox FROM Organization LIMIT 1', false);
    const [target] = completeRows(organization, 1);
    check(target.Id === devee.orgId && target.IsSandbox === true, 'STEM_QUICK_NATIVE_TARGET_MISMATCH');
    const controls = query('SELECT Id, CreatedById, CreatedDate, Status, CheckOnly, RollbackOnError, TestLevel FROM DeployRequest '
      + "WHERE Id IN ('" + [validationId, positiveId, interveningId].join("','") + "')");
    const recent = query('SELECT Id FROM DeployRequest WHERE CreatedDate >= ' + lowerBound + ' LIMIT 1');
    const active = query("SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 1");
    verifyQuickNativeEvidence({ organization, controls, recent, active });
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

export async function closeQuickJournal({ journal, binding, readNative, now = () => new Date() }) {
  const { original, receipt } = inspectQuickClosure(await journal.read());
  if (receipt) return receipt;
  await journal.assertNoUnresolvedOtherRelease();
  await readNative();
  const desired = terminalData(original, { ...binding, observedAt: now().toISOString() });
  try {
    await journal.append('salesforce.checkpoint', desired, { expectedPreviousHash: oldHead });
  } catch (error) {
    const { receipt: recovered } = inspectQuickClosure(await journal.read());
    if (!recovered || !same(recovered.payload.data, desired)) throw error;
  }
  const closed = inspectQuickClosure(await journal.read()).receipt;
  check(closed && same(closed.payload.data, desired), 'STEM_QUICK_CLOSURE_NOT_PERSISTED');
  return closed;
}

async function execute(env = process.env) {
  const revision = env.GITHUB_SHA, runId = Number(env.GITHUB_RUN_ID);
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_RUN_ATTEMPT === '1'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_WORKFLOW_SHA === revision && isSha(revision)
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true' && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(handoverId)
    && git(process.cwd(), ['rev-parse', 'HEAD']) === revision && !git(process.cwd(), ['status','--porcelain','--untracked-files=no']),
  'STEM_QUICK_PROTECTED_DISPATCH_REQUIRED');
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: controller, actions: true });
  const { user, repo } = await github.identity();
  check(user.id === botId && repo.id === repositoryId && owner(repo.owner) && repo.default_branch === 'main', 'STEM_QUICK_REPO_MISMATCH');
  const binding = { runId, revision };
  await verifyClosureRun(github, binding, false);
  const [branch, handover, run, jobs, reviews] = await Promise.all([github.read(base + '/branches/main'),
    github.read(base + '/deployments/' + handoverId), github.read(base + '/actions/runs/' + originalRunId),
    github.read(base + '/actions/runs/' + originalRunId + '/attempts/1/jobs?per_page=100'),
    github.read(base + '/actions/runs/' + originalRunId + '/approvals')]);
  check(branch.protected && branch.commit.sha === revision && handover.id === handoverId, 'STEM_QUICK_ACTIVE_CONTROLLER_CHANGED');
  const active = assertPermanentHandover(handover, { controllerSha: controller }, ownerId);
  verifyQuickRejection({ run, jobs, reviews, log: await readOriginalLog(env.GITHUB_TOKEN) });
  const journal = originalJournal(github);
  await withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    await verifyNativeHandoverDatabase(db, active);
    const receipt = await closeQuickJournal({ journal, binding, readNative: () => readNative(env) });
    if (receipt.payload.data.evidence.runId !== runId) await verifyStemFixedQuickClosure({ github });
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await execute(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
