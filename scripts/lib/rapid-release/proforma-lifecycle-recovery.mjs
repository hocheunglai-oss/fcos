import { canonical, isDigest, requireCondition as check, targets } from './contract.mjs';
import { pendingOperations } from './journal.mjs';
import { nativeWorkflowPath } from './providers.mjs';

const route = '/repos/' + targets().repository + '/actions/runs/';
const workflow = '.github/workflows/fcos-proforma-lifecycle-devee.yml';
const owner = actor => actor?.id === 265701760 && actor.login === targets().account;
const id = value => Number.isSafeInteger(value) && value > 0;

export function lifecycleDeveeDecision(fingerprint, resumeRun = 0) {
  const context = resumeRun ? ' resume ' + resumeRun : '';
  return {
    title: 'FCOS buyer proforma lifecycle DEVEE ' + fingerprint + context,
    approval: 'Approve FCOS buyer proforma lifecycle DEVEE scope ' + fingerprint + context,
  };
}

export async function verifyLifecycleDeveeRecovery({ github, chain, review, fingerprint, resumeRun, currentRun }) {
  const prepared = chain[0]?.payload;
  check(id(resumeRun) && id(currentRun) && resumeRun < currentRun
    && prepared?.event === 'release.prepared' && isDigest(prepared.recordHash)
    && chain.filter(row => row.payload.event === 'release.prepared').length === 1
    && !chain.some(row => row.payload.event === 'release.waiting')
    && prepared.data?.runId === resumeRun && prepared.data.revision === review.revision
    && prepared.data.fingerprint === fingerprint && canonical(prepared.data.review) === canonical(review),
  'PROFORMA_LIFECYCLE_DEVEE_RESUME_SCOPE_CHANGED');
  check(pendingOperations(chain).every(({ data }) => /^0Af[A-Za-z0-9]{15}$/u.test(data.job?.id || '')),
    'PROFORMA_LIFECYCLE_DEVEE_ORIGINAL_JOB_REQUIRED');

  const [run, jobs, reviews] = await Promise.all([github.read(route + resumeRun),
    github.read(route + resumeRun + '/attempts/1/jobs?per_page=100'), github.read(route + resumeRun + '/approvals')]);
  const original = lifecycleDeveeDecision(fingerprint);
  check(run?.id === resumeRun && run.repository?.id === 1278654816 && run.event === 'workflow_dispatch'
    && run.head_branch === 'main' && run.head_sha === review.revision && run.run_attempt === 1
    && run.status === 'completed' && ['failure', 'cancelled', 'timed_out'].includes(run.conclusion)
    && nativeWorkflowPath(run) === workflow && run.display_title === original.title
    && owner(run.actor) && owner(run.triggering_actor)
    && jobs.total_count === 2 && jobs.jobs?.length === 2
    && jobs.jobs.every(job => job.run_id === resumeRun && job.run_attempt === 1 && job.status === 'completed')
    && jobs.jobs.some(job => job.name === 'preflight' && job.conclusion === 'success')
    && jobs.jobs.some(job => job.name === 'devee' && ['failure', 'cancelled', 'timed_out'].includes(job.conclusion)),
  'PROFORMA_LIFECYCLE_DEVEE_RESUME_TERMINAL_RUN_REQUIRED');
  const approvals = reviews.filter(item => item.environments?.some(gate => gate.id === 23178773471 && gate.name === 'fcos-production-release'));
  check(approvals.length === 1 && approvals[0].state === 'approved' && owner(approvals[0].user)
    && approvals[0].comment === original.approval, 'PROFORMA_LIFECYCLE_DEVEE_RESUME_ORIGINAL_APPROVAL_REQUIRED');
  return { runId: resumeRun, preparedHash: prepared.recordHash };
}
