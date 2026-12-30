import { fcosConnectionIdentifier } from '../../../config/fcosConnections.js';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './compatibility.mjs';
import { digest, git, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath } from './providers.mjs';
import { verifyProformaDateDeveeGithub } from './proforma-date-devee-owner.mjs';

const repositoryId = 1278654816;
const ownerId = 265701760;
const gateId = 23178773471;
const productionGate = 'fcos-production-release';
const sandboxGate = 'fcos-salesforce-sandbox-release';
const sandboxEvidenceJob = 'sandbox-evidence';
const repo = '/repos/' + targets().repository;
const owner = user => user?.id === ownerId && user.login === targets().account;

export const salesforceMetadataWorkflow = '.github/workflows/fcos-salesforce-metadata-release.yml';
const phaseNames = { sandbox: 'sandbox', production: 'production' };
export function salesforceMetadataDecision({ phase, manifestHash, sandboxReceiptId }) {
  check(Object.hasOwn(phaseNames, phase) && isDigest(manifestHash)
    && (phase === 'sandbox' ? sandboxReceiptId === null : Number.isSafeInteger(sandboxReceiptId) && sandboxReceiptId > 0),
  'SALESFORCE_METADATA_RELEASE_DECISION_INVALID');
  return {
    title: 'FCOS Salesforce metadata ' + phase + ' ' + manifestHash,
    comment: 'Approve FCOS Salesforce metadata ' + phase + ' ' + manifestHash
      + (sandboxReceiptId === null ? '' : ' after sandbox receipt ' + sandboxReceiptId),
    job: phaseNames[phase],
    environment: phase === 'sandbox' ? sandboxGate : productionGate,
  };
}

export function assertRetiredSalesforceProduction({ recovery, run, jobs, reviews, pending }) {
  const decision = salesforceMetadataDecision({ phase: 'production', manifestHash: recovery.retiredManifestHash,
    sandboxReceiptId: recovery.sandboxReceiptId });
  const production = jobs?.filter(job => job.name === decision.job);
  check(run?.id === recovery.retiredProductionRunId && run.repository?.id === repositoryId
    && run.repository.full_name === targets().repository && run.head_sha === recovery.originalDispatcherSha
    && run.head_branch === 'main' && run.event === 'workflow_dispatch' && run.run_attempt === 1
    && run.status === 'completed' && run.conclusion === 'cancelled' && run.display_title === decision.title
    && nativeWorkflowPath(run) === salesforceMetadataWorkflow && owner(run.actor) && owner(run.triggering_actor)
    && Array.isArray(reviews) && reviews.length === 0 && Array.isArray(pending) && pending.length === 0
    && production?.length === 1 && production[0].run_id === run.id && production[0].run_attempt === 1
    && production[0].status === 'completed' && production[0].conclusion === 'cancelled'
    && Array.isArray(production[0].steps) && production[0].steps.length === 0,
  'SALESFORCE_METADATA_RETIRED_RUN_NOT_PROVEN');
}

export async function verifyRetiredSalesforceProduction(github, recovery) {
  const path = repo + '/actions/runs/' + recovery.retiredProductionRunId;
  const [run, jobs, reviews, pending] = await Promise.all([
    github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'),
    github.read(path + '/approvals'), github.read(path + '/pending_deployments'),
  ]);
  assertRetiredSalesforceProduction({ recovery, run, jobs: jobs.jobs, reviews, pending });
  await assertFrozenWorkflow({ github, controllerSha: recovery.controllerSha, dispatcherSha: run.head_sha,
    path: salesforceMetadataWorkflow });
}

export function verifySalesforceMetadataNativeDecision({ run, jobs, branch, gate, reviews, runId, dispatcherSha, decision }) {
  check(run?.id === runId && run.repository?.id === repositoryId && run.repository.full_name === targets().repository
    && run.head_sha === dispatcherSha && run.head_branch === 'main' && run.run_attempt === 1
    && run.event === 'workflow_dispatch' && run.status === 'in_progress' && run.display_title === decision.title
    && nativeWorkflowPath(run) === salesforceMetadataWorkflow && owner(run.actor) && owner(run.triggering_actor)
    && branch.protected === true && isSha(branch.commit?.sha), 'SALESFORCE_METADATA_RELEASE_NATIVE_OWNER_CHANGED');
  check(jobs?.jobs?.filter(job => job.status === 'in_progress').length === 1
    && jobs.jobs.some(job => job.run_id === runId && job.run_attempt === 1 && job.name === decision.job
      && job.status === 'in_progress'),
  'SALESFORCE_METADATA_RELEASE_NATIVE_JOB_CHANGED');
  const completed = name => jobs.jobs.filter(job => job.name === name && job.run_id === runId && job.run_attempt === 1
    && job.status === 'completed' && job.conclusion === 'success').length === 1;
  if (decision.job === sandboxEvidenceJob || decision.environment === productionGate) {
    check(completed('preflight') && (decision.job === sandboxEvidenceJob || completed(sandboxEvidenceJob)),
      'SALESFORCE_METADATA_RELEASE_NATIVE_EVIDENCE_REQUIRED');
  }
  check(gate.name === decision.environment && gate.can_admins_bypass === false
    && gate.deployment_branch_policy?.protected_branches === true,
  'SALESFORCE_METADATA_RELEASE_PROTECTION_CHANGED');
  if (decision.environment === sandboxGate) {
    check(Number.isSafeInteger(gate.id) && gate.id > 0 && gate.id !== gateId
      && !gate.protection_rules?.some(rule => rule.type === 'required_reviewers') && reviews.length === 0,
    'SALESFORCE_METADATA_RELEASE_SANDBOX_PROTECTION_CHANGED');
    return digest({ nativeOwnerDispatch: run.actor.id, environmentId: gate.id, runId, dispatcherSha });
  }
  check(gate.id === gateId
    && gate.protection_rules?.some(rule => rule.type === 'required_reviewers'
      && rule.reviewers?.some(reviewer => owner(reviewer.reviewer))), 'SALESFORCE_METADATA_RELEASE_PROTECTION_CHANGED');
  const accepted = reviews.filter(entry => entry.environments?.some(environment =>
    environment.id === gateId && environment.name === productionGate));
  check(accepted.length === 1 && accepted[0].state === 'approved' && owner(accepted[0].user)
    && accepted[0].comment === decision.comment, 'SALESFORCE_METADATA_RELEASE_EXACT_REVIEW_REQUIRED');
  return digest(accepted[0]);
}

async function readNativeSalesforceContext({ env, cwd, candidateSha }) {
  const dispatcherSha = env.GITHUB_SHA;
  const controllerSha = git(cwd, ['rev-parse', 'HEAD']);
  const runId = Number(env.GITHUB_RUN_ID), handoverId = Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted' && env.GITHUB_RUN_ATTEMPT === '1'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_REPOSITORY_ID === String(repositoryId)
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_WORKFLOW_REF === targets().repository + '/' + salesforceMetadataWorkflow + '@refs/heads/main'
    && isSha(dispatcherSha) && env.GITHUB_WORKFLOW_SHA === dispatcherSha && isSha(controllerSha)
    && Number.isSafeInteger(runId) && runId > 0 && Number.isSafeInteger(handoverId) && handoverId > 0
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true' && !git(cwd, ['status', '--porcelain', '--untracked-files=no'])
    && !env.FCOS_RAPID_SUPABASE_ACCESS_TOKEN,
  'SALESFORCE_METADATA_RELEASE_PROTECTED_RUN_REQUIRED');

  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha, actions: true });
  await verifyProformaDateDeveeGithub(github, { actions: true });
  const handover = await github.read(repo + '/deployments/' + handoverId);
  const active = assertPermanentHandover(handover, { controllerSha }, ownerId);
  const workflow = await assertFrozenWorkflow({ github, controllerSha, dispatcherSha, path: salesforceMetadataWorkflow });
  return { github, active, workflow, runId, handoverId, controllerSha, dispatcherSha };
}

const productionCredentialPresent = env => Object.keys(env).some(name => name.startsWith('FCOS_RAPID_SALESFORCE_PRODUCTION_'));

export async function readSalesforceMetadataEvidenceOwner({ env, cwd, manifestHash, candidateSha, sandboxReceiptId }) {
  check(!productionCredentialPresent(env), 'SALESFORCE_METADATA_RELEASE_EVIDENCE_CREDENTIAL_SCOPE_CHANGED');
  const context = await readNativeSalesforceContext({ env, cwd, candidateSha });
  const { github, runId, dispatcherSha, controllerSha } = context;
  const route = repo + '/actions/runs/' + runId;
  const [run, jobs, branch, gate, reviews] = await Promise.all([
    github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'), github.read(repo + '/branches/main'),
    github.read(repo + '/environments/' + sandboxGate), github.read(route + '/approvals'),
  ]);
  const decision = { ...salesforceMetadataDecision({ phase: 'production', manifestHash, sandboxReceiptId }),
    job: sandboxEvidenceJob, environment: sandboxGate };
  verifySalesforceMetadataNativeDecision({ run, jobs, branch, gate, reviews, runId, dispatcherSha, decision });
  if (branch.commit.sha !== dispatcherSha) {
    await assertFrozenWorkflow({ github, controllerSha, dispatcherSha: branch.commit.sha, path: salesforceMetadataWorkflow });
  }
  return context;
}

// Native environment reviews do not include the decision timestamp. A timed
// owner binds the original approval time in the exact review comment.
export function timedSalesforceMetadataDecision({ run, jobs, reviews, decision }, now = Date.now()) {
  const prefix = decision.comment + ' | approved-at ';
  const entries = reviews.filter(entry => entry.state === 'approved' && entry.comment?.startsWith(prefix)
    && entry.environments?.some(gate => gate.id === gateId && gate.name === productionGate));
  check(entries.length === 1, 'SALESFORCE_METADATA_RELEASE_TIMED_REVIEW_REQUIRED');
  const value = entries[0].comment.slice(prefix.length);
  const approvedAt = Date.parse(value);
  const startedAt = Date.parse(jobs.jobs.find(job => job.name === decision.job && job.status === 'in_progress')?.started_at);
  check(Number.isFinite(approvedAt) && new Date(approvedAt).toISOString() === value
    && approvedAt >= Date.parse(run.created_at) && approvedAt <= startedAt && startedAt <= now
    && now < approvedAt + 120 * 60_000, 'SALESFORCE_METADATA_RELEASE_TIMED_REVIEW_EXPIRED_OR_INVALID');
  return { ...decision, comment:prefix + value };
}

export async function withSalesforceMetadataReleaseOwner({ env, cwd, phase, manifestHash, candidateSha, sandboxReceiptId, timedProduction = false, execute }) {
  const decision = salesforceMetadataDecision({ phase, manifestHash, sandboxReceiptId });
  check(!timedProduction || phase === 'production', 'SALESFORCE_METADATA_RELEASE_DECISION_INVALID');
  check(URL.parse(env.FCOS_RAPID_DATABASE_URL || '')?.username === fcosConnectionIdentifier('supabase', 'Database release read-only user')
    && env.FCOS_RAPID_DATABASE_CA && (phase === 'production' || !productionCredentialPresent(env)),
  'SALESFORCE_METADATA_RELEASE_PROTECTED_RUN_REQUIRED');
  const context = await readNativeSalesforceContext({ env, cwd, candidateSha });
  const { github, active, workflow, runId, handoverId, controllerSha, dispatcherSha } = context;
  return withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    const route = repo + '/actions/runs/' + runId;
    const assertOwner = async () => {
      const [run, jobs, branch, gate, reviews, native] = await Promise.all([
        github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'), github.read(repo + '/branches/main'),
        github.read(repo + '/environments/' + decision.environment), github.read(route + '/approvals'), verifyNativeHandoverDatabase(db, active),
      ]);
      const nativeDecision = timedProduction ? timedSalesforceMetadataDecision({ run, jobs, reviews, decision }) : decision;
      const reviewDigest = verifySalesforceMetadataNativeDecision({ run, jobs, branch, gate, reviews, runId, dispatcherSha, decision:nativeDecision });
      if (branch.commit.sha !== dispatcherSha) {
        // Ordinary code can move main while the active controller retains the same workflow blob.
        await assertFrozenWorkflow({ github, controllerSha, dispatcherSha: branch.commit.sha, path: salesforceMetadataWorkflow });
      }
      return digest({ runId, phase, manifestHash, sandboxReceiptId, handoverId, controllerSha, dispatcherSha,
        databaseReceiptId: native.databaseReceiptId, workflowBlob: workflow.blobSha, reviewDigest });
    };
    const ownerDigest = await assertOwner();
    return execute({ github, controllerSha, handoverId, ownerDigest, assertOwner, runId, dispatcherSha });
  });
}
