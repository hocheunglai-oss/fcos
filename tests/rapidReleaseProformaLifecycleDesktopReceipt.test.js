import assert from 'node:assert/strict';
import test from 'node:test';
import { assertLifecycleDesktopReceipt, readLifecycleDesktopReceipt } from '../scripts/lib/rapid-release/proforma-lifecycle-desktop-receipt.mjs';
import { DeploymentJournal } from '../scripts/lib/rapid-release/journal.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { liveSha } from '../scripts/lib/rapid-release/proforma-date-devee-source.mjs';
import { lifecycleCandidateSha, lifecycleConvertedPackageSha256 } from '../scripts/lib/rapid-release/proforma-lifecycle-source.mjs';
import { lifecycleNativeAfterDigest } from '../scripts/lib/rapid-release/proforma-lifecycle-inventory.mjs';

function evidence() {
  const receiptId = 8;
  const deveeReceipt = {
    id: 7, creator: { id: 41898282 }, environment: 'fcos-release-journal-v1', sha: liveSha,
    created_at: '2026-12-10T08:00:00Z',
    payload: {
      releaseId: 'salesforce-buyer-proforma-lifecycle-devee', event: 'release.waiting', recordHash: 'a'.repeat(64),
      data: { state: 'awaiting_native_lifecycle_acceptance', review: { candidate: lifecycleCandidateSha },
        packageSha256: lifecycleConvertedPackageSha256, inventoryDigest: lifecycleNativeAfterDigest,
        deploymentJob: '0AfHF000007OCoq0AG', fingerprint: 'b'.repeat(64) },
    },
  };
  const record = {
    id: receiptId, creator: { id: 265701760, login: 'hocheunglai-oss' }, environment: 'fcos-sandbox-desktop-acceptance-v1',
    sha: liveSha, created_at: '2026-12-10T08:20:00Z',
    payload: {
      kind: 'fcos_buyer_proforma_lifecycle_desktop/v1', candidate: lifecycleCandidateSha,
      deveeReceiptId: deveeReceipt.id, deveeReceiptHash: deveeReceipt.payload.recordHash,
      deveeDeploymentJob: deveeReceipt.payload.data.deploymentJob, fingerprint: deveeReceipt.payload.data.fingerprint,
      orgId: '00D1m0000008kioEAA', fixture: 'HK2621071T', literalBrowser: true, synthetic: true, evidenceDigest: 'c'.repeat(64),
      cases: ['open-saved-proforma','cancel-reviewed-deletion','delete-reviewed-synthetic-proforma','review-again','deprecated-control'],
      filePreservation: { pdfSha256: '2022cdd697ef2399b70ef21360b2a37ac1e56cfdc37a8e956d8c40e486e2ed6b',
        sameDocument: true, sameVersion: true, ownerAccessVerified: true },
      effects: { reviewedProformasDeleted: 1, unissuedSourceLines: 2, paymentWrites: 0,
        finalInvoicesCreated: 0, documentsSent: 0, productionWrites: 0 },
      cleanup: { permissionsRestored: true, settingsRestored: true, deprecatedControlRestored: true },
      observedAt: '2026-12-10T08:19:00Z',
    },
  };
  return { record, receiptId, deveeReceipt };
}

test('binds the desktop evidence to the exact DEVEE deployment and verified lifecycle fixture', () => {
  const input = evidence();
  const proof = assertLifecycleDesktopReceipt(input);
  assert.equal(proof.deploymentJob, input.deveeReceipt.payload.data.deploymentJob);
  assert.equal(proof.receiptId, input.receiptId);
  assert.equal(proof.candidate, lifecycleCandidateSha);
});

test('refuses a different browser owner, DEVEE receipt, or replayed date', () => {
  const wrongOwner = evidence();
  wrongOwner.record.creator.id = 41898282;
  assert.throws(() => assertLifecycleDesktopReceipt(wrongOwner), /DESKTOP_OWNER_CHANGED/);
  const wrongReceipt = evidence();
  wrongReceipt.record.payload.deveeReceiptHash = 'd'.repeat(64);
  assert.throws(() => assertLifecycleDesktopReceipt(wrongReceipt), /DESKTOP_OWNER_CHANGED/);
  const stale = evidence();
  stale.record.payload.observedAt = stale.deveeReceipt.created_at;
  assert.throws(() => assertLifecycleDesktopReceipt(stale), /OBSERVATION_ORDER_CHANGED/);
});

test('requires PDF retention, all five cases, zero payment writes and access cleanup', () => {
  for (const alter of [
    proof => { proof.filePreservation.ownerAccessVerified = false; },
    proof => { proof.cases.pop(); },
    proof => { proof.effects.paymentWrites = 1; },
    proof => { proof.cleanup.permissionsRestored = false; },
  ]) {
    const input = evidence();
    alter(input.record.payload);
    assert.throws(() => assertLifecycleDesktopReceipt(input), /DESKTOP_EVIDENCE_INCOMPLETE/);
  }
});


test('reads the exact protected approval and full DEVEE validation and deployment chain', async () => {
  const { record, deveeReceipt } = evidence();
  const runId = 42;
  const revision = 'a'.repeat(40);
  const user = record.creator;
  const data = deveeReceipt.payload.data;
  const review = { ...data.review, revision };
  const fingerprint = digest(review);
  const binding = { runId, review, revision, fingerprint };
  const records = [];
  const approval = { state: 'approved', user, comment: 'Approve FCOS buyer proforma lifecycle DEVEE scope ' + fingerprint,
    environments: [{ id: 23178773471, name: 'fcos-production-release' }] };
  const run = { id: runId, repository: { id: 1278654816 }, head_branch: 'main', head_sha: revision, run_attempt: 1,
    event: 'workflow_dispatch', status: 'completed', conclusion: 'success', actor: user, triggering_actor: user,
    path: '.github/workflows/fcos-proforma-lifecycle-devee.yml@main',
    display_title: 'FCOS buyer proforma lifecycle DEVEE ' + fingerprint };
  const github = {
    candidateSha: liveSha,
    async pages() { return [...records].reverse(); },
    async write(_, event) {
      records.push({ id: 20 + records.length, creator: deveeReceipt.creator, sha: event.ref, environment: event.environment,
        payload: event.payload, created_at: deveeReceipt.created_at });
    },
    async read(path) {
      if (path.endsWith('/approvals')) return [approval];
      if (path.includes('/jobs?')) return { total_count: 2, jobs: ['preflight', 'devee'].map((name, index) => ({
        id: 100 + index, run_id: runId, run_attempt: 1, name, status: 'completed', conclusion: 'success',
      })) };
      if (path.endsWith('/deployments/' + record.id)) return record;
      return run;
    },
  };
  const journal = new DeploymentJournal({ github, releaseId: deveeReceipt.payload.releaseId, manifestHash: fingerprint,
    actorIds: [deveeReceipt.creator.id] });
  await journal.append('release.prepared', binding);
  const validationJob = '0AfHF000007ODPu0AO';
  const validationReportDigest = 'c'.repeat(64);
  const deploymentReportDigest = 'd'.repeat(64);
  for (const [operation, jobId, fields, reportDigest] of [
    ['validation', validationJob, { validationJobId: null, packageSha256: data.packageSha256 }, validationReportDigest],
    ['deployment', data.deploymentJob, { validationJobId: validationJob }, deploymentReportDigest],
  ]) {
    for (const status of ['submitting', 'Submitted', 'Succeeded']) {
      await journal.checkpoint({ operation, fingerprint, stage: 'devee', record: {
        status, jobId: status === 'submitting' ? null : jobId, submittedAt: '2026-12-10T07:55:00.000Z',
        ...fields, ...(status === 'Succeeded' && { reportDigest }),
      } });
    }
  }
  const terminal = await journal.append('release.waiting', { ...data, ...binding, validationJob,
    validationReportDigest, deploymentReportDigest });
  Object.assign(record.payload, { deveeReceiptId: terminal.id, deveeReceiptHash: terminal.payload.recordHash, fingerprint });
  const input = { github, runId, receiptId: record.id, deveeReceiptId: terminal.id, verifiedRevision: revision };
  assert.equal((await readLifecycleDesktopReceipt(input)).deveeReceiptId, terminal.id);
  approval.state = 'rejected';
  await assert.rejects(readLifecycleDesktopReceipt(input), /NATIVE_APPROVAL_REQUIRED/);
  approval.state = 'approved';
  records.splice(2, 1);
  await assert.rejects(readLifecycleDesktopReceipt(input), /JOURNAL_FORK_OR_GAP/);
});
