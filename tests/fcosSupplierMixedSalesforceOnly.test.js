import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkApproval, checkPackage, isContinuationWrite, validateRecoveryBoundary } from '../scripts/release-supplier-mixed-salesforce-only.mjs';

const environment = { id: 23178773471, name: 'fcos-production-release' };
const owner = { id: 265701760 };
const path = '.github/workflows/fcos-supplier-mixed-salesforce-only.yml';
const sha = 'f'.repeat(40);
const runId = 12345;
const time = '2026-12-04T07:00:00Z';

function proof() {
  return {
    owner, sha, runId, now: Date.parse(time),
    run: { id: runId, head_sha: sha, run_attempt: 1, path, head_branch: 'main',
      event: 'workflow_dispatch', status: 'in_progress', actor: owner, triggering_actor: owner, created_at: time },
    jobs: { total_count: 2, jobs: [
      { name: 'qualify', run_id: runId, run_attempt: 1, conclusion: 'success' },
      { name: 'go-live-salesforce-only', run_id: runId, run_attempt: 1, status: 'in_progress' },
    ] },
    gate: { ...environment, can_admins_bypass: false, protection_rules: [
      { type: 'required_reviewers', reviewers: [{ reviewer: owner }] },
    ] },
    reviews: [{ state: 'approved', user: owner, environments: [environment] }],
  };
}

test('accepts one completed qualification and the exact protected apply job', () => {
  assert.equal(checkApproval(proof()), time);
});

test('refuses changed source, any retry, expired credential, or misplaced approval', () => {
  const edits = [
    input => { input.run.head_sha = 'a'.repeat(40); },
    input => { input.run.run_attempt = 2; },
    input => { input.now = Date.parse('2026-12-04T14:00:00Z'); },
    input => { input.reviews[0].environments = [{ id: 999, name: environment.name }]; },
    input => { input.jobs.jobs[0].conclusion = 'failure'; },
    input => { input.gate.can_admins_bypass = true; },
    input => { input.run.event = 'pull_request'; },
  ];
  for (const edit of edits) {
    const input = proof();
    edit(input);
    assert.throws(() => checkApproval(input));
  }
});

test('prevents schema, permissions, or other metadata from joining the two-class release', () => {
  const reviewed = {
    review: { components: [
      { id: 'ApexClass:FcosTradeDocumentValuationV2' },
      { id: 'ApexClass:FcosTradeDocumentValuationV2Test' },
    ] },
    fingerprint: 'e066ff84d6a48d2d6148d427d7400855247898c211dec4cd263c5a6522cc3bb9',
    binding: { permissionSets: [], sourceTreeHash: '9d3d95d0b42e9ad2b91b4fc0db6e480256e1de87faec6cafbdaaa23c02e9fc21' },
  };
  assert.doesNotThrow(() => checkPackage(reviewed));
  assert.throws(() => checkPackage({ ...reviewed, review: { ...reviewed.review, bootstrap: {} } }));
  assert.throws(() => checkPackage({ ...reviewed, binding: { ...reviewed.binding, permissionSets: ['NewGrant'] } }));
  assert.throws(() => checkPackage({ ...reviewed, review: { components: [...reviewed.review.components, { id: 'ApexClass:Cash' }] } }));
});

test('the only secret-bearing job requires protected dispatch and has no Vercel credentials', () => {
  const source = readFileSync(new URL('../.github/workflows/fcos-supplier-mixed-salesforce-only.yml', import.meta.url), 'utf8');
  const boundary = source.indexOf('\n  go-live:');
  const gate = source.slice(boundary);
  assert.doesNotMatch(source.slice(0, boundary), /secrets\.|deployments: write|release-stem-salesforce-only\.mjs apply/);
  assert.match(gate, /github\.event_name == 'workflow_dispatch'/);
  assert.match(gate, /github\.ref_protected/);
  assert.match(gate, /needs: qualify/);
  assert.match(gate, /environment: fcos-production-release/);
  assert.doesNotMatch(source, /VERCEL_TOKEN|SUPABASE_ACCESS_TOKEN|pull_request_target/);
});

const fingerprint = 'e066ff84d6a48d2d6148d427d7400855247898c211dec4cd263c5a6522cc3bb9';

function stoppedRun() {
  const event = (id, kind, data) => ({ id, payload: { event: kind, data } });
  const checkpoint = (id, stage, operation, outcome, job) =>
    event(id, 'salesforce.checkpoint', { fingerprint, stage, operation, outcome, job });
  return [
    event(8281861800, 'approval.accepted', { runId: 47306674122, runAttempt: 1 }),
    event(8281862095, 'prerequisites.intent', { operationId: 'metadata-863d2747-supplier-mixed-salesforce' }),
    checkpoint(8281929370, 'devee', 'validation', 'resolved', { id: '0AfHF000007MqVN0A0' }),
    checkpoint(8281948624, 'devee', 'deployment', 'resolved',
      { id: '0AfHF000007MqDe0AK', validationId: '0AfHF000007MqVN0A0' }),
    checkpoint(8281965593, 'shared_mirror', 'publication', 'pending'),
    checkpoint(8281986442, 'production', 'restoration-checkpoint', 'evidence'),
  ];
}

test('adopts the original jobs only while the exact mirror intent awaits readback', () => {
  const pending = chain => [chain[1].payload, chain[4].payload];
  assert.equal(validateRecoveryBoundary(stoppedRun(), pending).deployment.job.id, '0AfHF000007MqDe0AK');
  const edits = [
    chain => { chain[4].payload.data.outcome = 'resolved'; },
    chain => { chain[3].payload.data.job.validationId = '0AfHF000007MkUo0XX'; },
    chain => { chain[5].payload.data.operation = 'deployment'; },
    chain => { chain.push({ id: 500, payload: { event: 'approval.reconfirmed', data: {} } }); },
  ];
  for (const edit of edits) {
    const chain = stoppedRun();
    edit(chain);
    assert.throws(() => validateRecoveryBoundary(chain, pending));
  }
  assert.throws(() => validateRecoveryBoundary(stoppedRun(), () => []));
});

test('continuation cannot resubmit DEVEE or publish the verified mirror again', () => {
  const orgs = { devee: 'dev', qat: 'qat', production: 'prod' };
  assert.ok(isContinuationWrite({ fingerprint, stage: 'qat', orgId: 'qat', operation: 'validation' }, orgs));
  assert.ok(isContinuationWrite({ fingerprint, stage: 'production', orgId: 'prod', operation: 'deployment' }, orgs));
  for (const [stage, orgId, operation] of [
    ['devee', 'dev', 'deployment'],
    ['devee', 'dev', 'shared-publication'],
    ['production', 'dev', 'deployment'],
    ['production', 'prod', 'bootstrap'],
  ]) {
    assert.equal(isContinuationWrite({ fingerprint, stage, orgId, operation }, orgs), false);
  }
});
