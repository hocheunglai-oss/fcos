import { digest, isDigest, requireCondition as check, targets } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { describeNomBProductionWindow } from './outlook-nom-b-production-window.mjs';
import { assertNomBRollbackActorRestoration } from './outlook-nom-b-rollback-actor-access.mjs';
import { fixtureWorkflowDecision, protectedFixtureWorkflow } from './outlook-nom-b-fixture-workflow-admission.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';

const repo = '/repos/' + targets().repository;
const owner = actor => actor?.id === 265701760 && actor.login === targets().account;
const bot = actor => actor?.id === 41898282 && actor.login === 'github-actions[bot]';
const id = value => Number.isSafeInteger(value) && value > 0;
const refused = 'NOM_B_PILOT_NATIVE_ACCEPTANCE_REQUIRED';

export async function readNomBPilotWorkflowAcceptance({ github, review, evidence }) {
  const { controllerSha, rehearsalReceipt, rehearsalRecordHash } = review;
  const record = await github.read(repo + '/deployments/' + rehearsalReceipt);
  const { recordHash, ...entry } = record?.payload ?? {};
  const data = entry.data;
  check(id(rehearsalReceipt) && isDigest(rehearsalRecordHash) && record?.id === rehearsalReceipt
    && record.sha === evidence.application && record.environment === 'fcos-release-journal-v1' && bot(record.creator)
    && recordHash === rehearsalRecordHash && recordHash === digest(entry)
    && entry.event === 'release.complete' && isDigest(entry.manifestHash)
    && entry.releaseId === 'nom-b-protected-fixture-' + entry.manifestHash
    && data?.state === 'nom_b_live_pilot_rehearsal_verified' && data.controllerSha === controllerSha
    && data.productionBridgeReceipt === 8964015990 && data.hostedJwtReceipt === evidence.hostedJwtReceipt
    && data.originalStageReceipt === evidence.originalStageReceipt && data.controllerReceipt === evidence.controllerReceipt
    && id(data.runId) && data.acceptance?.receipt === undefined, refused);

  const decision = fixtureWorkflowDecision(entry.manifestHash, controllerSha);
  const runPath = repo + '/actions/runs/' + data.runId;
  const journal = new DeploymentJournal({ github, releaseId:entry.releaseId, manifestHash:entry.manifestHash, actorIds:[41898282] });
  const [run, jobs, approvals, rows] = await Promise.all([
    github.read(runPath), github.read(runPath + '/attempts/1/jobs?per_page=100'),
    github.read(runPath + '/approvals'), journal.read(),
  ]);
  check(run?.id === data.runId && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'success'
    && run.event === 'workflow_dispatch' && run.repository?.id === 1278654816 && run.head_repository?.id === 1278654816
    && run.head_branch === 'main' && nativeWorkflowPath(run) === protectedFixtureWorkflow
    && owner(run.actor) && owner(run.triggering_actor) && run.display_title === decision.title
    && jobs?.total_count === 2 && jobs.jobs.length === 2 && jobs.jobs.every(job =>
      job.run_id === run.id && job.run_attempt === 1 && job.status === 'completed' && job.conclusion === 'success')
    && jobs.jobs.some(job => job.name === 'preflight') && jobs.jobs.some(job => job.name === 'rehearse')
    && approvals.length === 1 && approvals[0].state === 'approved' && owner(approvals[0].user)
    && approvals[0].comment === decision.comment && approvals[0].environments?.length === 1
    && approvals[0].environments[0].id === 23178773471 && approvals[0].environments[0].name === 'fcos-production-release'
    && rows.at(-1)?.id === rehearsalReceipt && rows.at(-1).payload.recordHash === recordHash
    && rows.filter(row => row.payload.event === 'release.complete').length === 1 && pendingOperations(rows).length === 0, refused);

  assertNomBRollbackActorRestoration(rows, data);
  await assertFrozenWorkflow({ github, controllerSha, dispatcherSha:run.head_sha, path:protectedFixtureWorkflow });
  return describeNomBProductionWindow({
    evidence, runtime:data.runtime, acceptance:{ ...data.acceptance, receipt:rehearsalReceipt },
  });
}
