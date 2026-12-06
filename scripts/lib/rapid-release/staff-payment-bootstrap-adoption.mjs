import { digest, isDigest, requireCondition, validateManifest } from './contract.mjs';
import { isStaffPaymentBootstrapSuccessor } from './staff-payment-cutover-policy.mjs';
import { assertStaffPaymentDeveeBootstrapReport, readStaffPaymentBootstrapHistory, staffPaymentBootstrapOriginal,
  verifyStaffPaymentDeveeBootstrap } from './staff-payment-bootstrap-recovery.mjs';

export async function readStaffPaymentBootstrapAdoption({ github, manifest, dispatcherSha }) {
  validateManifest(manifest);
  const plan = manifest.prerequisites?.plan;
  requireCondition(isStaffPaymentBootstrapSuccessor(manifest) && plan.staffPaymentOption1.activation.dispatcherSha === dispatcherSha,
    'STAFF_PAYMENT_BOOTSTRAP_SUCCESSOR_DISPATCHER_CHANGED');
  const history = await readStaffPaymentBootstrapHistory(github);
  const { receiptId, jobId } = plan.deveeBootstrapAdoption;
  requireCondition(history.receipt?.id === receiptId && history.job.id === jobId,
    'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_REQUIRED');
  return history;
}

export function assertStaffPaymentBootstrapCheckpoint({ checkpoint, history, reviewed }) {
  requireCondition(checkpoint.stage === 'devee' && checkpoint.operation === 'bootstrap'
    && checkpoint.outcome === 'resolved' && checkpoint.fingerprint === reviewed.fingerprint
    && isDigest(checkpoint.evidenceDigest) && digest(checkpoint.job ?? null) === digest(history.job),
  'STAFF_PAYMENT_BOOTSTRAP_CURRENT_CHECKPOINT_CHANGED');
}

export function assertRetainedStaffPaymentBootstrapReport({ history, reviewed, report }) {
  assertStaffPaymentDeveeBootstrapReport(report, { history, reviewed });
  const { files: _localPaths, ...native } = report;
  requireCondition(digest(native) === history.receipt.payload.data.evidence.deveeReport,
    'STAFF_PAYMENT_BOOTSTRAP_CLOSED_POSTIMAGE_CHANGED');
}

export async function recoverStaffPaymentDeveeBootstrap({ history, reviewed, provider, now = () => new Date() }) {
  const { proof, inventory, reportFactsSha256 } = await verifyStaffPaymentDeveeBootstrap({ history, reviewed, provider, now });
  const { evidence } = history.receipt.payload.data;
  requireCondition(inventory.observedNativeInventoryHash === evidence.deveeObservedInventory && reportFactsSha256 === evidence.deveeReport,
    'STAFF_PAYMENT_BOOTSTRAP_CLOSED_POSTIMAGE_CHANGED');
  const verifiedAt = now().toISOString();
  return { ...proof, fingerprint: reviewed.fingerprint, validationJobId: null, submittedAt: history.job.submittedAt,
    packageSha256: history.job.packageSha256, verifiedAt, reconciledAt: verifiedAt, reportFactsSha256,
    recoveredEvidenceDigest: digest({ closure: history.receipt.id, originalCheckpoint: staffPaymentBootstrapOriginal.deveeCheckpoint,
      reportFactsSha256, inventory: inventory.evidenceSha256 }) };
}
