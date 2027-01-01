import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { requireCondition as check } from './contract.mjs';
import { deveeRollbackFixtureFields, reconcileDeveeRollbackFixture } from './outlook-devee-rollback-fixture.mjs';
import { historicalDeveePostimage, verifyFreshDeveeCascade, verifyHistoricalDeveeCascade } from './outlook-devee-rollback-historical-fixture.mjs';

const org = fcosSalesforceEnvironment('devee');
const groups = ['Body', 'Pdf', 'Other'];
const fixtureKeys = ['account', 'port', ...groups.map(key => 'stem' + key), ...groups.map(key => 'nom' + key), 'grantBody', 'grantPdf'];
const id = value => typeof value === 'string' && /^[a-zA-Z0-9]{18}$/u.test(value);
const identifier = value => typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_]*$/u.test(value);
const apexString = value => {
  check(typeof value === 'string' && !/[\r\n'\\]/u.test(value), 'DEVEE_ROLLBACK_UNSAFE_FIXTURE_VALUE');
  return "'" + value + "'";
};
const guard = `System.assertEquals(Id.valueOf('${org.orgId}'), Id.valueOf(UserInfo.getOrganizationId()));
System.assertEquals('${org.username}', UserInfo.getUserName());
System.assert([SELECT IsSandbox FROM Organization LIMIT 1].IsSandbox);`;
const noAutomation = `System.assertEquals(0, Limits.getEmailInvocations());
System.assertEquals(0, Limits.getQueueableJobs());
System.assertEquals(0, Limits.getFutureCalls());
System.assertEquals(0, Limits.getCallouts());`;

export function readRollbackFixtureRecordTypes(native) {
  native.verifyIdentity();
  const keys = [['account', 'Account', 'Buyer_Supplier'], ['stem', 'STEM__c', 'Originated'],
    ['nomination', 'Nomination__c', 'Buyer']];
  return Object.fromEntries(keys.map(([key, type, developerName]) => {
    const rows = native.query(`SELECT Id FROM RecordType WHERE SobjectType='${type}' AND DeveloperName='${developerName}' AND IsActive=true LIMIT 2`);
    check(rows.length === 1 && id(rows[0].Id), 'DEVEE_ROLLBACK_FIXTURE_RECORD_TYPE_MISMATCH');
    return [key, rows[0].Id];
  }));
}

function expectedSpec(plan, key, ids) {
  if (key.startsWith('stem') && !(ids.account && ids.port)) return null;
  if (key.startsWith('nom') && !ids['stem' + key.slice(3)]) return null;
  if (key.startsWith('grant') && !ids['nom' + key.slice(5)]) return null;
  return deveeRollbackFixtureFields({ plan, key, ids, now: plan.issuedAt });
}

export function inventoryRollbackFixture(native, plan, { persistedIds = {}, deletedIds = {} } = {}) {
  native.verifyIdentity();
  const inventories = {}, ids = {};
  for (const key of fixtureKeys) {
    const spec = expectedSpec(plan, key, ids);
    if (!spec) {
      inventories[key] = { complete: true, records: [] };
      continue;
    }
    const fields = Object.keys(spec.fields);
    const selectors = key.startsWith('grant') ? ['Actor_Id__c', 'Nomination_Id__c']
      : key.startsWith('nom') ? ['Name', 'STEM__c'] : ['Name'];
    const where = selectors.map(field => field + '=' + apexString(spec.fields[field])).join(' AND ');
    const records = native.query(`SELECT Id,${fields.join(',')} FROM ${spec.type} WHERE ${where} LIMIT 2`);
    inventories[key] = { complete: true, records: records.map(row => ({
      ...row, type: spec.type,
      ...(row.Expires_At__c ? { Expires_At__c: new Date(row.Expires_At__c).toISOString() } : {}),
    })) };
    if (records.length === 1) ids[key] = records[0].Id;
  }
  return reconcileDeveeRollbackFixture({ plan, inventories, persistedIds, deletedIds });
}

// DEVEE renames newly inserted ports and STEMs. Locate them through the
// nonce-bearing Account and exact relationships instead of their input names.
export function readFreshDeveeFixture(native, plan, { submittedAt, persistedIds = {} } = {}) {
  native.verifyIdentity();
  const exact = (rows, count) => {
    check(rows.length === count && rows.every(row => id(row.Id))
      && new Set(rows.map(row => row.Id)).size === count, 'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
    return rows;
  };
  const accountSpec = expectedSpec(plan, 'account', {});
  const [account, duplicate] = native.query(
    `SELECT Id,CreatedById,CreatedDate,Name,RecordTypeId,Inactive_Suspended__c FROM Account WHERE Name=${apexString(accountSpec.fields.Name)} LIMIT 2`);
  check(!duplicate, 'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
  if (!account) {
    check(!Object.keys(persistedIds).length, 'DEVEE_FIXTURE_PERSISTED_ROW_MISSING');
    return { ids: {}, complete: false };
  }
  const from = Math.floor(Date.parse(submittedAt) / 1000) * 1000;
  check(Number.isFinite(from) && from >= Math.floor(plan.issuedAt / 1000) * 1000 && from < plan.expiresAt,
    'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
  const [creator] = exact(native.query(`SELECT Id FROM User WHERE Username=${apexString(org.username)} AND IsActive=true LIMIT 2`), 1);
  const created = Date.parse(account.CreatedDate);
  const belongs = row => row.CreatedById === creator.Id && Date.parse(row.CreatedDate) >= created
    && Date.parse(row.CreatedDate) < plan.expiresAt;
  check(created >= from && belongs(account) && id(account.Id), 'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
  const audit = 'Id,CreatedById,CreatedDate';
  const stems = exact(native.query(`SELECT ${audit},Name,Account__c,Port__c,RecordTypeId,Delivery_Date__c FROM STEM__c WHERE Account__c=${apexString(account.Id)} LIMIT 4`), 3);
  const portId = stems[0].Port__c;
  check(id(portId) && stems.every(stem => stem.Port__c === portId), 'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
  const [port] = exact(native.query(`SELECT ${audit},Name,Port_Area__c,Country__c FROM Port__c WHERE Id=${apexString(portId)} LIMIT 2`), 1);
  const nominations = exact(native.query(`SELECT ${audit},Name,Account__c,Port__c,STEM__c,RecordTypeId,Expected_Delivery_Date__c,Received__c,Deprecated__c FROM Nomination__c WHERE STEM__c IN (${stems.map(stem => apexString(stem.Id)).join(',')}) LIMIT 4`), 3);
  check(new Set(nominations.map(row => row.STEM__c)).size === 3, 'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
  const scopes = exact(native.query(`SELECT ${audit},Organization_Id__c,Actor_Id__c,OwnerId,Nomination_Id__c,File_SHA256__c,Expires_At__c FROM FCOS_NomB_Pilot_Scope__c WHERE Actor_Id__c=${apexString(plan.actorId)} LIMIT 3`), 2);
  const grantBody = scopes.find(row => row.File_SHA256__c === plan.hashes[0]);
  const grantPdf = scopes.find(row => row.File_SHA256__c === plan.hashes[1]);
  check(grantBody && grantPdf && grantBody.Nomination_Id__c !== grantPdf.Nomination_Id__c,
    'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
  const mapped = { account, port, grantBody, grantPdf };
  for (const label of groups) {
    const nomination = nominations.find(row => label === 'Other'
      ? !scopes.some(scope => scope.Nomination_Id__c === row.Id) : row.Id === mapped['grant' + label].Nomination_Id__c);
    const stem = stems.find(row => row.Id === nomination?.STEM__c);
    check(nomination && stem, 'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
    mapped['nom' + label] = nomination;
    mapped['stem' + label] = stem;
  }
  const ids = Object.fromEntries(fixtureKeys.map(key => [key, mapped[key].Id]));
  check(new Set(Object.values(ids)).size === fixtureKeys.length
    && Object.entries(persistedIds).every(([key, value]) => ids[key] === value), 'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
  const fields = {};
  for (const key of fixtureKeys) {
    const row = mapped[key];
    const spec = expectedSpec(plan, key, ids);
    const expected = { ...spec.fields };
    check(belongs(row), 'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
    if (key === 'port') expected.Name = expected.Port_Area__c;
    if (key.startsWith('stem')) {
      check(/^HK[0-9]{7}T -  - SINGAPORE$/u.test(row.Name), 'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
      expected.Name = row.Name;
    }
    if (key.startsWith('grant')) expected.Expires_At__c = new Date(Math.floor(plan.expiresAt / 1000) * 1000).toISOString();
    check(Object.entries(expected).every(([field, value]) =>
      field === 'Expires_At__c' ? Date.parse(row[field]) === Date.parse(value) : row[field] === value),
    'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
    fields[key] = expected;
  }
  return { ids, fields, complete: true, creatorId: creator.Id, createdAt: account.CreatedDate };
}

export function enrollRollbackFixtureApex(plan) {
  const placeholder = 'A'.repeat(18);
  const ids = Object.fromEntries(fixtureKeys.map(key => [key, placeholder]));
  const references = { Account__c: field => 'account.Id', Port__c: field => 'port.Id',
    STEM__c: key => 'stem' + key.slice(3) + '.Id',
    Nomination_Id__c: key => 'String.valueOf(nom' + key.slice(5) + '.Id)' };
  const lines = fixtureKeys.map(key => {
    const { type, fields } = expectedSpec(plan, key, ids);
    const values = Object.entries(fields).map(([field, value]) => {
      let expression;
      if (references[field]) expression = references[field](key);
      else if (typeof value === 'boolean') expression = String(value);
      else if (field === 'Expires_At__c') expression = 'Datetime.newInstance(' + plan.expiresAt + 'L)';
      else if (field.endsWith('Date__c')) expression = 'Date.valueOf(' + apexString(value) + ')';
      else expression = apexString(value);
      return field + '=' + expression;
    });
    return `${type} ${key} = new ${type}(${values.join(',')}); insert ${key};`;
  });
  return `${guard}
System.assert(Datetime.now().getTime() < ${plan.expiresAt}L);
System.assertEquals(0,[SELECT count() FROM Account WHERE Name=${apexString(expectedSpec(plan,'account',ids).fields.Name)}]);
System.assertEquals(0,[SELECT count() FROM Port__c WHERE Name=${apexString(expectedSpec(plan,'port',ids).fields.Name)}]);
Boolean originalSkip = ContextManager.skipTriggers;
try {
    ContextManager.skipTriggers = true;
    ${lines.join('\n')}
    ${noAutomation}
} finally { ContextManager.skipTriggers = originalSkip; }`;
}

// Describe can expose event streams and convenience views alongside actual
// deletable records. The named views below are projections of the checked
// underlying records. All other unqueryable relations keep deletion blocked.
const fileViews = new Map([
  ['AttachedContentDocument', [['ContentDocumentLink', 'LinkedEntityId']]],
  ['AttachedContentNote', [['ContentDocumentLink', 'LinkedEntityId']]],
  ['CombinedAttachment', [['ContentDocumentLink', 'LinkedEntityId'], ['Attachment', 'ParentId'], ['Note', 'ParentId']]],
  ['NoteAndAttachment', [['Attachment', 'ParentId'], ['Note', 'ParentId']]],
]);

function dependencySelectors(relationship, type) {
  const { childSObject: child, field, cascadeDelete, restrictedDelete, relationshipName } = relationship;
  check(identifier(child) && identifier(field), 'DEVEE_ROLLBACK_DELETE_DEPENDENCY_UNKNOWN');
  const providerEvent = child.endsWith('ChangeEvent') || child === 'FlowExecutionErrorEvent'
    || (child === 'ProcessExceptionEvent' && field === 'AttachedToId');
  if (providerEvent && cascadeDelete === false && restrictedDelete === false && relationshipName === null) return [];
  if (child === 'OutgoingEmail' && field === 'RelatedToId' && ['Account', 'STEM__c', 'Nomination__c'].includes(type)
    && cascadeDelete === false && restrictedDelete === false && relationshipName === null) {
    // The internal Send Email action input has no query operation. Check
    // stored mail, including drafts visible to the administrator, by exact ID.
    return [['EmailMessage', 'RelatedToId']];
  }
  if (child === 'ProcessInstanceHistory' && field === 'TargetObjectId'
    && cascadeDelete === false && restrictedDelete === false && relationshipName === 'ProcessSteps') {
    return [['ProcessInstance', 'TargetObjectId']];
  }
  if (fileViews.has(child)) {
    check(['LinkedEntityId', 'ParentId'].includes(field), 'DEVEE_ROLLBACK_DELETE_DEPENDENCY_UNKNOWN');
    return fileViews.get(child);
  }
  if (['ActivityHistory','OpenActivity'].includes(child)) {
    const via = type === 'Account' && ['AccountId','PrimaryAccountId'].includes(field) ? 'AccountId' : field;
    check(['AccountId','WhoId','WhatId'].includes(via), 'DEVEE_ROLLBACK_DELETE_DEPENDENCY_UNKNOWN');
    return [['Task', via], ['Event', via]];
  }
  return [[child, field]];
}

export async function assertNoRollbackFixtureDependencies(native, plan, ids, { preflight = false, historicalCleanup = false, postimage } = {}) {
  const groupsByType = new Map();
  for (const key of fixtureKeys) {
    if (!ids[key]) continue;
    check(id(ids[key]), 'DEVEE_ROLLBACK_INVALID_DELETE_ID');
    const spec = expectedSpec(plan, key, ids);
    check(spec, 'DEVEE_ROLLBACK_DELETE_DEPENDENCY_UNKNOWN');
    const list = groupsByType.get(spec.type) ?? [];
    list.push(ids[key]);
    groupsByType.set(spec.type, list);
  }
  return assertNoForeignFixtureDependencies(native, groupsByType, { preflight,
    acceptsRelationship: (type, relationship, parentIds) =>
      (historicalCleanup && verifyHistoricalDeveeCascade(native, plan, type, relationship, parentIds))
      || (postimage && verifyFreshDeveeCascade(native, plan, type, relationship, parentIds, postimage)),
  });
}

export async function assertNoForeignFixtureDependencies(native, groupsByType, { preflight = false,
  acceptsRelationship = () => false } = {}) {
  const queries = [];
  const idsByCanonicalType = new Map();
  for (const [type, parentIds] of groupsByType) {
    check(identifier(type) && Array.isArray(parentIds) && parentIds.length && parentIds.every(id)
      && new Set(parentIds).size === parentIds.length, 'DEVEE_ROLLBACK_INVALID_DELETE_ID');
    const canonicalType = type.toLowerCase();
    check(!idsByCanonicalType.has(canonicalType), 'DEVEE_ROLLBACK_INVALID_DELETE_ID');
    idsByCanonicalType.set(canonicalType, parentIds);
  }
  for (const [type, parentIds] of groupsByType) {
    const description = await native.describe(type);
    check(description?.name?.toLowerCase() === type.toLowerCase() && Array.isArray(description.childRelationships),
      'DEVEE_ROLLBACK_DELETE_DEPENDENCY_UNKNOWN');
    for (const relationship of description.childRelationships) {
      if (relationship.deprecatedAndHidden === true) continue;
      if (acceptsRelationship(type, relationship, parentIds)) continue;
      const named = [
        ['RecordAction', 'RecordId', 'RecordActions'],
        ...(type === 'Account' ? [['SocialPersona', 'ParentId', 'Personas']] : []),
      ].find(([child, field, name]) => relationship.childSObject === child && relationship.field === field
        && relationship.relationshipName === name && relationship.cascadeDelete === true
        && relationship.restrictedDelete === false)?.[2];
      if (named) {
        const whereIds = parentIds.map(apexString).join(',');
        const records = await native.query(`SELECT Id,(SELECT Id FROM ${named} LIMIT 1) FROM ${type} WHERE Id IN (${whereIds})`);
        check(preflight ? records.length === 0 : records.length === parentIds.length
          && new Set(records.map(row => row.Id)).size === parentIds.length
          && records.every(row => parentIds.includes(row.Id)), 'DEVEE_ROLLBACK_DEPENDENCY_PARENT_MISSING');
        check(records.every(row => {
          const child = row[named];
          return Object.hasOwn(row, named) && (child === null
            || (child?.done === true && child.totalSize === 0 && child.records?.length === 0));
        }), 'DEVEE_ROLLBACK_FOREIGN_FIXTURE_DEPENDENCY');
        continue;
      }
      for (const [child, field] of dependencySelectors(relationship, type)) {
        const own = idsByCanonicalType.get(child.toLowerCase()) ?? [];
        const where = `${field} IN (${parentIds.map(apexString).join(',')})`
          + (own.length ? ` AND Id NOT IN (${own.map(apexString).join(',')})` : '');
        queries.push(`SELECT Id FROM ${child} WHERE ${where} LIMIT 1`);
      }
    }
  }
  if (typeof native.assertNoDependencies === 'function') {
    await native.assertNoDependencies(queries);
  } else {
    for (const query of queries) check((await native.query(query)).length === 0, 'DEVEE_ROLLBACK_FOREIGN_FIXTURE_DEPENDENCY');
  }
}

export function cleanupRollbackFixtureApex(plan, ids, { historicalCleanup = false, postimage } = {}) {
  check(Object.values(ids).every(id), 'DEVEE_ROLLBACK_INVALID_DELETE_ID');
  const actions = [...fixtureKeys].reverse().filter(key => ids[key]).map(key => {
    const spec = historicalCleanup ? historicalDeveePostimage(plan, key) : expectedSpec(plan, key, ids);
    check(!historicalCleanup || ids[key] === spec.id, 'DEVEE_ROLLBACK_HISTORICAL_FIXTURE_SCOPE_MISMATCH');
    const { type } = spec;
    const fields = postimage ? { ...spec.fields, ...postimage.fields[key], CreatedById: postimage.creatorId } : spec.fields;
    check(!postimage || (postimage.complete === true && id(postimage.creatorId) && postimage.ids[key] === ids[key]),
      'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
    check(id(ids[key]), 'DEVEE_ROLLBACK_INVALID_DELETE_ID');
    const constraints = Object.entries(fields).filter(([field]) =>
      ['Name', 'STEM__c', 'Account__c', 'Port__c', 'Actor_Id__c', 'Organization_Id__c',
        'Nomination_Id__c', 'File_SHA256__c', 'OwnerId', 'CreatedById'].includes(field))
      .map(([field, value]) => field + '=' + apexString(value));
    return `List<${type}> ${key} = [SELECT Id FROM ${type} WHERE Id='${ids[key]}' AND ${constraints.join(' AND ')} FOR UPDATE];
System.assertEquals(1,${key}.size()); delete ${key};`;
  });
  check(actions.length > 0, 'DEVEE_ROLLBACK_EMPTY_DELETE');
  return `${guard}
Boolean originalSkip = ContextManager.skipTriggers;
try {
    ContextManager.skipTriggers = true;
    ${actions.join('\n')}
    ${noAutomation}
} finally { ContextManager.skipTriggers = originalSkip; }`;
}
