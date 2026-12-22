import test from 'node:test';
import assert from 'node:assert/strict';
import { planDeveeRollbackFixture } from '../scripts/lib/rapid-release/outlook-devee-rollback-fixture.mjs';
import { assertNoRollbackFixtureDependencies, cleanupRollbackFixtureApex, enrollRollbackFixtureApex,
  inventoryRollbackFixture } from '../scripts/lib/rapid-release/outlook-devee-rollback-native-data.mjs';

const makeId = value => String(value).padStart(18, '0');
const keys = ['account', 'port', 'stemBody', 'stemPdf', 'stemOther', 'nomBody', 'nomPdf', 'nomOther', 'grantBody', 'grantPdf'];
const ids = Object.fromEntries(keys.map((key, index) => [key, makeId(index + 1)]));
const plan = planDeveeRollbackFixture({ nonce: 'f'.repeat(32), date: '2026-12-22',
  issuedAt: 1000000, expiresAt: 1300000, recordTypes: { account: makeId(91), stem: makeId(92), nomination: makeId(93) } });

test('the fixture transaction uses distinct exact parents and the fixed endpoint markers', () => {
  const source = enrollRollbackFixtureApex(plan);
  assert.match(source, /nomBody = new Nomination__c\(Name='FCOS DEVEE JWT ROLLBACK BODY'.*STEM__c=stemBody.Id/u);
  assert.match(source, /nomOther = new Nomination__c\(Name='FCOS DEVEE JWT ROLLBACK BODY'.*STEM__c=stemOther.Id/u);
  assert.match(source, /Nomination_Id__c=String.valueOf\(nomPdf.Id\)/u);
  assert.match(source, /finally \{ ContextManager.skipTriggers = originalSkip; \}/u);
  assert.throws(() => enrollRollbackFixtureApex({ ...plan, nonce: 'b'.repeat(32) }), /DEVEE_FIXTURE_PLAN_CHANGED/u);
});

test('cleanup is child-first and pins every generated delete to its exact ID and parent bindings', () => {
  const source = cleanupRollbackFixtureApex(plan, ids);
  assert.ok(source.indexOf('delete grantBody') < source.indexOf('delete nomBody'));
  assert.ok(source.indexOf('delete nomBody') < source.indexOf('delete stemBody'));
  assert.ok(source.indexOf('delete stemBody') < source.indexOf('delete account'));
  assert.ok(source.includes("WHERE Id='" + ids.nomBody + "' AND Name='FCOS DEVEE JWT ROLLBACK BODY'"));
  assert.ok(source.includes("STEM__c='" + ids.stemBody + "'"));
  assert.throws(() => cleanupRollbackFixtureApex(plan, { ...ids, nomBody: "' OR Id!=" }), /DEVEE_ROLLBACK_INVALID_DELETE_ID/u);
});

test('a foreign child blocks the exact deletion and an incomplete describe is refused', async () => {
  const native = {
    describe: type => ({ name: type, childRelationships: [{ childSObject: 'Nomination__c', field: 'STEM__c' }] }),
    query: sql => {
      assert.match(sql, /Id NOT IN/u);
      return [{ Id: makeId(100) }];
    },
  };
  await assert.rejects(() => assertNoRollbackFixtureDependencies(native, plan, ids), /FOREIGN_FIXTURE_DEPENDENCY/u);
  await assert.rejects(() => assertNoRollbackFixtureDependencies({ ...native, describe: () => ({}) }, plan, ids), /DEPENDENCY_UNKNOWN/u);
});

test('unrelated rows never become enrolled merely by a matching name', () => {
  const native = { verifyIdentity() {}, query: () => [] };
  assert.deepEqual(inventoryRollbackFixture(native, plan).ids, {});
  assert.throws(() => inventoryRollbackFixture(native, plan, { persistedIds: { account: ids.account } }), /PERSISTED_ROW_MISSING/u);
});

test('event streams and query-only views retain concrete dependency checks', async () => {
  const seen = [];
  const queries = await assertNoRollbackFixtureDependencies({
    describe: type => ({ name: type, childRelationships: type === 'Account' ? [
      { childSObject: 'AccountChangeEvent', field: 'ParentId', cascadeDelete: false, restrictedDelete: false, relationshipName: null },
      { childSObject: 'OrdinaryChild__c', field: 'ParentId', cascadeDelete: false, restrictedDelete: false, relationshipName: null },
      { childSObject: 'AttachedContentDocument', field: 'LinkedEntityId', cascadeDelete: true, restrictedDelete: false },
      { childSObject: 'OpenActivity', field: 'PrimaryAccountId' },
    ] : [] }),
    assertNoDependencies(rows) { seen.push(...rows); },
  }, plan, { account: ids.account });
  assert.equal(queries, undefined);
  assert.deepEqual(seen.map(sql => sql.split(' ')[3]), ['OrdinaryChild__c', 'ContentDocumentLink', 'Task', 'Event']);
});
