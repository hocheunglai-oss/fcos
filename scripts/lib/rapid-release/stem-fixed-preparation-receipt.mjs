import { digest, requireCondition, targets } from './contract.mjs';
import { DeploymentJournal, pendingOperations, validateChain } from './journal.mjs';
import { stemFixedSourceIdentity } from './stem-fixed-source.mjs';
import { stemFixedValidation } from './stem-fixed-devee-preparation.mjs';

export const stemFixedPreparationWorkflow = '.github/workflows/fcos-stem-fixed-devee-preparation.yml';
const releaseId = 'metadata-958a4853-devee-preparation-tested-sandbox';
const failedPreparation = Object.freeze({
  releaseId: 'metadata-958a4853-devee-preparation',
  controller: '218029101acf3bc7a74a4ecf7f464e55a1f74538',
  runId: 47882833423,
  receiptId: 8356091132,
  handoverId: 8355602093,
  manifestHash: 'fde5a05e3a1bfde83b606bb65db706e1ef8aef179fb1f2339459bfe61d396dbe',
  recordHash: '7c62956f8e04daa97e84f5348192f2cdf58deb0a4368f58fba0e6a95d6b561d0',
});

export async function verifyFailedStemFixedPreparation({ github, repository, botId }) {
  const prior = failedPreparation;
  const base = '/repos/' + repository.full_name;
  const [run, records] = await Promise.all([
    github.read(base + '/actions/runs/' + prior.runId),
    github.pages(base + '/deployments?environment=fcos-release-journal-v1&sha=' + prior.controller),
  ]);
  const failed = run?.id === prior.runId && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.status === 'completed' && run.conclusion === 'failure' && run.head_sha === prior.controller
    && run.head_branch === repository.default_branch && run.path?.split('@')[0] === stemFixedPreparationWorkflow
    && run.repository?.id === repository.id && run.actor?.id === repository.owner.id
    && run.triggering_actor?.id === repository.owner.id;
  requireCondition(failed, 'STEM_FIXED_ORIGINAL_PREPARATION_RUN_UNRESOLVED');
  const chain = validateChain(records.filter(row => row.payload?.releaseId === prior.releaseId),
    prior.manifestHash, prior.releaseId);
  const [entry] = chain;
  requireCondition(chain.length === 1 && entry.id === prior.receiptId && entry.creator?.id === botId
    && entry.sha === prior.controller && entry.ref === prior.controller && entry.payload.recordHash === prior.recordHash
    && entry.payload.event === 'release.prepared' && entry.payload.data.runId === prior.runId
    && entry.payload.data.handoverId === prior.handoverId,
  'STEM_FIXED_ORIGINAL_PREPARATION_EFFECT_UNRESOLVED');
}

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
    && deployment.payload.data.job?.method === 'sandbox_run_local_tests'
    && /^0Af[A-Za-z0-9]{15}$/u.test(deploymentJobId || '') && deploymentJobId !== stemFixedValidation.jobId
    && mirror.payload.data.mirror?.pullRequest === 9 && /^[a-f0-9]{40}$/u.test(mirror.payload.data.mirror.commit || '')
    && validation.payload.sequence < deployment.payload.sequence && deployment.payload.sequence < mirror.payload.sequence,
  'STEM_FIXED_PREPARATION_CHECKPOINT_MISMATCH');
  return { runId: run.id, validationJobId: stemFixedValidation.jobId, deploymentJobId,
    deploymentMethod: deployment.payload.data.job.method,
    sourceTreeHash: stemFixedValidation.sourceTreeHash, validationSubmittedAt: validation.payload.data.job.submittedAt,
    deploymentSubmittedAt: deployment.payload.data.job.submittedAt, mirrorCommit: mirror.payload.data.mirror.commit,
    mirrorPullRequest: mirror.payload.data.mirror.pullRequest, mirrorReceiptId: mirror.id };
}
