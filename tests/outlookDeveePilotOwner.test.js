import assert from 'node:assert/strict';
import test from 'node:test';
import { assertOutlookDeveePilotCaseCleanup, verifyOutlookDeveePilotCredentials,
  verifyOutlookDeveePilotDecision, verifyOutlookDeveePilotLiveBaseline } from '../scripts/lib/rapid-release/outlook-devee-pilot-owner.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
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
  for (const phase of ['activate', 'install', 'grant-test-data', 'arm', 'disarm', 'cleanup', 'restore']) {
    const value = native();
    value.phase = phase;
    value.run.display_title = `FCOS Outlook DEVEE pilot ${phase} ${planHash}`;
    assert.match(verifyOutlookDeveePilotDecision(value), /^[a-f0-9]{64}$/u);
  }
  for (const mutate of [
    x => { x.phase = 'production'; }, x => { x.run.run_attempt = 2; },
    x => { x.run.triggering_actor = { id: 1 }; }, x => { x.run.display_title += 'x'; },
    x => { x.jobs.jobs[0].conclusion = 'failure'; }, x => { x.jobs.jobs[1].name = 'production'; },
    x => { x.branch.protected = false; }, x => { x.gate.name = 'fcos-production-release'; },
    x => { x.gate.protection_rules = [{ type: 'required_reviewers' }]; }, x => { x.reviews.push({}); },
  ]) { const value = native(); mutate(value); assert.throws(() => verifyOutlookDeveePilotDecision(value)); }
});

test('cleanup requires the exact case disarm and resolves the separate rollback journal', async () => {
  const operationId = 'd'.repeat(64);
  const scopeId = 'a00' + '1'.repeat(15);
  const scope = (event, action, data = {}) => ({ payload: { event: 'outlook_devee_scope_' + event,
    data: { operationId: operationId + ':scope-' + action, planHash, ...data } } });
  const opened = scope('create.intent', 'create');
  const created = scope('create.result', 'create', { scopeId });
  const removed = scope('delete.result', 'delete', { scopeId });
  const records = [];
  const append = event => {
    const payload = { schemaVersion: 1, kind: 'fcos_rapid_release_event', manifestHash: planHash,
      releaseId: 'outlook-devee-transaction-' + planHash.slice(0, 24), event, data: { operationId },
      sequence: records.length, previousHash: records.at(-1)?.payload.recordHash ?? null };
    records.push({ creator: actor, payload: { ...payload, recordHash: digest(payload) } });
  };
  let reads = 0;
  const github = { candidateSha: sha, async pages() { reads++; return records; } };
  await assertOutlookDeveePilotCaseCleanup(github, []);
  await assert.rejects(assertOutlookDeveePilotCaseCleanup(github, [opened, created]), /OUTLOOK_DEVEE_CASE_DISARM_REQUIRED/);
  assert.equal(reads, 0);
  await assertOutlookDeveePilotCaseCleanup(github, [opened, created, removed]);
  append('outlook_devee_transaction.intent');
  append('outlook_devee_transaction.rollback');
  await assert.rejects(assertOutlookDeveePilotCaseCleanup(github, [opened, created, removed]), /OUTLOOK_DEVEE_CASE_OUTCOME_UNRESOLVED/);
  append('outlook_devee_transaction.result');
  await assertOutlookDeveePilotCaseCleanup(github, [opened, created, removed]);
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

test('fresh DEVEE fixture phases require their exact live baseline and disabled Production filing', async () => {
  function responses({ commit = sha, status = 503, code = 'NOMINATION_FILING_NOT_ACTIVATED' } = {}) {
    return async (url, options) => {
      assert.equal(options.redirect, 'error');
      assert.equal(options.cache, 'no-store');
      if (url.endsWith('/app-version.json')) return Response.json({ commit });
      assert.match(url, /\/api\/outlook\/nomination-filing$/u);
      return Response.json({ code }, { status });
    };
  }
  for (const phase of ['activate', 'install', 'grant-test-data', 'arm']) {
    await verifyOutlookDeveePilotLiveBaseline({ phase, candidateSha: sha, fetchImpl: responses() });
    await assert.rejects(verifyOutlookDeveePilotLiveBaseline({ phase, candidateSha: sha,
      fetchImpl: responses({ commit: 'f'.repeat(40) }) }), /OUTLOOK_DEVEE_PILOT_LIVE_BASELINE_CHANGED/u);
    await assert.rejects(verifyOutlookDeveePilotLiveBaseline({ phase, candidateSha: sha,
      fetchImpl: responses({ status: 401 }) }), /OUTLOOK_DEVEE_PILOT_PRODUCTION_FILING_NOT_CONFIRMED_OFF/u);
    await assert.rejects(verifyOutlookDeveePilotLiveBaseline({ phase, candidateSha: sha,
      fetchImpl: responses({ code: 'UNRELATED_ERROR' }) }), /OUTLOOK_DEVEE_PILOT_PRODUCTION_FILING_NOT_CONFIRMED_OFF/u);
  }
});

test('an already admitted DEVEE fixture remains removable during a Production outage or release', async () => {
  for (const phase of ['disarm', 'cleanup', 'restore']) {
    await verifyOutlookDeveePilotLiveBaseline({ phase, candidateSha: sha,
      fetchImpl: () => assert.fail('cleanup cannot depend on the live app') });
  }
});
