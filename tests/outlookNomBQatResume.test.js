import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admitNomBQatContinuationCheckpoint, inspectNomBQatContinuationCheckpoints } from '../scripts/lib/rapid-release/outlook-nom-b-qat-continuation-hosted.mjs';
import { nomBQatContinuation as pin } from '../scripts/lib/rapid-release/outlook-nom-b-qat-continuation-evidence.mjs';

const scope = { controllerSha: 'a'.repeat(40), candidateSha: 'b'.repeat(40), reviewedFingerprint: 'c'.repeat(64),
  decision: { environment: 'fcos-salesforce-sandbox-release', title: 'exact sandbox decision' } };
const bound = { controllerSha: scope.controllerSha, candidateSha: scope.candidateSha, fingerprint: scope.reviewedFingerprint,
  environment: scope.decision.environment, ownerDigest: 'd'.repeat(64), dispatcherSha: 'e'.repeat(40) };
const prepared = { payload: { event: 'release.prepared', recordHash: 'f'.repeat(64),
  data: { ...bound, runId: 101, originalClosure: pin.originalClosure, qatDiagnostic: pin.qatDiagnostic, mirrorBranch: 'codex/mirror' } } };
const checkpoint = (stage, operation, outcome, job) => ({ payload: { event: 'salesforce.checkpoint', recordHash: '0'.repeat(64),
  data: { fingerprint: scope.reviewedFingerprint, stage, operation, outcome, ...(job && { job: { id: job } }) } } });
const validation = checkpoint('devee', 'validation', 'resolved', '0AfHF000007QpZ70AK');
const news = { id: 101, run_attempt: 1, status: 'completed', conclusion: 'failure', head_sha: bound.dispatcherSha,
  head_branch: 'main', event: 'workflow_dispatch', path: '.github/workflows/fcos-salesforce-metadata-release.yml',
  repository: { id: 1278654816 }, actor: { id: 265701760 }, triggering_actor: { id: 265701760 }, display_title: scope.decision.title };
const client = (run = news, reviews = [], pending = []) => ({ read: async path => path.endsWith('/approvals') ? reviews
  : path.endsWith('/pending_deployments') ? pending : run });

test('a fresh attempt one can reuse a verified validation after the former owner is terminal', async () => {
  const result = await admitNomBQatContinuationCheckpoint({ chain: [prepared, validation], scope, runId: 102, github: client() });
  assert.equal(result.previous.runId, 101);
  assert.equal(result.checkpoints.get('devee:validation').job.id, '0AfHF000007QpZ70AK');
  for (const patch of [{ status: 'in_progress' }, { conclusion: 'success' }, { run_attempt: 2 }, { display_title: 'wrong plan' }]) {
    await assert.rejects(admitNomBQatContinuationCheckpoint({ chain: [prepared, validation], scope,
      runId: 102, github: client({ ...news, ...patch }) }), /PREDECESSOR_NOT_TERMINAL/);
  }
  await assert.rejects(admitNomBQatContinuationCheckpoint({ chain: [prepared, validation], scope, runId: 101, github: client() }),
    /PREDECESSOR_NOT_TERMINAL/);
});

test('an unacknowledged Salesforce submission, out-of-order mirror or Production checkpoint stops admission', () => {
  assert.throws(() => inspectNomBQatContinuationCheckpoints([prepared, checkpoint('devee', 'validation', 'pending')], scope),
    /PROVIDER_OUTCOME_UNKNOWN/);
  assert.throws(() => inspectNomBQatContinuationCheckpoints([prepared, checkpoint('shared_mirror', 'publication', 'pending')], scope),
    /STAGE_ORDER_CHANGED/);
  assert.throws(() => inspectNomBQatContinuationCheckpoints([prepared, checkpoint('production', 'validation', 'resolved', '0AfHF000007QpZ70AK')], scope),
    /JOURNAL_CHANGED/);
});

test('a saved QAT deployment and its mirror receipt are carried forward after the last recorded owner', () => {
  const mirror = checkpoint('shared_mirror', 'publication', 'resolved');
  const deveeDeployment = checkpoint('devee', 'deployment', 'resolved', '0AfHF000007Qpaj0AC');
  const qatValidation = checkpoint('qat', 'validation', 'resolved', '0AfBh000006tKM3KAM');
  const qatDeployment = checkpoint('qat', 'deployment', 'pending', '0AfBh000006t837KAA');
  const repair = { payload: { event: 'repair.attempted', recordHash: '2'.repeat(64),
    data: { ...bound, runId: 102, previousRunId: 101, repair: 'nom-b-qat-sandbox-continuation', resumedFrom: mirror.payload.recordHash } } };
  const state = inspectNomBQatContinuationCheckpoints([prepared, validation, deveeDeployment, mirror, repair, qatValidation, qatDeployment], scope);
  assert.equal(state.previous.runId, 102);
  assert.equal(state.checkpoints.get('qat:deployment').job.id, '0AfBh000006t837KAA');
});
