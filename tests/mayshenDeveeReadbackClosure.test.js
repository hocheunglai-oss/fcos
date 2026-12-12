import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { mayshenOriginal as original } from '../scripts/lib/rapid-release/mayshen-original-journal.mjs';
import {
  appendMayshenClosure, verifyMayshenClosureNativeRun, verifyMayshenClosureTail,
} from '../scripts/rapid-release-mayshen-devee-readback-closure.mjs';

const repository = 'hocheunglai-oss/fcos';
const workflow = '.github/workflows/fcos-mayshen-devee-readback-closure.yml';
const owner = { id: 265701760, login: 'hocheunglai-oss' };
const sha = 'a'.repeat(40);
const hash = 'a'.repeat(64);

function decision() {
  const runId = 42;
  return { runId, revision: sha, commitBlob: sha, reviews: [],
    run: { id: runId, repository: { id: 1278654816, full_name: repository }, head_sha: sha, head_branch: 'main',
      run_attempt: 1, event: 'workflow_dispatch', status: 'in_progress', path: workflow,
      display_title: 'Close FCOS Mayshen DEVEE deployment ' + original.deploymentJob, actor: owner, triggering_actor: owner },
    jobs: { total_count: 1, jobs: [{ name: 'close-devee', run_id: runId, run_attempt: 1, status: 'in_progress' }] },
    contents: { type: 'file', path: workflow, sha }, branch: { protected: true, commit: { sha } },
    gate: { id: 12, name: 'fcos-salesforce-sandbox-release', can_admins_bypass: false,
      deployment_branch_policy: { protected_branches: true } },
  };
}

function pendingChain() {
  return Array.from({ length: 6 }, (_, index) => ({
    sha: original.candidateSha, ref: original.candidateSha, id: index === 5 ? original.pendingId : index + 1,
    creator: { id: 41898282, login: 'github-actions[bot]' },
    environment: 'fcos-release-journal-v1', task: 'fcos-release-journal',
    payload: index < 5 ? { event: 'release.prepared', data: {} } : {
      event: 'salesforce.checkpoint', recordHash: hash,
      data: { fingerprint: hash, stage: 'devee', operation: 'deployment', outcome: 'pending', evidenceDigest: hash,
        job: { id: original.deploymentJob, validationId: original.validationJob, submittedAt: '2026-12-11T13:14:48.565Z' } },
    },
  }));
}

test('Mayshen DEVEE closure requires the exact protected native job, owner, source and sandbox gate', () => {
  assert.doesNotThrow(() => verifyMayshenClosureNativeRun(decision()));
  for (const change of [
    value => { value.run.triggering_actor = { id: 265701761, login: owner.login }; },
    value => { value.run.path = '.github/workflows/other.yml'; },
    value => { value.run.run_attempt = 2; },
    value => { value.jobs.jobs[0].status = 'completed'; },
    value => { value.branch.commit.sha = 'b'.repeat(40); },
    value => { value.contents.sha = 'b'.repeat(40); },
    value => { value.gate.can_admins_bypass = true; },
    value => { value.gate.deployment_branch_policy.protected_branches = false; },
    value => { value.reviews.push({ state: 'approved' }); },
  ]) {
    const value = decision();
    change(value);
    assert.throws(() => verifyMayshenClosureNativeRun(value), /MAYSHEN_DEVEE_CLOSURE_/u);
  }
});

test('Mayshen DEVEE closure reconciles its compare-and-append without a second write', async () => {
  const chain = pendingChain();
  let writes = 0;
  let ownerChecks = 0;
  const proof = { reportDigest: 'b'.repeat(64) };
  const journal = { async append(event, data, options) {
    writes += 1;
    assert.deepEqual(options, { expectedPreviousHash: hash });
    assert.equal(event, 'salesforce.checkpoint');
    assert.equal(data.outcome, 'resolved');
    assert.deepEqual(data.job, chain[5].payload.data.job);
    assert.equal(data.evidenceDigest, digest({ status: 'Succeeded', jobId: original.deploymentJob,
      validationJobId: original.validationJob, submittedAt: data.job.submittedAt, reportDigest: proof.reportDigest }));
    chain.push({ ...chain[5], id: original.pendingId + 1, payload: { event, data, previousHash: hash } });
    throw new Error('simulated lost acknowledgement');
  } };
  const options = { journal, proof, readOriginalState: async () => verifyMayshenClosureTail(chain),
    assertWriteOwner: async () => { ownerChecks += 1; } };
  const result = await appendMayshenClosure(options);
  assert.equal(result.id, original.pendingId + 1);
  assert.equal(await appendMayshenClosure(options), result);
  assert.equal(writes, 1);
  assert.equal(ownerChecks, 1);
  chain[6].payload.data = { ...chain[6].payload.data, job: { ...chain[6].payload.data.job, validationId: 'other' } };
  await assert.rejects(appendMayshenClosure(options), /MAYSHEN_DEVEE_CLOSURE_RECEIPT_CHANGED/u);
  assert.equal(writes, 1);
});

test('Mayshen DEVEE closure cannot append after owner refusal or an unverifiable write', async () => {
  let writes = 0;
  const chain = pendingChain();
  const options = { proof: { reportDigest: hash }, readOriginalState: async () => verifyMayshenClosureTail(chain),
    journal: { async append() { writes += 1; throw new Error('no acknowledgement'); } } };
  await assert.rejects(appendMayshenClosure({ ...options, assertWriteOwner: async () => { throw new Error('changed owner'); } }),
    /changed owner/u);
  assert.equal(writes, 0);
  await assert.rejects(appendMayshenClosure({ ...options, assertWriteOwner: async () => {} }),
    /MAYSHEN_DEVEE_CLOSURE_APPEND_UNCERTAIN/u);
  assert.equal(writes, 1);
});

test('Mayshen DEVEE closure workflow retains the shared queue and DEVEE-only credentials', () => {
  const file = readFileSync(new URL('../' + workflow, import.meta.url), 'utf8');
  assert.match(file, /workflow_dispatch:\s+permissions:/u);
  assert.match(file, /group: fcos-production-release\s+cancel-in-progress: false\s+queue: max/u);
  assert.match(file, /environment: fcos-salesforce-sandbox-release/u);
  assert.deepEqual([...new Set(file.match(/FCOS_RAPID_SALESFORCE_[A-Z_]+/gu))],
    ['FCOS_RAPID_SALESFORCE_DEVEE_CLIENT_ID', 'FCOS_RAPID_SALESFORCE_DEVEE_PRIVATE_KEY']);
});
