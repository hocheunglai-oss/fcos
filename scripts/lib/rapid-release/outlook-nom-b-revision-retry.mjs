import { requireCondition as check } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { nomBRevisionDeveeAdmission as scope } from './outlook-nom-b-revision-devee-admission.mjs';

export const nomBRevisionRetry = Object.freeze({
  predecessorReceipt: 8947413885,
  predecessorController: '8b48b9af40f6606df3939e6f0701a9e322df6595',
  correctedArtifact: '9ffadae4d82d5e6db0d868f0c19117be5f522e2f8d7527a354a6e45c5e9ab12d',
  failedReceipt: 8947661268,
  failedHash: '2cceaee68dbe41be0d898bd9e096e847ee424420eef01538cb36f10c9a928aac',
  cleanupReceipt: 8947812847,
  cleanupHash: 'c155b00e95acb62e2624deb13c9a4fd6bcee7521a1287e31d98cb6d40efe4004',
  restoredReceipt: 8947877443,
  restoredHash: '07f745de47433a983efcef2992418e56187ba2982d75e4c226bce5db1d4faf65',
  restoredJob: '0AfHF000007TQuM0AW',
});

// The original journal was committed before the current package was qualified.
const originalPlanHash = 'ecaa0ed2a1db3450c7659daa951ec651be9b7fde199b4e7887cbb31272a647ec';
const originalReleaseId = 'outlook-devee-nom-b-revision-' + originalPlanHash.slice(0, 24);
const refused = 'NOM_B_REVISION_ORIGINAL_REHEARSAL_NOT_CLOSED';

export async function verifyNomBRevisionPreviousRehearsal(github) {
  const journal = new DeploymentJournal({
    github: { ...github, candidateSha: scope.applicationSha },
    releaseId: originalReleaseId,
    manifestHash: originalPlanHash,
    actorIds: [265701760],
  });
  const chain = await journal.read();
  const retry = nomBRevisionRetry;
  const failed = chain.find(row => row.id === retry.failedReceipt)?.payload;
  const cleanup = chain.find(row => row.id === retry.cleanupReceipt)?.payload;
  const restored = chain.at(-1);
  check(chain.every(row => row.sha === scope.applicationSha && row.payload.event !== 'release.complete')
    && pendingOperations(chain).length === 0
    && failed?.recordHash === retry.failedHash && failed.event === 'outlook_devee_rollback_rehearsal.result'
    && failed.data.operationId === originalPlanHash + ':signed-rehearsal'
    && failed.data.outcome === 'terminal_no_acceptance'
    && cleanup?.recordHash === retry.cleanupHash && cleanup.event === 'outlook_devee_rollback_rehearsal.result'
    && cleanup.data.operationId === originalPlanHash + ':pilot-cleanup' && cleanup.data.outcome === 'verified'
    && restored?.id === retry.restoredReceipt && restored.payload.recordHash === retry.restoredHash
    && restored.payload.event === 'outlook_devee_rollback_metadata.result'
    && restored.payload.data.operationId === originalPlanHash + ':remove'
    && restored.payload.data.jobId === retry.restoredJob && restored.payload.data.outcome === 'verified'
    && restored.payload.data.ownerReceiptId === retry.predecessorReceipt
    && failed.sequence < cleanup.sequence && cleanup.sequence < restored.payload.sequence, refused);
  return { failedReceipt: retry.failedReceipt, cleanupReceipt: retry.cleanupReceipt, restoredReceipt: restored.id };
}
