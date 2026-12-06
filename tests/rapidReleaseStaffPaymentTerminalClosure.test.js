import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { pendingOperations, validateChain } from '../scripts/lib/rapid-release/journal.mjs';
import {
  assertTerminalActivationPrestate, assertTerminalClosureBaseline, failedTerminalClosureWriter, readFailedTerminalClosureLogDigest,
  staffPaymentTerminalOriginal as original, terminalClosureEnvironment, terminalClosureEvent, terminalClosureJob,
  terminalClosurePreflightStep, terminalClosureReceipt, terminalClosureStep, terminalClosureTitle, terminalClosureWorkflow,
  verifyFailedTerminalClosurePredecessor, verifyTerminalClosureWriter,
} from '../scripts/lib/rapid-release/staff-payment-terminal-closure.mjs';

test('terminal closure requires the same live baseline and exact unaliased failed stage', () => {
  const previous = { deploymentId: 'dpl_baseline', sha: 'a'.repeat(40), configurationDigest: 'b'.repeat(64), schemaDigest: 'c'.repeat(64) };
  const stage = { id: original.stagedDeployment, sha: original.candidate, url: 'https://staging.vercel.app',
    buildId: 'd'.repeat(64), artifactDigest: 'e'.repeat(64), operationId: `${original.releaseId}-stage` };
  const { projectId, teamId } = targets();
  const fixture = { previous, stage, manifest: {},
    live: { id: previous.deploymentId, sha: previous.sha, state: 'READY' }, publicCommit: previous.sha,
    configurationDigest: previous.configurationDigest, schemaDigest: previous.schemaDigest,
    deployment: { id: stage.id, projectId, ownerId: teamId, target: 'production', readyState: 'READY', aliasAssigned: false,
      url: 'staging.vercel.app', meta: { githubCommitSha: stage.sha, fcosRapidBuildId: stage.buildId,
        fcosRapidArtifactDigest: stage.artifactDigest, fcosRapidManifestHash: original.manifestHash, fcosRapidOperationId: stage.operationId } } };
  assert.deepEqual(assertTerminalClosureBaseline(fixture), { baselineDigest: digest(previous), failedStageDigest: digest(stage) });
  assert.throws(() => assertTerminalClosureBaseline({ ...fixture, publicCommit: stage.sha }), /PRODUCTION_BASELINE_CHANGED/u);
  assert.throws(() => assertTerminalClosureBaseline({ ...fixture, schemaDigest: 'f'.repeat(64) }), /PRODUCTION_BASELINE_CHANGED/u);
  assert.throws(() => assertTerminalClosureBaseline({ ...fixture, deployment: { ...fixture.deployment, aliasAssigned: true } }), /STAGE_CHANGED/u);
  assert.throws(() => assertTerminalClosureBaseline({ ...fixture,
    deployment: { ...fixture.deployment, meta: { ...fixture.deployment.meta, fcosRapidManifestHash: 'f'.repeat(64) } } }), /STAGE_CHANGED/u);
});

test('terminal receipt identifies retained prerequisites and carries no success or provider result', () => {
  const input = { baselineDigest: 'a'.repeat(64), failedStageDigest: 'b'.repeat(64),
    activationObservedAt: '2026-12-06T14:00:00.000Z', observedAt: '2026-12-06T14:01:00.000Z',
    writer: { runId: 12, runAttempt: 1, source: 'f'.repeat(40) } };
  const data = terminalClosureReceipt(input);
  assert.equal(data.originalRunAttempt, 2);
  assert.equal(data.originalHead, original.chainHead);
  assert.equal(data.prerequisitesRecordId, original.prerequisitesId);
  assert.equal(data.prerequisitesRecordHash, original.prerequisitesHash);
  assert.equal(data.outcome, 'stage_failed_after_verified_prerequisites');
  assert.throws(() => terminalClosureReceipt({ ...input, observedAt: '2026-12-06T14:03:00.000Z' }), /RECEIPT_INVALID/u);
  assert.throws(() => terminalClosureReceipt({ ...input, writer: { ...input.writer, runAttempt: 2 } }), /RECEIPT_INVALID/u);

  const first = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: original.releaseId, manifestHash: original.manifestHash,
    sequence: 0, previousHash: null, event: 'promote.intent', data: { operationId: 'an-unresolved-promotion' } };
  const terminal = { ...first, sequence: 1, previousHash: digest(first), event: terminalClosureEvent, data };
  const records = [first, terminal].map(payload => ({ payload: { ...payload, recordHash: digest(payload) } }));
  const chain = validateChain(records, original.manifestHash, original.releaseId);
  assert.equal(chain.length, 2);
  assert.equal(pendingOperations(chain).length, 1);
});

test('terminal closure requires the Production payment switch to be off and schedule absent', () => {
  const prestate = { settings: { staffPayment: false }, schedule: null };
  assert.doesNotThrow(() => assertTerminalActivationPrestate(prestate));
  assert.throws(() => assertTerminalActivationPrestate({ ...prestate, settings: { staffPayment: true } }), /ACTIVATION_STATE_CHANGED/u);
  assert.throws(() => assertTerminalActivationPrestate({ ...prestate, schedule: { id: 'unexpected' } }), /ACTIVATION_STATE_CHANGED/u);
  assert.throws(() => assertTerminalActivationPrestate({ settings: prestate.settings }), /ACTIVATION_STATE_CHANGED/u);
});

function writerReadback(writer = { runId: 12, runAttempt: 1, source: 'f'.repeat(40) }) {
  const user = { login: targets().account, id: original.ownerId };
  const run = { id: writer.runId, run_attempt: 1, event: 'workflow_dispatch', head_branch: 'main', head_sha: writer.source,
    repository: { full_name: targets().repository, id: original.repositoryId }, actor: user, triggering_actor: user,
    path: terminalClosureWorkflow, display_title: terminalClosureTitle, status: 'completed', conclusion: 'success' };
  const step = { name: terminalClosureStep, status: 'completed', conclusion: 'success' };
  const job = { run_id: run.id, run_attempt: 1, name: terminalClosureJob, status: 'completed', steps: [step] };
  const jobs = { total_count: 1, jobs: [job] };
  const approval = { state: 'approved', user, environments: [{ id: original.environmentId, name: terminalClosureEnvironment }] };
  const github = { read: async path => path.endsWith('/approvals') ? [approval] : path.includes('/jobs?') ? jobs : run };
  return { writer, run, job, step, approval, github };
}

test('protected writer readback requires exact owner, workflow, native approval, and append job', async () => {
  const { writer, step, approval, github } = writerReadback();
  const observed = await verifyTerminalClosureWriter(github, writer);
  assert.equal(observed.step, step);
  approval.environments = [];
  await assert.rejects(verifyTerminalClosureWriter(github, writer), /WRITER_CHANGED/u);
  approval.environments = [{ id: original.environmentId, name: terminalClosureEnvironment }];
  step.conclusion = 'skipped';
  await assert.rejects(verifyTerminalClosureWriter(github, writer), /WRITER_CHANGED/u);
});

test('active protected writer readback waits for a missing or queued exact step to appear', async () => {
  const { writer, run, job, step, github } = writerReadback();
  run.status = job.status = 'in_progress';
  job.steps = [];
  const delays = [];
  const observed = await verifyTerminalClosureWriter(github, writer, { running: true, pause: async ms => {
    delays.push(ms);
    job.steps = [step];
    step.status = delays.length === 1 ? 'queued' : 'in_progress';
    if (step.status === 'in_progress') step.started_at = '2026-12-06T14:40:36Z';
  } });
  assert.equal(observed.step, step);
  assert.deepEqual(delays, [400, 800]);
});

test('active writer readback stops at a bounded wait and refuses identity or terminal step changes immediately', async () => {
  const { writer, run, job, step, github } = writerReadback();
  run.status = job.status = 'in_progress';
  step.status = 'queued';
  const delays = [];
  const options = { running: true, pause: async ms => { delays.push(ms); } };
  await assert.rejects(verifyTerminalClosureWriter(github, writer, options), /WRITER_STEP_READBACK_TIMEOUT/u);
  assert.deepEqual(delays, [400, 800, 1600, 2400, 3200]);
  step.status = 'completed';
  await assert.rejects(verifyTerminalClosureWriter(github, writer, options), /WRITER_CHANGED/u);
  step.status = 'queued';
  run.head_sha = 'a'.repeat(40);
  await assert.rejects(verifyTerminalClosureWriter(github, writer, options), /WRITER_CHANGED/u);
  assert.equal(delays.length, 5);
});

test('one entered predecessor is safe only with its exact terminal job, source, and native log bytes', async () => {
  const { run, job, step, github } = writerReadback(failedTerminalClosureWriter);
  run.conclusion = job.conclusion = step.conclusion = 'failure';
  job.id = 146121713954;
  step.started_at = '2026-12-06T14:40:36Z';
  step.completed_at = '2026-12-06T14:40:37Z';
  job.steps.push({ name: terminalClosurePreflightStep, conclusion: 'success', completed_at: step.started_at });
  const blobs = new Map([
    [terminalClosureWorkflow, '87ff1fa123a52006452a71fdeddeb847684d320d'],
    ['scripts/rapid-release-staff-payment-terminal-closure.mjs', 'a2f7a43705b00d69acdc373d7a17f12d192018fe'],
    ['scripts/lib/rapid-release/staff-payment-terminal-closure.mjs', '3b0fce06829e6740e4b3a1831c3fae27aebf3717'],
    ['scripts/lib/rapid-release/journal.mjs', '8a2a4cbc148683e57e7c2573bc762ff82aa09117'],
  ]);
  const prior = { read: path => {
    if (!path.includes('/contents/')) return github.read(path);
    const [file, ref] = path.split('/contents/')[1].split('?ref=');
    assert.equal(ref, failedTerminalClosureWriter.source);
    return { type: 'file', sha: blobs.get(file) };
  } };
  const nativeLogDigest = id => {
    assert.equal(id, job.id);
    return 'b4b81ad9a9593aa7f1114bac8f85f00d0db7c78b9d295fa2e29c0c42340f949e';
  };
  await verifyFailedTerminalClosurePredecessor(prior, nativeLogDigest);
  await assert.rejects(verifyFailedTerminalClosurePredecessor(prior, () => 'f'.repeat(64)), /LOG_DIGEST_CHANGED/u);
  blobs.delete(terminalClosureWorkflow);
  await assert.rejects(verifyFailedTerminalClosurePredecessor(prior, nativeLogDigest), /APPEND_OUTCOME_UNCERTAIN/u);
  job.id = 12;
  await assert.rejects(verifyFailedTerminalClosurePredecessor(prior, () => assert.fail('wrong job read')), /APPEND_OUTCOME_UNCERTAIN/u);
});

const logEnvironment = { FCOS_CLOSURE_LOG_READ_TOKEN: 'test-actions-read-credential' };
const logJob = 146121713954;
const logDownload = 'https://productionresultssa30.blob.core.windows.net/logs/fixture.txt?signature=test';
const logRedirect = (location = logDownload) => new Response(null, { status: 302, headers: { location } });

test('predecessor log reader hashes exact raw bytes with auth confined to the pinned GitHub API', async () => {
  const bytes = Buffer.alloc(14881, 0x61);
  Buffer.from([0xef, 0xbb, 0xbf, 0x1b, 0x5b, 0x30, 0x6d]).copy(bytes);
  let originalSignal;
  const actual = await readFailedTerminalClosureLogDigest(logJob, logEnvironment, async (url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    if (!originalSignal) {
      assert.equal(url, `https://api.github.com/repos/hocheunglai-oss/fcos/actions/jobs/${logJob}/logs`);
      assert.equal(options.redirect, 'manual');
      assert.equal(options.headers.authorization, `Bearer ${logEnvironment.FCOS_CLOSURE_LOG_READ_TOKEN}`);
      assert.ok(options.signal instanceof AbortSignal);
      originalSignal = options.signal;
      return logRedirect();
    }
    assert.equal(String(url), logDownload);
    assert.equal(options.redirect, 'error');
    assert.equal(options.signal, originalSignal);
    assert.equal(options.headers, undefined);
    return new Response(bytes, { headers: { 'content-type': 'text/plain; charset=utf-8', 'content-length': String(bytes.length) } });
  });
  assert.equal(actual, createHash('sha256').update(bytes).digest('hex'));
});

test('predecessor log read requires the pinned job, separate credential and trusted direct redirect', async () => {
  const noFetch = () => assert.fail('unexpected network call');
  await assert.rejects(readFailedTerminalClosureLogDigest(12, logEnvironment, noFetch), /LOG_JOB_CHANGED/u);
  await assert.rejects(readFailedTerminalClosureLogDigest(logJob, { FCOS_RAPID_CLOSURE_GITHUB_TOKEN: 'test-owner-credential' }, noFetch),
    /LOG_CREDENTIAL_REQUIRED/u);
  await assert.rejects(readFailedTerminalClosureLogDigest(logJob, logEnvironment, () => new Response(null, { status: 403 })),
    /LOG_API_REFUSED/u);
  let calls = 0;
  await assert.rejects(readFailedTerminalClosureLogDigest(logJob, logEnvironment, () => {
    calls++;
    return logRedirect('https://productionresultssa30.blob.core.windows.net.example.com/log.txt?signature=test');
  }), /LOG_REDIRECT_INVALID/u);
  assert.equal(calls, 1);
});

test('predecessor log read rejects incomplete or oversized bodies and keeps transport details out of errors', async () => {
  await assert.rejects(readFailedTerminalClosureLogDigest(logJob, logEnvironment, () => { throw Error('private transport details'); }),
    /^Error: STAFF_PAYMENT_TERMINAL_LOG_API_UNAVAILABLE$/u);
  const responseOf = body => (url => url instanceof URL ? new Response(body, { headers: { 'content-type': 'text/plain' } }) : logRedirect());
  await assert.rejects(readFailedTerminalClosureLogDigest(logJob, logEnvironment, responseOf(Buffer.alloc(14880))), /LOG_SIZE_CHANGED/u);
  let cancelled = false;
  const oversized = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(14882)); }, cancel() { cancelled = true; } });
  await assert.rejects(readFailedTerminalClosureLogDigest(logJob, logEnvironment, responseOf(oversized)), /LOG_SIZE_CHANGED/u);
  assert.equal(cancelled, true);
  await assert.rejects(readFailedTerminalClosureLogDigest(logJob, logEnvironment, url => {
    if (url instanceof URL) throw Error('private signed download URL');
    return logRedirect();
  }), /^Error: STAFF_PAYMENT_TERMINAL_LOG_DOWNLOAD_UNAVAILABLE$/u);
});
