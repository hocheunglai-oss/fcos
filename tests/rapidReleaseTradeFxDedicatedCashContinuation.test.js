import assert from 'node:assert/strict';
import test from 'node:test';
import { recordDedicatedCashWitness } from '../scripts/lib/rapid-release/trade-fx-dedicated-cash-continuation.mjs';

const witnessDigest = 'a'.repeat(64);
const event = 'trade_fx.dedicated_cash_witness_verified';

function fixture(overrides = {}) {
  const original = { runId: 47178379837, activationReceiptId: 8269662663, openedAt: '2026-12-03T21:34:29.973Z' };
  const manifest = { reportingActorHash: 'b'.repeat(64) };
  const staged = { id: 'dpl_Synthetic', buildId: 'c'.repeat(64) };
  const history = { manifest, staged, lastHash: 'd'.repeat(64), permissionScopeDigest: 'f'.repeat(64) };
  const calls = [];
  let receipt;
  const input = {
    original, history, closeoutRunId: 20,
    verifyLive: async () => calls.push('live'),
    probe: async (_, openedAt) => {
      calls.push('probe');
      assert.equal(openedAt, original.openedAt);
      return { deploymentId: staged.id, buildId: staged.buildId, witnessDigest, cashReportVerified: true, businessWrites: 0 };
    },
    approve: async () => calls.push('approval'),
    withPublicationLock: async (_, work) => { calls.push('lock'); return work(); },
    reread: async () => { calls.push('readback'); return { ...history, cashReceipt: receipt }; },
    append: async (data, head) => {
      calls.push('append');
      assert.equal(head, history.lastHash);
      receipt = { id: 80, payload: { event, data } };
      return receipt;
    },
    ...overrides,
  };
  return { input, calls, receipt: () => receipt };
}

test('no qualifying payment produces no receipt and takes no publication lock', async () => {
  const { input, calls } = fixture({ probe: async () => ({ pending: true }) });
  const result = await recordDedicatedCashWitness(input);
  assert.deepEqual(result, { state: 'awaiting_qualifying_cash_event', deploymentId: 'dpl_Synthetic', paymentWrites: 0 });
  assert.deepEqual(calls, ['live']);
});

test('a genuine proof appends only a digest linked to the original entry and the current reporter', async () => {
  const { input, calls, receipt } = fixture();
  const result = await recordDedicatedCashWitness(input);
  assert.equal(result.receiptId, 80);
  assert.equal(result.paymentWrites, 0);
  assert.deepEqual(calls, ['live', 'probe', 'lock', 'approval', 'readback', 'live', 'append']);
  const { data } = receipt().payload;
  assert.deepEqual(data.original, input.original);
  assert.equal(data.reporterRunId, 47611847764);
  assert.equal(data.reporterLiveReceiptId, 8321318771);
  assert.equal(data.witnessDigest, witnessDigest);
  assert.equal(data.continuationRunId, 20);
  assert.deepEqual(Object.keys(data).sort(), ['actorHash','buildId','businessWrites','continuationRunId','deploymentId',
    'manifestHash','original','permissionScopeDigest','reporterLiveReceiptId','reporterRunId','witnessDigest']);
  assert.equal((await recordDedicatedCashWitness({ ...input, history: { ...input.history, cashReceipt: receipt() } })).receiptId, 80);
  assert.equal(calls.filter(call => call === 'probe').length, 1);
  assert.equal(calls.filter(call => call === 'append').length, 1);
});

test('rejects a different deployment or a changed journal head without publishing', async () => {
  const invalid = fixture({ probe: async () => ({ cashReportVerified: true, businessWrites: 0, deploymentId: 'dpl_Other' }) });
  await assert.rejects(recordDedicatedCashWitness(invalid.input), { code: 'DEDICATED_CASH_WITNESS_UNVERIFIED' });
  const { input, calls } = fixture();
  input.reread = async () => ({ ...input.history, lastHash: 'e'.repeat(64) });
  await assert.rejects(recordDedicatedCashWitness(input), { code: 'DEDICATED_CASH_CONTINUATION_HISTORY_ADVANCED' });
  assert.ok(!calls.includes('append'));
});

test('adopts only an exact receipt after an uncertain acknowledgement, with one submission', async () => {
  const { input, calls } = fixture();
  const append = input.append;
  input.append = async (...args) => { await append(...args); throw new Error('lost acknowledgement'); };
  assert.equal((await recordDedicatedCashWitness(input)).receiptId, 80);
  assert.equal(calls.filter(call => call === 'append').length, 1);
  const unresolved = fixture();
  let submissions = 0;
  unresolved.input.append = async () => { ++submissions; throw new Error('lost acknowledgement'); };
  await assert.rejects(recordDedicatedCashWitness(unresolved.input), { code: 'DEDICATED_CASH_RECEIPT_REQUIRES_READBACK' });
  assert.equal(submissions, 1);
});
