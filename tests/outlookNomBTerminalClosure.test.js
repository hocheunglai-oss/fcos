import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { original, terminalResult, verifyOriginal } from '../scripts/lib/rapid-release/outlook-nom-b-terminal-closure.mjs';

function record(sequence, event, data, previousHash) {
  const payload = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: original.operationId,
    manifestHash: original.planHash, sequence, previousHash, event, data };
  return { id: original.intentId + sequence, sha: original.candidate, creator: { id: original.botId },
    payload: { ...payload, recordHash: digest(payload) } };
}

function exactSource() {
  const actor = { id: original.actorId, login: targets().account };
  const run = { id: original.runId, run_attempt: 1, status: 'completed', conclusion: 'failure',
    head_sha: original.dispatcher, head_branch: 'main', event: 'workflow_dispatch', path: original.workflow,
    repository: { id: original.repositoryId }, actor, triggering_actor: actor,
    display_title: 'FCOS NOM B protected Preview preview ' + original.requestHash };
  const jobs = { total_count: 2, jobs: [[156240106456, 'preflight', 'success'], [156240258683, 'preview', 'failure']]
    .map(([id, name, conclusion]) => ({ id, name, conclusion, status: 'completed', run_attempt: 1, run_id: original.runId })) };
  const intent = record(0, 'outlook_nom_b_preview.intent', { operationId: original.operationId, planHash: original.planHash,
    ownerDigest: '29a44f9e48129fe3f75a02f42c06843c96ca32f2a30288f3f002a8c061d4cb51' }, null);
  return { run, jobs, records: [intent] };
}

test('binds terminal noncreation to the exact original native run and journal intent', () => {
  const proof = exactSource();
  assert.equal(verifyOriginal(proof), undefined);
  assert.equal(pendingOperations(proof.records).length, 1);
  const result = record(1, 'outlook_nom_b_preview.result', terminalResult(), original.intentHash);
  proof.records.push(result);
  assert.equal(verifyOriginal(proof), result);
  assert.equal(pendingOperations(proof.records).length, 0);
});

test('refuses a different attempt, job, intent or terminal evidence', () => {
  for (const alter of [
    proof => { proof.run.run_attempt = 2; },
    proof => { proof.jobs.jobs[1].conclusion = 'success'; },
    proof => { proof.records[0].id += 1; },
    proof => { proof.records.push(record(1, 'outlook_nom_b_preview.result',
      { ...terminalResult(), outcome: 'unknown' }, original.intentHash)); },
  ]) {
    const proof = exactSource();
    alter(proof);
    assert.throws(() => verifyOriginal(proof), /OUTLOOK_NOM_B_CLOSURE_/u);
  }
});
