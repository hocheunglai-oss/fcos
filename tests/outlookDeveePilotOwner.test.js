import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyOutlookDeveePilotCredentials, verifyOutlookDeveePilotDecision } from '../scripts/lib/rapid-release/outlook-devee-pilot-owner.mjs';
import { fcosConnectionIdentifier } from '../config/fcosConnections.js';

const sha = 'a'.repeat(40), planHash = 'b'.repeat(64), runId = 123;
const actor = { id: 265701760, login: 'hocheunglai-oss' };
function native() {
  return { runId, dispatcherSha: sha, phase: 'install', planHash,
    run: { id: runId, run_attempt: 1, event: 'workflow_dispatch', status: 'in_progress', head_sha: sha,
      head_branch: 'main', display_title: `FCOS Outlook DEVEE pilot install ${planHash}`,
      path: '.github/workflows/fcos-outlook-devee-pilot.yml@refs/heads/main', actor, triggering_actor: actor,
      repository: { id: 1278654816, full_name: 'hocheunglai-oss/fcos' } },
    jobs: { total_count: 2, jobs: [
      { name: 'preflight', run_id: runId, run_attempt: 1, status: 'completed', conclusion: 'success' },
      { name: 'pilot', run_id: runId, run_attempt: 1, status: 'in_progress' },
    ] }, branch: { protected: true, commit: { sha } },
    gate: { id: 100, name: 'fcos-salesforce-sandbox-release', can_admins_bypass: false,
      deployment_branch_policy: { protected_branches: true }, protection_rules: [] }, reviews: [] };
}
test('requires owner dispatch, successful preflight, exact phase and sandbox gate', () => {
  assert.match(verifyOutlookDeveePilotDecision(native()), /^[a-f0-9]{64}$/u);
  const restore = native(); restore.phase = 'restore'; restore.run.display_title = `FCOS Outlook DEVEE pilot restore ${planHash}`;
  assert.match(verifyOutlookDeveePilotDecision(restore), /^[a-f0-9]{64}$/u);
  for (const mutate of [
    x => { x.phase = 'production'; }, x => { x.run.run_attempt = 2; },
    x => { x.run.triggering_actor = { id: 1 }; }, x => { x.run.display_title += 'x'; },
    x => { x.jobs.jobs[0].conclusion = 'failure'; }, x => { x.jobs.jobs[1].name = 'production'; },
    x => { x.branch.protected = false; }, x => { x.gate.name = 'fcos-production-release'; },
    x => { x.gate.protection_rules = [{ type: 'required_reviewers' }]; }, x => { x.reviews.push({}); },
  ]) { const value = native(); mutate(value); assert.throws(() => verifyOutlookDeveePilotDecision(value)); }
});
test('rejects mirror, QAT, Production and Supabase access credentials even when empty', () => {
  const user = fcosConnectionIdentifier('supabase', 'Database release read-only user');
  const env = { FCOS_RAPID_DATABASE_URL: `postgres://${user}:password@example.invalid/db`, FCOS_RAPID_DATABASE_CA: 'ca' };
  verifyOutlookDeveePilotCredentials(env);
  for (const key of ['FCOS_RAPID_SALESFORCE_MIRROR_TOKEN', 'FCOS_RAPID_SALESFORCE_QAT_CLIENT_ID',
    'FCOS_RAPID_SALESFORCE_PRODUCTION_PRIVATE_KEY']) {
    assert.throws(() => verifyOutlookDeveePilotCredentials({ ...env, [key]: '' }));
  }
  assert.throws(() => verifyOutlookDeveePilotCredentials({ ...env, FCOS_RAPID_SUPABASE_ACCESS_TOKEN: 'token' }));
  assert.throws(() => verifyOutlookDeveePilotCredentials({ ...env, FCOS_RAPID_DATABASE_URL: 'postgres://wrong@example.invalid/db' }));
});


test('Outlook sandbox owner verifies the exact frozen workflow instead of refusing its path', async () => {
  const { assertFrozenWorkflow } = await import('../scripts/lib/rapid-release/providers.mjs');
  const controllerSha = 'a'.repeat(40);
  const dispatcherSha = 'b'.repeat(40);
  const path = '.github/workflows/fcos-outlook-devee-pilot.yml';
  const github = { async read(request) {
    assert.ok(request.includes('/contents/' + path));
    return { type: 'file', sha: 'c'.repeat(40) };
  } };
  const proof = await assertFrozenWorkflow({ github, controllerSha, dispatcherSha, path });
  assert.equal(proof.path, path);
  await assert.rejects(assertFrozenWorkflow({ github, controllerSha, dispatcherSha, path: '.github/workflows/unknown.yml' }),
    /FROZEN_WORKFLOW_IDENTITY_REQUIRED/);
});
