import { canonical, digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { nativeWorkflowPath } from './providers.mjs';
import { liveSha } from './proforma-date-devee-source.mjs';
import { fixtureCandidate } from './proforma-pdf-qat-fixture-source.mjs';
import { correctedProductionPreimage, fixtureInventoryTargetDigest } from './proforma-pdf-qat-fixture-inventory.mjs';

const repositoryId = 1278654816;
const ownerId = 265701760;
const botId = 41898282;
const workflow = '.github/workflows/fcos-proforma-pdf-production.yml';
// The corrected Production release includes the QAT fixture-compatibility changes.
const productionController = '1483a1b6b50b78c7de22000013690d92b235f6c2';
const productionRunId = 48607899084;
const productionReceiptId = 8449281490;
const productionPackageSha256 = '0304f46b8e37891194534b9a9c338e8a67596524c1973d659bf81cb28db876c2';
const api = '/repos/' + targets().repository;
const validId = id => Number.isSafeInteger(id) && id > 0;
const ownerActor = user => user?.id === ownerId && user.login === targets().account;
const isJobId = id => /^0Af[A-Za-z0-9]{15}$/u.test(id || '');

export function verifyLifecyclePdfProduction({
  run, jobs, reviews, receipt, records, installedWorkflow, qualifiedWorkflow, installedCommit, qualifiedCommit, runId, receiptId,
}) {
  check(runId === productionRunId && receiptId === productionReceiptId, 'PROFORMA_LIFECYCLE_PDF_EVIDENCE_REQUIRED');
  check(run?.id === runId && run.repository?.id === repositoryId && run.head_branch === 'main'
    && isSha(run.head_sha) && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.status === 'completed' && run.conclusion === 'success' && nativeWorkflowPath(run) === workflow
    && ownerActor(run.actor) && ownerActor(run.triggering_actor), 'PROFORMA_LIFECYCLE_PDF_RUN_REQUIRED');
  check(jobs?.total_count === 2 && jobs.jobs?.length === 2
    && jobs.jobs.every(job => validId(job.id) && job.run_id === runId && job.run_attempt === 1
      && job.status === 'completed' && job.conclusion === 'success')
    && jobs.jobs.some(job => job.name === 'preflight') && jobs.jobs.some(job => job.name === 'production'),
  'PROFORMA_LIFECYCLE_PDF_JOBS_REQUIRED');
  check(installedCommit?.sha === run.head_sha && qualifiedCommit?.sha === productionController
    && isSha(installedCommit.tree?.sha) && installedCommit.tree.sha === qualifiedCommit.tree?.sha
    && [installedWorkflow, qualifiedWorkflow].every(file => file?.type === 'file' && file.path === workflow)
    && isSha(installedWorkflow.sha) && installedWorkflow.sha === qualifiedWorkflow.sha,
  'PROFORMA_LIFECYCLE_PDF_WORKFLOW_SOURCE_CHANGED');

  const { manifestHash: fingerprint, releaseId } = receipt?.payload || {};
  const data = receipt?.payload?.data;
  check(receipt?.id === receiptId && receipt.creator?.id === botId && receipt.sha === liveSha
    && receipt.environment === 'fcos-release-journal-v1' && receipt.payload.event === 'release.complete'
    && releaseId === 'salesforce-buyer-proforma-pdf-production' && isDigest(fingerprint)
    && data?.fingerprint === fingerprint && data.runId === runId && data.revision === run.head_sha
    && data.state === 'production_metadata_verified' && data.review?.baseline === liveSha
    && data.review.kind === 'salesforce-buyer-proforma-pdf-production/v2'
    && data.review.candidate === fixtureCandidate && data.review.revision === run.head_sha
    && data.review.beforeDigest === correctedProductionPreimage
    && data.review.afterDigest === fixtureInventoryTargetDigest('production', 'after')
    && digest(data.review) === fingerprint && data.inventoryDigest === data.review.afterDigest
    && data.packageSha256 === productionPackageSha256 && data.packageSha256 === data.review.packageSha256
    && isDigest(data.inventoryDigest) && isJobId(data.validationJob) && isJobId(data.deploymentJob)
    && data.validationJob !== data.deploymentJob && validId(data.handoverId) && isDigest(data.ownerDigest),
  'PROFORMA_LIFECYCLE_PDF_PRODUCTION_RECEIPT_CHANGED');
  const approvals = reviews.filter(review => review.environments?.some(gate => gate.id === 23178773471
    && gate.name === 'fcos-production-release'));
  check(approvals.length === 1 && approvals[0].state === 'approved' && ownerActor(approvals[0].user)
    && approvals[0].comment === 'Approve FCOS buyer proforma PDF Production scope ' + fingerprint
    && run.display_title === 'FCOS buyer proforma PDF Production ' + fingerprint,
  'PROFORMA_LIFECYCLE_PDF_PRODUCTION_APPROVAL_REQUIRED');

  check(records.every(row => row.creator?.id === botId && row.sha === liveSha && row.environment === receipt.environment),
    'PROFORMA_LIFECYCLE_PDF_JOURNAL_OWNER_CHANGED');
  const chain = validateChain(records, fingerprint, releaseId);
  check(chain.length === records.length && chain[0]?.payload.event === 'release.prepared'
    && chain[0].payload.data?.fingerprint === fingerprint && chain[0].payload.data?.runId === runId
    && canonical(chain[0].payload.data?.review) === canonical(data.review)
    && chain.at(-1)?.id === receiptId && chain.at(-1).payload.recordHash === receipt.payload.recordHash
    && !pendingOperations(chain).length, 'PROFORMA_LIFECYCLE_PDF_JOURNAL_CHANGED');
  const resolutions = chain.filter(row => row.payload.event === 'salesforce.checkpoint' && row.payload.data.outcome === 'resolved')
    .map(row => row.payload.data);
  check(resolutions.length === 2 && resolutions.every(row => row.stage === 'production' && row.fingerprint === fingerprint)
    && resolutions[0].operation === 'validation' && resolutions[0].job?.id === data.validationJob
    && resolutions[0].job.packageSha256 === data.packageSha256 && resolutions[1].operation === 'deployment'
    && resolutions[1].job?.id === data.deploymentJob && resolutions[1].job.validationId === data.validationJob,
  'PROFORMA_LIFECYCLE_PDF_PROVIDER_JOBS_CHANGED');
  return { runId, receiptId, recordHash: receipt.payload.recordHash,
    validationJob: data.validationJob, deploymentJob: data.deploymentJob, candidate: data.review.candidate };
}

export async function readLifecyclePdfProduction(github, { runId, receiptId }) {
  check(github.candidateSha === liveSha && runId === productionRunId && receiptId === productionReceiptId, 'PROFORMA_LIFECYCLE_PDF_EVIDENCE_REQUIRED');
  const runRoute = api + '/actions/runs/' + runId;
  const [run, jobs, reviews, receipt, records] = await Promise.all([
    github.read(runRoute), github.read(runRoute + '/attempts/1/jobs?per_page=100'), github.read(runRoute + '/approvals'),
    github.read(api + '/deployments/' + receiptId),
    github.pages(api + '/deployments?environment=fcos-release-journal-v1&sha=' + liveSha + '&per_page=100'),
  ]);
  check(isSha(run?.head_sha), 'PROFORMA_LIFECYCLE_PDF_RUN_REQUIRED');
  const [installedWorkflow, qualifiedWorkflow, installedCommit, qualifiedCommit] = await Promise.all([
    github.read(api + '/contents/' + workflow + '?ref=' + run.head_sha),
    github.read(api + '/contents/' + workflow + '?ref=' + productionController),
    github.read(api + '/git/commits/' + run.head_sha),
    github.read(api + '/git/commits/' + productionController),
  ]);
  return verifyLifecyclePdfProduction({ run, jobs, reviews, receipt,
    records: records.filter(row => row.payload?.releaseId === 'salesforce-buyer-proforma-pdf-production'),
    installedWorkflow, qualifiedWorkflow, installedCommit, qualifiedCommit, runId, receiptId });
}
