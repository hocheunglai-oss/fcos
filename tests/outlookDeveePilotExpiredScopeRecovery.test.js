import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { assertOutlookDeveePilotCaseCleanup } from '../scripts/lib/rapid-release/outlook-devee-pilot-owner.mjs';
import { recoverOutlookDeveeExpiredScope } from '../scripts/lib/rapid-release/outlook-devee-expired-scope-recovery.mjs';
import { outlookDeveeTransactionPlan } from '../scripts/lib/rapid-release/outlook-devee-pilot-transaction.mjs';

const target = fcosSalesforceEnvironment('devee');
const plan = outlookDeveeTransactionPlan({
  orgId: target.orgId, actorId: '005HF000006ZAaXYAW', actorUsername: 'fcos-outlook-pilot@cosulich.com.hk.devee',
  fixturePlanHash: '5ff78f53d25078af6d835b444e813166158f8fa339c7c5746f55cdded86cac09',
  bridgeDigest: '636c048f51fcce500f84569fe77015d0e439875a07c98f82b0b363f25b0d3814',
  sourceKind: 'body', sourceDigest: '1d61ccfb490ac2768c05ad979b89cae28237c4f8eac3811b17b9fb3883027bd9',
  fileName: 'FCOS-DEVEE-synthetic-body-NOM-B.pdf', fileSize: 83509,
  fileSha256: 'f93d57ae211dcde82ebd11c6e2d1b5e03ad3f9cb30e2786d9f23df753b5ae0b4',
  expiresAt: Date.parse('2026-12-17T19:11:52.962Z'),
});
const id = 'a18HF000002VEf3YAG';
function fixture() {
  const row = { Id: id, Name: 'RollbackPilot', Organization_Id__c: plan.orgId, Actor_Id__c: plan.actorId,
    File_SHA256__c: plan.fileSha256, Stem_Digest__c: plan.hash, Expires_At__c: '2026-12-17T19:11:52.000Z', Nomination_Id__c: null };
  const chain = Array.from({ length: 14 }, () => ({ payload: { event: 'release.waiting' } }));
  chain.push({ id: 8642745440, payload: { event: 'outlook_devee_scope_create.intent', sequence: 14,
    recordHash: 'd1aab398b016d56c0d8472674d1657194b7becf56a60f69d6b6e961e7dfba85b',
    data: { operationId: plan.requestKey + ':scope-create', planHash: plan.hash } } });
  const records = [row];
  const transactions = [];
  let deletes = 0;
  const journal = {
    releaseId: 'outlook-devee-pilot-5ff78f53d25078af-8642393765', manifestHash: plan.fixturePlanHash, read: () => [...chain],
    append(event, data, { expectedPreviousHash }) {
      assert.equal(expectedPreviousHash, chain.at(-1).payload.recordHash);
      const payload = { event, data, previousHash: expectedPreviousHash, sequence: chain.length };
      const entry = { id: 8800000000 + chain.length, payload: { ...payload, recordHash: digest(payload) } };
      chain.push(entry);
      return entry;
    },
  };
  const provider = {
    readIdentity: () => ({ ...target, active: true, isAdmin: true }),
    readScopes: () => ({ totalSize: records.length, done: true, records: [...records] }),
    deleteScope(value) { assert.equal(value, id); deletes++; records.length = 0; return { id, success: true }; },
  };
  const transactionJournal = {
    releaseId: 'outlook-devee-transaction-' + plan.hash.slice(0, 24), manifestHash: plan.hash, read: () => [...transactions],
  };
  const options = { plan, journal, transactionJournal, provider, assertOwner: () => 'a'.repeat(64), now: () => plan.expiresAt };
  return { options, row, chain, records, transactions, deletes: () => deletes, run: () => recoverOutlookDeveeExpiredScope(options) };
}

test('recovery binds the original expired scope, deletes once and satisfies the existing cleanup gate', async () => {
  const f = fixture();
  const result = await f.run();
  assert.equal(result.payload.event, 'outlook_devee_scope_delete.result');
  assert.equal(result.payload.data.originalRunId, 50134462385);
  assert.equal(f.chain[15].payload.data.reconciled, true);
  assert.equal(f.chain[16].payload.event, 'outlook_devee_scope_delete.intent');
  assert.equal(result.payload.data.scopeId, id);
  assert.deepEqual(await f.run(), result);
  assert.equal(f.deletes(), 1);
  await assertOutlookDeveePilotCaseCleanup({ pages: async () => [] }, f.chain);
});

test('changed scope data, duplicates, unexpired plans, altered journals and a transaction prevent recovery', async () => {
  for (const change of [
    f => { f.row.Id = 'a18HF000002VEf4YAG'; },
    f => { f.row.Expires_At__c = '2026-12-17T19:11:53.000Z'; },
    f => { f.row.Actor_Id__c = '005HF000006ZAaYYAW'; },
    f => { f.row.Nomination_Id__c = 'a00000000000000AAA'; },
    f => { f.row.File_SHA256__c = 'f'.repeat(64); },
    f => { f.row.Stem_Digest__c = 'f'.repeat(64); },
    f => { f.records.push({ ...f.row }); },
    f => { f.options.now = () => plan.expiresAt - 1; },
    f => { f.options.plan = { ...plan, actorId: '005HF000006ZAaYYAW' }; },
    f => { f.options.transactionJournal.releaseId += '-other'; },
    f => { f.options.journal.releaseId += '-other'; },
    f => { f.chain[14].id++; },
    f => { f.chain[14].payload.recordHash = 'a'.repeat(64); },
    f => { f.chain.push({ payload: { event: 'release.waiting' } }); },
    f => { f.options.provider.readIdentity = () => ({ ...target, active: false, isAdmin: true }); },
    f => { f.transactions.push({}); },
    f => { f.options.assertOwner = () => null; },
  ]) {
    const f = fixture(); change(f);
    const initialLength = f.chain.length;
    await assert.rejects(f.run(), /OUTLOOK_EXPIRED_SCOPE_/);
    assert.equal(f.chain.length, initialLength);
    assert.equal(f.deletes(), 0);
  }
});

test('an acknowledged create result can resume cleanup without re-creating the scope', async () => {
  const f = fixture(), append = f.options.journal.append;
  f.options.journal.append = (...args) => { const result = append(...args); throw Error('lost create receipt ' + result.id); };
  await assert.rejects(f.run(), /lost create receipt/);
  assert.equal(f.chain.length, 16);
  f.options.journal.append = append;
  await f.run();
  assert.equal(f.deletes(), 1);
  assert.equal(f.chain.length, 18);
});

test('after a delete intent, only verified absence resolves uncertain provider effect', async () => {
  const f = fixture(), remove = f.options.provider.deleteScope;
  f.options.provider.deleteScope = () => { throw Error('provider response lost'); };
  await assert.rejects(f.run(), /provider response lost/);
  assert.equal(f.chain.length, 17);
  f.options.provider.deleteScope = remove;
  await assert.rejects(f.run(), /DELETE_OUTCOME_UNKNOWN/);
  assert.equal(f.deletes(), 0);
  f.records.length = 0;
  await f.run();
  assert.equal(f.deletes(), 0);
  assert.equal(f.chain.length, 18);
});

test('interruption after provider deletion only records its result on resume', async () => {
  const f = fixture(), remove = f.options.provider.deleteScope;
  f.options.provider.deleteScope = (...args) => { remove(...args); throw Error('after delete'); };
  await assert.rejects(f.run(), /after delete/);
  await f.run();
  assert.equal(f.deletes(), 1);
  assert.equal(f.chain.length, 18);
});
