import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkApproval, checkPackage, isContinuationWrite, validateRecoveryBoundary } from '../scripts/release-stem-transport-salesforce-only.mjs';

const environment = { id: 23178773471, name: 'fcos-production-release' };
const owner = { id: 265701760 };
const path = '.github/workflows/fcos-stem-transport-salesforce-only.yml';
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

test('prevents schema, permissions, or other metadata from joining the three-bundle release', () => {
  const reviewed = {
    review: { components: [
      { id: 'LightningComponentBundle:fcbEditStemLineItemModal' },
      { id: 'LightningComponentBundle:fcbStemLineItemExtraCosts' },
      { id: 'LightningComponentBundle:fcbStemTransportationSide' },
    ] },
    fingerprint: '8a919648421e79e2a65ca31704902b62b93a0288b2911e88db06653f4b60bf55',
    binding: { permissionSets: [], sourceTreeHash: '1799d584cc68b36a1619d238a94ccda4d8c15c913098b62bff0727e03f11e25f' },
  };
  assert.doesNotThrow(() => checkPackage(reviewed));
  assert.throws(() => checkPackage({ ...reviewed, review: { ...reviewed.review, bootstrap: {} } }));
  assert.throws(() => checkPackage({ ...reviewed, binding: { ...reviewed.binding, permissionSets: ['NewGrant'] } }));
  assert.throws(() => checkPackage({ ...reviewed, review: { components: [...reviewed.review.components, { id: 'ApexClass:Cash' }] } }));
});

test('the only secret-bearing job requires protected dispatch and has no Vercel credentials', () => {
  const source = readFileSync(new URL('../.github/workflows/fcos-stem-transport-salesforce-only.yml', import.meta.url), 'utf8');
  const boundary = source.indexOf('\n  go-live:');
  const gate = source.slice(boundary);
  assert.doesNotMatch(source.slice(0, boundary), /secrets\.|deployments: write|release-stem-salesforce-only\.mjs apply/);
  assert.match(gate, /github\.event_name == 'workflow_dispatch'/);
  assert.match(gate, /github\.ref_protected/);
  assert.match(gate, /needs: qualify/);
  assert.match(gate, /environment: fcos-production-release/);
  assert.doesNotMatch(source, /VERCEL_TOKEN|SUPABASE_ACCESS_TOKEN|pull_request_target/);
});

const fingerprint = '8a919648421e79e2a65ca31704902b62b93a0288b2911e88db06653f4b60bf55';

function stoppedRun() {
  const event = (id, kind, data) => ({ id, payload: { event: kind, data } });
  const checkpoint = (id, stage, operation, outcome, job) =>
    event(id, 'salesforce.checkpoint', { fingerprint, stage, operation, outcome, job });
  return [
    event(8280619499, 'approval.accepted', { runId: 47297226535, runAttempt: 1 }),
    event(8280619674, 'prerequisites.intent', { operationId: 'metadata-073cc918-stem-transport-salesforce' }),
    checkpoint(8280671747, 'devee', 'validation', 'resolved', { id: '0AfHF000007Mojh0AC' }),
    checkpoint(8280685950, 'devee', 'deployment', 'resolved',
      { id: '0AfHF000007Mo3m0AC', validationId: '0AfHF000007Mojh0AC' }),
    checkpoint(8280699083, 'shared_mirror', 'publication', 'pending'),
    checkpoint(8280714631, 'production', 'restoration-checkpoint', 'evidence'),
  ];
}

test('adopts the original jobs only while the exact mirror intent awaits readback', () => {
  const pending = chain => [chain[1].payload, chain[4].payload];
  assert.equal(validateRecoveryBoundary(stoppedRun(), pending).deployment.job.id, '0AfHF000007Mo3m0AC');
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
