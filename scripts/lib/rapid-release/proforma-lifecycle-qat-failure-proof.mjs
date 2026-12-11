import { canonical, digest, isDigest, requireCondition as check, targets } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { liveSha } from './proforma-date-devee-source.mjs';
import { readLifecyclePromotionPrerequisite } from './proforma-lifecycle-promotion-source.mjs';
import { assertLifecycleQatNativeRun, lifecycleQatReleaseId } from './proforma-lifecycle-qat-receipt.mjs';

export const originalLifecycleQatFailure = Object.freeze({
  runId: 48712245501, revision: '1b69d4fabc0d8aac16f01a10d3b0aaffad936013', desktopReceiptId: 8461562161,
  fingerprint: '46c66860144b6474aa0f251d25f2115df4ab3c2c6cade97dc232a540076375d4',
  mirror: 'ddd06ab4fdc79cb4e0f43d2f0a96d35226aaa0be', receiptId: 8462229457,
  receiptHash: 'e349073930fbd1f4a7ec8d614bda73e356604b50509a0fb11981d62130930213',
  jobId: '0AfBh000006qxmwKAA', reportDigest: '45be8cf5b05baed2a8b19b734eabba2d10862fa1bdc07c4bf780170f58c03fcb',
  evidenceDigest: 'd9b942fdaddcdae161588261daaafd7ac841424ad6aec6ce2551bd9a73e2854b',
});
const original = originalLifecycleQatFailure;
const api = '/repos/' + targets().repository;

export function assertLifecycleQatFailure({ records, receipt, run, jobs, reviews, prerequisite }) {
  const review = { kind: lifecycleQatReleaseId + '/v1', revision: original.revision, ...prerequisite };
  const fingerprint = digest(review);
  check(fingerprint === original.fingerprint && prerequisite.desktop?.receiptId === original.desktopReceiptId,
    'PROFORMA_LIFECYCLE_ORIGINAL_REVIEW_CHANGED');
  assertLifecycleQatNativeRun({ run, jobs, reviews, runId: original.runId, revision: original.revision,
    fingerprint, terminal: ['failure'] });
  check(records.every(row => row.creator?.id === 41898282 && row.sha === liveSha
    && row.environment === 'fcos-release-journal-v1'), 'PROFORMA_LIFECYCLE_ORIGINAL_OWNER_CHANGED');
  const chain = validateChain(records, fingerprint, lifecycleQatReleaseId);
  const [prepared, mirrorIntent, mirrorResult, intent, submitted, terminal] = chain;
  check(chain.length === 6 && records.length === 6 && receipt?.id === original.receiptId
    && terminal.id === receipt.id && terminal.payload.recordHash === original.receiptHash
    && receipt.payload?.recordHash === original.receiptHash && canonical(receipt.payload) === canonical(terminal.payload)
    && prepared.payload.event === 'release.prepared' && prepared.payload.data.runId === original.runId
    && prepared.payload.data.fingerprint === fingerprint && canonical(prepared.payload.data.review) === canonical(review)
    && isDigest(prepared.payload.data.ownerDigest) && Number.isSafeInteger(prepared.payload.data.handoverId)
    && !pendingOperations(chain).length, 'PROFORMA_LIFECYCLE_ORIGINAL_CHAIN_CHANGED');
  const mi = mirrorIntent.payload.data, mr = mirrorResult.payload.data;
  check([mirrorIntent, mirrorResult].every(row => row.payload.event === 'salesforce.checkpoint'
    && row.payload.data.fingerprint === fingerprint && row.payload.data.stage === 'shared_mirror'
    && row.payload.data.operation === 'publication') && mi.outcome === 'pending' && mr.outcome === 'resolved'
    && mi.mirrorIntent?.parent === review.mirror.commit && mi.mirrorIntent?.pullRequest === 9
    && mr.mirror?.pullRequest === 9 && mr.mirror.commit === original.mirror,
  'PROFORMA_LIFECYCLE_ORIGINAL_MIRROR_CHANGED');
  const rows = [intent, submitted, terminal];
  check(rows.every((row, index) => {
    const d = row.payload.data;
    return row.payload.event === 'salesforce.checkpoint' && d.fingerprint === fingerprint && d.stage === 'qat'
      && d.operation === 'validation' && d.outcome === (index === 2 ? 'resolved' : 'pending')
      && d.job?.id === (index === 0 ? null : original.jobId) && d.job.validationId === null
      && d.job.packageSha256 === review.packageSha256 && d.job.submittedAt === intent.payload.data.job.submittedAt
      && Number.isFinite(Date.parse(d.job.submittedAt));
  }) && terminal.payload.data.validationTerminal?.status === 'Failed'
    && terminal.payload.data.validationTerminal.reportDigest === original.reportDigest
    && terminal.payload.data.evidenceDigest === original.evidenceDigest,
  'PROFORMA_LIFECYCLE_ORIGINAL_VALIDATION_CHANGED');
  return { review, fingerprint, mirror: { ...mi.mirrorIntent, ...mr.mirror }, job: terminal.payload.data.job,
    receiptId: receipt.id, recordHash: terminal.payload.recordHash, evidenceDigest: original.evidenceDigest,
    reportDigest: original.reportDigest };
}

export async function readLifecycleQatFailure(github) {
  check(github.candidateSha === liveSha, 'PROFORMA_LIFECYCLE_ORIGINAL_TARGET_CHANGED');
  const route = api + '/actions/runs/' + original.runId;
  const [run, jobs, reviews, receipt, deployments, prerequisite] = await Promise.all([
    github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'), github.read(route + '/approvals'),
    github.read(api + '/deployments/' + original.receiptId),
    github.pages(api + '/deployments?environment=fcos-release-journal-v1&sha=' + liveSha + '&per_page=100'),
    readLifecyclePromotionPrerequisite(github, original.desktopReceiptId),
  ]);
  return assertLifecycleQatFailure({ run, jobs, reviews, receipt, prerequisite,
    records: deployments.filter(row => row.payload?.releaseId === lifecycleQatReleaseId) });
}
