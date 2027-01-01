import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { collectRapidJournalState } from '../scripts/lib/rapid-release/handover-adapter.mjs';
import { DeploymentJournal } from '../scripts/lib/rapid-release/journal.mjs';
import { isNomBForwardDeveeClosureQualification, isOriginalNomBForwardDeveePendingChain,
  nomBForwardDeveeClosureQualificationId, originalNomBForwardDeveeClosure as pin }
  from '../scripts/lib/rapid-release/outlook-nom-b-forward-devee-closure-scope.mjs';
import { nomBForwardControllerQualificationId, nomBForwardLive } from '../scripts/lib/rapid-release/outlook-nom-b-forward-stage-pin.mjs';

const successor = 'e'.repeat(40);
const releaseId = nomBForwardDeveeClosureQualificationId(successor);
const manifest = { releaseId, controllerSha: successor, candidate: {sha: nomBForwardLive.sha} };
function records() {
  const enrollment = {
    runId: pin.runId, reviewDigest: 'b4f4f46ba1951aee1a49355228e50ac65d7c09791bbadf0e62d5ba7ed58df80b',
    controllerReceipt: pin.ownerReceipt, configDigest: '4a5ca36b96290d766fbf838b93b7fe087c7384ddc5caf4781926edc7742cfe4c',
    phase: 'enroll', operationId: '2600f2913acb0804a09a22cbeb6566ba044068087760d74873c849a91c7f235e',
  };
  const operator = { operationId: 'ff5bb92e702ffb196e9c5e7093b42cfd083813b0fc8d1069072e74c4ef97dfd0',
    planHash: pin.fixturePlanHash, deveePhase: 'enroll' };
  const assigned = { ...operator, assignmentDigest: '100e4662c3a8028578a97130f109cbfb90b35749ac686f3b1a05c9cc49cb620b' };
  const prefix = 'outlook_nom_b_fixture_operator.';
  const rows = [
    [8999620630, 'outlook_nom_b_devee_pilot_access.intent', {...enrollment,
      stateDigest: 'd77b9b741c41ec3a9f845a13d6f3e781a8e2726fa800f295f4c4727e3139dd66'}],
    [8999631892, 'outlook_nom_b_devee_pilot_access.result', {...enrollment,
      stateDigest: '15de2f1a09fde90409a017caa1c6282a8dca22efd8762af385fece01a3828234'}],
    [8999635070, prefix + 'grant.intent', {...operator, expiresAt: '2027-01-01T05:11:24.000Z',
      operatorDigest: 'd2f7400772de109b52168652a6cb42a26a1b61c3175f8cb80b02fbb83862aff7'}],
    [8999639483, prefix + 'grant.applied', assigned],
    [8999643053, 'outlook_nom_b_production_fixture.intent', {operationId: pin.fixtureOperationId,
      planHash: pin.fixturePlanHash, apexDigest: 'df03cf96d699946da3e758b1336d40b2dae886cc96e07d9e4388f69652164f55'}],
    [8999652849, prefix + 'revoke.requested', assigned],
    [8999656842, prefix + 'revoke.result', assigned],
  ];
  let previousHash = null;
  return rows.map(([id, event, data], sequence) => {
    const payload = {schemaVersion: 1, kind: 'fcos_rapid_release_event', manifestHash: pin.manifestHash,
      releaseId: pin.releaseId, event, data, previousHash, sequence};
    previousHash = digest(payload);
    return { id, sha: pin.candidateSha, environment: 'fcos-release-journal-v1', creator: {id: pin.actorId},
      payload: {...payload, recordHash: previousHash} };
  });
}
const audit = (rows, proposal = manifest) => collectRapidJournalState({
  pages: async () => [...rows].reverse(), manifest: proposal, actorIds: [pin.actorId],
});
const journal = (rows, overrides = {}) => new DeploymentJournal({
  github: {pages: async () => rows, candidateSha: nomBForwardLive.sha}, releaseId,
  manifestHash: digest(manifest), actorIds: [pin.actorId], handoverQualification: true,
  handoverControllerSha: successor, ...overrides,
});

test('only the exact seven original native receipts admit the cleanup handover', async () => {
  const rows = records();
  assert.equal(isOriginalNomBForwardDeveePendingChain(rows), true);
  assert.equal((await audit(rows)).unresolvedProduction, 0);
  await journal(rows).assertNoUnresolvedOtherRelease();
  for (const changed of [[], rows.slice(1), rows.slice(0, -1), [...rows, rows[6]],
    rows.with(2, {...rows[2], id: rows[2].id + 1}), rows.with(3, {...rows[3], sha: nomBForwardLive.sha}),
    rows.with(6, {...rows[6], environment: 'other'}), rows.with(1, {...rows[1], creator: {id: 1}}),
    rows.with(4, {...rows[4], payload: {...rows[4].payload, data: {...rows[4].payload.data, operationId: 'other'}}})]) {
    assert.equal(isOriginalNomBForwardDeveePendingChain(changed), false);
    await assert.rejects(audit(changed));
    await assert.rejects(journal(changed).assertNoUnresolvedOtherRelease());
  }
  const next = { ...rows[4].payload, sequence: 7, previousHash: pin.tailHash, event: 'outlook_nom_b_production_fixture.result' };
  delete next.recordHash;
  const advanced = [...rows, {...rows[4], id: 8999656843, payload: {...next, recordHash: digest(next)}}];
  await assert.rejects(audit(advanced), /ORIGINAL_CHANGED/);
  await assert.rejects(journal(advanced).assertNoUnresolvedOtherRelease(), /ORIGINAL_CHANGED/);
});

test('ordinary releases and unrelated pending operations retain their original holds', async () => {
  const rows = records();
  const normal = nomBForwardControllerQualificationId(successor);
  assert.equal((await audit(rows, {...manifest, releaseId: normal})).unresolvedProduction, 1);
  await assert.rejects(journal(rows, {releaseId: normal}).assertNoUnresolvedOtherRelease(), /UNRESOLVED/);
  await assert.rejects(journal(rows, {handoverQualification: false}).assertNoUnresolvedOtherRelease(), /UNRESOLVED/);
  const other = {...rows[0].payload, releaseId: 'another-release'};
  delete other.recordHash;
  const two = [...rows, {...rows[0], id: 99, payload: {...other, recordHash: digest(other)}}];
  assert.equal((await audit(two)).unresolvedProduction, 1);
  await assert.rejects(journal(two).assertNoUnresolvedOtherRelease(), /UNRESOLVED/);
});

test('the cleanup qualification binds a replacement SHA and the unchanged live application', async () => {
  const rows = records();
  assert.throws(() => nomBForwardDeveeClosureQualificationId(pin.controllerSha));
  assert.equal(isNomBForwardDeveeClosureQualification(releaseId), true);
  assert.equal(isNomBForwardDeveeClosureQualification(releaseId.slice(0, -1)), false);
  await assert.rejects(audit(rows, {...manifest, controllerSha: 'a'.repeat(40)}), /MISMATCH/);
  await assert.rejects(audit(rows, {...manifest, candidate: {sha: pin.candidateSha}}), /MISMATCH/);
  await assert.rejects(journal(rows, {handoverControllerSha: 'a'.repeat(40)}).assertNoUnresolvedOtherRelease(), /MISMATCH/);
  await assert.rejects(journal(rows, {github: {pages: async () => rows, candidateSha: pin.candidateSha}})
    .assertNoUnresolvedOtherRelease(), /MISMATCH/);
});
