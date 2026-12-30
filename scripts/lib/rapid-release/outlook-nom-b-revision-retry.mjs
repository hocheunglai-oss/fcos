import { requireCondition as check } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { nomBRevisionDeveeAdmission as scope } from './outlook-nom-b-revision-devee-admission.mjs';

export const nomBRevisionRetry = Object.freeze({
  predecessorReceipt: 8948711080,
  predecessorController: '51a418f23fadf49a940ff42c4e52b0ecba170ca7',
  correctedArtifact: '8cc4fb180b1f5dca18eec0e762261c1064302308630272113d3902c881d20c74',
  failedReceipt: 8948986853,
  failedHash: 'c6bc57ba33837b50798575bcf64fe57bb8673322f01c52caaff54af71297cdf4',
  cleanupReceipt: 8949138845,
  cleanupHash: '02e58ae5f50deaeae886981d5eb1a3eec33a6cae925b5d40e4abd5584acbb7a2',
  restoredReceipt: 8949196854,
  restoredHash: 'a46a7eee9ad23d1e172b3f5f145f916a78ce927e2e1ce8d70884f0abc7977002',
  restoredJob: '0AfHF000007TRyT0AW',
});

// The original journal was committed before the current package was qualified.
const originalPlanHash = 'cc4c9a7ee9d0274d94fcb14fb531df5fbdbc2f69e0548e63077ce7d869bb1b4e';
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
