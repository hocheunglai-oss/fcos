import { nomBForwardCandidateSha, nomBForwardLive, nomBForwardReleaseId } from './outlook-nom-b-forward-stage-pin.mjs';
import { nomBRevisionRetry } from './outlook-nom-b-revision-retry.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check, targets } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';
import { nomBRevisionDeveeAdmission as scope } from './outlook-nom-b-revision-devee-admission.mjs';
import { nomBRevisionDeveePlanHash as planHash } from './outlook-nom-b-revision-devee-metadata.mjs';

export const nomBRevisionDeveeWorkflow = '.github/workflows/fcos-outlook-nom-b-revision-devee.yml';
export const nomBRevisionDeveeReleaseId = 'outlook-devee-nom-b-revision-' + planHash.slice(0,24);
const repo = '/repos/' + targets().repository;
const fail = 'NOM_B_REVISION_SIGNED_DEVEE_EVIDENCE_REQUIRED';
const jobId = /^0Af[A-Za-z0-9]{15}$/u;
const completedOperatorRehearsal = Object.freeze({
  id: 8949962868,
  hash: 'cde606d7dc7edccf0e0c548680301ae25c0f076dcafd7ffc6781437067e618b5',
  controllerSha: '5fdddd790a2fae90d1241a4ad2537d8de87b0425',
  ownerReceiptId: 8949571080,
});

export function assertSignedNomBRevisionCases(cases) {
  check(Array.isArray(cases) && cases.length === 2
    && ['email_body','pdf_attachment'].every(source => cases.filter(item => item?.source === source).length === 1)
    && new Set(cases.map(item => item.nominationDigest)).size === 2
    && new Set(cases.map(item => item.pdfDigest)).size === 2
    && cases.every(item => item.signedMailboxVerified === true && item.synthetic === true
      && isDigest(item.nominationDigest) && isDigest(item.pdfDigest) && isDigest(item.documentDigest)
      && isDigest(item.revisionDocumentDigest) && item.documentDigest === item.revisionDocumentDigest
      && Number.isSafeInteger(item.initialVersion) && item.initialVersion >= 1
      && item.newVersion === item.initialVersion + 1 && item.duplicateVersion === item.newVersion
      && item.historicalReceiptVerified === true && item.rolledBack === true), fail);
}

function assertMetadataResult(chain, phase, expectedJob, ownerReceiptId) {
  const events = chain.filter(row => row.payload.data.operationId === planHash + ':' + phase);
  const [intent, submitted, result] = events.map(row => row.payload.data);
  check(events.length === 3 && events.every((row,index) => row.payload.event ===
    'outlook_devee_rollback_metadata' + ['.intent','.submitted','.result'][index]
    && row.payload.data.planHash === planHash && row.payload.data.ownerReceiptId === ownerReceiptId
    && row.payload.data.kind === phase)
    && jobId.test(expectedJob ?? '') && result.jobId === expectedJob && submitted.jobId === expectedJob
    && result.outcome === 'verified' && expectedJob !== intent.validationId, fail);
  if (phase === 'install') check(intent.archiveDigest === scope.wrapperInstallArchive
    && result.archiveDigest === intent.archiveDigest && result.testsPassed === 35, fail);
  return { validationId: intent.validationId, jobId: result.jobId, sequence: events[2].payload.sequence };
}

export async function verifyNomBRevisionStageEvidence({ github, controllerSha, execution, forwardManifest }) {
  const journal = new DeploymentJournal({
    github: {...github,candidateSha: scope.applicationSha}, releaseId: nomBRevisionDeveeReleaseId,
    manifestHash: planHash, actorIds:[265701760,41898282],
  });
  const chain = await journal.read();
  const completed = chain.at(-1);
  const data = completed?.payload?.data;
  const adopting = data?.controllerSha !== controllerSha;
  if (adopting) {
    const pin = completedOperatorRehearsal;
    check(completed?.id === pin.id && completed.payload.recordHash === pin.hash
      && data?.execution === 'operator' && data.controllerSha === pin.controllerSha
      && data.ownerReceiptId === pin.ownerReceiptId, fail);
  }
  check(completed?.payload?.event === 'release.complete' && completed.sha === scope.applicationSha
    && ['operator','actions'].includes(data?.execution)
    && chain.every(row => row.creator?.id === (data.execution === 'operator' ? 265701760 : 41898282))
    && chain.filter(row => row.payload.event === 'release.complete').length === 1
    && pendingOperations(chain).length === 0 && data?.state === 'nom_b_revision_devee_rehearsal_verified'
    && Number.isSafeInteger(data.ownerReceiptId) && data.ownerReceiptId > nomBRevisionRetry.predecessorReceipt
    && data.applicationSha === scope.applicationSha
    && data.salesforceSha === scope.salesforceSha && data.orgId === fcosSalesforceEnvironment('devee').orgId
    && data.previousFailedRehearsal === nomBRevisionRetry.failedReceipt
    && data.workerArtifact === nomBRevisionRetry.correctedArtifact
    && data.originalFixtureClosure === scope.closureReceipt && data.restoreArchive === scope.restoreArchive
    && Number.isSafeInteger(data.runId) && data.runId > 0
    && data.unrelatedRecordDenied === true && data.swappedSourceDenied === true
    && data.exactFixtureIdsRemoved === true && data.noOpenSession === true && data.noResidualFiles === true
    && data.noResidualGrants === true && data.noResidualScopes === true && data.pilotHostRetired === true
    && data.productionFilingOff === true && data.bothPreviewsProtected === true
    && data.temporaryWrapperRemoved === true && data.temporaryPermissionSetRemoved === true, fail);
  assertSignedNomBRevisionCases(data.cases);
  const install = assertMetadataResult(chain,'install',data.installJob,data.ownerReceiptId);
  const validate = assertMetadataResult(chain,'remove-validation',data.fullRestoreValidation,data.ownerReceiptId);
  const restore = assertMetadataResult(chain,'remove',data.restoreJob,data.ownerReceiptId);
  const pilotEvents = chain.filter(row => row.payload.data.operationId === planHash + ':signed-rehearsal');
  const [pilotIntent,pilotResult] = pilotEvents;
  const closeout = chain.find(row => row.payload.data.operationId === planHash + ':pilot-cleanup'
    && ['outlook_devee_rollback_rehearsal.result','outlook_devee_rollback_rehearsal.witness'].includes(row.payload.event));
  check(pilotEvents.length === 2 && pilotIntent.payload.event === 'outlook_devee_rollback_rehearsal.intent'
    && pilotResult.payload.event === 'outlook_devee_rollback_rehearsal.result'
    && pilotIntent.payload.data.planHash === planHash && pilotResult.payload.data.planHash === planHash
    && pilotIntent.payload.data.ownerRunId === data.runId && pilotIntent.payload.data.installJob === install.jobId
    && pilotIntent.payload.data.fullRestoreValidation === validate.jobId
    && isDigest(pilotIntent.payload.data.captureDigest)
    && pilotIntent.payload.data.captureDigest === pilotResult.payload.data.result?.captureDigest
    && digest(data.cases) === digest(pilotResult.payload.data.result?.cases)
    && closeout?.payload.data.planHash === planHash && closeout.payload.data.outcome === 'verified'
    && isDigest(closeout.payload.data.closeoutDigest) && validate.sequence < pilotIntent.payload.sequence
    && pilotIntent.payload.sequence < pilotResult.payload.sequence && pilotResult.payload.sequence < closeout.payload.sequence
    && closeout.payload.sequence < restore.sequence, fail);
  check(install.validationId === null && validate.validationId === null
    && validate.jobId !== scope.preimagesValidation && restore.validationId === validate.jobId
    && install.sequence < validate.sequence && validate.sequence < restore.sequence, fail);
  if (data.execution === 'operator') {
    const { assertNomBRevisionHandover,verifyNomBRevisionHandoverExecution } = await import('./outlook-nom-b-revision-devee-owner.mjs');
    const [receipt, predecessor] = await Promise.all([
      github.read(repo + '/deployments/' + data.ownerReceiptId),
      github.read(repo + '/deployments/' + nomBRevisionRetry.predecessorReceipt),
    ]);
    check(receipt?.id === data.ownerReceiptId, fail);
    const handover = assertNomBRevisionHandover({ receipt, predecessor, controllerSha: data.controllerSha });
    check(handover.nativeReview.runId === data.runId, fail);
    if (execution) {
      // verifyExecution obtained the pointer from the protected job's vars context.
      // The same native handover is checked against the database under the stage lock.
      const current = execution.handover;
      check(execution.phase === 'stage' && current?.controllerSha === controllerSha
        && Number.isSafeInteger(execution.handoverDeploymentId), fail);
      if (adopting && forwardManifest) {
        check(forwardManifest.candidate?.sha === nomBForwardCandidateSha && forwardManifest.releaseId === nomBForwardReleaseId
          && Object.entries(nomBForwardLive).every(([key, value]) => forwardManifest.previous?.[key] === value)
          && current.plan.candidateSha === nomBForwardLive.sha && current.plan.previousProductionId === nomBForwardLive.deploymentId
          && execution.handoverDeploymentId > receipt.id, fail);
      } else if (adopting) {
        const link = current.plan.supersedes;
        check(execution.handoverDeploymentId > receipt.id
          && link?.deploymentId === receipt.id && link?.controllerSha === handover.controllerSha
          && link?.planHash === handover.planHash && link?.handoverId === handover.handoverId
          && link?.databaseReceiptId === handover.databaseReceiptId
          && link?.nativeCoordinatorReadbackDigest === handover.nativeCoordinatorReadbackDigest, fail);
      } else {
        check(execution.handoverDeploymentId === receipt.id && current.planHash === handover.planHash, fail);
      }
    } else {
      // The pinned operator CLI can perform the direct native variable read.
      check(!adopting, fail);
      const current = await github.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID');
      check(current.value === String(receipt.id), fail);
    }
    await verifyNomBRevisionHandoverExecution({github,handover});
    return {receiptId:completed.id,runId:data.runId};
  }
  const path = repo + '/actions/runs/' + data.runId;
  const [run,jobs] = await Promise.all([github.read(path),github.read(path + '/attempts/1/jobs?per_page=100')]);
  check(run?.id === data.runId && run.run_attempt === 1 && run.repository?.id === 1278654816
    && run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.status === 'completed' && run.conclusion === 'success'
    && run.actor?.id === 265701760 && run.triggering_actor?.id === 265701760
    && run.display_title === 'FCOS NOM B revision DEVEE rehearsal ' + planHash
    && nativeWorkflowPath(run) === nomBRevisionDeveeWorkflow && jobs?.total_count === jobs.jobs?.length
    && jobs.jobs.filter(job => job.name === 'rehearse-and-cleanup' && job.run_id === data.runId
      && job.run_attempt === 1 && job.status === 'completed' && job.conclusion === 'success').length === 1, fail);
  await assertFrozenWorkflow({github,controllerSha,dispatcherSha:run.head_sha,path:nomBRevisionDeveeWorkflow});
  return { receiptId:completed.id, runId:data.runId };
}
