import test from 'node:test';
import assert from 'node:assert/strict';
import { deveeRollbackFixtureFields, planDeveeRollbackFixture } from '../scripts/lib/rapid-release/outlook-devee-rollback-fixture.mjs';
import { assertNoForeignFixtureDependencies, assertNoRollbackFixtureDependencies, cleanupRollbackFixtureApex, enrollRollbackFixtureApex,
  inventoryRollbackFixture, readFreshDeveeFixture } from '../scripts/lib/rapid-release/outlook-devee-rollback-native-data.mjs';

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

test('the exact Send Email action relationship checks stored mail without hiding schema drift', async () => {
  const outgoing = { childSObject: 'OutgoingEmail', field: 'RelatedToId', cascadeDelete: false,
    restrictedDelete: false, relationshipName: null };
  const steps = { childSObject: 'ProcessInstanceHistory', field: 'TargetObjectId', cascadeDelete: false,
    restrictedDelete: false, relationshipName: 'ProcessSteps' };
  const queries = [];
  const native = {
    describe: name => ({ name, childRelationships: [outgoing, steps] }),
    query(sql) {
      queries.push(sql);
      return sql.includes(' FROM EmailMessage ') ? [{ Id: makeId(100) }] : [];
    },
  };
  await assert.rejects(assertNoRollbackFixtureDependencies(native, plan, { account: ids.account }), /FOREIGN_FIXTURE_DEPENDENCY/u);
  assert.match(queries[0], /FROM EmailMessage WHERE RelatedToId IN/u);
  native.query = sql => { queries.push(sql); return []; };
  await assertNoRollbackFixtureDependencies(native, plan, { account: ids.account });
  assert.match(queries.at(-1), /FROM ProcessInstance WHERE TargetObjectId IN/u);
  outgoing.cascadeDelete = true;
  await assertNoRollbackFixtureDependencies(native, plan, { account: ids.account });
  assert.match(queries.at(-2), /FROM OutgoingEmail WHERE RelatedToId IN/u);
});

test('a named RecordActions query requires all original parents and complete empty child results', async () => {
  const native = {
    describe: name => ({ name, childRelationships: [{ childSObject: 'RecordAction', field: 'RecordId',
      relationshipName: 'RecordActions', cascadeDelete: true, restrictedDelete: false }] }),
    query(sql) {
      assert.match(sql, /SELECT Id,\(SELECT Id FROM RecordActions LIMIT 1\) FROM Account WHERE Id IN/u);
      return [{ Id: ids.account, RecordActions: null }];
    },
  };
  await assertNoRollbackFixtureDependencies(native, plan, { account: ids.account });
  await assert.rejects(assertNoRollbackFixtureDependencies({ ...native, query: () => [] }, plan,
    { account: ids.account }), /DEPENDENCY_PARENT_MISSING/u);
  await assert.rejects(assertNoRollbackFixtureDependencies({ ...native, query: () => [{ Id: ids.account }] }, plan,
    { account: ids.account }), /FOREIGN_FIXTURE_DEPENDENCY/u);
  await assert.rejects(assertNoRollbackFixtureDependencies({ ...native, query: () => [{ Id: ids.account,
    RecordActions: { done: true, totalSize: 1, records: [{ Id: makeId(95) }] } }] }, plan,
    { account: ids.account }), /FOREIGN_FIXTURE_DEPENDENCY/u);
});

test('Account social personas remain a required read and index-free event rows do not mask them', async () => {
  const describe = name => ({ name, childRelationships: [
    { childSObject: 'ProcessExceptionEvent', field: 'AttachedToId', relationshipName: null,
      cascadeDelete: false, restrictedDelete: false },
    { childSObject: 'SocialPersona', field: 'ParentId', relationshipName: 'Personas',
      cascadeDelete: true, restrictedDelete: false },
  ] });
  const native = {
    describe,
    query(sql) {
      assert.match(sql, /SELECT Id,\(SELECT Id FROM Personas LIMIT 1\)/u);
      return [{ Id: ids.account, Personas: null }];
    },
  };
  await assertNoRollbackFixtureDependencies(native, plan, { account: ids.account });
  await assert.rejects(assertNoRollbackFixtureDependencies({ ...native, query: () => [{ Id: ids.account }] },
    plan, { account: ids.account }), /FOREIGN_FIXTURE_DEPENDENCY/u);
});

test('fresh DEVEE inventory follows the owned graph through provider-generated names and expiry', () => {
  const actor = makeId(96);
  const fresh = planDeveeRollbackFixture({ ...plan, issuedAt: plan.issuedAt + 345, expiresAt: plan.expiresAt + 345 });
  const submittedAt = new Date(fresh.issuedAt + 30).toISOString();
  const createdAt = new Date(plan.issuedAt + 1000).toISOString();
  const data = {};
  for (const [key, Id] of Object.entries(ids)) {
    const { fields } = deveeRollbackFixtureFields({ plan: fresh, key, ids, now: fresh.issuedAt });
    data[key] = { ...fields, Id, CreatedById: actor, CreatedDate: createdAt };
  }
  data.port.Name = 'SINGAPORE';
  for (const [index, label] of ['Body', 'Pdf', 'Other'].entries()) data['stem' + label].Name = `HK262108${index}T -  - SINGAPORE`;
  for (const key of ['grantBody','grantPdf']) data[key].Expires_At__c = new Date(plan.expiresAt).toISOString();
  const native = {
    verifyIdentity() {},
    query(sql) {
      const type = / FROM ([A-Za-z_]+)/u.exec(sql)[1];
      if (type === 'User') return [{ Id: actor }];
      if (type === 'Account') return [data.account];
      if (type === 'Port__c') {
        assert.match(sql, new RegExp("WHERE Id='" + ids.port + "'"));
        return [data.port];
      }
      if (type === 'STEM__c') return [data.stemOther, data.stemBody, data.stemPdf];
      if (type === 'Nomination__c') return [data.nomPdf, data.nomOther, data.nomBody];
      assert.equal(type, 'FCOS_NomB_Pilot_Scope__c');
      return [data.grantPdf, data.grantBody];
    },
  };
  const result = readFreshDeveeFixture(native, fresh, { submittedAt });
  assert.deepEqual(result.ids, ids);
  assert.equal(result.complete, true);
  assert.equal(result.fields.port.Name, 'SINGAPORE');
  assert.equal(result.fields.grantBody.Expires_At__c, data.grantBody.Expires_At__c);
  const cleanup = cleanupRollbackFixtureApex(fresh, ids, { postimage: result });
  assert.ok(cleanup.includes("Name='HK2621080T -  - SINGAPORE'"));
  assert.ok(cleanup.includes("CreatedById='" + actor + "'"));
  assert.throws(() => readFreshDeveeFixture(native, fresh, { submittedAt, persistedIds: { ...ids, nomBody: ids.nomOther } }),
    /FRESH_POSTIMAGE_MISMATCH/u);
  data.nomOther.CreatedById = makeId(92);
  assert.throws(() => readFreshDeveeFixture(native, fresh, { submittedAt }), /FRESH_POSTIMAGE_MISMATCH/u);
});


test('async teardown inventory excludes only enrolled children across Salesforce API name casing', async () => {
  const groups = new Map([['STEM__c', [ids.stemBody]], ['Stem_Status__c', [makeId(92)]]]);
  const native = {
    describe: async type => ({ name: type.toUpperCase(), childRelationships: type === 'STEM__c'
      ? [{ childSObject: 'STEM_Status__c', field: 'STEM__c' }] : [] }),
    query: async sql => {
      assert.ok(sql.includes("Id NOT IN ('" + makeId(92) + "')"));
      assert.ok(sql.includes("STEM__c IN ('" + ids.stemBody + "')"));
      return [{ Id: makeId(93) }];
    },
  };
  await assert.rejects(() => assertNoForeignFixtureDependencies(native, groups), /FOREIGN_FIXTURE_DEPENDENCY/u);
  await assert.rejects(() => assertNoForeignFixtureDependencies(native,
    new Map([...groups, ['stem_status__c', [makeId(94)]]])), /INVALID_DELETE_ID/u);
});
