import test from 'node:test';
import assert from 'node:assert/strict';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { liveSha } from '../scripts/lib/rapid-release/proforma-date-devee-source.mjs';
import { inventoryPins } from '../scripts/lib/rapid-release/proforma-pdf-inventory.mjs';
import { candidateSha, mirrorHead } from '../scripts/lib/rapid-release/proforma-pdf-promotion-source.mjs';
import { assertProformaPdfQatReceipt, readProformaPdfQatReceipt } from '../scripts/lib/rapid-release/proforma-pdf-qat-receipt.mjs';

const fingerprint = 'cb7edb83eb4828a334f14c9ac1c7873442971b65e0f906701e8a073749d7b7f6';
const owner = { id: 265701760, login: 'hocheunglai-oss' };
const validationId = '0AfBh000006qXfeKAE';
const deploymentId = '0AfBh000006qPzmKAE';
const packageSha256 = digest('converted package');
const validationReportDigest = digest('validation report');
const deploymentReportDigest = digest('deployment report');

function fixture() {
  const runId = 12345;
  const verifiedOwner = {
    revision: 'a'.repeat(40), handoverId: 23456, controllerSha: 'b'.repeat(40),
    databaseReceiptId: 34567, handoverPlanHash: digest('handover plan'), workflowBlob: 'c'.repeat(40),
  };
  const date = { receiptId: 8433883992, chainDigest: digest('date chain'), bundleDigest: digest('date bundle'),
    validationJob: '0AfHF000007ODPu0AO', deploymentJob: '0AfHF000007OCoq0AG' };
  const reviews = [{ state: 'approved', user: owner, environments: [{ id: 23178773471, name: 'fcos-production-release' }],
    comment: `Approve FCOS buyer proforma PDF mirror and QAT for ${candidateSha} from ${liveSha}` }];
  const run = { id: runId, repository: { id: 1278654816 }, head_sha: verifiedOwner.revision, head_branch: 'main',
    actor: owner, triggering_actor: owner, run_attempt: 1, event: 'workflow_dispatch', status: 'completed', conclusion: 'success',
    path: '.github/workflows/fcos-proforma-pdf-qat.yml@refs/heads/main', display_title: 'FCOS buyer proforma PDF mirror and QAT ' + candidateSha };
  const jobs = { total_count: 2, jobs: ['preflight', 'qat'].map((name, index) => ({
    id: 200 + index, name, run_id: runId, run_attempt: 1, status: 'completed', conclusion: 'success',
  })) };
  const installedDigest = digest(inventoryPins.deveePostimage);
  const binding = { revision: verifiedOwner.revision, handoverId: verifiedOwner.handoverId, fingerprint, candidate: candidateSha,
    baseline: liveSha, oldMirror: { pullRequest: 9, commit: mirrorHead }, finalHash: digest('composite tree'), date,
    desktop: { pdfDigest: '2022cdd697ef2399b70ef21360b2a37ac1e56cfdc37a8e956d8c40e486e2ed6b', dateReceiptId: date.receiptId,
      verifiedPageCount: 1, temporarySettingsAndAccessRestored: true },
    installedDigest, deveeLineageDigest: digest([inventoryPins.deveeBaselineJob, ...Object.keys(inventoryPins.deveeScopedJobs)].sort()) };
  const { revision, controllerSha, handoverId, databaseReceiptId, handoverPlanHash, workflowBlob } = verifiedOwner;
  const ownerDigest = digest({ runId, revision, controllerSha, handoverId, databaseReceiptId, handoverPlanHash,
    frozenBlob: workflowBlob, reviewDigest: digest(reviews[0]), planFingerprint: fingerprint });
  const mirror = { pullRequest: 9, commit: 'd'.repeat(40) };
  const records = [];
  const append = (event, data) => {
    const payload = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: 'salesforce-buyer-proforma-pdf-qat',
      manifestHash: fingerprint, sequence: records.length, previousHash: records.at(-1)?.payload.recordHash || null,
      event, data: structuredClone(data) };
    records.push({ id: 100 + records.length, creator: { id: 41898282 }, sha: liveSha, environment: 'fcos-release-journal-v1',
      payload: { ...payload, recordHash: digest(payload) } });
  };
  const checkpoint = (stage, operation, outcome, fields) => append('salesforce.checkpoint', {
    fingerprint, stage, operation, outcome, evidenceDigest: digest({ stage, operation, outcome, fields }), ...fields,
  });
  const jobCheckpoints = (operation, id, validationId, submittedAt, reportDigest, convertedPackage) => {
    const job = { id, validationId, submittedAt, ...convertedPackage };
    checkpoint('qat', operation, 'pending', { job: { ...job, id: null } });
    checkpoint('qat', operation, 'pending', { job });
    checkpoint('qat', operation, 'resolved', { job, evidenceDigest: digest({ status: 'Succeeded', jobId: id,
      validationJobId: validationId, submittedAt, ...convertedPackage, reportDigest }) });
  };
  append('release.prepared', { ...binding, runId, ownerDigest });
  checkpoint('shared_mirror', 'publication', 'pending', {});
  checkpoint('shared_mirror', 'publication', 'resolved', { mirror });
  jobCheckpoints('validation', validationId, null, '2026-12-10T10:00:00.000Z', validationReportDigest, { packageSha256 });
  jobCheckpoints('deployment', deploymentId, validationId, '2026-12-10T10:15:00.000Z', deploymentReportDigest, {});
  append('release.waiting', { ...binding, runId, ownerDigest, mirror, validationJob: validationId, deploymentJob: deploymentId,
    validationReportDigest, deploymentReportDigest, packageSha256, inventoryDigest: installedDigest, state: 'awaiting_exact_production_approval' });
  return structuredClone({ runId, receiptId: records.at(-1).id, records, run, jobs, reviews, date, verifiedOwner });
}

function rehash(records) {
  let previousHash = null;
  for (const [sequence, row] of records.entries()) {
    const { recordHash: _old, ...fields } = row.payload;
    const payload = { ...fields, sequence, previousHash };
    previousHash = digest(payload);
    row.payload = { ...payload, recordHash: previousHash };
  }
}

test('binds the successful native QAT run, mirror and both provider checkpoints', () => {
  const input = fixture();
  input.records.reverse();
  const result = assertProformaPdfQatReceipt(input);
  assert.equal(result.receiptId, 109);
  assert.equal(result.receiptHash, input.records[0].payload.recordHash);
  assert.equal(result.mirrorCheckpointId, 102);
  assert.equal(result.validationCheckpointId, 105);
  assert.equal(result.deploymentCheckpointId, 108);
  assert.equal(result.validationJob, validationId);
  assert.equal(result.deploymentJob, deploymentId);
  assert.equal(result.packageSha256, packageSha256);
});

test('allows a resolved continuation after the original prepared run while keeping its binding', () => {
  const input = fixture();
  input.records[0].payload.data.runId--;
  input.records[0].payload.data.ownerDigest = digest('first protected run');
  rehash(input.records);
  assert.equal(assertProformaPdfQatReceipt(input).runId, input.runId);
});

test('requires terminal native workflow, jobs, approval and immutable owner binding', () => {
  for (const mutate of [
    input => { delete input.verifiedOwner; },
    input => { input.verifiedOwner.workflowBlob = 'e'.repeat(40); },
    input => { input.run.head_sha = 'e'.repeat(40); },
    input => { input.run.triggering_actor = { id: 5, login: 'someone' }; },
    input => { input.run.conclusion = 'failure'; },
    input => { input.jobs.jobs[1].run_attempt++; },
    input => { input.reviews[0].comment += ' changed'; },
    input => { input.reviews.push(structuredClone(input.reviews[0])); },
  ]) {
    const input = fixture();
    mutate(input);
    assert.throws(() => assertProformaPdfQatReceipt(input), /PROFORMA_PDF_QAT_/u);
  }
});

test('rejects wrong stages, unknown operations, changed mirror and altered provider links', () => {
  for (const mutate of [
    input => { input.receiptId--; },
    input => { input.records[2].payload.data.mirror = { pullRequest: 8, commit: 'd'.repeat(40) }; },
    input => { input.records[4].payload.data.job = { ...input.records[4].payload.data.job, id: null }; },
    input => { input.records[4].payload.data.job = { ...input.records[4].payload.data.job, packageSha256: digest('other package') }; },
    input => { input.records[5].payload.data.evidenceDigest = digest('other report'); },
    input => { input.records[7].payload.data.job = { ...input.records[7].payload.data.job, validationId: null }; },
    input => { input.records[8].payload.data.outcome = 'pending'; },
    input => { input.records[8].payload.data.stage = 'production'; },
    input => { input.records[8].creator.id = owner.id; },
    input => { input.records[0].payload.data.finalHash = digest('other source'); },
    input => { input.records[9].payload.data.deploymentReportDigest = digest('other report'); },
    input => { input.records[9].payload.data.inventoryDigest = digest('other inventory'); },
    input => { input.date.chainDigest = digest('different date chain'); },
  ]) {
    const input = fixture();
    mutate(input);
    rehash(input.records);
    assert.throws(() => assertProformaPdfQatReceipt(input), /PROFORMA_PDF_QAT_/u);
  }
});

test('refuses a mutable receipt or the wrong journal target before any reads', async () => {
  const input = fixture();
  input.records[9].payload.data.state = 'unapproved';
  assert.throws(() => assertProformaPdfQatReceipt(input), /JOURNAL_DIGEST_INVALID/u);
  await assert.rejects(readProformaPdfQatReceipt({ github: { candidateSha }, runId: 1, receiptId: 2 }),
    /PROFORMA_PDF_QAT_RECEIPT_TARGET_CHANGED/u);
});
