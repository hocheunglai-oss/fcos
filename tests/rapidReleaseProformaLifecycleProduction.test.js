import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { liveSha } from '../scripts/lib/rapid-release/proforma-date-devee-source.mjs';
import { assertLifecycleProductionRecoveryRun, assertLifecycleQatJournal, assertLifecycleQatNativeRun,
  lifecycleProductionDecision, lifecycleProductionWorkflow, lifecycleQatDecision, lifecycleQatReleaseId,
  lifecycleQatWorkflow } from '../scripts/lib/rapid-release/proforma-lifecycle-qat-receipt.mjs';

function envelope({ stage = 'qat', terminal = 'success' } = {}) {
  const runId = 52, revision = '1'.repeat(40), fingerprint = '2'.repeat(64);
  const owner = { login: 'hocheunglai-oss', id: 265701760 };
  const production = stage === 'production';
  const decision = production ? lifecycleProductionDecision(fingerprint) : lifecycleQatDecision(fingerprint);
  const run = { id: runId, head_sha: revision, head_branch: 'main', event: 'workflow_dispatch', status: 'completed',
    run_attempt: 1, conclusion: terminal, repository: { id: 1278654816 }, actor: owner, triggering_actor: owner,
    display_title: decision.title, path: production ? lifecycleProductionWorkflow : lifecycleQatWorkflow };
  const jobs = { total_count: 2, jobs: [
    { id: 58, name: 'preflight', run_id: runId, run_attempt: 1, status: 'completed', conclusion: 'success' },
    { id: 59, name: stage, run_id: runId, run_attempt: 1, status: 'completed', conclusion: terminal },
  ] };
  const reviews = [{ state: 'approved', user: owner, comment: decision.approval,
    environments: [{ id: 23178773471, name: 'fcos-production-release' }] }];
  return { run, jobs, reviews, runId, revision, fingerprint, terminal: [terminal] };
}

function journal({ mismatch = false, unresolved = false, mirrorChanged = false } = {}) {
  const runId = 52, receiptId = 194, handoverId = 88;
  const review = { kind: lifecycleQatReleaseId + '/v1', revision: '1'.repeat(40), mirror: { pullRequest: 9, commit: '2'.repeat(40) },
    packageSha256: '3'.repeat(64), afterDigest: '4'.repeat(64) };
  const fingerprint = digest(review), ownerDigest = '5'.repeat(64);
  const validationJob = '0AfBh000006quNdKAI', deploymentJob = '0AfBh000006quPFKAY';
  const qat = { validationJob, deploymentJob, packageSha256: review.packageSha256, inventoryDigest: review.afterDigest,
    validationReportDigest: '6'.repeat(64), deploymentReportDigest: '7'.repeat(64) };
  const mirrorIntent = { pullRequest: 9, branch: 'codex/fcos-mirror', parent: review.mirror.commit, changedPathsDigest: '8'.repeat(64) };
  const mirror = { pullRequest: 9, commit: '9'.repeat(40) };
  const records = [];
  function append(event, data) {
    const payload = { schemaVersion: 1, kind: 'fcos_rapid_release_event', manifestHash: fingerprint,
      releaseId: lifecycleQatReleaseId, sequence: records.length, previousHash: records.at(-1)?.payload.recordHash || null, event, data };
    const record = { id: event === 'release.waiting' ? receiptId : records.length + 100, creator: { id: 41898282 },
      sha: liveSha, environment: 'fcos-release-journal-v1', payload: { ...payload, recordHash: digest(payload) } };
    records.push(record);
    return record;
  }
  const bound = { review, fingerprint, handoverId, runId, ownerDigest };
  append('release.prepared', bound);
  append('salesforce.checkpoint', { fingerprint, stage: 'shared_mirror', operation: 'publication', outcome: 'pending', mirrorIntent });
  append('salesforce.checkpoint', { fingerprint, stage: 'shared_mirror', operation: 'publication', outcome: 'resolved', mirror });
  for (const operation of ['validation', 'deployment']) {
    const validation = operation === 'validation';
    const jobId = validation ? validationJob : deploymentJob;
    const submittedAt = '2026-12-10T18:00:00.000Z';
    const base = { fingerprint, stage: 'qat', operation };
    const job = { validationId: validation ? null : mismatch ? '0AfBh000006qPzmKAE' : validationJob, submittedAt,
      ...(validation && { packageSha256: review.packageSha256 }) };
    append('salesforce.checkpoint', { ...base, outcome: 'pending', job: { ...job, id: null } });
    append('salesforce.checkpoint', { ...base, outcome: 'pending', job: { ...job, id: jobId } });
    append('salesforce.checkpoint', { ...base, outcome: unresolved && !validation ? 'pending' : 'resolved', job: { ...job, id: jobId },
      evidenceDigest: digest({ status: 'Succeeded', jobId, validationJobId: job.validationId, submittedAt,
        ...(validation && { packageSha256: review.packageSha256 }),
        reportDigest: validation ? qat.validationReportDigest : qat.deploymentReportDigest }) });
  }
  const receipt = append('release.waiting', { ...bound, state: 'awaiting_exact_production_approval', qat,
    mirror: { ...mirrorIntent, ...mirror, ...(mirrorChanged && { commit: 'a'.repeat(40) }) } });
  return { records, receipt, runId, receiptId, review };
}

test('Production adopts only the exact QAT approval and journal-backed Mirror, validation and Quick Deploy', () => {
  assert.doesNotThrow(() => assertLifecycleQatNativeRun(envelope()));
  const wrong = envelope();
  wrong.reviews[0].comment = 'Approve some other package';
  assert.throws(() => assertLifecycleQatNativeRun(wrong), /PROTECTED_APPROVAL_REQUIRED/u);
  const proof = assertLifecycleQatJournal(journal());
  assert.equal(proof.qat.deploymentJob, '0AfBh000006quPFKAY');
  assert.throws(() => assertLifecycleQatJournal(journal({ mismatch: true })), /QAT_JOB_LINK_CHANGED/u);
  assert.throws(() => assertLifecycleQatJournal(journal({ unresolved: true })), /QAT_RECEIPT_CHANGED/u);
  assert.throws(() => assertLifecycleQatJournal(journal({ mirrorChanged: true })), /MIRROR_RECEIPT_CHANGED/u);
});

test('recovery requires a terminal exact Production run and its prior protected approval', () => {
  assert.doesNotThrow(() => assertLifecycleProductionRecoveryRun(envelope({ stage: 'production', terminal: 'failure' })));
  assert.throws(() => assertLifecycleProductionRecoveryRun(envelope({ stage: 'production', terminal: 'success' })),
    /PROTECTED_RUN_CHANGED/u);
  const unapproved = envelope({ stage: 'production', terminal: 'failure' });
  unapproved.reviews = [];
  assert.throws(() => assertLifecycleProductionRecoveryRun(unapproved), /PROTECTED_APPROVAL_REQUIRED/u);
});

test('Production workflow keeps QAT receipt inputs and excludes sandbox credentials', () => {
  const workflow = readFileSync(new URL('../.github/workflows/fcos-proforma-lifecycle-production.yml', import.meta.url), 'utf8');
  const [preflight, production] = workflow.split('\n  production:\n');
  assert.ok(production);
  assert.match(preflight, /FCOS_PROFORMA_LIFECYCLE_QAT_RECEIPT/u);
  assert.doesNotMatch(preflight, /secrets\./u);
  assert.match(production, /FCOS_RAPID_SALESFORCE_PRODUCTION_PRIVATE_KEY/u);
  assert.doesNotMatch(production, /FCOS_RAPID_SALESFORCE_(?:QAT|DEVEE)_|FCOS_RAPID_SUPABASE_ACCESS_TOKEN/u);
  const entry = new URL('../scripts/release-proforma-lifecycle-production.mjs', import.meta.url);
  const attempt = spawnSync(process.execPath, [entry.pathname, '--preflight'], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME }, encoding: 'utf8',
  });
  assert.equal(attempt.status, 1);
  assert.equal(attempt.stderr.trim(), 'PROFORMA_LIFECYCLE_PRODUCTION_QAT_RECEIPT_REQUIRED');
});
