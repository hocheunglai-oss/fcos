import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { lifecycleDeveeDecision, verifyLifecycleDeveeRecovery } from '../scripts/lib/rapid-release/proforma-lifecycle-recovery.mjs';

function fixture() {
  const review = { revision: '1'.repeat(40), candidate: '2'.repeat(40) };
  const fingerprint = digest(review), actor = { id: 265701760, login: 'hocheunglai-oss' };
  const resumeRun = 41, currentRun = 42;
  const decision = lifecycleDeveeDecision(fingerprint);
  const run = { id: resumeRun, run_attempt: 1, status: 'completed', conclusion: 'failure', event: 'workflow_dispatch',
    head_sha: review.revision, head_branch: 'main', repository: { id: 1278654816 }, actor, triggering_actor: actor,
    path: '.github/workflows/fcos-proforma-lifecycle-devee.yml', display_title: decision.title };
  const jobs = { total_count: 2, jobs: [
    { name: 'preflight', status: 'completed', conclusion: 'success', run_id: resumeRun, run_attempt: 1 },
    { name: 'devee', status: 'completed', conclusion: 'failure', run_id: resumeRun, run_attempt: 1 },
  ] };
  const approvals = [{ state: 'approved', user: actor, comment: decision.approval,
    environments: [{ id: 23178773471, name: 'fcos-production-release' }] }];
  const prepared = { event: 'release.prepared', recordHash: 'a'.repeat(64), data: { runId: resumeRun, revision: review.revision, fingerprint, review } };
  const checkpoint = { event: 'salesforce.checkpoint', data: { stage: 'devee', operation: 'validation', outcome: 'pending',
    job: { id: '0AfHF000007OBhU0AW' } } };
  const github = { read: path => path.endsWith('/approvals') ? approvals : path.includes('/attempts/') ? jobs : run };
  return { input: { github, chain: [{ payload: prepared }, { payload: checkpoint }], review, fingerprint, resumeRun, currentRun },
    run, approvals, checkpoint };
}

test('a new protected decision identifies the original run and can reuse its recorded job', async () => {
  const { input } = fixture();
  assert.deepEqual(await verifyLifecycleDeveeRecovery(input), { runId: input.resumeRun, preparedHash: 'a'.repeat(64) });
  assert.equal(lifecycleDeveeDecision(input.fingerprint, input.resumeRun).approval,
    'Approve FCOS buyer proforma lifecycle DEVEE scope ' + input.fingerprint + ' resume 41');
});

test('recovery refuses uncertain provider acknowledgements, active runs and missing original approvals', async () => {
  const uncertain = fixture();
  uncertain.checkpoint.data.job.id = null;
  await assert.rejects(verifyLifecycleDeveeRecovery(uncertain.input), /ORIGINAL_JOB_REQUIRED/);
  const active = fixture();
  active.run.status = 'in_progress';
  await assert.rejects(verifyLifecycleDeveeRecovery(active.input), /TERMINAL_RUN_REQUIRED/);
  const unapproved = fixture();
  unapproved.approvals[0].comment = 'different plan';
  await assert.rejects(verifyLifecycleDeveeRecovery(unapproved.input), /ORIGINAL_APPROVAL_REQUIRED/);
  const wrongRun = fixture();
  wrongRun.input.resumeRun -= 1;
  await assert.rejects(verifyLifecycleDeveeRecovery(wrongRun.input), /RESUME_SCOPE_CHANGED/);
});
