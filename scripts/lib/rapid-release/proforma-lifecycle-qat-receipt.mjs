import { canonical, digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { nativeWorkflowPath } from './providers.mjs';
import { liveSha } from './proforma-date-devee-source.mjs';
import { readLifecyclePromotionPrerequisite } from './proforma-lifecycle-promotion-source.mjs';

export const lifecycleQatReleaseId = 'salesforce-buyer-proforma-lifecycle-qat';
export const lifecycleQatWorkflow = '.github/workflows/fcos-proforma-lifecycle-qat.yml';
export const lifecycleProductionWorkflow = '.github/workflows/fcos-proforma-lifecycle-production.yml';
const api = '/repos/' + targets().repository;
const id = value => Number.isSafeInteger(value) && value > 0;
const nativeJob = value => /^0Af[A-Za-z0-9]{15}$/u.test(value || '');
const owner = user => user?.id === 265701760 && user.login === targets().account;

export function lifecycleQatDecision(fingerprint) {
  return {
    title: 'FCOS buyer proforma lifecycle mirror and QAT ' + fingerprint,
    approval: 'Approve FCOS buyer proforma lifecycle mirror and QAT scope ' + fingerprint,
  };
}

export function lifecycleProductionDecision(fingerprint) {
  return {
    title: 'FCOS buyer proforma lifecycle Production ' + fingerprint,
    approval: 'Approve FCOS buyer proforma lifecycle Production scope ' + fingerprint,
  };
}

function assertLifecycleNativeRun({ run, jobs, reviews, runId, revision, terminal, decision, stage, workflow }) {
  check(run?.id === runId && run.repository?.id === 1278654816 && run.head_branch === 'main'
    && run.head_sha === revision && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.status === 'completed' && terminal.includes(run.conclusion) && nativeWorkflowPath(run) === workflow
    && run.display_title === decision.title && owner(run.actor) && owner(run.triggering_actor),
  'PROFORMA_LIFECYCLE_PROTECTED_RUN_CHANGED');
  check(jobs?.total_count === 2 && jobs.jobs?.length === 2 && jobs.jobs.every(job =>
    id(job.id) && job.run_id === runId && job.run_attempt === 1 && job.status === 'completed')
    && jobs.jobs.some(job => job.name === 'preflight' && job.conclusion === 'success')
    && jobs.jobs.some(job => job.name === stage && terminal.includes(job.conclusion)),
  'PROFORMA_LIFECYCLE_PROTECTED_JOBS_CHANGED');
  const approvals = reviews.filter(review => review.environments?.some(gate => gate.id === 23178773471
    && gate.name === 'fcos-production-release'));
  check(approvals.length === 1 && approvals[0].state === 'approved' && owner(approvals[0].user)
    && approvals[0].comment === decision.approval, 'PROFORMA_LIFECYCLE_PROTECTED_APPROVAL_REQUIRED');
}

export function assertLifecycleQatNativeRun(input) {
  return assertLifecycleNativeRun({ ...input, decision: lifecycleQatDecision(input.fingerprint),
    stage: 'qat', workflow: lifecycleQatWorkflow });
}

export function assertLifecycleProductionRecoveryRun(input) {
  return assertLifecycleNativeRun({ ...input, decision: lifecycleProductionDecision(input.fingerprint),
    stage: 'production', workflow: lifecycleProductionWorkflow, terminal: ['failure', 'cancelled', 'timed_out'] });
}

export function assertLifecycleQatJournal({ records, receipt, runId, receiptId, review }) {
  const fingerprint = digest(review);
  check(records.every(row => row.creator?.id === 41898282 && row.sha === liveSha
    && row.environment === 'fcos-release-journal-v1'), 'PROFORMA_LIFECYCLE_PRODUCTION_QAT_OWNER_CHANGED');
  const chain = validateChain(records, fingerprint, lifecycleQatReleaseId);
  const data = receipt?.payload?.data;
  const prepared = chain[0]?.payload?.data;
  check(chain.length === 10 && chain.length === records.length && receipt?.id === receiptId
    && chain.at(-1)?.id === receiptId && chain.at(-1).payload.recordHash === receipt.payload.recordHash
    && chain[0].payload.event === 'release.prepared' && receipt.payload.event === 'release.waiting'
    && data.state === 'awaiting_exact_production_approval' && data.runId === runId && id(prepared?.runId)
    && prepared.runId <= runId && isDigest(data.ownerDigest) && isDigest(prepared.ownerDigest)
    && id(data.handoverId) && prepared.handoverId === data.handoverId && !pendingOperations(chain).length
    && data.fingerprint === fingerprint && prepared.fingerprint === fingerprint
    && canonical(review) === canonical(prepared.review) && canonical(review) === canonical(data.review),
  'PROFORMA_LIFECYCLE_PRODUCTION_QAT_RECEIPT_CHANGED');
  const [mirrorIntent, mirrorResult] = chain.slice(1, 3).map(row => row.payload);
  check([mirrorIntent, mirrorResult].every(({ event, data }) => event === 'salesforce.checkpoint'
    && data.stage === 'shared_mirror' && data.operation === 'publication' && data.fingerprint === fingerprint)
    && mirrorIntent.data.outcome === 'pending' && mirrorResult.data.outcome === 'resolved'
    && mirrorIntent.data.mirrorIntent?.parent === review.mirror.commit
    && mirrorIntent.data.mirrorIntent?.pullRequest === review.mirror.pullRequest
    && mirrorResult.data.mirror?.pullRequest === review.mirror.pullRequest
    && isSha(mirrorResult.data.mirror?.commit) && mirrorResult.data.mirror.commit !== review.mirror.commit
    && canonical(data.mirror) === canonical({ ...mirrorIntent.data.mirrorIntent, ...mirrorResult.data.mirror }),
  'PROFORMA_LIFECYCLE_PRODUCTION_MIRROR_RECEIPT_CHANGED');

  const { qat } = data;
  check(nativeJob(qat?.validationJob) && nativeJob(qat.deploymentJob) && qat.validationJob !== qat.deploymentJob
    && qat.packageSha256 === review.packageSha256 && qat.inventoryDigest === review.afterDigest
    && isDigest(qat.validationReportDigest) && isDigest(qat.deploymentReportDigest),
  'PROFORMA_LIFECYCLE_PRODUCTION_QAT_JOB_LINK_CHANGED');
  const checkpoints = chain.slice(3, -1);
  check(checkpoints.every(({ payload }, index) => {
    const validation = index < 3;
    const phase = index % 3;
    const row = payload.data;
    return payload.event === 'salesforce.checkpoint' && row.stage === 'qat' && row.fingerprint === fingerprint
      && row.operation === (validation ? 'validation' : 'deployment')
      && row.outcome === (phase === 2 ? 'resolved' : 'pending') && !row.validationTerminal
      && row.job?.id === (phase === 0 ? null : validation ? qat.validationJob : qat.deploymentJob)
      && row.job.validationId === (validation ? null : qat.validationJob)
      && row.job.submittedAt === checkpoints[index - phase].payload.data.job.submittedAt
      && Number.isFinite(Date.parse(row.job.submittedAt))
      && (validation ? row.job.packageSha256 === review.packageSha256 : row.job.packageSha256 === undefined)
      && (phase !== 2 || row.evidenceDigest === digest({
        status: 'Succeeded', jobId: row.job.id, validationJobId: row.job.validationId, submittedAt: row.job.submittedAt,
        ...(validation && { packageSha256: review.packageSha256 }),
        reportDigest: validation ? qat.validationReportDigest : qat.deploymentReportDigest,
      }));
  }), 'PROFORMA_LIFECYCLE_PRODUCTION_QAT_JOB_LINK_CHANGED');
  return { runId, receiptId, originalRun: prepared.runId, recordHash: receipt.payload.recordHash,
    review, mirror: data.mirror, qat };
}

export async function readLifecycleQatReceipt(github, { runId, receiptId, revision }) {
  check(github.candidateSha === liveSha && id(runId) && id(receiptId) && isSha(revision),
    'PROFORMA_LIFECYCLE_PRODUCTION_QAT_EVIDENCE_REQUIRED');
  const route = api + '/actions/runs/';
  async function readNative(runId) {
    const [run, jobs, reviews] = await Promise.all([github.read(route + runId),
      github.read(route + runId + '/attempts/1/jobs?per_page=100'), github.read(route + runId + '/approvals')]);
    return { run, jobs, reviews };
  }
  const [receipt, deployments, native] = await Promise.all([
    github.read(api + '/deployments/' + receiptId),
    github.pages(api + '/deployments?environment=fcos-release-journal-v1&sha=' + liveSha + '&per_page=100'),
    readNative(runId),
  ]);
  check(id(receipt?.payload?.data?.review?.desktop?.receiptId), 'PROFORMA_LIFECYCLE_PRODUCTION_QAT_EVIDENCE_REQUIRED');
  const prerequisite = await readLifecyclePromotionPrerequisite(github, receipt.payload.data.review.desktop.receiptId);
  const review = { kind: lifecycleQatReleaseId + '/v1', revision, ...prerequisite };
  const fingerprint = digest(review);
  assertLifecycleQatNativeRun({ ...native, runId, revision, fingerprint, terminal: ['success'] });
  const result = assertLifecycleQatJournal({ records: deployments.filter(row => row.payload?.releaseId === lifecycleQatReleaseId),
    receipt, runId, receiptId, review });
  if (result.originalRun !== runId) {
    assertLifecycleQatNativeRun({ ...await readNative(result.originalRun), runId: result.originalRun,
      revision, fingerprint, terminal: ['failure', 'cancelled', 'timed_out'] });
  }
  return result;
}
