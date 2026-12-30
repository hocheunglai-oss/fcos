import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './compatibility.mjs';
import { git, isSha, requireCondition as check, targets } from './contract.mjs';
import { DeploymentJournal } from './journal.mjs';
import { lockOutlookDeveePilot, verifyOutlookDeveePilotCredentials } from './outlook-devee-pilot-owner.mjs';
import { nomBRevisionDeveeAdmission as scope } from './outlook-nom-b-revision-devee-admission.mjs';
import { nomBRevisionDeveePlanHash as planHash } from './outlook-nom-b-revision-devee-metadata.mjs';
import { nomBRevisionDeveeReleaseId, nomBRevisionDeveeWorkflow } from './outlook-nom-b-revision-stage-evidence.mjs';
import { verifyNomBProductionFilingOff } from './outlook-nom-b-production-pilot-proof.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, nativeWorkflowPath } from './providers.mjs';
import { nomBRevisionRetry, verifyNomBRevisionPreviousRehearsal } from './outlook-nom-b-revision-retry.mjs';
import { verifyProformaDateDeveeGithub } from './proforma-date-devee-owner.mjs';

const repositoryId = 1278654816;
const ownerId = 265701760;
const actionsId = 41898282;
const repo = '/repos/' + targets().repository;
const ownershipRefused = 'NOM_B_REVISION_DEVEE_HOSTED_OWNER_REFUSED';
const pointer = repo + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID';
const liveSha = '163e32fb499a451e1360d289ac406d6e76b37d41';
const liveDeployment = 'dpl_9dKWa65yfGyvyqPZfAtGVUXQXhDm';

export const nomBRevisionHandoverId = controllerSha => 'fcos-devee-nom-b-revision-' + controllerSha.slice(0, 12);

export function assertNomBRevisionHandover({ receipt, predecessor, controllerSha }) {
  check(Number.isSafeInteger(receipt?.id) && receipt.id > nomBRevisionRetry.predecessorReceipt && receipt.creator?.id === ownerId
    && predecessor?.id === nomBRevisionRetry.predecessorReceipt && predecessor.creator?.id === ownerId, ownershipRefused);
  const handover = assertPermanentHandover(receipt, { controllerSha }, ownerId);
  const linked = handover.plan.supersedes;
  const prior = assertPermanentHandover(predecessor, { controllerSha: nomBRevisionRetry.predecessorController }, ownerId);
  check(handover.handoverId === nomBRevisionHandoverId(controllerSha) && linked?.deploymentId === nomBRevisionRetry.predecessorReceipt
    && linked.controllerSha === nomBRevisionRetry.predecessorController && linked.planHash === prior.planHash && linked.handoverId === prior.handoverId
    && linked.databaseReceiptId === prior.databaseReceiptId
    && linked.nativeCoordinatorReadbackDigest === prior.nativeCoordinatorReadbackDigest
    && handover.plan.candidateSha === liveSha && handover.plan.previousProductionId === liveDeployment, ownershipRefused);
  return handover;
}

export async function verifyNomBRevisionHandoverExecution({ github, handover }) {
  const review = handover.nativeReview;
  const path = repo + '/actions/runs/' + review.runId;
  const [run, jobs] = await Promise.all([github.read(path),github.read(path+'/attempts/1/jobs?per_page=100')]);
  check(run.id === review.runId && run.repository?.id === repositoryId && run.run_attempt === 1
    && run.actor?.id === ownerId && run.triggering_actor?.id === ownerId && run.head_branch === 'main'
    && run.head_sha === review.dispatcherSha && run.status === 'completed' && run.conclusion === 'success'
    && run.event === 'workflow_dispatch' && nativeWorkflowPath(run) === review.workflowPath
    && jobs.total_count === jobs.jobs?.length && jobs.jobs.filter(job => job.id === review.jobId
      && job.run_id === review.runId && job.run_attempt === 1 && job.status === 'completed' && job.conclusion === 'success').length === 1, ownershipRefused);
  const frozen = await assertFrozenWorkflow({github,controllerSha:handover.controllerSha,
    dispatcherSha:review.dispatcherSha,path:review.workflowPath});
  check(frozen.blobSha === review.workflowBlobSha, ownershipRefused);
}

export async function withNomBRevisionDeveeOwner({ env, cwd, github, operator = false, execute }) {
  const hosted = !operator;
  const workflowRunId = Number(env.GITHUB_RUN_ID);
  const dispatcherSha = env.GITHUB_SHA;
  check((hosted ? env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === targets().repository
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_RUN_ATTEMPT === '1'
    && Number.isSafeInteger(workflowRunId) && workflowRunId > 0 && isSha(dispatcherSha)
    : env.GITHUB_ACTIONS !== 'true' && typeof env.GH_CONFIG_DIR === 'string')
    && github.candidateSha === scope.applicationSha && typeof execute === 'function', ownershipRefused);
  verifyOutlookDeveePilotCredentials(env);
  const controllerSha = git(cwd, ['rev-parse', 'HEAD']);
  check(isSha(controllerSha) && !git(cwd, ['status', '--porcelain', '--untracked-files=no']), ownershipRefused);
  await verifyProformaDateDeveeGithub(github, { actions:hosted });
  const receiptId = Number((await github.read(pointer)).value);
  check(Number.isSafeInteger(receiptId) && receiptId > nomBRevisionRetry.predecessorReceipt, ownershipRefused);

  const journal = new DeploymentJournal({
    github, releaseId:nomBRevisionDeveeReleaseId, manifestHash:planHash,
    actorIds:[hosted ? actionsId : ownerId], otherReleaseActorIds:[ownerId,actionsId],
  });

  return withPinnedReadOnlyDatabase({env,lockStage:true}, async database => {
    await lockOutlookDeveePilot(database);
    async function assertExclusive({planHash:requestedPlanHash}) {
      check(requestedPlanHash === planHash, ownershipRefused);
      const [current,enabled,branch,receipt,predecessor] = await Promise.all([
        github.read(pointer),
        github.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
        github.read(repo + '/branches/main'),
        github.read(repo + '/deployments/' + receiptId),
        github.read(repo + '/deployments/' + nomBRevisionRetry.predecessorReceipt),
      ]);
      check(current.value === String(receiptId) && enabled.value === 'true' && branch.protected === true
        && isSha(branch.commit?.sha) && receipt.id === receiptId, ownershipRefused);
      const handover = assertNomBRevisionHandover({receipt,predecessor,controllerSha});
      await verifyNativeHandoverDatabase(database,handover);
      if (hosted) {
        const runPath = repo + '/actions/runs/' + workflowRunId;
        const [run,jobs] = await Promise.all([github.read(runPath),github.read(runPath + '/attempts/1/jobs?per_page=100')]);
        check(branch.commit.sha === dispatcherSha && run.id === workflowRunId && run.repository?.id === repositoryId
          && run.run_attempt === 1 && run.actor?.id === ownerId && run.triggering_actor?.id === ownerId
          && run.head_branch === 'main' && run.head_sha === dispatcherSha && run.status === 'in_progress' && run.event === 'workflow_dispatch'
          && nativeWorkflowPath(run) === nomBRevisionDeveeWorkflow
          && run.display_title === 'FCOS NOM B revision DEVEE rehearsal ' + planHash
          && jobs.total_count === jobs.jobs?.length && jobs.jobs.filter(job => job.name === 'rehearse-and-cleanup'
            && job.run_id === workflowRunId && job.run_attempt === 1 && job.status === 'in_progress').length === 1, ownershipRefused);
        await assertFrozenWorkflow({github,controllerSha,dispatcherSha,path:nomBRevisionDeveeWorkflow});
      } else {
        await verifyNomBRevisionHandoverExecution({github,handover});
      }
      return {receiptId,planHash,orgId:fcosSalesforceEnvironment('devee').orgId,runId:hosted ? workflowRunId : handover.nativeReview.runId};
    }

    const admitted = await assertExclusive({planHash});
    const owner = {
      receiptId,controllerSha,runId:admitted.runId,assertExclusive,execution:hosted ? 'actions' : 'operator',
      assertFilingOff:() => verifyNomBProductionFilingOff(liveSha),
    };
    await verifyNomBRevisionPreviousRehearsal(github);
    await journal.assertNoUnresolvedOtherRelease();
    await owner.assertFilingOff();
    return execute({owner,journal});
  });
}
