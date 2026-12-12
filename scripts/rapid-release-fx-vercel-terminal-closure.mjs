import { execFileSync } from 'node:child_process';
import { assertNativeHandoverState } from './lib/rapid-release/compatibility.mjs';
import { digest, git, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';
import { original, owner, terminalResult, verifyOriginal, verifyVercelAbsence } from './lib/rapid-release/fx-vercel-terminal-closure.mjs';

const workflow = '.github/workflows/fcos-rapid-fx-vercel-terminal-closure.yml';
const title = 'Close FCOS EUR/HKD original Vercel submission 46455373077';
const repoPath = '/repos/' + targets().repository;
const approvalEnvironment = 'fcos-production-release';

async function verifyExecution(env) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '')
    && env.GITHUB_RUN_ATTEMPT === '1', 'FX_STAGE_CLOSURE_TRUSTED_RUNNER_REQUIRED');
  const github = githubClient({ token:env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN, candidateSha:original.candidate, actions:false });
  const { user, repo } = await github.identity();
  check(owner(user) && repo.id === original.repositoryId && repo.permissions?.admin === true && repo.default_branch === 'main',
    'FX_STAGE_CLOSURE_OWNER_REQUIRED');
  const runPath = repoPath + '/actions/runs/' + env.GITHUB_RUN_ID;
  const [run, main, pointer, enabled, protection, approvals] = await Promise.all([
    github.read(runPath), github.read(repoPath+'/branches/main'),
    github.read(repoPath+'/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
    github.read(repoPath+'/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
    github.read(repoPath+'/environments/'+approvalEnvironment), github.read(runPath+'/approvals'),
  ]);
  check(run.status === 'in_progress' && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.head_branch === 'main' && run.head_sha === env.GITHUB_SHA && git(process.cwd(), ['rev-parse','HEAD']) === env.GITHUB_SHA
    && main.protected === true && main.commit.sha === env.GITHUB_SHA && run.repository?.id === original.repositoryId
    && owner(run.actor) && owner(run.triggering_actor) && nativeWorkflowPath(run) === workflow && run.display_title === title
    && pointer.value === String(original.handoverId) && enabled.value === 'true',
  'FX_STAGE_CLOSURE_EXECUTION_IDENTITY_MISMATCH');
  const rule = protection.protection_rules?.find(item=>item.type==='required_reviewers');
  check(protection.id === 23178773471 && protection.name === approvalEnvironment && protection.can_admins_bypass === false
    && rule?.reviewers?.some(item=>owner(item.reviewer))
    && approvals.some(item=>item.state==='approved' && owner(item.user)
      && item.environments?.some(environment=>environment.id===protection.id && environment.name===protection.name)),
  'FX_STAGE_CLOSURE_NATIVE_APPROVAL_REQUIRED');
  const statuses = await Promise.all(['queued','in_progress','waiting','requested','pending'].map(status =>
    github.read(repoPath+'/actions/runs?status='+status+'&per_page=100')));
  check(statuses.every(page=>page.total_count===page.workflow_runs.length && page.total_count<100
    && page.workflow_runs.every(prior=>prior.id===run.id)), 'FX_STAGE_CLOSURE_COMPETING_RUN');
  return { github, run };
}

async function main(env) {
  const { github } = await verifyExecution(env);
  const journal = new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.manifestHash,
    actorIds: [original.actorId, original.botId] });
  const path = repoPath + '/actions/runs/' + original.runId;
  const [run, jobs, chain, handoverRecord] = await Promise.all([
    github.read(path),
    github.read(path + '/attempts/1/jobs?per_page=100'),
    journal.read(),
    github.read(repoPath + '/deployments/' + original.handoverId),
  ]);
  const { manifest, receipt } = verifyOriginal({ run, jobs, chain });
  if (receipt) return { receiptId: receipt.id, providerWrites: 0 };
  check(handoverRecord.id === original.handoverId, 'FX_STAGE_CLOSURE_HANDOVER_CHANGED');
  const handover = assertPermanentHandover(handoverRecord, manifest, original.actorId);
  await assertFrozenWorkflow({ github, controllerSha: original.controller, dispatcherSha: env.GITHUB_SHA });
  await assertNativeHandoverState({ handover, env, github });

  const provider = vercelProvider({ manifest, env });
  await provider.project();
  const live = await provider.currentProduction();
  check(live.state === 'READY' && live.id === manifest.previous.deploymentId && live.sha === manifest.previous.sha,
    'FX_STAGE_CLOSURE_PRODUCTION_PREIMAGE_CHANGED');

  const pins = targets();
  const query = new URLSearchParams({ projectId: pins.projectId, teamId: pins.teamId, includeIncomplete: 'true',
    limit: '100', 'meta-fcosRapidOperationId': original.operationId });
  const list = JSON.parse(execFileSync('vercel', ['api', '/v6/deployments?' + query, '--method', 'GET', '--raw',
    '--scope', pins.team, '--no-color'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000, maxBuffer: 4 * 1024 * 1024,
    env: { PATH: env.PATH, HOME: env.HOME, CI: '1', VERCEL_TOKEN: env.VERCEL_TOKEN, VERCEL_ORG_ID: pins.teamId,
      VERCEL_PROJECT_ID: pins.projectId },
  }));
  verifyVercelAbsence(list);

  const result = terminalResult();
  try {
    await journal.append('stage.result', result, { expectedPreviousHash: original.oldHead });
  } catch {
    // Read back the same append after an uncertain acknowledgement.
  }
  const observed = verifyOriginal({ run, jobs, chain: await journal.read() }).receipt;
  check(observed && digest(observed.payload.data) === digest(result), 'FX_STAGE_CLOSURE_APPEND_OUTCOME_UNCERTAIN');
  return { receiptId: observed.id, providerWrites: 0 };
}

main(process.env).then(result => console.log(JSON.stringify(result))).catch(error => {
  const code = error?.code || error?.message;
  console.error(/^(?:FX_STAGE_CLOSURE|GITHUB|JOURNAL|VERCEL)_[A-Z_]+$/u.test(code) ? code : 'FX_STAGE_CLOSURE_READBACK_FAILED');
  process.exitCode = 1;
});
