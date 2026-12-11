import { fcosConnectionIdentifier } from '../../../config/fcosConnections.js';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './compatibility.mjs';
import { digest, git, isSha, requireCondition as check, targets } from './contract.mjs';
import { assertPermanentHandover, githubClient, nativeWorkflowPath } from './providers.mjs';
import { candidateSha, liveSha, planFingerprint } from './proforma-date-devee-source.mjs';

const ownerId = 265701760;
const botId = 41898282;
const repositoryId = 1278654816;
const gateId = 23178773471;
const gateName = 'fcos-production-release';
const mainRef = 'refs/heads/main';
const api = '/repos/' + targets().repository;
const ownerActor = actor => actor?.id === ownerId && actor.login === targets().account;

export const workflowPath = '.github/workflows/fcos-proforma-date-devee.yml';
export const runName = 'FCOS buyer proforma native date DEVEE ' + candidateSha;
export const exactApprovalComment = 'Approve FCOS buyer proforma native-date DEVEE preparation for '
  + candidateSha + ' from ' + liveSha;

const deveeOwnerScope = Object.freeze({
  workflow: workflowPath,
  title: runName,
  job: 'devee',
  approval: exactApprovalComment,
  fingerprint: planFingerprint,
  sandboxMirrorAndQat: false,
});

export async function verifyProformaDateDeveeGithub(github, { actions = false } = {}) {
  const { user, repo } = await github.identity();
  check(repo.id === repositoryId && repo.full_name === targets().repository
    && repo.default_branch === 'main' && ownerActor(repo.owner)
    && (actions ? user.id === botId && user.login === 'github-actions[bot]' : ownerActor(user)),
  'PROFORMA_DATE_GITHUB_IDENTITY_CHANGED');
  return { user, repo };
}

export function verifyProformaDateDeveeDecision({ run, jobs, branch, gate, reviews, runId, revision, scope = deveeOwnerScope }) {
  check(run.id === runId && run.run_attempt === 1 && run.event === 'workflow_dispatch' && run.status === 'in_progress'
    && run.repository?.id === repositoryId && run.head_branch === 'main' && run.head_sha === revision
    && nativeWorkflowPath(run) === scope.workflow && run.display_title === scope.title
    && ownerActor(run.actor) && ownerActor(run.triggering_actor)
    && branch.protected === true && branch.commit?.sha === revision,
  'PROFORMA_DATE_NATIVE_OWNER_CHANGED');
  check(jobs.total_count === 2 && jobs.jobs?.length === 2
    && jobs.jobs.every(job => job.run_id === runId && job.run_attempt === 1)
    && jobs.jobs.some(job => job.name === 'preflight' && job.status === 'completed' && job.conclusion === 'success')
    && jobs.jobs.some(job => job.name === scope.job && job.status === 'in_progress'),
  'PROFORMA_DATE_NATIVE_JOB_CHANGED');
  check(gate.id === gateId && gate.name === gateName && gate.can_admins_bypass === false
    && gate.deployment_branch_policy?.protected_branches === true
    && gate.protection_rules?.some(rule => rule.type === 'required_reviewers'
      && rule.reviewers?.some(item => ownerActor(item.reviewer))),
  'PROFORMA_DATE_NATIVE_GATE_CHANGED');
  const approvals = reviews.filter(review => review.environments?.some(item => item.id === gateId && item.name === gateName));
  check(approvals.length === 1 && approvals[0].state === 'approved'
    && ownerActor(approvals[0].user) && approvals[0].comment === scope.approval
    && (!scope.maxRunAgeMs || Date.parse(run.created_at) <= Date.now()
      && Date.now() - Date.parse(run.created_at) < scope.maxRunAgeMs),
  'PROFORMA_DATE_EXACT_DEVEE_REVIEW_REQUIRED');
  return digest(approvals[0]);
}

export function verifyProformaDateDeveeControllerSource({
  revision, controllerSha, dispatcherCommit, controllerCommit, dispatcherTree, controllerTree,
  dispatcherWorkflow, controllerWorkflow, frozenBlob, scope = deveeOwnerScope,
}) {
  check(dispatcherCommit.sha === revision && controllerCommit.sha === controllerSha
    && isSha(dispatcherTree) && dispatcherCommit.tree?.sha === dispatcherTree && controllerCommit.tree?.sha === controllerTree
    && dispatcherTree === controllerTree && (revision === controllerSha || dispatcherCommit.parents?.length === 2),
  'PROFORMA_DATE_CONTROLLER_TREE_CHANGED');
  check(isSha(frozenBlob) && [dispatcherWorkflow, controllerWorkflow].every(file => file.type === 'file'
    && file.path === scope.workflow && file.sha === frozenBlob), 'PROFORMA_DATE_FROZEN_WORKFLOW_CHANGED');
}

export function withProformaDateDeveeOwner({ env, cwd, execute }) {
  return withProtectedProformaSandboxOwner({ env, cwd, execute, scope: deveeOwnerScope });
}

export function withProtectedProformaSandboxOwner({ env, cwd, execute, scope }) {
  return withProtectedProformaOwner({ env, cwd, execute, scope, production: false });
}

export function withProtectedProformaProductionOwner({ env, cwd, execute, scope }) {
  check(['.github/workflows/fcos-proforma-pdf-production.yml', '.github/workflows/fcos-proforma-lifecycle-production.yml',
    '.github/workflows/fcos-proforma-lifecycle-recovery-production.yml']
    .includes(scope.workflow) && scope.job === 'production' && scope.sandboxMirrorAndQat === false,
  'PROFORMA_PDF_PRODUCTION_OWNER_SCOPE_REQUIRED');
  return withProtectedProformaOwner({ env, cwd, execute, scope, production: true });
}

async function withProtectedProformaOwner({ env, cwd, execute, scope, production }) {
  const { GITHUB_SHA: revision } = env;
  const runId = Number(env.GITHUB_RUN_ID);
  const handoverId = Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_REPOSITORY_ID === String(repositoryId)
    && env.GITHUB_REF === mainRef && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_WORKFLOW_REF === targets().repository + '/' + scope.workflow + '@' + mainRef
    && isSha(revision) && env.GITHUB_WORKFLOW_SHA === revision && env.GITHUB_RUN_ATTEMPT === '1'
    && Number.isSafeInteger(runId) && runId > 0 && env.GITHUB_RUN_ID === String(runId)
    && Number.isSafeInteger(handoverId) && handoverId > 0 && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(handoverId)
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true',
  'PROFORMA_DATE_PROTECTED_RUN_REQUIRED');
  const readonly = URL.parse(env.FCOS_RAPID_DATABASE_URL || '');
  check(readonly?.username === fcosConnectionIdentifier('supabase', 'Database release read-only user')
    && env.FCOS_RAPID_DATABASE_CA && !env.FCOS_RAPID_SUPABASE_ACCESS_TOKEN
    && Boolean(env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN) === (production || scope.sandboxMirrorAndQat)
    && (production ? Boolean(env.FCOS_RAPID_SALESFORCE_PRODUCTION_CLIENT_ID && env.FCOS_RAPID_SALESFORCE_PRODUCTION_PRIVATE_KEY)
      && !Object.keys(env).some(key => /^FCOS_RAPID_SALESFORCE_(?:DEVEE|QAT)_/u.test(key))
      : !Object.keys(env).some(key => key.startsWith('FCOS_RAPID_SALESFORCE_PRODUCTION_')
        || !scope.sandboxMirrorAndQat && key.startsWith('FCOS_RAPID_SALESFORCE_QAT_'))),
  'PROFORMA_DATE_CREDENTIAL_SCOPE_CHANGED');
  check(git(cwd, ['rev-parse', 'HEAD']) === revision && !git(cwd, ['status', '--porcelain', '--untracked-files=no']),
    'PROFORMA_DATE_CHECKOUT_CHANGED');

  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: liveSha, actions: true });
  await verifyProformaDateDeveeGithub(github, { actions: true });
  const handover = await github.read(api + '/deployments/' + handoverId);
  const controllerSha = handover.payload?.controllerSha;
  check(handover.id === handoverId && isSha(controllerSha) && handover.sha === controllerSha
    && handover.ref === controllerSha && handover.environment === 'fcos-rapid-handover'
    && ownerActor(handover.creator), 'PROFORMA_DATE_HANDOVER_CHANGED');
  const active = assertPermanentHandover(handover, { controllerSha }, ownerId);
  const readSource = sha => Promise.all([
    github.read(api + '/git/commits/' + sha),
    github.read(api + '/contents/' + scope.workflow + '?ref=' + sha),
  ]);
  const currentSource = readSource(revision);
  const [[dispatcherCommit, dispatcherWorkflow], [controllerCommit, controllerWorkflow]] = await Promise.all([
    currentSource, revision === controllerSha ? currentSource : readSource(controllerSha),
  ]);
  const frozenBlob = git(cwd, ['rev-parse', revision + ':' + scope.workflow]);
  verifyProformaDateDeveeControllerSource({ revision, controllerSha, dispatcherCommit, controllerCommit,
    dispatcherTree: git(cwd, ['rev-parse', revision + '^{tree}']),
    controllerTree: git(cwd, ['rev-parse', controllerSha + '^{tree}']),
    dispatcherWorkflow, controllerWorkflow, frozenBlob, scope });

  return withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    const route = api + '/actions/runs/' + runId;
    const assertOwner = async () => {
      const [run, jobs, branch, gate, reviews, native, live] = await Promise.all([
        github.read(route),
        github.read(route + '/attempts/1/jobs?per_page=100'),
        github.read(api + '/branches/main'),
        github.read(api + '/environments/' + gateName),
        github.read(route + '/approvals'),
        verifyNativeHandoverDatabase(db, active),
        fetch(targets().origin + '/app-version.json', {
          cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
        }),
      ]);
      const reviewDigest = verifyProformaDateDeveeDecision({ run, jobs, branch, gate, reviews, runId, revision, scope });
      check(live.ok && (await live.json()).commit === liveSha, 'PROFORMA_DATE_LIVE_BASELINE_CHANGED');
      return digest({ runId, revision, controllerSha, handoverId, databaseReceiptId: native.databaseReceiptId,
        handoverPlanHash: active.planHash, frozenBlob, reviewDigest, planFingerprint: scope.fingerprint });
    };
    const ownerDigest = await assertOwner();
    return execute({ github, runId, revision, controllerSha, handoverId, ownerDigest, assertOwner });
  });
}
