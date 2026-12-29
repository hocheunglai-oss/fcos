import { digest, requireCondition as check } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { nomBRevisionDeveeAdmission as scope } from './outlook-nom-b-revision-devee-admission.mjs';

export const nomBRevisionRetry = Object.freeze({
  predecessorReceipt: 8939597086,
  predecessorController: '385eb26f134ea6a3e2578e840ef22ebdb6656243',
  correctedArtifact: '9ffadae4d82d5e6db0d868f0c19117be5f522e2f8d7527a354a6e45c5e9ab12d',
  failedReceipt: 8940180254,
  failedHash: 'd281c978704b702f8574376cc2c7979791d540754ac334fef1bce1b89eae2967',
  cleanupReceipt: 8940386867,
  cleanupHash: '36fa367b102110a44da17a9562e2ab8d1d4c8b2d118b373fddd6aa942292bbd4',
  restoredReceipt: 8940465330,
  restoredHash: '4726fea910d04300a145f3c79cf96f17c6b6234ee816bfc7b1f1a099536b9794',
  restoredJob: '0AfHF000007TO690AG',
});

const originalPlanHash = digest(scope);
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
