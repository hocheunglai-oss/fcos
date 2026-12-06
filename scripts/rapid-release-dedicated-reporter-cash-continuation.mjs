import { digest, git, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { SCHEMA_FINGERPRINT_SQL, verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';
import { lockStagingTransition } from './lib/rapid-release/staging-ownership.mjs';
import { cashContinuation as pin, runDedicatedCashContinuation } from './lib/rapid-release/trade-fx-dedicated-cash-continuation.mjs';

const workflow = '.github/workflows/fcos-rapid-dedicated-reporter-cash-continuation.yml';
const title = 'FCOS dedicated reporter cash continuation 47611847764';
const repoPath = '/repos/' + targets().repository;
const environment = 'fcos-production-release';
const owner = user => user?.id === pin.ownerId && user.login === targets().account;
const approved = (reviews, gate) => reviews.some(review => review.state === 'approved' && owner(review.user)
  && review.environments?.some(item => item.id === gate.id && item.name === gate.name));

async function verifyAdmission(env, github) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && env.GITHUB_RUN_ATTEMPT === '1' && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '')
    && /^[a-f0-9]{40}$/u.test(env.GITHUB_SHA || '') && git(process.cwd(), ['rev-parse', 'HEAD']) === env.GITHUB_SHA,
  'CASH_CONTINUATION_HOSTED_RUNNER_REQUIRED');
  const current = repoPath + '/actions/runs/' + env.GITHUB_RUN_ID;
  const previous = repoPath + '/actions/runs/' + pin.runId;
  const [identity, run, branch, gate, reviews, jobs, original, originalReviews, pointer, enabled] = await Promise.all([
    github.identity(), github.read(current), github.read(repoPath + '/branches/main'),
    github.read(repoPath + '/environments/' + environment), github.read(current + '/approvals'),
    github.read(current + '/jobs?per_page=100'), github.read(previous), github.read(previous + '/approvals'),
    github.read(repoPath + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
    github.read(repoPath + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
  ]);
  check(owner(identity.user) && identity.repo.id === pin.repositoryId && identity.repo.default_branch === 'main'
    && identity.repo.permissions?.admin === true && branch.protected === true && branch.commit.sha === env.GITHUB_SHA
    && run.id === Number(env.GITHUB_RUN_ID) && run.repository?.id === pin.repositoryId && run.status === 'in_progress'
    && run.event === 'workflow_dispatch' && owner(run.actor) && owner(run.triggering_actor)
    && run.run_attempt === 1 && run.head_branch === 'main' && run.head_sha === env.GITHUB_SHA
    && nativeWorkflowPath(run) === workflow && run.display_title === title
    && enabled.value === 'true' && pointer.value === String(pin.handoverId), 'CASH_CONTINUATION_EXECUTION_MISMATCH');
  const reviewers = gate.protection_rules?.find(rule => rule.type === 'required_reviewers');
  check(gate.id === pin.environmentId && gate.name === environment && gate.can_admins_bypass === false
    && reviewers?.reviewers.some(item => owner(item.reviewer)) && approved(reviews, gate), 'CASH_CONTINUATION_NATIVE_APPROVAL_REQUIRED');
  check(jobs.total_count === 1 && jobs.jobs?.length === 1 && jobs.jobs[0].name === 'continue-cash'
    && jobs.jobs[0].run_id === run.id && jobs.jobs[0].status === 'in_progress', 'CASH_CONTINUATION_JOB_MISMATCH');
  check(original.id === pin.runId && original.repository?.id === pin.repositoryId && original.head_sha === pin.controller
    && original.head_branch === 'main' && original.event === 'workflow_dispatch'
    && nativeWorkflowPath(original) === '.github/workflows/fcos-rapid-release.yml'
    && owner(original.actor) && owner(original.triggering_actor) && original.run_attempt === 1
    && original.display_title === `FCOS rapid resume ${pin.manifestHash} ${pin.sha}`
    && original.status === 'completed' && original.conclusion === 'success' && approved(originalReviews, gate), 'CASH_CONTINUATION_ORIGINAL_EXECUTION_MISMATCH');
  return run;
}

// A terminal run that reached publication without a successful acknowledgement
// must be reconciled before another run can append. Existing exact receipts are
// read back before entering this publication guard.
async function assertNoUncertainPublication(github, current) {
  const route = repoPath + '/actions/workflows/' + workflow.split('/').at(-1);
  const list = await github.read(route + '/runs?event=workflow_dispatch&per_page=100');
  check(Number.isSafeInteger(list.total_count) && list.total_count === list.workflow_runs?.length,
    'CASH_CONTINUATION_RUN_HISTORY_INCOMPLETE');
  const unresolved = list.workflow_runs.filter(run => run.id !== current.id && run.run_started_at
    && Date.parse(run.run_started_at) <= Date.parse(current.run_started_at)
    && run.conclusion !== 'success');
  for (const run of unresolved) {
    const jobs = await github.read(repoPath + '/actions/runs/' + run.id + '/jobs?filter=all&per_page=100');
    check(jobs.total_count === jobs.jobs?.length
      && jobs.jobs.every(job => job.status !== 'in_progress' && (job.conclusion === 'skipped'
        || (Array.isArray(job.steps) && job.steps.every(step => step.name !== 'Verify cash witness and append linked receipt'
          || !step.started_at || step.conclusion === 'skipped' || step.conclusion === 'success')))),
    'CASH_CONTINUATION_PRIOR_PUBLICATION_REQUIRES_READBACK');
  }
}

async function main(env) {
  const github = githubClient({token: env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN, candidateSha: pin.sha, actions: false});
  const run = await verifyAdmission(env, github);
  const writer = githubClient({token: env.GITHUB_TOKEN, candidateSha: pin.sha, actions: true});
  const identity = await writer.identity();
  check(identity.user.id === pin.botId && identity.repo.id === pin.repositoryId, 'CASH_CONTINUATION_JOURNAL_WRITER_REQUIRED');
  const provider = vercelProvider({env});
  const withPublicationLock = async (manifest, work) => withPinnedReadOnlyDatabase({env}, async db => {
    await lockStagingTransition(db);
    await verifyAdmission(env, github);
    const handover = assertPermanentHandover(await github.read(repoPath + '/deployments/' + pin.handoverId), manifest, pin.ownerId);
    await verifyNativeHandoverDatabase(db, handover);
    const schema = (await db.query(SCHEMA_FINGERPRINT_SQL)).rows[0]?.digest;
    check(schema === manifest.previous.schemaDigest && digest(await provider.nativeConfiguration()) === manifest.previous.configurationDigest,
      'CASH_CONTINUATION_BASELINE_CHANGED');
    await assertNoUncertainPublication(github, run);
    return work();
  });
  const result = await runDedicatedCashContinuation({github, writer, provider, closeoutRunId: run.id, env,
    verifyAdmission: () => verifyAdmission(env, github), withPublicationLock});
  console.log(JSON.stringify(result));
}

main(process.env).catch(error => {
  console.error(/^[A-Z0-9_]+$/u.test(error?.message || '') ? error.message : 'CASH_CONTINUATION_FAILED');
  process.exitCode = 1;
});
