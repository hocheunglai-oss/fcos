import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import {
  requireOriginalReporterMirrorRecovery, isReporterPermissionOperation, requireReporterPermissionApproval,
  requireReporterPermissionBaseline,
} from '../scripts/release-trade-fx-reporter-permission.mjs';
import { pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';

function nativeApproval() {
  const owner = { id: 265701760, login: 'hocheunglai-oss' };
  const dispatch = 'f'.repeat(40);
  const runId = 200;
  const repository = { id: 1278654816 };
  const environment = { id: 23178773471, name: 'fcos-production-release' };
  const createdAt = '2026-12-06T00:00:00.000Z';
  const job = { run_id: runId, run_attempt: 1, head_sha: dispatch };
  return {
    run: { id: runId, run_attempt: 1, head_sha: dispatch, repository, head_repository: repository,
      head_branch: 'main', path: '.github/workflows/fcos-trade-fx-reporter-permission.yml',
      status: 'in_progress', event: 'workflow_dispatch', actor: { ...owner }, triggering_actor: { ...owner }, created_at: createdAt },
    jobs: { total_count: 2, jobs: [
      { ...job, name: 'qualify', status: 'completed', conclusion: 'success' },
      { ...job, name: 'go-live-salesforce-only', status: 'in_progress' },
    ] },
    gate: { ...environment, can_admins_bypass: false,
      protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { ...owner } }] }] },
    reviews: [{ state: 'approved', user: { ...owner }, environments: [environment] }],
    owner, dispatcher: dispatch, runId, now: Date.parse('2026-12-06T01:00:00Z'),
  };
}

test('admits only the original native owner decision for the exact protected release jobs', () => {
  const input = nativeApproval();
  assert.equal(requireReporterPermissionApproval(input), input.run.created_at);
  const cases = [
    [data => data.run.run_attempt++, 'NATIVE_RUN_MISMATCH'],
    [data => data.run.triggering_actor.id++, 'NATIVE_RUN_MISMATCH'],
    [data => { data.run.head_branch = 'codex/alternate'; }, 'NATIVE_RUN_MISMATCH'],
    [data => { data.run.head_repository = { id: 1 }; }, 'NATIVE_RUN_MISMATCH'],
    [data => { data.jobs.jobs[0].conclusion = 'failure'; }, 'NATIVE_JOB_MISMATCH'],
    [data => { data.jobs.jobs[1].head_sha = '1'.repeat(40); }, 'NATIVE_JOB_MISMATCH'],
    [data => { data.gate.can_admins_bypass = true; }, 'NATIVE_GATE_MISMATCH'],
    [data => data.reviews[0].user.id++, 'NATIVE_APPROVAL_REQUIRED'],
    [data => data.reviews[0].environments[0].id++, 'NATIVE_APPROVAL_REQUIRED'],
    [data => { data.now = Date.parse('2026-12-07T00:00:00Z'); }, 'APPROVAL_EXPIRED'],
  ];
  for (const [alter, reason] of cases) {
    const changed = nativeApproval();
    alter(changed);
    assert.throws(() => requireReporterPermissionApproval(changed), new RegExp(`REPORTER_${reason}`));
  }
});

function liveBaseline() {
  const stamp = {
    deploymentId: 'dpl_CkxdTEzypv6R7L7HumJW6YvLrrAE',
    buildId: '3db49929de1c347dc3e8c649eef0c8e35ddb718e8922d140471d81a6064d4197',
    manifestHash: '98d7c61e0c5c235547fe3fa4a28b7495119e15e11cae2175405ad900ae08fbd6',
    activatedAt: '2026-12-05T06:12:53.392Z',
  };
  const record = (id, event, data, sequence) => ({ id, creator: { id: 41898282 },
    sha: '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead', payload: { event, data, sequence } });
  return [record(8305031034, 'production.activated', stamp, 10),
    record(8312522947, 'release.complete', { deploymentId: stamp.deploymentId }, 14),
    record(8312554052, 'label.published', { ...stamp }, 16)];
}

test('requires the exact completed live release and published label with no unfinished operation', () => {
  const chain = liveBaseline();
  requireReporterPermissionBaseline(chain, pendingOperations);
  assert.throws(() => requireReporterPermissionBaseline(chain.slice(0, 2), pendingOperations), /REPORTER_LIVE_JOURNAL_CHANGED/u);

  const wrongLabel = liveBaseline();
  wrongLabel[2].payload.data.activatedAt = '2026-12-05T06:12:55.392Z';
  assert.throws(() => requireReporterPermissionBaseline(wrongLabel, pendingOperations), /REPORTER_LIVE_LABEL_CHANGED/u);

  const pending = liveBaseline();
  pending.splice(2, 0, { ...pending[1], id: 100, payload: {
    event: 'rollback.intent', sequence: 15, data: { operationId: 'rollback' },
  } });
  assert.throws(() => requireReporterPermissionBaseline(pending, pendingOperations), /REPORTER_LIVE_OPERATION_UNRESOLVED/u);
});

test('limits all provider mutations to the reviewed QAT and Production jobs', () => {
  const stages = ['devee', 'qat', 'production'];
  const plan = { salesforceFingerprint: 'a'.repeat(64) };
  const orgIds = Object.fromEntries(stages.map(stage => [stage, fcosSalesforceEnvironment(stage).orgId]));
  const permits = (stage, operation, orgId = orgIds[stage], fingerprint = plan.salesforceFingerprint) =>
    isReporterPermissionOperation({ stage, operation, orgId, fingerprint }, plan, orgIds);
  for (const stage of stages) {
    assert.equal(permits(stage, 'validation'), stage !== 'devee');
    assert.equal(permits(stage, 'deployment'), stage !== 'devee');
    assert.equal(permits(stage, 'bootstrap'), false);
    assert.equal(permits(stage, 'permission:Fcos_Trading_FX_Cash_Report_Reader'), false);
    assert.equal(permits(stage, 'app-assignment'), false);
  }
  assert.equal(permits('devee', 'shared-publication'), false);
  assert.equal(permits('qat', 'shared-publication'), false);
  assert.equal(permits('production', 'deployment', orgIds.devee), false);
  assert.equal(permits('production', 'deployment', undefined, 'b'.repeat(64)), false);
  assert.equal(permits('supabase', 'deployment'), false);
});

test('adopts only the exact terminal run and its original pending mirror operation', () => {
  const run = { ...nativeApproval().run, id: 47597245084, status: 'completed', conclusion: 'failure',
    head_sha: '0eeca84f184a48f1e7e3ce780d0b7a629337a4e7' };
  const record = (id, event, data) => ({ id, payload: { event, data,
    manifestHash: 'fd3c5e83f864b2729c0c93c0ea39a10ad43dd209bd0e22f51115586d07771dbd' } });
  const job = (operation, id, validationId = null) => ({
    stage: 'devee', operation, outcome: 'resolved', job: { id, validationId },
  });
  const chain = [
    record(8319354890, 'approval.accepted', { runId: run.id, runAttempt: 1, nativeReviewVerified: true }),
    record(8319355057, 'prerequisites.intent', { runId: run.id, operationId: 'reporter-permission' }),
    record(8319388834, 'salesforce.checkpoint', job('validation', '0AfHF000007N7Xp0AK')),
    record(8319398916, 'salesforce.checkpoint', job('deployment', '0AfHF000007N7ZR0A0', '0AfHF000007N7Xp0AK')),
    record(8319407077, 'salesforce.checkpoint', { stage: 'shared_mirror', operation: 'publication', outcome: 'pending' }),
    record(8319418328, 'salesforce.checkpoint', { stage: 'production', operation: 'restoration-checkpoint', outcome: 'evidence' }),
  ];
  requireOriginalReporterMirrorRecovery(chain, run, pendingOperations);
  assert.throws(() => requireOriginalReporterMirrorRecovery(chain, { ...run, conclusion: 'success' }, pendingOperations),
    /REPORTER_RECOVERY_ORIGINAL_RUN_CHANGED/u);
  assert.throws(() => requireOriginalReporterMirrorRecovery(chain.slice(0, -1), run, pendingOperations),
    /REPORTER_RECOVERY_ORIGINAL_JOURNAL_CHANGED/u);
  const extraIntent = record(1, 'salesforce.checkpoint', { stage: 'qat', operation: 'validation', outcome: 'pending' });
  const overlapping = [...chain.slice(0, -1), extraIntent, chain.at(-1)];
  assert.throws(() => requireOriginalReporterMirrorRecovery(overlapping, run, pendingOperations),
    /REPORTER_RECOVERY_PENDING_SCOPE_CHANGED/u);
});
