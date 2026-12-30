import { fcosConnectionIdentifier } from '../../../config/fcosConnections.js';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './compatibility.mjs';
import { digest, git, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { privateNomBSandbox } from './private-nom-b-sandbox-plan.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath } from './providers.mjs';

export const nomBReadinessWorkflow = '.github/workflows/fcos-outlook-nom-b-revision-readiness.yml';
const repo = '/repos/' + targets().repository;
const ownerId = 265701760;
const stagingGate = 'fcos-hosted-preview';
const stagingGateId = 24559760405;
const actionsBot = 41898282;

const owner = actor => actor?.id === ownerId && actor.login === targets().account;
export const nomBReadinessRunTitle = requestDigest => 'FCOS NOM B hosted identity readiness ' + requestDigest;

export function assertNomBReadinessNativeRun({ run, jobs, branch, gate, reviews, requestDigest, dispatcherSha, runId }) {
  check(isDigest(requestDigest) && isSha(dispatcherSha) && run?.id === runId && run.repository?.id === 1278654816
    && run.repository.full_name === targets().repository && nativeWorkflowPath(run) === nomBReadinessWorkflow
    && run.head_branch === 'main' && run.head_sha === dispatcherSha && run.run_attempt === 1
    && run.event === 'workflow_dispatch' && run.status === 'in_progress' && owner(run.actor) && owner(run.triggering_actor)
    && run.display_title === nomBReadinessRunTitle(requestDigest) && branch?.protected === true
    && branch.commit?.sha === dispatcherSha,
  'NOM_B_READINESS_NATIVE_RUN_CHANGED');
  check(jobs?.total_count === 2 && jobs.jobs?.length === 2 && jobs.jobs.every(job => job.run_id === runId && job.run_attempt === 1)
    && jobs.jobs.some(job => job.name === 'preflight' && job.status === 'completed' && job.conclusion === 'success')
    && jobs.jobs.some(job => job.name === 'identity' && job.status === 'in_progress' && job.conclusion === null),
  'NOM_B_READINESS_NATIVE_JOBS_CHANGED');
  check(gate?.id === stagingGateId && gate.name === stagingGate && gate.can_admins_bypass === false
    && gate.deployment_branch_policy?.protected_branches === true
    && Array.isArray(gate.protection_rules) && !gate.protection_rules.some(rule => rule.type === 'required_reviewers')
    && Array.isArray(reviews) && reviews.length === 0,
  'NOM_B_READINESS_NATIVE_STAGE_GATE_CHANGED');
}

export function assertNomBReadinessLease({expiresAt,original,operationId,planHash},now=Date.now()){
  const expires=Date.parse(expiresAt);
  check(Number.isFinite(expires) && new Date(expires).toISOString()===expiresAt && expires-now<=900_000
    && isDigest(operationId) && isDigest(planHash), 'NOM_B_READINESS_LEASE_INVALID');
  if(expires-now>=60_000) return;
  const matching=original.filter(row=>row.payload.event==='outlook_nom_b_isolated_host.intent'
    && row.payload.data.operationId===operationId && row.payload.data.planHash===planHash
    && row.payload.data.action==='revision-identity-host');
  check(matching.length===1,'NOM_B_READINESS_ORIGINAL_UPLOAD_REQUIRED_AFTER_EXPIRY');
}

// The protected workflow's vars context selects the handover. Under the shared
// staging lock the latest finalized database receipt proves it is still current.
// Repository-variable REST reads require a separate permission that the job token lacks.
export async function readNomBReadinessOwner({ github, verifyDatabase, runId, handoverId,
  dispatcherSha, controllerSha, requestDigest, candidateSha }) {
  const runPath = repo + '/actions/runs/' + runId;
  const [run, jobs, branch, gate, reviews, active] = await Promise.all([
    github.read(runPath), github.read(runPath + '/attempts/1/jobs?per_page=100'), github.read(repo + '/branches/main'),
    github.read(repo + '/environments/' + stagingGate), github.read(runPath + '/approvals'),
    github.read(repo + '/deployments/' + handoverId),
  ]);
  assertNomBReadinessNativeRun({ run, jobs, branch, gate, reviews, requestDigest, dispatcherSha, runId });
  check(active.id === handoverId, 'NOM_B_READINESS_ACTIVE_OWNER_CHANGED');
  const plan = assertPermanentHandover(active, { controllerSha }, ownerId);
  const frozen = await assertFrozenWorkflow({ github, controllerSha, dispatcherSha, path: nomBReadinessWorkflow });
  const database = await verifyDatabase(plan);
  check(database.databaseReceiptId === plan.databaseReceiptId, 'NOM_B_READINESS_ACTIVE_OWNER_CHANGED');
  return digest({ controllerSha, dispatcherSha, runId, handoverId, requestDigest, candidateSha, stageGateId: gate.id,
    workflow: frozen.blobSha, databaseReceiptId: database.databaseReceiptId });
}

export async function withNomBReadinessWorkflowOwner({ env, cwd, requestDigest, candidateSha, execute }) {
  const runId = Number(env.GITHUB_RUN_ID);
  const handoverId = Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  const dispatcherSha = env.GITHUB_SHA;
  const controllerSha = git(cwd,['rev-parse','HEAD']);
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_RUN_ATTEMPT === '1' && env.GITHUB_REPOSITORY === targets().repository
    && env.GITHUB_REPOSITORY_ID === '1278654816' && env.GITHUB_REF === 'refs/heads/main'
    && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_WORKFLOW_SHA === dispatcherSha
    && env.GITHUB_WORKFLOW_REF === targets().repository + '/' + nomBReadinessWorkflow + '@refs/heads/main'
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true' && isDigest(requestDigest)
    && candidateSha === privateNomBSandbox.application
    && Number.isSafeInteger(runId) && runId > 0 && Number.isSafeInteger(handoverId) && handoverId > 0
    && URL.parse(env.FCOS_RAPID_DATABASE_URL||'')?.username === fcosConnectionIdentifier('supabase','Database release read-only user')
    && env.FCOS_RAPID_DATABASE_CA && !env.FCOS_RAPID_SUPABASE_ACCESS_TOKEN
    && !Object.keys(env).some(key => key.startsWith('FCOS_RAPID_SALESFORCE_PRODUCTION_'))
    && !git(cwd,['status','--porcelain','--untracked-files=no']),
  'NOM_B_READINESS_PROTECTED_WORKFLOW_REQUIRED');
  const github = githubClient({token:env.GITHUB_TOKEN,actions:true,candidateSha});
  const identity = await github.identity();
  check(identity.user.id === actionsBot && identity.repo.id === 1278654816,'NOM_B_READINESS_NATIVE_BOT_CHANGED');
  return withPinnedReadOnlyDatabase({env,lockStage:true},async db=>{
    const assertOwner = () => readNomBReadinessOwner({ github, runId, handoverId, dispatcherSha, controllerSha,
      requestDigest, candidateSha, verifyDatabase: plan => verifyNativeHandoverDatabase(db, plan) });
    const ownerDigest = await assertOwner();
    return execute({github,assertOwner,ownerDigest,runId,handoverId,controllerSha,dispatcherSha});
  });
}
