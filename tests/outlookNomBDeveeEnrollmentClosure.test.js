import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { collectRapidJournalState } from '../scripts/lib/rapid-release/handover-adapter.mjs';
import { closeExactExpiredDeveeEnrollment, isOriginalNomBDeveeEnrollmentChain,
  nomBDeveeClosureQualificationScope, nomBDeveeEnrollmentQualificationId, originalNomBDeveeEnrollment as pin }
  from '../scripts/lib/rapid-release/outlook-nom-b-forward-devee-closure-scope.mjs';

function harness() {
  const data = {
    runId: pin.runId, controllerReceipt: pin.ownerReceipt, phase: 'enroll',
    reviewDigest: 'b4f4f46ba1951aee1a49355228e50ac65d7c09791bbadf0e62d5ba7ed58df80b',
    configDigest: '20ee3996277c737092c41a781c3d0e287d592f6e1641238ac7ba897a20fde78c',
    operationId: '6917744d2b1255b19e8b7d9dc4e741f8d030a31599695010a4fb7f003dd2cfcf',
    stateDigest: 'd77b9b741c41ec3a9f845a13d6f3e781a8e2726fa800f295f4c4727e3139dd66',
  };
  const record = (id, event, data, previousHash, sequence) => {
    const payload = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: pin.releaseId,
      manifestHash: pin.manifestHash, sequence, previousHash, event, data };
    return { id, sha: pin.candidateSha, creator: { id: 265701760 }, environment: 'fcos-release-journal-v1',
      payload: { ...payload, recordHash: digest(payload) } };
  };
  const rows = [record(pin.intentId, 'outlook_nom_b_devee_pilot_access.intent', data, null, 0)];
  let reads = 0;
  const journal = {
    read: async () => structuredClone(rows),
    async append(event, data, { expectedPreviousHash }) {
      assert.equal(expectedPreviousHash, rows.at(-1).payload.recordHash);
      rows.push(record(pin.intentId + rows.length, event, data, expectedPreviousHash, rows.length));
    },
  };
  const args = { journal, assertCurrent: async () => {}, now: () => Date.parse(pin.expiresAt),
    async readClosedPreimage() { reads += 1; return data.stateDigest; } };
  return { args, rows, reads: () => reads };
}

test('the qualification admits only the original expired enrollment chain', () => {
  const { rows } = harness();
  const scope = nomBDeveeClosureQualificationScope(nomBDeveeEnrollmentQualificationId('a'.repeat(40)));
  assert.equal(scope.releaseId, pin.releaseId);
  assert.equal(scope.matches(rows), true);
  const changed = structuredClone(rows);
  changed[0].payload.data.phase = 'revoke';
  assert.equal(isOriginalNomBDeveeEnrollmentChain(changed), false);
  assert.equal(scope.matches([...rows, rows[0]]), false);
  assert.throws(() => nomBDeveeEnrollmentQualificationId(pin.controllerSha));
});

test('ordinary handovers still stop while the journal-only qualification admits the exact single intent', async () => {
  const { rows } = harness();
  const inspect = (releaseId, input = rows) => collectRapidJournalState({ pages: async () => input,
    qualification: { releaseId, manifestHash: 'b'.repeat(64) }, actorIds: [265701760] });
  const recovery = nomBDeveeEnrollmentQualificationId('a'.repeat(40));
  assert.equal((await inspect('other-handover')).unresolvedProduction, 1);
  assert.equal((await inspect(recovery)).unresolvedProduction, 0);
  await assert.rejects(inspect(recovery, []), /CLOSURE_QUALIFICATION_MISMATCH/);
  const wrongIntent = structuredClone(rows);
  wrongIntent[0].id++;
  await assert.rejects(inspect(recovery, wrongIntent), /CLOSURE_ORIGINAL_CHANGED/);
});

test('the journal-only close requires expiry and two exact closed postimages', async () => {
  const { args, rows } = harness();
  await assert.rejects(closeExactExpiredDeveeEnrollment({ ...args, now: () => Date.parse(pin.expiresAt) - 1 }), /REFUSED/);
  let reads = 0;
  await assert.rejects(closeExactExpiredDeveeEnrollment({ ...args, async readClosedPreimage() {
    return ++reads === 1 ? rows[0].payload.data.stateDigest : 'a'.repeat(64);
  } }), /REFUSED/);
  assert.equal(rows.length, 1);
});

test('closure records the original enrollment as unapplied and is idempotent after an interrupted terminal write', async () => {
  const { args, rows, reads } = harness();
  const append = args.journal.append;
  args.journal.append = async (...call) => {
    if (call[0] === 'release.terminated') throw new Error('lost terminal submission');
    return append(...call);
  };
  await assert.rejects(closeExactExpiredDeveeEnrollment(args), /lost terminal submission/);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].payload.data.outcome, 'not_applied');
  args.journal.append = append;
  const result = await closeExactExpiredDeveeEnrollment(args);
  assert.equal(reads(), 4);
  assert.equal(result.originalIntent, pin.intentId);
  assert.equal(result.signedFilingAccepted, false);
  assert.equal(result.salesforceWrites, 0);
  assert.equal(result.terminalReceipt, rows[2].id);
  assert.deepEqual(await closeExactExpiredDeveeEnrollment(args), result);
  assert.equal(rows.length, 3);
});
