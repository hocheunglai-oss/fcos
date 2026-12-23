import { requireCondition as check } from './contract.mjs';
import { deveeRollbackFixtureFields } from './outlook-devee-rollback-fixture.mjs';

const creator = '005HF000005Z2yYYAS';
export const historicalDeveeFixture = Object.freeze({
  planHash: 'c2a93a1f7c95e821f2419fdf0e2ccdd6be878feb2dc6aac3855520ba4afc6cd4',
  planReceipt: 8779534525,
  dataIntent: 8779571335,
  accessRevocationReceipt: 8779707122,
  chainHead: '06480934f718aedf79771012da836b04b0a61049408011142bd36963d191d4f6',
  controllerReceipt: 8779394195,
  controllerSha: '4278dcb747131634b432aca5461a3abfe1575756',
  ids: Object.freeze({
    account: '001HF00000R6Q1wYAF', port: 'a09HF0000091xQfYAI',
    stemBody: 'a0HHF00000QnXYX2A3', stemPdf: 'a0HHF00000QnXYY2A3', stemOther: 'a0HHF00000QnXYZ2A3',
    nomBody: 'a03HF00000LsJnyYAF', nomPdf: 'a03HF00000LsJnzYAF', nomOther: 'a03HF00000LsJo0YAF',
    grantBody: 'a18HF000002Vlr7YAC', grantPdf: 'a18HF000002Vlr8YAC',
  }),
});
export function isHistoricalDeveeFixtureCleanupChain(chain) {
  return chain.length === 13 && chain.at(-1)?.id === historicalDeveeFixture.accessRevocationReceipt
    && chain.at(-1).payload.recordHash === historicalDeveeFixture.chainHead
    && chain[7]?.id === historicalDeveeFixture.planReceipt
    && chain[10]?.id === historicalDeveeFixture.dataIntent;
}
const displayedNames = Object.freeze({
  port: 'SINGAPORE',
  stemBody: 'HK2621080T -  - SINGAPORE',
  stemPdf: 'HK2621081T -  - SINGAPORE',
  stemOther: 'HK2621082T -  - SINGAPORE',
});
const submittedAt = Date.parse('2026-12-23T03:25:38Z');

export function historicalDeveePostimage(plan, key) {
  check(plan?.hash === historicalDeveeFixture.planHash && Object.hasOwn(historicalDeveeFixture.ids, key),
    'DEVEE_ROLLBACK_HISTORICAL_FIXTURE_SCOPE_MISMATCH');
  const spec = deveeRollbackFixtureFields({ plan, key, ids: historicalDeveeFixture.ids, now: plan.issuedAt });
  const fields = { ...spec.fields };
  if (Object.hasOwn(displayedNames, key)) fields.Name = displayedNames[key];
  if (Object.hasOwn(fields, 'Expires_At__c')) {
    fields.Expires_At__c = new Date(Math.floor(plan.expiresAt / 1000) * 1000).toISOString();
  }
  return { id: historicalDeveeFixture.ids[key], type: spec.type, fields };
}

export function readHistoricalDeveeFixture(native, plan) {
  native.verifyIdentity();
  const ids = {};
  for (const key of Object.keys(historicalDeveeFixture.ids)) {
    const spec = historicalDeveePostimage(plan, key);
    const rows = native.query(`SELECT Id,CreatedById,CreatedDate,${Object.keys(spec.fields).join(',')} FROM ${spec.type} WHERE Id='${spec.id}' LIMIT 2`);
    if (rows.length === 0) continue;
    const [row] = rows;
    const created = Date.parse(row.CreatedDate);
    check(rows.length === 1 && row.Id === spec.id && row.CreatedById === creator
      && created >= submittedAt && created < plan.expiresAt
      && Object.entries(spec.fields).every(([field, value]) => field === 'Expires_At__c'
        ? Date.parse(row[field]) === Date.parse(value) : row[field] === value),
    'DEVEE_ROLLBACK_HISTORICAL_POSTIMAGE_MISMATCH');
    ids[key] = row.Id;
  }
  return { ids, complete: Object.keys(ids).length === Object.keys(historicalDeveeFixture.ids).length };
}

const treatedAsCascade = {
  Account: ['AccountHistory', 'AccountId', 'Histories', ['account']],
  STEM__c: ['STEM__History', 'ParentId', 'Histories', ['stemBody', 'stemPdf', 'stemOther']],
  FCOS_NomB_Pilot_Scope__c: ['FCOS_NomB_Pilot_Scope__Share', 'ParentId', 'Shares', ['grantBody', 'grantPdf']],
};

function verifyDeveeFixtureCascade(native, plan, type, relationship, parentIds, evidence) {
  const cascade = treatedAsCascade[type];
  if (!cascade || cascade[0] !== relationship.childSObject) return false;
  const [object, field, name, keys] = cascade;
  check(relationship.field === field && relationship.relationshipName === name
    && relationship.cascadeDelete === true && relationship.restrictedDelete === false,
  evidence.error);
  const allowedIds = keys.map(key => evidence.ids[key]);
  check(parentIds.length === allowedIds.length && new Set(parentIds).size === allowedIds.length
    && parentIds.every(id => /^[A-Za-z0-9]{18}$/u.test(id) && allowedIds.includes(id)),
  evidence.error);
  const selector = parentIds.map(id => `'${id}'`).join(',');
  const share = name === 'Shares';
  const fields = share ? 'RowCause,UserOrGroupId,AccessLevel' : 'CreatedById,CreatedDate';
  const rows = native.query(`SELECT ${field},${fields} FROM ${object} WHERE ${field} IN (${selector})`);
  check(rows.length === parentIds.length && new Set(rows.map(row => row[field])).size === parentIds.length
    && rows.every(row => parentIds.includes(row[field]) && (share
      ? row.RowCause === 'Owner' && row.UserOrGroupId === plan.actorId && row.AccessLevel === 'All'
      : row.CreatedById === evidence.creatorId && Date.parse(row.CreatedDate) >= evidence.created
        && Date.parse(row.CreatedDate) < plan.expiresAt)),
  evidence.error);
  return true;
}

export function verifyHistoricalDeveeCascade(native, plan, type, relationship, parentIds) {
  if (treatedAsCascade[type]?.[0] !== relationship.childSObject) return false;
  check(plan.hash === historicalDeveeFixture.planHash, 'DEVEE_ROLLBACK_HISTORICAL_CASCADE_MISMATCH');
  return verifyDeveeFixtureCascade(native, plan, type, relationship, parentIds, {
    ids: historicalDeveeFixture.ids, creatorId: creator, created: submittedAt, error: 'DEVEE_ROLLBACK_HISTORICAL_CASCADE_MISMATCH',
  });
}

export function verifyFreshDeveeCascade(native, plan, type, relationship, parentIds, postimage) {
  if (treatedAsCascade[type]?.[0] !== relationship.childSObject) return false;
  const created = Date.parse(postimage.createdAt);
  check(postimage.complete === true && /^[A-Za-z0-9]{18}$/u.test(postimage.creatorId)
    && created >= Math.floor(plan.issuedAt / 1000) * 1000 && created < plan.expiresAt,
  'DEVEE_ROLLBACK_FIXTURE_CASCADE_MISMATCH');
  return verifyDeveeFixtureCascade(native, plan, type, relationship, parentIds, { ...postimage, created, error: 'DEVEE_ROLLBACK_FIXTURE_CASCADE_MISMATCH' });
}
