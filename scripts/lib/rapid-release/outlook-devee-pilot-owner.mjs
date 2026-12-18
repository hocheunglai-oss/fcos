import { fcosConnectionIdentifier, fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './compatibility.mjs';
import { digest, git, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath } from './providers.mjs';
import { verifyProformaDateDeveeGithub } from './proforma-date-devee-owner.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';

const repositoryId = 1278654816;
const ownerId = 265701760;
const productionGateId = 23178773471;
const gateName = 'fcos-salesforce-sandbox-release';
const workflow = '.github/workflows/fcos-outlook-devee-pilot.yml';
const phases = ['activate', 'install', 'grant-test-data', 'arm', 'disarm', 'cleanup', 'restore'];
const repo = '/repos/' + targets().repository;
const owner = user => user?.id === ownerId && user.login === targets().account;

export async function verifyOutlookDeveePilotLiveBaseline({ phase, candidateSha, fetchImpl = fetch }) {
  check(phases.includes(phase) && isSha(candidateSha), 'OUTLOOK_DEVEE_PILOT_PLAN_INVALID');
  // An existing fixture must remain removable even after Production changes.
  if (['disarm', 'cleanup', 'restore'].includes(phase)) return;
  const origin = targets().origin;
  const options = { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000) };
  const [version, filing] = await Promise.all([
    fetchImpl(origin + '/app-version.json', options),
    fetchImpl(origin + '/api/outlook/nomination-filing', options),
  ]);
  check(version.ok && (await version.json()).commit === candidateSha,
    'OUTLOOK_DEVEE_PILOT_LIVE_BASELINE_CHANGED');
  check(filing.status === 503 && (await filing.json()).code === 'NOMINATION_FILING_NOT_ACTIVATED',
    'OUTLOOK_DEVEE_PILOT_PRODUCTION_FILING_NOT_CONFIRMED_OFF');
}

export async function lockOutlookDeveePilot(db) {
  const { rows } = await db.query('select pg_try_advisory_xact_lock(hashtext($1), hashtext($2)) as acquired',
    ['fcos-outlook-devee-pilot-v1', fcosSalesforceEnvironment('devee').orgId]);
  check(rows.length === 1 && rows[0].acquired === true, 'OUTLOOK_DEVEE_PILOT_ALREADY_RUNNING');
}

export function verifyOutlookDeveePilotCredentials(env) {
  check(URL.parse(env.FCOS_RAPID_DATABASE_URL || '')?.username === fcosConnectionIdentifier('supabase', 'Database release read-only user')
    && env.FCOS_RAPID_DATABASE_CA && !env.FCOS_RAPID_SUPABASE_ACCESS_TOKEN
    && !Object.keys(env).some(key => key.startsWith('FCOS_RAPID_SALESFORCE_PRODUCTION_')
      || key.startsWith('FCOS_RAPID_SALESFORCE_QAT_') || key.startsWith('FCOS_RAPID_SALESFORCE_MIRROR_')),
  'OUTLOOK_DEVEE_PILOT_CREDENTIAL_SCOPE_CHANGED');
}

export function verifyOutlookDeveePilotDecision({ run, jobs, branch, gate, reviews, runId, dispatcherSha, phase, planHash }) {
  check(phases.includes(phase) && isDigest(planHash), 'OUTLOOK_DEVEE_PILOT_PLAN_INVALID');
  check(run?.id === runId && run.repository?.id === repositoryId && run.repository.full_name === targets().repository
    && run.head_sha === dispatcherSha && run.head_branch === 'main' && run.run_attempt === 1
    && run.event === 'workflow_dispatch' && run.status === 'in_progress'
    && run.display_title === `FCOS Outlook DEVEE pilot ${phase} ${planHash}`
    && nativeWorkflowPath(run) === workflow && owner(run.actor) && owner(run.triggering_actor)
    && branch.protected === true && isSha(branch.commit?.sha), 'OUTLOOK_DEVEE_PILOT_NATIVE_OWNER_CHANGED');
  check(jobs?.total_count === 2 && jobs.jobs?.length === 2
    && jobs.jobs.every(job => job.run_id === runId && job.run_attempt === 1)
    && jobs.jobs.filter(job => job.name === 'preflight' && job.status === 'completed' && job.conclusion === 'success').length === 1
    && jobs.jobs.filter(job => job.name === 'pilot' && job.status === 'in_progress').length === 1,
  'OUTLOOK_DEVEE_PILOT_NATIVE_JOB_CHANGED');
  check(gate.name === gateName && Number.isSafeInteger(gate.id) && gate.id > 0 && gate.id !== productionGateId
    && gate.can_admins_bypass === false && gate.deployment_branch_policy?.protected_branches === true
    && !gate.protection_rules?.some(rule => rule.type === 'required_reviewers') && Array.isArray(reviews) && reviews.length === 0,
  'OUTLOOK_DEVEE_PILOT_SANDBOX_GATE_CHANGED');
  return digest({ runId, dispatcherSha, phase, planHash, environmentId: gate.id, nativeOwnerDispatch: run.actor.id });
}

export async function assertOutlookDeveePilotCaseCleanup(github, scopeRows) {
  const casePlans = new Set();
  for (const { payload } of scopeRows) {
    if (payload.event !== 'outlook_devee_scope_create.intent') continue;
    const { operationId, planHash } = payload.data;
    check(isDigest(planHash) && /^[a-f0-9]{64}:scope-create$/.test(operationId), 'OUTLOOK_DEVEE_CASE_SCOPE_PROOF_INVALID');
    const requestKey = operationId.slice(0, 64);
    const created = scopeRows.filter(row => row.payload.event === 'outlook_devee_scope_create.result'
      && row.payload.data.operationId === operationId && row.payload.data.planHash === planHash);
    const removed = scopeRows.filter(row => row.payload.event === 'outlook_devee_scope_delete.result'
      && row.payload.data.operationId === requestKey + ':scope-delete' && row.payload.data.planHash === planHash);
    check(created.length === 1 && removed.length === 1 && /^[a-zA-Z0-9]{18}$/.test(created[0].payload.data.scopeId)
      && created[0].payload.data.scopeId === removed[0].payload.data.scopeId, 'OUTLOOK_DEVEE_CASE_DISARM_REQUIRED');
    casePlans.add(planHash);
  }
  await Promise.all([...casePlans].map(async planHash => {
    const journal = new DeploymentJournal({ github, releaseId: 'outlook-devee-transaction-' + planHash.slice(0, 24),
      manifestHash: planHash, actorIds: [ownerId] });
    check(pendingOperations(await journal.read()).length === 0, 'OUTLOOK_DEVEE_CASE_OUTCOME_UNRESOLVED');
  }));
}

export async function withOutlookDeveePilotOwner({ env, cwd, phase, planHash, candidateSha, execute }) {
  check(phases.includes(phase) && isDigest(planHash) && isSha(candidateSha)
    && typeof execute === 'function', 'OUTLOOK_DEVEE_PILOT_PLAN_INVALID');
  verifyOutlookDeveePilotCredentials(env);
  const dispatcherSha = env.GITHUB_SHA;
  const controllerSha = git(cwd, ['rev-parse', 'HEAD']);
  const runId = Number(env.GITHUB_RUN_ID), handoverId = Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted' && env.GITHUB_RUN_ATTEMPT === '1'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_REPOSITORY_ID === String(repositoryId)
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_WORKFLOW_REF === targets().repository + '/' + workflow + '@refs/heads/main'
    && isSha(dispatcherSha) && env.GITHUB_WORKFLOW_SHA === dispatcherSha && isSha(controllerSha)
    && Number.isSafeInteger(runId) && runId > 0 && env.GITHUB_RUN_ID === String(runId)
    && Number.isSafeInteger(handoverId) && handoverId > 0 && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(handoverId)
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true' && !git(cwd, ['status', '--porcelain', '--untracked-files=no']),
  'OUTLOOK_DEVEE_PILOT_PROTECTED_RUN_REQUIRED');
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha, actions: true });
  await verifyProformaDateDeveeGithub(github, { actions: true });
  const handover = await github.read(repo + '/deployments/' + handoverId);
  const active = assertPermanentHandover(handover, { controllerSha }, ownerId);
  const frozen = await assertFrozenWorkflow({ github, controllerSha, dispatcherSha, path: workflow });
  return withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    await lockOutlookDeveePilot(db);
    const route = repo + '/actions/runs/' + runId;
    const assertOwner = async () => {
      verifyOutlookDeveePilotCredentials(env);
      const [run, jobs, branch, gate, reviews, native] = await Promise.all([
        github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'), github.read(repo + '/branches/main'),
        github.read(repo + '/environments/' + gateName), github.read(route + '/approvals'), verifyNativeHandoverDatabase(db, active),
      ]);
      const reviewDigest = verifyOutlookDeveePilotDecision({ run, jobs, branch, gate, reviews, runId, dispatcherSha, phase, planHash });
      if (branch.commit.sha !== dispatcherSha) {
        await assertFrozenWorkflow({ github, controllerSha, dispatcherSha: branch.commit.sha, path: workflow });
      }
      return digest({ runId, phase, planHash, candidateSha, handoverId, controllerSha, dispatcherSha,
        databaseReceiptId: native.databaseReceiptId, workflowBlob: frozen.blobSha, reviewDigest });
    };
    const ownerDigest = await assertOwner();
    return execute({ github, runId, controllerSha, handoverId, ownerDigest, assertOwner });
  });
}

// Local HTTPS task-pane work cannot run inside the Actions runner. Keep the
// same coordinator lock and validate the actual protected arm evidence before
// allowing the private process to submit the one bound DEVEE transaction.
export function createOutlookDeveeBrowserOwner({ env, cwd, github, fixturePlan, scopeJournal, caseReceiptId, liveSha }) {
  verifyOutlookDeveePilotCredentials(env);
  const handoverId = Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  const controllerSha = git(cwd, ['rev-parse', 'HEAD']);
  check(isSha(controllerSha) && isSha(liveSha) && github.candidateSha === liveSha
    && !git(cwd, ['status', '--porcelain', '--untracked-files=no'])
    && Number.isSafeInteger(handoverId) && handoverId > 0 && String(handoverId) === env.FCOS_RAPID_RELEASE_HANDOVER_ID
    && Number.isSafeInteger(caseReceiptId) && caseReceiptId > 0,
  'OUTLOOK_DEVEE_BROWSER_OWNER_INVALID');
  return async (casePlan, execute) => {
    check(casePlan.fixturePlanHash === fixturePlan.hash && casePlan.bridgeDigest === fixturePlan.installedBridge
      && typeof execute === 'function', 'OUTLOOK_DEVEE_BROWSER_CASE_CHANGED');
    await verifyProformaDateDeveeGithub(github);
    return withPinnedReadOnlyDatabase({ env, lockStage: true }, async database => {
      await lockOutlookDeveePilot(database);
      const assertOwner = async () => {
        const [pointer, enabled, handover, branch, receipt, rows] = await Promise.all([
          github.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
          github.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
          github.read(repo + '/deployments/' + handoverId),
          github.read(repo + '/branches/main'),
          github.read(repo + '/deployments/' + caseReceiptId),
          scopeJournal.read(),
        ]);
        check(pointer.value === String(handoverId) && enabled.value === 'true'
          && branch.protected === true && isSha(branch.commit?.sha) && owner(receipt.creator)
          && receipt.id === caseReceiptId && receipt.sha === liveSha && receipt.ref === liveSha
          && receipt.environment === 'fcos-outlook-devee-rollback-case-v1'
          && digest(receipt.payload?.casePlan) === digest(casePlan),
        'OUTLOOK_DEVEE_BROWSER_OWNER_CHANGED');
        const prepared = rows.find(row => row.payload.event === 'release.prepared'
          && row.payload.data.planHash === fixturePlan.hash);
        const installed = rows.find(row => row.payload.event === 'release.waiting'
          && row.payload.data.state === 'devee_pilot_installed' && row.payload.data.planHash === fixturePlan.hash);
        const granted = rows.find(row => row.payload.event === 'outlook_devee_pilot_access.result'
          && row.payload.data.phase === 'grant-test-data' && row.payload.data.outcome === 'verified'
          && row.payload.data.fixtureReceiptId === receipt.payload.fixtureReceiptId);
        const armed = rows.find(row => row.payload.event === 'outlook_devee_scope_create.result'
          && row.payload.data.operationId === casePlan.requestKey + ':scope-create' && row.payload.data.planHash === casePlan.hash);
        check(prepared?.payload.data.fixtureReceiptId === receipt.payload.fixtureReceiptId && installed && granted && armed
          && !rows.some(row => row.payload.event === 'release.complete'
            || (row.payload.event === 'outlook_devee_pilot_access.intent' && row.payload.data.phase === 'cleanup')
            || row.payload.data.operationId === casePlan.requestKey + ':scope-delete'),
        'OUTLOOK_DEVEE_BROWSER_SCOPE_NOT_ARMED');
        const active = assertPermanentHandover(handover, { controllerSha }, ownerId);
        const [databaseProof, frozen] = await Promise.all([
          verifyNativeHandoverDatabase(database, active),
          assertFrozenWorkflow({ github, controllerSha, dispatcherSha: branch.commit.sha, path: workflow }),
        ]);
        return digest({ controllerSha, handoverId, caseReceiptId, casePlanHash: casePlan.hash,
          scopeRecord: armed.payload.recordHash, grantRecord: granted.payload.recordHash,
          databaseReceiptId: databaseProof.databaseReceiptId, workflowBlob: frozen.blobSha });
      };
      await assertOwner();
      return execute(assertOwner);
    });
  };
}
