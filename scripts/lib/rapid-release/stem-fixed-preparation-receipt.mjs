import { digest, requireCondition, targets } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { stemFixedSourceIdentity } from './stem-fixed-source.mjs';
import { stemFixedValidation } from './stem-fixed-devee-preparation.mjs';

export const stemFixedPreparationWorkflow = '.github/workflows/fcos-stem-fixed-devee-preparation.yml';
const releaseId = 'metadata-958a4853-devee-preparation';

export function createStemFixedPreparationJournal({ github, dispatcher, handoverId, botId, ownerId }) {
  // The candidate branch is published only after the mirror passes. Until then,
  // journal rows refer to the installed dispatcher and bind the candidate by digest.
  const manifestHash = digest({
    releaseId, candidate: stemFixedSourceIdentity, dispatcher, validation: stemFixedValidation, handoverId,
  });
  return new DeploymentJournal({
    github: { ...github, candidateSha: dispatcher }, releaseId, manifestHash, actorIds: [botId, ownerId],
  });
}

export async function verifyStemFixedPreparation({ github, manifest, handoverId }) {
  const { sha, parent } = stemFixedSourceIdentity;
  const dispatcher = manifest.controllerSha;
  requireCondition(manifest.candidate?.sha === sha && manifest.previous?.sha === parent
    && Number.isSafeInteger(handoverId) && handoverId > 0, 'STEM_FIXED_PREPARATION_SCOPE_INVALID');
  const { user, repo } = await github.identity();
  requireCondition(user.login === 'github-actions[bot]' && repo.id === 1278654816
    && repo.full_name === targets().repository && repo.owner?.login === targets().account,
  'STEM_FIXED_PREPARATION_REPOSITORY_MISMATCH');
  const journal = createStemFixedPreparationJournal({ github, dispatcher, handoverId, botId: user.id, ownerId: repo.owner.id });
  const records = await journal.read();
  requireCondition(!pendingOperations(records).length && records.every(row =>
    row.sha === dispatcher && row.ref === dispatcher && row.creator?.id === user.id),
  'STEM_FIXED_PREPARATION_UNRESOLVED');
  const prepared = records[0]?.payload;
  requireCondition(prepared?.event === 'release.prepared' && prepared.data.candidateSha === sha
    && prepared.data.dispatcher === dispatcher && prepared.data.handoverId === handoverId
    && Number.isSafeInteger(prepared.data.runId) && prepared.data.runId > 0 && prepared.data.attempt === 1,
  'STEM_FIXED_PREPARATION_RUN_MISSING');
  const run = await github.read('/repos/' + repo.full_name + '/actions/runs/' + prepared.data.runId);
  requireCondition(run.id === prepared.data.runId && run.run_attempt === 1
    && run.event === 'workflow_dispatch' && run.status === 'completed' && run.conclusion === 'success'
    && run.head_sha === dispatcher && run.head_branch === repo.default_branch
    && run.path?.split('@')[0] === stemFixedPreparationWorkflow
    && run.repository?.id === repo.id && run.actor?.id === repo.owner.id && run.triggering_actor?.id === repo.owner.id,
  'STEM_FIXED_PREPARATION_RUN_INCOMPLETE');
  const checkpoints = records.filter(row => row.payload.event === 'salesforce.checkpoint');
  function finalCheckpoint(stage, operation) {
    const row = checkpoints.findLast(row => row.payload.data.stage === stage && row.payload.data.operation === operation);
    requireCondition(row?.payload.data.outcome === 'resolved'
      && row.payload.data.fingerprint === stemFixedValidation.fingerprint, 'STEM_FIXED_PREPARATION_CHECKPOINT_MISSING');
    return row;
  }
  const validation = finalCheckpoint('devee', 'validation');
  const deployment = finalCheckpoint('devee', 'deployment');
  const mirror = finalCheckpoint('shared_mirror', 'publication');
  const deploymentJobId = deployment.payload.data.job?.id;
  requireCondition(validation.payload.data.job?.id === stemFixedValidation.jobId
    && deployment.payload.data.job?.validationId === stemFixedValidation.jobId
    && /^0Af[A-Za-z0-9]{15}$/u.test(deploymentJobId || '') && deploymentJobId !== stemFixedValidation.jobId
    && mirror.payload.data.mirror?.pullRequest === 9 && /^[a-f0-9]{40}$/u.test(mirror.payload.data.mirror.commit || '')
    && validation.payload.sequence < deployment.payload.sequence && deployment.payload.sequence < mirror.payload.sequence,
  'STEM_FIXED_PREPARATION_CHECKPOINT_MISMATCH');
  return { runId: run.id, validationJobId: stemFixedValidation.jobId, deploymentJobId,
    sourceTreeHash: stemFixedValidation.sourceTreeHash, validationSubmittedAt: validation.payload.data.job.submittedAt,
    deploymentSubmittedAt: deployment.payload.data.job.submittedAt, mirrorCommit: mirror.payload.data.mirror.commit,
    mirrorPullRequest: mirror.payload.data.mirror.pullRequest, mirrorReceiptId: mirror.id };
}
