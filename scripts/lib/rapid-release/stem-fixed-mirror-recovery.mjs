import { digest, isSha, requireCondition as check, targets } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { nativeWorkflowPath } from './providers.mjs';

export const mirrorRecovery = Object.freeze({
  dispatcher: 'cb50c7e1e0faea9239b511fcc37307228afa438c',
  handoverId: 8391689833,
  originalRunId: 48214886200,
  originalJobId: 148000295772,
  deploymentJobId: '0AfHF000007NnnB0AS',
  mirrorCommit: '9b39eadc17f09a0198199914eb779f5cca1ee8ae',
  pullRequest: 9,
  releaseId: 'metadata-958a4853-devee-preparation-tested-sandbox',
  manifestHash: '735717e27e87be450ec1b45c8d5c17af943a58c8f660ab2d13b9d404581750c1',
  previousHash: '988ace3d7214a99ec8afaf88656608d4c035408a96bb3d23e2a14207f631f5f9',
  checkpointId: 8398127550,
  repositoryId: 1278654816,
  ownerId: 265701760,
  botId: 41898282,
  environmentId: 23178773471,
  environment: 'fcos-production-release',
  workflow: '.github/workflows/fcos-stem-fixed-mirror-recovery.yml',
});
const p = mirrorRecovery;
const api = '/repos/' + targets().repository;
const owner = user => user?.id === p.ownerId && user.login === targets().account;
const same = (a, b) => digest(a) === digest(b);

export function originalMirrorJournal(github) {
  return new DeploymentJournal({ github: { ...github, candidateSha: p.dispatcher },
    releaseId: p.releaseId, manifestHash: p.manifestHash, actorIds: [p.botId],
    otherReleaseActorIds: [p.botId, p.ownerId] });
}

export function recoveredMirrorData(intent, { runId, revision }) {
  check(Number.isSafeInteger(runId) && runId > p.originalRunId && isSha(revision) && revision !== p.dispatcher,
    'STEM_FIXED_MIRROR_RECOVERY_BINDING_INVALID');
  const evidence = { runId, revision, originalRunId: p.originalRunId, originalIntent: p.checkpointId,
    originalHash: p.previousHash, deploymentJobId: p.deploymentJobId, mirrorCommit: p.mirrorCommit };
  return { fingerprint: intent.fingerprint, stage: 'shared_mirror', operation: 'publication',
    outcome: 'resolved', evidence, evidenceDigest: digest(evidence),
    mirror: { commit: p.mirrorCommit, pullRequest: p.pullRequest } };
}

export function inspectMirrorRecovery(records, fingerprint) {
  const nativeIds = [8397964481, 8397978169, 8397983322, 8397985504, 8398123390, p.checkpointId];
  check([6, 7].includes(records.length)
    && nativeIds.every((id, index) => records[index]?.id === id)
    && records[5].payload.recordHash === p.previousHash
    && records.every(row => row.sha === p.dispatcher && row.ref === p.dispatcher
      && row.environment === 'fcos-release-journal-v1' && row.creator?.id === p.botId
      && row.creator.login === 'github-actions[bot]'), 'STEM_FIXED_MIRROR_ORIGINAL_JOURNAL_CHANGED');
  const intent = records[5].payload.data;
  check(intent.stage === 'shared_mirror' && intent.operation === 'publication'
    && intent.outcome === 'pending' && intent.fingerprint === fingerprint
    && same(pendingOperations(records.slice(0, 6)), [{ event: 'salesforce.checkpoint', data: intent }]),
  'STEM_FIXED_MIRROR_ORIGINAL_INTENT_CHANGED');
  const receipt = records[6];
  if (receipt) {
    const { event, data } = receipt.payload;
    check(event === 'salesforce.checkpoint' && data.evidence
      && same(data, recoveredMirrorData(intent, data.evidence)) && pendingOperations(records).length === 0,
    'STEM_FIXED_MIRROR_RECOVERY_RECEIPT_INVALID');
  }
  return { intent, receipt };
}

export async function verifyMirrorRecoveryRun(github, { runId, revision, original = false, completed }) {
  const route = api + '/actions/runs/' + runId;
  const [run, jobs, reviews, gate] = await Promise.all([
    github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'),
    github.read(route + '/approvals'), github.read(api + '/environments/' + p.environment),
  ]);
  const workflow = original ? '.github/workflows/fcos-stem-fixed-devee-preparation.yml' : p.workflow;
  const conclusion = completed ? (original ? 'failure' : 'success') : null;
  check(run.id === runId && run.run_attempt === 1 && run.head_sha === revision
    && run.head_branch === 'main' && run.repository?.id === p.repositoryId && nativeWorkflowPath(run) === workflow
    && owner(run.actor) && owner(run.triggering_actor) && run.event === 'workflow_dispatch'
    && run.status === (completed ? 'completed' : 'in_progress') && run.conclusion === conclusion,
  'STEM_FIXED_MIRROR_NATIVE_RUN_MISMATCH');
  const job = jobs.jobs?.find(item => item.name === (original ? 'prepare-devee-and-mirror' : 'reconcile-original-mirror'));
  const count = original ? 2 : 1;
  check(jobs.total_count === count && jobs.jobs?.length === count && job?.run_id === runId
    && job.run_attempt === 1 && job.status === run.status && job.conclusion === conclusion
    && (!original || job.id === p.originalJobId), 'STEM_FIXED_MIRROR_NATIVE_JOB_MISMATCH');
  check(gate.id === p.environmentId && gate.name === p.environment && gate.can_admins_bypass === false
    && gate.protection_rules?.some(rule => rule.type === 'required_reviewers'
      && rule.reviewers?.some(row => owner(row.reviewer)))
    && reviews.some(review => review.state === 'approved' && owner(review.user)
      && review.environments?.some(entry => entry.id === gate.id && entry.name === gate.name)),
  'STEM_FIXED_MIRROR_NATIVE_APPROVAL_MISSING');
  return job;
}
