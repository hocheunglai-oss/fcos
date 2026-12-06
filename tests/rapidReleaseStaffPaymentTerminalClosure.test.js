import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { pendingOperations, validateChain } from '../scripts/lib/rapid-release/journal.mjs';
import {
  assertTerminalActivationPrestate, assertTerminalClosureBaseline, staffPaymentTerminalOriginal as original, terminalClosureEnvironment,
  terminalClosureEvent, terminalClosureJob, terminalClosureReceipt, terminalClosureStep, terminalClosureTitle,
  terminalClosureWorkflow, verifyTerminalClosureWriter,
} from '../scripts/lib/rapid-release/staff-payment-terminal-closure.mjs';

test('terminal closure requires the same live baseline and exact unaliased failed stage', () => {
  const previous = { deploymentId: 'dpl_baseline', sha: 'a'.repeat(40), configurationDigest: 'b'.repeat(64), schemaDigest: 'c'.repeat(64) };
  const stage = { id: original.stagedDeployment, sha: original.candidate, url: 'https://staging.vercel.app',
    buildId: 'd'.repeat(64), artifactDigest: 'e'.repeat(64), operationId: `${original.releaseId}-stage` };
  const { projectId, teamId } = targets();
  const fixture = { previous, stage, manifest: {},
    live: { id: previous.deploymentId, sha: previous.sha, state: 'READY' }, publicCommit: previous.sha,
    configurationDigest: previous.configurationDigest, schemaDigest: previous.schemaDigest,
    deployment: { id: stage.id, projectId, ownerId: teamId, target: 'production', readyState: 'READY', aliasAssigned: false,
      url: 'staging.vercel.app', meta: { githubCommitSha: stage.sha, fcosRapidBuildId: stage.buildId,
        fcosRapidArtifactDigest: stage.artifactDigest, fcosRapidManifestHash: original.manifestHash, fcosRapidOperationId: stage.operationId } } };
  assert.deepEqual(assertTerminalClosureBaseline(fixture), { baselineDigest: digest(previous), failedStageDigest: digest(stage) });
  assert.throws(() => assertTerminalClosureBaseline({ ...fixture, publicCommit: stage.sha }), /PRODUCTION_BASELINE_CHANGED/u);
  assert.throws(() => assertTerminalClosureBaseline({ ...fixture, schemaDigest: 'f'.repeat(64) }), /PRODUCTION_BASELINE_CHANGED/u);
  assert.throws(() => assertTerminalClosureBaseline({ ...fixture, deployment: { ...fixture.deployment, aliasAssigned: true } }), /STAGE_CHANGED/u);
  assert.throws(() => assertTerminalClosureBaseline({ ...fixture,
    deployment: { ...fixture.deployment, meta: { ...fixture.deployment.meta, fcosRapidManifestHash: 'f'.repeat(64) } } }), /STAGE_CHANGED/u);
});

test('terminal receipt identifies retained prerequisites and carries no success or provider result', () => {
  const input = { baselineDigest: 'a'.repeat(64), failedStageDigest: 'b'.repeat(64),
    activationObservedAt: '2026-12-06T14:00:00.000Z', observedAt: '2026-12-06T14:01:00.000Z',
    writer: { runId: 12, runAttempt: 1, source: 'f'.repeat(40) } };
  const data = terminalClosureReceipt(input);
  assert.equal(data.originalRunAttempt, 2);
  assert.equal(data.originalHead, original.chainHead);
  assert.equal(data.prerequisitesRecordId, original.prerequisitesId);
  assert.equal(data.prerequisitesRecordHash, original.prerequisitesHash);
  assert.equal(data.outcome, 'stage_failed_after_verified_prerequisites');
  assert.throws(() => terminalClosureReceipt({ ...input, observedAt: '2026-12-06T14:03:00.000Z' }), /RECEIPT_INVALID/u);
  assert.throws(() => terminalClosureReceipt({ ...input, writer: { ...input.writer, runAttempt: 2 } }), /RECEIPT_INVALID/u);

  const first = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: original.releaseId, manifestHash: original.manifestHash,
    sequence: 0, previousHash: null, event: 'promote.intent', data: { operationId: 'an-unresolved-promotion' } };
  const terminal = { ...first, sequence: 1, previousHash: digest(first), event: terminalClosureEvent, data };
  const records = [first, terminal].map(payload => ({ payload: { ...payload, recordHash: digest(payload) } }));
  const chain = validateChain(records, original.manifestHash, original.releaseId);
  assert.equal(chain.length, 2);
  assert.equal(pendingOperations(chain).length, 1);
});

test('terminal closure requires the Production payment switch to be off and schedule absent', () => {
  const prestate = { settings: { staffPayment: false }, schedule: null };
  assert.doesNotThrow(() => assertTerminalActivationPrestate(prestate));
  assert.throws(() => assertTerminalActivationPrestate({ ...prestate, settings: { staffPayment: true } }), /ACTIVATION_STATE_CHANGED/u);
  assert.throws(() => assertTerminalActivationPrestate({ ...prestate, schedule: { id: 'unexpected' } }), /ACTIVATION_STATE_CHANGED/u);
  assert.throws(() => assertTerminalActivationPrestate({ settings: prestate.settings }), /ACTIVATION_STATE_CHANGED/u);
});

test('protected writer readback requires exact owner, workflow, native approval, and append job', async () => {
  const writer = { runId: 12, runAttempt: 1, source: 'f'.repeat(40) };
  const user = { login: targets().account, id: original.ownerId };
  const run = { id: writer.runId, run_attempt: 1, event: 'workflow_dispatch', head_branch: 'main', head_sha: writer.source,
    repository: { full_name: targets().repository, id: original.repositoryId }, actor: user, triggering_actor: user,
    path: terminalClosureWorkflow, display_title: terminalClosureTitle, status: 'completed', conclusion: 'success' };
  const step = { name: terminalClosureStep, status: 'completed', conclusion: 'success' };
  const jobs = { total_count: 1, jobs: [{ run_id: run.id, run_attempt: 1, name: terminalClosureJob, status: 'completed', steps: [step] }] };
  const approval = { state: 'approved', user, environments: [{ id: original.environmentId, name: terminalClosureEnvironment }] };
  const github = { read: async path => path.endsWith('/approvals') ? [approval] : path.includes('/jobs?') ? jobs : run };
  const observed = await verifyTerminalClosureWriter(github, writer);
  assert.equal(observed.step, step);
  approval.environments = [];
  await assert.rejects(verifyTerminalClosureWriter(github, writer), /WRITER_CHANGED/u);
  approval.environments = [{ id: original.environmentId, name: terminalClosureEnvironment }];
  step.conclusion = 'skipped';
  await assert.rejects(verifyTerminalClosureWriter(github, writer), /WRITER_CHANGED/u);
});
