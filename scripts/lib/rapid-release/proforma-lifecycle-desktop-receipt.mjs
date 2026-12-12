import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { canonical, digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { lifecycleDeveeDecision, verifyLifecycleDeveeRecovery } from './proforma-lifecycle-recovery.mjs';
import { nativeWorkflowPath } from './providers.mjs';
import { liveSha } from './proforma-date-devee-source.mjs';
import { lifecycleCandidateSha, lifecycleConvertedPackageSha256 } from './proforma-lifecycle-source.mjs';
import { lifecycleNativeAfterDigest } from './proforma-lifecycle-inventory.mjs';

const actor = 265701760;
const workflowBot = 41898282;
const deveeRelease = 'salesforce-buyer-proforma-lifecycle-devee';
const workflow = '.github/workflows/fcos-proforma-lifecycle-devee.yml';
const api = '/repos/' + targets().repository;
const environment = 'fcos-sandbox-desktop-acceptance-v1';
const fixture = 'HK2621071T';
const pdfSha256 = '2022cdd697ef2399b70ef21360b2a37ac1e56cfdc37a8e956d8c40e486e2ed6b';
const passedCases = [
  'open-saved-proforma',
  'cancel-reviewed-deletion',
  'delete-reviewed-synthetic-proforma',
  'review-again',
  'deprecated-control',
];
const isId = value => Number.isSafeInteger(value) && value > 0;
const isOwner = user => user?.id === actor && user.login === targets().account;
const isTimestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

// The caller must first verify the native DEVEE run, approval, and complete
// append-only chain for deveeReceipt. This receipt provides the later browser proof.
export function assertLifecycleDesktopReceipt({ record, receiptId, deveeReceipt }) {
  const devee = deveeReceipt?.payload?.data;
  const evidence = record?.payload;
  check(isId(deveeReceipt?.id) && deveeReceipt.creator?.id === workflowBot
    && deveeReceipt.environment === 'fcos-release-journal-v1' && deveeReceipt.sha === liveSha
    && deveeReceipt.payload.releaseId === deveeRelease
    && deveeReceipt.payload.event === 'release.waiting' && isDigest(deveeReceipt.payload.recordHash)
    && devee?.state === 'awaiting_native_lifecycle_acceptance' && devee.review?.candidate === lifecycleCandidateSha
    && devee.packageSha256 === lifecycleConvertedPackageSha256 && devee.inventoryDigest === lifecycleNativeAfterDigest
    && /^0Af[A-Za-z0-9]{15}$/u.test(devee.deploymentJob || '') && isDigest(devee.fingerprint),
  'PROFORMA_LIFECYCLE_DESKTOP_DEVEE_PROOF_REQUIRED');
  check(isId(receiptId) && record?.id === receiptId && isOwner(record.creator) && record.environment === environment && record.sha === liveSha
    && evidence?.kind === 'fcos_buyer_proforma_lifecycle_desktop/v1' && evidence.candidate === lifecycleCandidateSha
    && evidence.deveeReceiptId === deveeReceipt.id && evidence.deveeReceiptHash === deveeReceipt.payload.recordHash
    && evidence.deveeDeploymentJob === devee.deploymentJob && evidence.fingerprint === devee.fingerprint
    && evidence.orgId === fcosSalesforceEnvironment('devee').orgId && evidence.fixture === fixture
    && evidence.literalBrowser === true && evidence.synthetic === true && isDigest(evidence.evidenceDigest),
  'PROFORMA_LIFECYCLE_DESKTOP_OWNER_CHANGED');
  check(canonical(evidence.cases) === canonical(passedCases)
    && canonical(evidence.filePreservation) === canonical({ pdfSha256, sameDocument: true, sameVersion: true, ownerAccessVerified: true })
    && canonical(evidence.effects) === canonical({ reviewedProformasDeleted: 1, unissuedSourceLines: 2,
      paymentWrites: 0, finalInvoicesCreated: 0, documentsSent: 0, productionWrites: 0 })
    && canonical(evidence.cleanup) === canonical({ permissionsRestored: true, settingsRestored: true, deprecatedControlRestored: true }),
  'PROFORMA_LIFECYCLE_DESKTOP_EVIDENCE_INCOMPLETE');
  check([deveeReceipt.created_at, evidence.observedAt, record.created_at].every(isTimestamp)
    && Date.parse(evidence.observedAt) > Date.parse(deveeReceipt.created_at)
    && Date.parse(evidence.observedAt) <= Date.parse(record.created_at),
  'PROFORMA_LIFECYCLE_DESKTOP_OBSERVATION_ORDER_CHANGED');
  return { receiptId, deveeReceiptId: deveeReceipt.id, deploymentJob: devee.deploymentJob,
    fingerprint: devee.fingerprint, candidate: lifecycleCandidateSha, proofDigest: digest(evidence) };
}

// The caller supplies the workflow revision verified from the protected handover.
export async function readLifecycleDesktopReceipt({ github, runId, receiptId, deveeReceiptId, verifiedRevision }) {
  check(github.candidateSha === liveSha && [runId, receiptId, deveeReceiptId].every(isId) && isSha(verifiedRevision),
    'PROFORMA_LIFECYCLE_DESKTOP_TARGET_CHANGED');
  const runRoute = api + '/actions/runs/' + runId;
  const [run, jobs, reviews, record, journal] = await Promise.all([
    github.read(runRoute), github.read(runRoute + '/attempts/1/jobs?per_page=100'),
    github.read(runRoute + '/approvals'), github.read(api + '/deployments/' + receiptId),
    github.pages(api + '/deployments?environment=fcos-release-journal-v1&sha=' + liveSha + '&per_page=100'),
  ]);
  check(run?.id === runId && run.repository?.id === 1278654816 && run.head_branch === 'main'
    && run.head_sha === verifiedRevision && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.status === 'completed' && run.conclusion === 'success' && nativeWorkflowPath(run) === workflow
    && isOwner(run.actor) && isOwner(run.triggering_actor)
    && jobs?.total_count === 2 && jobs.jobs?.length === 2
    && jobs.jobs.every(job => isId(job.id) && job.run_id === runId && job.run_attempt === 1
      && job.status === 'completed' && job.conclusion === 'success')
    && new Set(jobs.jobs.map(job => job.name)).size === 2
    && jobs.jobs.every(job => ['preflight', 'devee'].includes(job.name)), 'PROFORMA_LIFECYCLE_DESKTOP_NATIVE_RUN_REQUIRED');

  const records = journal.filter(row => row.payload?.releaseId === deveeRelease);
  const deveeReceipt = records.find(row => row.id === deveeReceiptId);
  const proof = assertLifecycleDesktopReceipt({ record, receiptId, deveeReceipt });
  const { data, manifestHash } = deveeReceipt.payload;
  const { fingerprint, review, validationJob, deploymentJob, recoveryFrom } = data;
  const decision = lifecycleDeveeDecision(fingerprint, recoveryFrom?.runId);
  const approval = reviews.filter(item => item.environments?.some(gate => gate.id === 23178773471
    && gate.name === 'fcos-production-release'));
  check(data.runId === runId && data.revision === verifiedRevision && review.revision === verifiedRevision
    && manifestHash === fingerprint && digest(review) === fingerprint
    && run.display_title === decision.title
    && approval.length === 1 && approval[0].state === 'approved' && isOwner(approval[0].user)
    && approval[0].comment === decision.approval,
  'PROFORMA_LIFECYCLE_DESKTOP_NATIVE_APPROVAL_REQUIRED');
  const chain = validateChain(records, fingerprint, deveeRelease);
  check(chain.length === 8 && chain.length === records.length
    && chain.every(row => row.creator?.id === workflowBot && row.sha === liveSha
      && row.environment === 'fcos-release-journal-v1')
    && chain[0].payload.event === 'release.prepared' && chain.at(-1).id === deveeReceiptId
    && Object.entries(chain[0].payload.data).every(([key, value]) => recoveryFrom && ['runId','ownerDigest'].includes(key)
      || canonical(value) === canonical(data[key]))
    && !pendingOperations(chain).length, 'PROFORMA_LIFECYCLE_DESKTOP_NATIVE_JOURNAL_CHANGED');
  if (recoveryFrom) {
    const original = await verifyLifecycleDeveeRecovery({ github, chain: chain.slice(0, -1), review,
      fingerprint, resumeRun: recoveryFrom.runId, currentRun: runId });
    check(canonical(original) === canonical(recoveryFrom), 'PROFORMA_LIFECYCLE_DESKTOP_RECOVERY_CHANGED');
  }
  const checkpoints = chain.slice(1, -1);
  check(validationJob !== deploymentJob && isDigest(data.validationReportDigest) && isDigest(data.deploymentReportDigest)
    && checkpoints.every(({ payload }, index) => {
      const validation = index < 3;
      const phase = index % 3;
      const item = payload.data;
      return payload.event === 'salesforce.checkpoint' && item.stage === 'devee' && item.fingerprint === fingerprint
        && item.operation === (validation ? 'validation' : 'deployment')
        && item.outcome === (phase === 2 ? 'resolved' : 'pending')
        && item.job?.id === (phase === 0 ? null : validation ? validationJob : deploymentJob)
        && item.job.validationId === (validation ? null : validationJob)
        && isTimestamp(item.job.submittedAt)
        && item.job.submittedAt === checkpoints[index - phase].payload.data.job.submittedAt
        && (phase !== 2 || item.evidenceDigest === digest({
          status: 'Succeeded', jobId: item.job.id, validationJobId: item.job.validationId,
          submittedAt: item.job.submittedAt, ...(validation && { packageSha256: data.packageSha256 }),
          reportDigest: validation ? data.validationReportDigest : data.deploymentReportDigest,
        }))
        && (validation ? item.job.packageSha256 === data.packageSha256 : item.job.packageSha256 === undefined);
    }), 'PROFORMA_LIFECYCLE_DESKTOP_NATIVE_JOBS_CHANGED');
  return proof;
}
