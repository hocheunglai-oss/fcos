import { digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, nativeWorkflowPath } from './providers.mjs';
import { originalNomBStore, verifyOriginalNomBStoreRun } from './outlook-nom-b-oidc-recovery.mjs';

export const protectedFixtureWorkflow = '.github/workflows/fcos-outlook-nom-b-protected-fixture.yml';
const environmentName = 'fcos-production-release';
const ownerId = 265701760;
const repo = '/repos/' + targets().repository;
const isOwner = user => user?.login === targets().account && user.id === ownerId;
const numeric = input => /^[1-9][0-9]*$/u.test(input || '') && Number.isSafeInteger(Number(input));

export function fixtureWorkflowDecision(requestHash, controllerSha, recoveryRunId, previousRunId) {
  check(isDigest(requestHash) && isSha(controllerSha), 'NOM_B_FIXTURE_WORKFLOW_REQUEST_INVALID');
  if (previousRunId !== undefined) {
    check(recoveryRunId === originalNomBStore.run && Number.isSafeInteger(previousRunId) && previousRunId > recoveryRunId,
      'NOM_B_OIDC_RECOVERY_REQUEST_CHANGED');
    const initial = fixtureWorkflowDecision(requestHash, controllerSha, recoveryRunId);
    return {
      title: initial.title + ' reconcile ' + previousRunId,
      comment: initial.comment + ' Reconcile the existing OIDC operation from run ' + previousRunId + ' by readback only.',
    };
  }
  if (recoveryRunId) {
    check(recoveryRunId === originalNomBStore.run && requestHash === originalNomBStore.requestHash
      && controllerSha !== originalNomBStore.controller, 'NOM_B_OIDC_RECOVERY_REQUEST_CHANGED');
    return {
      title: 'FCOS NOM B protected fixture recovery ' + recoveryRunId + ' ' + requestHash + ' ' + controllerSha,
      comment: 'Approve only OIDC recovery of NOM B run ' + recoveryRunId + ' for ' + requestHash
        + ' under ' + controllerSha + '. Keep Production filing off and both Previews protected.',
    };
  }
  return {
    title: 'FCOS NOM B protected fixture ' + requestHash + ' ' + controllerSha,
    comment: 'Approve only NOM B protected fixture preparation ' + requestHash + ' under ' + controllerSha
      + '. Keep Production filing off and both Previews protected.',
  };
}

async function verifyInterruptedRecovery(github, { previousRunId, review, controllerSha, requestHash }) {
  const route = repo + '/actions/runs/' + previousRunId;
  const approval = fixtureWorkflowDecision(requestHash, controllerSha, originalNomBStore.run);
  const [run, nativeReview, jobs, pending] = await Promise.all([
    github.read(route), github.read(route + '/approvals'), github.read(route + '/attempts/1/jobs?per_page=100'),
    github.read(route + '/pending_deployments'),
  ]);
  check(run.id === previousRunId && run.run_attempt === 1 && run.status === 'completed'
    && ['failure', 'cancelled', 'timed_out'].includes(run.conclusion) && run.event === 'workflow_dispatch'
    && run.head_branch === 'main' && run.repository?.id === 1278654816 && run.head_repository?.id === 1278654816
    && isOwner(run.actor) && isOwner(run.triggering_actor) && run.display_title === approval.title
    && nativeWorkflowPath(run) === protectedFixtureWorkflow && pending.length === 0
    && jobs.total_count === 2 && jobs.jobs.length === 2
    && jobs.jobs.every(job => job.run_id === previousRunId && job.run_attempt === 1 && job.status === 'completed')
    && jobs.jobs.some(job => job.name === 'preflight' && job.conclusion === 'success')
    && jobs.jobs.some(job => job.name === 'rehearse' && ['failure', 'cancelled', 'timed_out'].includes(job.conclusion))
    && nativeReview.length === 1 && nativeReview[0].state === 'approved' && isOwner(nativeReview[0].user)
    && nativeReview[0].comment === approval.comment && nativeReview[0].environments?.length === 1
    && nativeReview[0].environments[0]?.id === 23178773471 && previousRunId < review,
  'NOM_B_OIDC_INTERRUPTED_RECOVERY_CHANGED');
  await assertFrozenWorkflow({ github, controllerSha, dispatcherSha: run.head_sha, path: protectedFixtureWorkflow });
}

export async function verifyFixtureWorkflowAdmission({ github, env, reviewRequired }) {
  const controllerSha = env.FCOS_NOM_B_FIXTURE_CONTROLLER_SHA;
  const requestHash = env.FCOS_NOM_B_FIXTURE_REQUEST_HASH;
  const recoveryText = env.FCOS_NOM_B_FIXTURE_RECOVERY_RUN_ID || '';
  const previousText = env.FCOS_NOM_B_FIXTURE_PREVIOUS_RECOVERY_RUN_ID || '';
  check(!recoveryText || recoveryText === String(originalNomBStore.run), 'NOM_B_OIDC_RECOVERY_REQUEST_CHANGED');
  const recovery = Boolean(recoveryText);
  check(!previousText || (recovery && numeric(previousText)), 'NOM_B_OIDC_RECOVERY_REQUEST_CHANGED');
  const previousRunId = previousText ? Number(previousText) : undefined;
  const decision = fixtureWorkflowDecision(requestHash, controllerSha, recovery ? originalNomBStore.run : undefined, previousRunId);
  const pointer = env.FCOS_RAPID_RELEASE_HANDOVER_ID;
  const path = repo + '/actions/runs/' + env.GITHUB_RUN_ID;
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_RUN_ATTEMPT === '1' && env.GITHUB_REPOSITORY === targets().repository && isSha(env.GITHUB_SHA)
    && numeric(pointer) && numeric(env.GITHUB_RUN_ID) && env.FCOS_RAPID_RELEASE_ENABLED === 'true',
  'NOM_B_FIXTURE_WORKFLOW_CONTEXT_INVALID');
  const [run, main, record, jobs] = await Promise.all([
    github.read(path), github.read(repo + '/branches/main'), github.read(repo + '/deployments/' + pointer),
    github.read(path + '/attempts/1/jobs?per_page=100'),
  ]);
  check(run.id === Number(env.GITHUB_RUN_ID) && run.run_attempt === 1 && run.status === 'in_progress'
    && run.event === 'workflow_dispatch' && run.repository?.id === 1278654816 && run.head_repository?.id === 1278654816
    && isOwner(run.actor) && isOwner(run.triggering_actor) && run.head_sha === env.GITHUB_SHA
    && run.head_branch === 'main' && main.name === 'main' && main.protected === true && main.commit?.sha === run.head_sha
    && run.display_title === decision.title && nativeWorkflowPath(run) === protectedFixtureWorkflow
    && jobs.total_count === jobs.jobs?.length && jobs.jobs.every(job => job.run_id === run.id && job.run_attempt === 1)
    && record.id === Number(pointer), 'NOM_B_FIXTURE_WORKFLOW_NATIVE_IDENTITY_CHANGED');
  const handover = assertPermanentHandover(record, { controllerSha }, ownerId);
  const frozen = await assertFrozenWorkflow({ github, controllerSha, dispatcherSha: run.head_sha, path: protectedFixtureWorkflow });
  if (recovery) {
    check(handover.plan?.supersedes?.deploymentId === originalNomBStore.predecessor
      && handover.plan.supersedes.controllerSha === originalNomBStore.controller,
    'NOM_B_OIDC_RECOVERY_PREDECESSOR_CHANGED');
    await verifyOriginalNomBStoreRun({ github });
    if (previousRunId !== undefined) {
      await verifyInterruptedRecovery(github, { previousRunId, review: run.id, controllerSha, requestHash });
    }
  }
  if (!reviewRequired) return { requestHash, controllerSha, runId: run.id, handover, frozen, recovery, previousRunId };

  const [identity, environment, reviews, livePointer] = await Promise.all([
    github.identity(), github.read(repo + '/environments/' + environmentName), github.read(path + '/approvals'),
    github.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
  ]);
  const intended = reviews.filter(review => review.environments?.some(item => item.id === environment.id));
  check(isOwner(identity.user) && identity.repo.id === 1278654816 && identity.repo.permissions?.admin === true
    && livePointer.name === 'FCOS_RAPID_RELEASE_HANDOVER_ID' && livePointer.value === pointer
    && jobs.jobs.filter(job => job.name === 'preflight' && job.status === 'completed' && job.conclusion === 'success').length === 1
    && jobs.jobs.filter(job => job.name === 'rehearse' && job.status === 'in_progress').length === 1
    && environment.name === environmentName && Number.isSafeInteger(environment.id) && environment.id > 0
    && environment.can_admins_bypass === false && environment.protection_rules?.some(rule =>
      rule.type === 'required_reviewers' && rule.reviewers?.some(item => isOwner(item.reviewer)))
    && intended.length === 1 && intended[0].state === 'approved' && isOwner(intended[0].user)
    && intended[0].comment === decision.comment && intended[0].environments.length === 1
    && intended[0].environments[0].name === environmentName, 'NOM_B_FIXTURE_WORKFLOW_NATIVE_REVIEW_REQUIRED');
  return { requestHash, controllerSha, runId: run.id, handover, frozen, recovery, previousRunId,
    reviewDigest: digest({ runId: run.id, environmentId: environment.id, review: intended[0] }) };
}
