import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { canonical, digest, isDigest, requireCondition as check, targets } from './contract.mjs';
import { liveSha } from './proforma-date-devee-source.mjs';
import { lifecycleCandidateSha, lifecycleConvertedPackageSha256 } from './proforma-lifecycle-source.mjs';
import { lifecycleNativeAfterDigest } from './proforma-lifecycle-inventory.mjs';

const actor = 265701760;
const workflowBot = 41898282;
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
const isTimestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

// The caller must first verify the native DEVEE run, approval, and complete
// append-only chain for deveeReceipt. This receipt provides the later browser proof.
export function assertLifecycleDesktopReceipt({ record, receiptId, deveeReceipt }) {
  const devee = deveeReceipt?.payload?.data;
  const evidence = record?.payload;
  check(isId(deveeReceipt?.id) && deveeReceipt.creator?.id === workflowBot
    && deveeReceipt.environment === 'fcos-release-journal-v1' && deveeReceipt.sha === liveSha
    && deveeReceipt.payload.releaseId === 'salesforce-buyer-proforma-lifecycle-devee'
    && deveeReceipt.payload.event === 'release.waiting' && isDigest(deveeReceipt.payload.recordHash)
    && devee?.state === 'awaiting_native_lifecycle_acceptance' && devee.review?.candidate === lifecycleCandidateSha
    && devee.packageSha256 === lifecycleConvertedPackageSha256 && devee.inventoryDigest === lifecycleNativeAfterDigest
    && /^0Af[A-Za-z0-9]{15}$/u.test(devee.deploymentJob || '') && isDigest(devee.fingerprint),
  'PROFORMA_LIFECYCLE_DESKTOP_DEVEE_PROOF_REQUIRED');
  check(isId(receiptId) && record?.id === receiptId && record.creator?.id === actor
    && record.creator.login === targets().account && record.environment === environment && record.sha === liveSha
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
