import assert from 'node:assert/strict';
import test from 'node:test';
import { exactRoutineRun, routineProductionGate, routineSandboxReceipt } from '../scripts/prepare-salesforce-release.mjs';
import { salesforceMetadataDecision, salesforceMetadataWorkflow } from '../scripts/lib/rapid-release/salesforce-metadata-release-owner.mjs';

const actor = { id: 265701760, login: 'hocheunglai-oss' };
const manifestHash = 'a'.repeat(64);
const decision = salesforceMetadataDecision({ manifestHash, phase: 'production', sandboxReceiptId: 21 });
const run = { id: 22, display_title: decision.title, repository: { id: 1278654816 }, actor, triggering_actor: actor,
  run_attempt: 1, event: 'workflow_dispatch', head_branch: 'main', path: salesforceMetadataWorkflow, status: 'waiting' };

test('routine preparation follows only its original owner-dispatched native run', () => {
  const unrelated = { ...run, id: 19, display_title: 'another manifest' };
  assert.equal(exactRoutineRun([unrelated, run], decision), run);
  assert.equal(exactRoutineRun([unrelated], decision), undefined);
  assert.throws(() => exactRoutineRun([run, { ...run, id: 23 }], decision), /RUN_AMBIGUOUS/);
  assert.throws(() => exactRoutineRun([{ ...run, run_attempt: 2 }], decision), /RUN_IDENTITY_MISMATCH/);
  assert.throws(() => exactRoutineRun([{ ...run, triggering_actor: { ...actor, id: 8 } }], decision), /RUN_IDENTITY_MISMATCH/);
});

test('routine preparation reuses the same sandbox receipt after the Production journal advances', () => {
  const packageSha256 = 'a'.repeat(64);
  const scope = { candidateSha: 'b'.repeat(40), reviewedFingerprint: 'f'.repeat(64), convertedPackageSha256: packageSha256,
    priorMirror: { pullRequest: 9, commit: 'c'.repeat(40) } };
  const proof = { packageSha256, deploymentJob: '0AfHF000007OjUc0AK' };
  const receipt = { id: 21, payload: { event: 'release.waiting', data: {
    state: 'salesforce_metadata_awaiting_production', candidateSha: scope.candidateSha, fingerprint: scope.reviewedFingerprint,
    mirror: { pullRequest: 9, commit: 'd'.repeat(40) }, devee: proof, qat: proof,
  } } };
  const productionCheckpoint = { payload: { event: 'salesforce.checkpoint', data: { stage: 'production', outcome: 'pending' } } };
  assert.equal(routineSandboxReceipt({ chain: [receipt, productionCheckpoint], scope }), receipt);
  assert.equal(routineSandboxReceipt({ chain: [], scope }), null);
  assert.throws(() => routineSandboxReceipt({ chain: [receipt], scope: { ...scope, convertedPackageSha256: 'e'.repeat(64) } }),
    /SANDBOX_RECEIPT_CHANGED/);
  assert.throws(() => routineSandboxReceipt({ chain: [receipt], scope: { ...scope, priorMirror: receipt.payload.data.mirror } }),
    /SANDBOX_RECEIPT_CHANGED/);
});

test('a final decision is shown only at the native gate after protected sandbox evidence succeeds', () => {
  const completed = name => ({ name, run_id: run.id, run_attempt: 1, status: 'completed', conclusion: 'success' });
  const evidence = { ...completed('sandbox-evidence'),
    steps: [{ name: 'Verify live sandbox and mirror evidence', conclusion: 'success' }] };
  const jobs = [completed('preflight'), evidence, { ...completed('production'), status: 'waiting', conclusion: null }];
  const deployments = [{ environment: { id: 23178773471, name: decision.environment }, current_user_can_approve: true }];
  const input = { run, jobs, deployments, reviews: [], decision };
  assert.deepEqual(routineProductionGate(input), { status: 'ready_for_exact_approval', runId: run.id, attempt: 1,
    reviewComment: decision.comment });
  assert.equal(routineProductionGate({ ...input, run: { ...run, status: 'in_progress' } }), null);
  assert.throws(() => routineProductionGate({ ...input, jobs: [jobs[0], { ...evidence, conclusion: 'failure' }, jobs[2]] }),
    /PRODUCTION_GATE_CHANGED/);
  assert.throws(() => routineProductionGate({ ...input, reviews: [{ state: 'approved' }] }), /PRODUCTION_GATE_CHANGED/);
});
