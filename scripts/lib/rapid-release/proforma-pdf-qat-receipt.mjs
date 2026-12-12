import { canonical, digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { validateChain } from './journal.mjs';
import { nativeWorkflowPath } from './providers.mjs';
import { liveSha } from './proforma-date-devee-source.mjs';
import { readProformaPdfDatePrerequisite } from './proforma-pdf-adoption.mjs';
import { inventoryPinDigest, inventoryPins } from './proforma-pdf-inventory.mjs';
import { candidateSha, mirrorHead, sourceFingerprint } from './proforma-pdf-promotion-source.mjs';

const releaseId = 'salesforce-buyer-proforma-pdf-qat';
const workflow = '.github/workflows/fcos-proforma-pdf-qat.yml';
const gateName = 'fcos-production-release';
const gateId = 23178773471;
const repositoryId = 1278654816;
const ownerId = 265701760;
const botId = 41898282;
const api = '/repos/' + targets().repository;
const isId = id => Number.isSafeInteger(id) && id > 0;
const isJobId = id => /^0Af[A-Za-z0-9]{15}$/u.test(id || '');
const isOwner = actor => actor?.id === ownerId && actor.login === targets().account;
const isTimestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;

const oldMirror = { pullRequest: 9, commit: mirrorHead };
const desktop = {
  pdfDigest: '2022cdd697ef2399b70ef21360b2a37ac1e56cfdc37a8e956d8c40e486e2ed6b',
  dateReceiptId: 8433883992,
  verifiedPageCount: 1,
  temporarySettingsAndAccessRestored: true,
};
const baselineSourceHash = 'f93d93441e615cf367fe90fdb35377cd67b06c7b0397812ccfa707f16a0c2269';
export const proformaPdfTestPlan = { level: 'RunSpecifiedTests', minimumTests: 56, tests: [
  'FcosNativeInvoiceControllerTest', 'FcosBuyerInvoiceValuationV2Test', 'FcosBuyerInvoiceEurV2Test',
  'FcosBuyerInvoiceHkdV2Test', 'FcosTradeProformaServiceTest', 'FcosSupplierInvoiceValuationV2Test',
  'FcosNativeInvoiceValuationV2Test', 'InvoiceControllerTest', 'FcosNativeEntryIntegrationTest', 'InvoiceReplacementTest',
] };
const fingerprint = digest({ liveSha, sourceFingerprint, inventoryPinDigest, baselineSourceHash, testPlan: proformaPdfTestPlan, desktop });

function verifyTerminalRun(run, jobs, reviews, runId, owner) {
  check(run?.id === runId && run.repository?.id === repositoryId && run.head_sha === owner.revision
    && run.head_branch === 'main' && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.status === 'completed' && run.conclusion === 'success' && nativeWorkflowPath(run) === workflow
    && run.display_title === 'FCOS buyer proforma PDF mirror and QAT ' + candidateSha
    && isOwner(run.actor) && isOwner(run.triggering_actor), 'PROFORMA_PDF_QAT_TERMINAL_RUN_REQUIRED');
  check(jobs?.total_count === 2 && jobs.jobs?.length === 2
    && jobs.jobs.every(job => isId(job.id) && job.run_id === runId && job.run_attempt === 1
      && job.status === 'completed' && job.conclusion === 'success')
    && new Set(jobs.jobs.map(job => job.id)).size === 2
    && jobs.jobs.some(job => job.name === 'preflight') && jobs.jobs.some(job => job.name === 'qat'),
  'PROFORMA_PDF_QAT_TERMINAL_JOBS_REQUIRED');
  const approvals = Array.isArray(reviews) ? reviews.filter(review =>
    review.environments?.some(item => item.id === gateId && item.name === gateName)) : [];
  check(approvals.length === 1 && approvals[0].state === 'approved' && isOwner(approvals[0].user)
    && approvals[0].comment === 'Approve FCOS buyer proforma PDF mirror and QAT for ' + candidateSha + ' from ' + liveSha,
  'PROFORMA_PDF_QAT_NATIVE_REVIEW_REQUIRED');
  return digest({ runId, revision: owner.revision, controllerSha: owner.controllerSha, handoverId: owner.handoverId,
    databaseReceiptId: owner.databaseReceiptId, handoverPlanHash: owner.handoverPlanHash, frozenBlob: owner.workflowBlob,
    reviewDigest: digest(approvals[0]), planFingerprint: fingerprint });
}

function verifyJob(rows, operation, id, validationId, packageSha256, reportDigest) {
  check(isJobId(id) && isDigest(reportDigest), 'PROFORMA_PDF_QAT_JOB_PROOF_CHANGED');
  const [intent, submission, resolved] = rows.map(row => row.payload.data);
  const submittedAt = intent.job?.submittedAt;
  const convertedPackage = packageSha256 ? { packageSha256 } : {};
  const job = { id, validationId, submittedAt, ...convertedPackage };
  check(isTimestamp(submittedAt)
    && canonical(intent.job) === canonical({ ...job, id: null })
    && canonical(submission.job) === canonical(job) && canonical(resolved.job) === canonical(job)
    && resolved.evidenceDigest === digest({ status: 'Succeeded', jobId: id, validationJobId: validationId,
      submittedAt, ...convertedPackage, reportDigest }), 'PROFORMA_PDF_QAT_' + operation.toUpperCase() + '_CHECKPOINT_CHANGED');
  return rows[2].id;
}

// The caller must resolve verifiedOwner from immutable native handover and
// frozen workflow evidence for this QAT run before using it for approval.
export async function readProformaPdfQatReceipt({ github, runId, receiptId, verifiedOwner }) {
  check(github?.candidateSha === liveSha && isId(runId) && isId(receiptId), 'PROFORMA_PDF_QAT_RECEIPT_TARGET_CHANGED');
  const route = api + '/actions/runs/' + runId;
  const journalRoute = api + '/deployments?environment=fcos-release-journal-v1&sha=' + liveSha + '&per_page=100';
  const [records, run, jobs, reviews] = await Promise.all([
    github.pages(journalRoute), github.read(route),
    github.read(route + '/attempts/1/jobs?per_page=100'), github.read(route + '/approvals'),
  ]);
  const date = await readProformaPdfDatePrerequisite({
    candidateSha: liveSha,
    async pages(path) {
      check(path === journalRoute, 'PROFORMA_PDF_QAT_DATE_JOURNAL_TARGET_CHANGED');
      return records;
    },
  });
  const own = records.filter(record => record.payload?.releaseId === releaseId);
  return assertProformaPdfQatReceipt({ records: own, date, run, jobs, reviews, runId, receiptId, verifiedOwner });
}

// Pure verifier. date must come from readProformaPdfDatePrerequisite.
export function assertProformaPdfQatReceipt({ records, date, run, jobs, reviews, runId, receiptId, verifiedOwner }) {
  check(isId(runId) && isId(receiptId) && isSha(verifiedOwner?.revision)
    && isSha(verifiedOwner.controllerSha) && isSha(verifiedOwner.workflowBlob)
    && isId(verifiedOwner.handoverId) && isId(verifiedOwner.databaseReceiptId) && isDigest(verifiedOwner.handoverPlanHash),
  'PROFORMA_PDF_QAT_VERIFIED_OWNER_REQUIRED');
  check(date?.receiptId === desktop.dateReceiptId && isDigest(date.chainDigest) && isDigest(date.bundleDigest)
    && isJobId(date.validationJob) && isJobId(date.deploymentJob) && date.validationJob !== date.deploymentJob,
  'PROFORMA_PDF_QAT_DATE_RECEIPT_REQUIRED');
  const chain = validateChain(records, fingerprint, releaseId);
  const ownerDigest = verifyTerminalRun(run, jobs, reviews, runId, verifiedOwner);
  const expectedCheckpoints = [
    ['shared_mirror', 'publication', 'pending'], ['shared_mirror', 'publication', 'resolved'],
    ['qat', 'validation', 'pending'], ['qat', 'validation', 'pending'], ['qat', 'validation', 'resolved'],
    ['qat', 'deployment', 'pending'], ['qat', 'deployment', 'pending'], ['qat', 'deployment', 'resolved'],
  ];
  const prepared = chain[0];
  const receipt = chain.at(-1);
  check(chain.length === expectedCheckpoints.length + 2 && prepared.payload.event === 'release.prepared'
    && receipt.id === receiptId && receipt.payload.event === 'release.waiting'
    && chain.length === records.length && chain.every(row => isId(row.id) && row.creator?.id === botId
      && row.sha === liveSha && row.environment === 'fcos-release-journal-v1')
    && new Set(chain.map(row => row.id)).size === chain.length
    && expectedCheckpoints.every(([stage, operation, outcome], index) => {
      const { event, data } = chain[index + 1].payload;
      return event === 'salesforce.checkpoint' && data.fingerprint === fingerprint && data.stage === stage
        && data.operation === operation && data.outcome === outcome && isDigest(data.evidenceDigest);
    }), 'PROFORMA_PDF_QAT_JOURNAL_CHANGED');

  const data = receipt.payload.data;
  const binding = { revision: verifiedOwner.revision, handoverId: verifiedOwner.handoverId, fingerprint,
    candidate: candidateSha, baseline: liveSha, oldMirror, finalHash: data.finalHash, date, desktop,
    installedDigest: digest(inventoryPins.deveePostimage),
    deveeLineageDigest: digest([inventoryPins.deveeBaselineJob, ...Object.keys(inventoryPins.deveeScopedJobs)].sort()) };
  const { mirror, validationJob, deploymentJob, packageSha256, validationReportDigest, deploymentReportDigest } = data;
  check(isDigest(data.finalHash) && data.finalHash !== baselineSourceHash && isDigest(packageSha256)
    && data.runId === runId && data.state === 'awaiting_exact_production_approval' && data.ownerDigest === ownerDigest
    && Object.entries(binding).every(([key, value]) => canonical(data[key]) === canonical(value)
      && canonical(prepared.payload.data[key]) === canonical(value))
    && isId(prepared.payload.data.runId) && isDigest(prepared.payload.data.ownerDigest)
    && (prepared.payload.data.runId !== runId || prepared.payload.data.ownerDigest === ownerDigest)
    && data.inventoryDigest === binding.installedDigest && validationJob !== deploymentJob,
  'PROFORMA_PDF_QAT_RECEIPT_BINDING_CHANGED');
  check(mirror?.pullRequest === oldMirror.pullRequest && isSha(mirror.commit) && mirror.commit !== oldMirror.commit
    && canonical(chain[2].payload.data.mirror) === canonical(mirror), 'PROFORMA_PDF_QAT_MIRROR_CHANGED');

  const validationCheckpointId = verifyJob(chain.slice(3, 6), 'validation', validationJob, null, packageSha256, validationReportDigest);
  const deploymentCheckpointId = verifyJob(chain.slice(6, 9), 'deployment', deploymentJob, validationJob, undefined, deploymentReportDigest);
  check(chain[5].payload.data.job.submittedAt <= chain[8].payload.data.job.submittedAt,
    'PROFORMA_PDF_QAT_CHECKPOINT_ORDER_CHANGED');
  return { ...binding, runId, ownerDigest, receiptId, receiptHash: receipt.payload.recordHash, mirror,
    mirrorCheckpointId: chain[2].id, validationCheckpointId, deploymentCheckpointId, validationJob, deploymentJob,
    validationReportDigest, deploymentReportDigest, packageSha256 };
}
