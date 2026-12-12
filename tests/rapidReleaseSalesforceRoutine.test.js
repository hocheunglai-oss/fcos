import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyEvidenceReplacement, exactRoutineRun, routineProductionGate, routineSandboxReceipt } from '../scripts/prepare-salesforce-release.mjs';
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

test('a single replacement can follow only an unapproved evidence failure with a skipped apply', () => {
  const receipt = { id: 21, payload: { event: 'release.waiting', data: { fingerprint: manifestHash } } };
  const original = { ...run, status: 'completed', conclusion: 'failure', head_sha: 'b'.repeat(40),
    updated_at: '2026-12-11T15:21:56Z' };
  const next = { ...run, id: 23, head_sha: original.head_sha, created_at: '2026-12-11T15:27:50Z' };
  const jobs = [['preflight', 'success'], ['sandbox-evidence', 'failure'], ['production', 'skipped']]
    .map(([name, conclusion]) => ({ name, conclusion, run_id: original.id, run_attempt: 1, status: 'completed' }));
  const input = { decision, runs: [next, original], jobs, reviews: [], pending: [], receipt, chain: [receipt] };
  assert.deepEqual(verifyEvidenceReplacement(input), { originalRunId: 22, replacementRunId: 23, sandboxReceiptId: 21 });
  const saved = verifyEvidenceReplacement(input);
  const progress = { payload: { event: 'salesforce.checkpoint', data: { stage: 'production', operation: 'validation',
    productionRunId: next.id, fingerprint: manifestHash, outcome: 'pending' } } };
  const resume = { ...input, saved, chain: [receipt, progress], runs: [{ ...next, status: 'in_progress' }, original] };
  assert.deepEqual(verifyEvidenceReplacement(resume), saved);
  assert.deepEqual(verifyEvidenceReplacement({ ...resume, runs: [original,
    { ...next, status: 'completed', conclusion: 'failure' }] }), saved);
  for (const invalid of [{ saved: undefined }, { saved: { ...saved, replacementRunId: 24 } }, { runs: input.runs },
    { chain: [progress, receipt] }, ...[{ productionRunId: undefined }, { productionRunId: 22 },
      { fingerprint: 'b'.repeat(64) }, { stage: 'qat' }, { operation: 'bootstrap' }].map(change => ({
        chain: [receipt, { payload: { event: progress.payload.event, data: { ...progress.payload.data, ...change } } }],
      }))]) {
    assert.throws(() => verifyEvidenceReplacement({ ...resume, ...invalid }), /ROUTINE_REPLACEMENT_/);
  }
  for (const invalid of [{ reviews: [{}] }, { pending: [{}] }, { jobs: jobs.slice(1) },
    { runs: [original, next, { ...next, id: 24 }] }, { runs: [original, { ...next, head_sha: 'c'.repeat(40) }] },
    { runs: [original, { ...next, created_at: '2026-12-10T10:00:00Z' }] }, { chain: [] }]) {
    assert.throws(() => verifyEvidenceReplacement({ ...input, ...invalid }), /ROUTINE_/);
  }
});
