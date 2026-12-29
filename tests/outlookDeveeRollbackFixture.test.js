import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { deveeRollbackFixtureFields, planDeveeRollbackFixture, reconcileDeveeRollbackFixture, prepareDeveeRollbackCleanup, revisionFixtureHashes } from '../scripts/lib/rapid-release/outlook-devee-rollback-fixture.mjs';

const keys = ['account', 'port', 'stemBody', 'stemPdf', 'stemOther', 'nomBody', 'nomPdf', 'nomOther', 'grantBody', 'grantPdf'];
const makeId = n => String(n).padStart(18, '0');
const plan = planDeveeRollbackFixture({ nonce: 'a'.repeat(32), date: '2026-12-21', issuedAt: 1000000, expiresAt: 1300000,
  recordTypes: { account: makeId(91), stem: makeId(92), nomination: makeId(93) } });
const marker = key => `FCOS DEVEE JWT ROLLBACK ${plan.nonce} ${key}`;
const empty = () => Object.fromEntries(keys.map(k => [k, { complete: true, records: [] }]));
const account = { Id: makeId(1), type: 'Account', Name: marker('account'), RecordTypeId: makeId(91), Inactive_Suspended__c: false };
const port = { Id: makeId(2), type: 'Port__c', Name: marker('port'), Port_Area__c: 'SINGAPORE', Country__c: 'SINGAPORE' };
const identity = { ...fcosSalesforceEnvironment('devee'), active: true, isAdmin: true };

describe('DEVEE rollback fixture reconciliation', () => {
  it('adopts only the exact original partial marker and records IDs', () => {
    const inventories = empty(); inventories.account.records.push(account); inventories.port.records.push(port);
    const result = reconcileDeveeRollbackFixture({ plan, inventories });
    assert.deepEqual(result.ids, { account: account.Id, port: port.Id });
    assert.equal(result.complete, false);
    assert.throws(() => reconcileDeveeRollbackFixture({ plan: { ...plan, nonce: 'b'.repeat(32) }, inventories }), /DEVEE_FIXTURE_PLAN_CHANGED/u);
    inventories.account.records.push({ ...account, Id: makeId(3) });
    assert.throws(() => reconcileDeveeRollbackFixture({ plan, inventories }), /DEVEE_FIXTURE_INVENTORY_INVALID/u);
  });
  it('requires exact persisted IDs and complete clean dependency inventory before deletion', () => {
    const inventories = empty(); inventories.account.records.push(account); inventories.port.records.push(port);
    const persistedIds = { account: account.Id, port: port.Id };
    const args = { plan, inventories, persistedIds, identity, dependencies: { complete: true, records: [] } };
    assert.deepEqual(prepareDeveeRollbackCleanup(args).deleteOrder.map(r => r.key), ['port', 'account']);
    assert.throws(() => prepareDeveeRollbackCleanup({ ...args, dependencies: { complete: true, records: [{ id: makeId(8), parentId: account.Id }] } }), /DEVEE_FIXTURE_FOREIGN_DEPENDENCY/u);
    assert.throws(() => prepareDeveeRollbackCleanup({ ...args, persistedIds: { account: account.Id } }), /DEVEE_FIXTURE_IDS_NOT_PERSISTED/u);
    inventories.port.records = [];
    assert.throws(() => prepareDeveeRollbackCleanup(args), /DEVEE_FIXTURE_PERSISTED_ROW_MISSING/u);
    assert.deepEqual(prepareDeveeRollbackCleanup({ ...args, deletedIds: { port: port.Id } }).deleteOrder, [{ key: 'account', id: account.Id }]);
  });
  it('matches the deployed endpoint names while scoping equal names by distinct parent IDs', () => {
    const ids = { account: makeId(1), port: makeId(2), stemBody: makeId(3), stemPdf: makeId(4), stemOther: makeId(5) };
    const get = key => deveeRollbackFixtureFields({ plan, key, ids }).fields;
    assert.equal(get('nomBody').Name, 'FCOS DEVEE JWT ROLLBACK BODY');
    assert.equal(get('nomPdf').Name, 'FCOS DEVEE JWT ROLLBACK PDF');
    assert.equal(get('nomBody').Name, get('nomOther').Name);
    assert.notEqual(get('nomBody').STEM__c, get('nomOther').STEM__c);
  });
  it('pins a five-minute grant window', () => {
    assert.throws(() => planDeveeRollbackFixture({ ...plan, expiresAt: plan.expiresAt + 1 }), /DEVEE_FIXTURE_PLAN_INVALID/u);
  });
  it('binds only the reviewed PR 599 synthetic hash pair and preserves the original fixture plan', () => {
    const applicationSha = 'bf1fe71e8fcecc0bb2f1df92500e31a39f9ac67f';
    const revised = planDeveeRollbackFixture({ ...plan, applicationSha });
    assert.equal(plan.version, 1);
    assert.equal(revised.version, 2);
    assert.notEqual(revised.hash, plan.hash);
    assert.notEqual(revised.hashes[0], plan.hashes[0]);
    assert.equal(revised.hashes[1], plan.hashes[1]);
    const ids = { nomBody:makeId(10), nomPdf:makeId(11) };
    const [body, pdf] = ['grantBody','grantPdf'].map(key =>
      deveeRollbackFixtureFields({ plan:revised,key,ids,now:revised.issuedAt }).fields.File_SHA256__c);
    assert.deepEqual([body,pdf],revisionFixtureHashes);
    assert.throws(() => planDeveeRollbackFixture({ ...plan, applicationSha:'b'.repeat(40) }), /PLAN_INVALID/);
    assert.throws(() => deveeRollbackFixtureFields({
      plan:{ ...revised, hashes:plan.hashes },key:'grantBody',ids,now:revised.issuedAt,
    }), /PLAN_CHANGED/);
  });
});
