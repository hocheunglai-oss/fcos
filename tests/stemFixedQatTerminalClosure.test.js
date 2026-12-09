import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { verifyStemFixedQatRequests } from '../scripts/reconcile-stem-fixed-qat.mjs';
import { appendStemFixedQatClosure, assertNativeStemFixedQatClosure, assertStemFixedQatReview, assertStemFixedQatTerminalReport,
  stemFixedQatClosureJob, stemFixedQatClosureResult, stemFixedQatClosureTitle, stemFixedQatClosureWorkflow,
  stemFixedQatJournal, stemFixedQatOriginal as original,
  verifyStemFixedQatJournal } from '../scripts/lib/rapid-release/stem-fixed-qat-closure.mjs';

const completedBy = '2026-12-09T07:01:45Z';
const intentAt = '2026-12-09T06:58:56Z';
const owner = { id: original.ownerId, login: 'hocheunglai-oss' };
const bot = { id: original.botId, login: 'github-actions[bot]' };
const freshEvidence = () => ({
  closureRunId: original.runId + 1, closureController: 'a'.repeat(40), evidenceDigest: 'b'.repeat(64), reportDigest: 'c'.repeat(64),
});

function failedReport() {
  return {
    id: original.qatJobId, status: 'Failed', checkOnly: true, done: true, success: false, rollbackOnError: true,
    createdDate: '2026-12-09T07:00:52.000Z', completedDate: '2026-12-09T07:01:39.000Z',
    numberComponentErrors: 1, numberTestErrors: 0, numberTestsTotal: 0,
    details: { componentFailures: {
      componentType: 'Layout', fullName: 'Payment__c-Payment Layout', fileName: 'layouts/Payment__c-Payment Layout.layout',
      problem: 'In field: field - no CustomField named Payment__c.CurrencyIsoCode found', problemType: 'Error',
      success: false, changed: false, created: false, deleted: false,
    } },
  };
}

function record(id, event, data = {}, extraPayload = {}) {
  return {
    id, creator: bot, sha: original.candidate, ref: original.candidate, environment: 'fcos-release-journal-v1',
    task: 'fcos-release-journal', created_at: '2026-12-09T07:01:42Z',
    payload: { releaseId: original.releaseId, event, data, ...extraPayload },
  };
}

function stoppedChain() {
  const qat = { stage: 'qat', operation: 'validation', fingerprint: original.fingerprint, evidenceDigest: 'a'.repeat(64) };
  const job = { id: original.qatJobId, validationId: null, submittedAt: original.qatSubmittedAt };
  return [
    record(8401932441, 'release.prepared'),
    record(8401932665, 'build.passed'),
    record(8401937362, 'stage.intent', { operationId: 'stage' }),
    record(8401938362, 'stage.result', { operationId: 'stage' }),
    record(8402044755, 'smoke.passed'),
    record(8402167531, 'approval.accepted'),
    record(8402171991, 'prerequisites.intent', { operationId: original.releaseId + '-prerequisites' }),
    record(8402187716, 'salesforce.checkpoint', { stage: 'devee', operation: 'validation', outcome: 'resolved' }),
    record(8402189901, 'salesforce.checkpoint', { stage: 'devee', operation: 'deployment', outcome: 'resolved' }),
    record(8402204775, 'salesforce.checkpoint', { ...qat, outcome: 'pending', job: { ...job, id: null } }),
    record(8402206947, 'salesforce.checkpoint', { ...qat, outcome: 'pending', job }),
    record(8402221889, 'salesforce.checkpoint', { ...qat, outcome: 'resolved', job }),
    record(8402222205, 'obstacle.detected', {}, { recordHash: original.head }),
  ];
}

test('only the exact rollback-on-error terminal check-only Payment Layout failure qualifies', () => {
  const report = failedReport();
  const proof = assertStemFixedQatTerminalReport(report, completedBy);
  assert.equal(proof.jobId, original.qatJobId);
  assert.equal(proof.checkOnly, true);
  assert.match(proof.reportDigest, /^[a-f0-9]{64}$/u);
  for (const change of [
    { checkOnly: false }, { done: false }, { rollbackOnError: false }, { numberComponentErrors: 2 },
    { numberTestErrors: 1 }, { completedDate: '2026-12-09T07:01:46Z' },
    { details: { componentFailures: { ...report.details.componentFailures, fullName: 'Payment__c-Other Layout' } } },
  ]) assert.throws(() => assertStemFixedQatTerminalReport({ ...report, ...change }, completedBy), /TERMINAL_REPORT_MISMATCH/u);
});

test('native QAT and Production request windows reject extra requests or active jobs', () => {
  const empty = { done: true, totalSize: 0, records: [] };
  const row = { Id: original.qatJobId, Status: 'Failed', CreatedDate: '2026-12-09T07:00:52.000Z' };
  const rows = { done: true, totalSize: 1, records: [row] };
  const request = { originalJob: original.qatJobId, intentAt, completedBy, rows, active: empty };
  assert.deepEqual(verifyStemFixedQatRequests(request), [{ id: row.Id, status: row.Status, createdAt: row.CreatedDate }]);
  assert.deepEqual(verifyStemFixedQatRequests({ ...request, originalJob: undefined, rows: empty }), []);
  assert.throws(() => verifyStemFixedQatRequests({ ...request, originalJob: undefined }), /UNEXPECTED_PRODUCTION_REQUEST/u);
  assert.throws(() => verifyStemFixedQatRequests({ ...request, active: rows }), /EFFECT_WINDOW_UNAVAILABLE/u);
  assert.throws(() => verifyStemFixedQatRequests({ ...request, rows: { ...rows, totalSize: 2 } }), /EFFECT_WINDOW_UNAVAILABLE/u);
  const extra = { ...row, Id: '0AfBh000006qPzmKAE' };
  assert.throws(() => verifyStemFixedQatRequests({ ...request, rows: { ...rows, totalSize: 2, records: [row, extra] } }),
    /UNEXPECTED_QAT_REQUEST/u);
});

test('only the historical journal boundary with resolved QAT and an outstanding prerequisite intent is eligible', async () => {
  const chain = stoppedChain();
  assert.equal(verifyStemFixedQatJournal(chain, completedBy).receipt, undefined);
  const pendingQat = structuredClone(chain);
  pendingQat[11].payload.data.outcome = 'pending';
  assert.throws(() => verifyStemFixedQatJournal(pendingQat, completedBy), /CHECKPOINT_CHANGED/u);
  const promotionIntent = structuredClone(chain);
  promotionIntent[12].payload.event = 'promote.intent';
  assert.throws(() => verifyStemFixedQatJournal(promotionIntent, completedBy), /JOURNAL_BOUNDARY_CHANGED/u);
  const duplicate = stemFixedQatJournal({ pages: async () => [chain[12], chain[12]] });
  await assert.rejects(duplicate.read(), /DUPLICATE_RECORD/u);
});

test('the one journal write reconciles by readback when the acknowledgement is lost', async () => {
  const chain = stoppedChain();
  const evidence = freshEvidence();
  let writes = 0;
  const journal = {
    async read() { return chain; },
    async append(event, data, options) {
      writes++;
      assert.equal(event, 'prerequisites.result');
      assert.equal(options.expectedPreviousHash, original.head);
      const result = record(8402300001, event, data, { previousHash: original.head });
      result.created_at = '2026-12-09T07:10:00Z';
      chain.push(result);
      throw new Error('Lost acknowledgement');
    },
  };
  const receipt = await appendStemFixedQatClosure({ journal, goLiveCompletedAt: completedBy, evidence });
  assert.deepEqual(receipt.payload.data, stemFixedQatClosureResult(evidence));
  assert.equal(receipt.payload.data.outcome, 'not_applied');
  assert.equal(receipt.payload.data.qatDeploymentSubmitted, false);
  assert.equal(receipt.payload.data.productionSalesforceSubmitted, false);
  assert.equal(receipt.payload.data.promotionSubmitted, false);
  assert.equal((await appendStemFixedQatClosure({ journal, goLiveCompletedAt: completedBy, evidence })).id, receipt.id);
  assert.equal(writes, 1);
  await assert.rejects(appendStemFixedQatClosure({ journal, goLiveCompletedAt: completedBy,
    evidence: { ...evidence, reportDigest: 'd'.repeat(64) } }), /RECEIPT_CHANGED/u);
  const wrong = structuredClone(chain);
  wrong.at(-1).creator = owner;
  assert.throws(() => verifyStemFixedQatJournal(wrong, completedBy), /RECEIPT_INVALID/u);
});

test('a missing append acknowledgement never triggers a second write', async () => {
  let writes = 0;
  const journal = {
    async read() { return stoppedChain(); },
    async append() { writes++; throw new Error('Transport refused'); },
  };
  await assert.rejects(appendStemFixedQatClosure({ journal, goLiveCompletedAt: completedBy, evidence: freshEvidence() }),
    /APPEND_OUTCOME_UNCERTAIN/u);
  assert.equal(writes, 1);
});

test('protected closure requires the exact owner review and repository writer serialization', () => {
  const review = { state: 'approved', user: owner, environments: [{ id: 23178773471, name: 'fcos-production-release' }] };
  assert.doesNotThrow(() => assertStemFixedQatReview([review]));
  assert.throws(() => assertStemFixedQatReview([{ ...review, user: bot }]), /NATIVE_REVIEW_REQUIRED/u);
  assert.throws(() => assertStemFixedQatReview([review, { ...review, state: 'rejected' }]), /NATIVE_REVIEW_REQUIRED/u);
  const workflow = readFileSync(new URL('../.github/workflows/fcos-stem-fixed-qat-closure.yml', import.meta.url), 'utf8');
  assert.match(workflow, /group: fcos-production-release\n  cancel-in-progress: false\n  queue: max/u);
  assert.match(workflow, /github\.ref_protected/u);
  assert.match(workflow, /environment: fcos-production-release/u);
  assert.match(workflow, /FCOS_RAPID_READONLY_DATABASE_URL/u);
  assert.match(workflow, /deployments: write/u);
  assert.doesNotMatch(workflow, /MIRROR_TOKEN|SUPABASE_ACCESS_TOKEN|git push/u);
});

test('replacement adoption requires completed native execution of the dedicated closure', async () => {
  const evidence = freshEvidence();
  const data = stemFixedQatClosureResult(evidence);
  const receipt = record(8402300001, 'prerequisites.result', data);
  receipt.created_at = '2026-12-09T07:10:00Z';
  const run = {
    id: evidence.closureRunId, repository: { id: original.repositoryId, full_name: 'hocheunglai-oss/fcos' },
    head_sha: evidence.closureController, head_branch: 'main', run_attempt: 1, event: 'workflow_dispatch',
    actor: owner, triggering_actor: owner, path: stemFixedQatClosureWorkflow, display_title: stemFixedQatClosureTitle,
    status: 'completed', conclusion: 'success',
  };
  const job = {
    name: stemFixedQatClosureJob, run_id: run.id, run_attempt: 1, status: 'completed', conclusion: 'success',
    started_at: '2026-12-09T07:08:00Z', completed_at: '2026-12-09T07:11:00Z',
  };
  const approval = { user: owner, state: 'approved', environments: [{ id: 23178773471, name: 'fcos-production-release' }] };
  const base = '/repos/hocheunglai-oss/fcos/actions/runs/' + run.id;
  const responses = new Map([
    [base, run], [base + '/attempts/1/jobs?per_page=100', { total_count: 1, jobs: [job] }], [base + '/approvals', [approval]],
  ]);
  const github = { read: async path => responses.get(path) };
  await assert.doesNotReject(assertNativeStemFixedQatClosure(github, receipt));
  responses.set(base, { ...run, status: 'in_progress', conclusion: null });
  await assert.rejects(assertNativeStemFixedQatClosure(github, receipt), /NATIVE_RECEIPT_MISMATCH/u);
  responses.set(base, run);
  responses.set(base + '/approvals', []);
  await assert.rejects(assertNativeStemFixedQatClosure(github, receipt), /NATIVE_REVIEW_REQUIRED/u);
});
