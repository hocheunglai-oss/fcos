import { digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, nativeWorkflowPath } from './providers.mjs';

export const protectedFixtureWorkflow = '.github/workflows/fcos-outlook-nom-b-protected-fixture.yml';
const environmentName = 'fcos-production-release';
const ownerId = 265701760;
const repo = '/repos/' + targets().repository;
const isOwner = user => user?.login === targets().account && user.id === ownerId;
const numeric = input => /^[1-9][0-9]*$/u.test(input || '') && Number.isSafeInteger(Number(input));

export function fixtureWorkflowDecision(requestHash, controllerSha) {
  check(isDigest(requestHash) && isSha(controllerSha), 'NOM_B_FIXTURE_WORKFLOW_REQUEST_INVALID');
  return {
    title: 'FCOS NOM B protected fixture ' + requestHash + ' ' + controllerSha,
    comment: 'Approve only NOM B protected fixture preparation ' + requestHash + ' under ' + controllerSha
      + '. Keep Production filing off and both Previews protected.',
  };
}

export async function verifyFixtureWorkflowAdmission({ github, env, reviewRequired }) {
  const controllerSha = env.FCOS_NOM_B_FIXTURE_CONTROLLER_SHA;
  const requestHash = env.FCOS_NOM_B_FIXTURE_REQUEST_HASH;
  const decision = fixtureWorkflowDecision(requestHash, controllerSha);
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
  if (!reviewRequired) return { requestHash, controllerSha, runId: run.id, handover, frozen };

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
  return { requestHash, controllerSha, runId: run.id, handover, frozen,
    reviewDigest: digest({ runId: run.id, environmentId: environment.id, review: intended[0] }) };
}
