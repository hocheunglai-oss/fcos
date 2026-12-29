import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { canonical, digest, requireCondition as check } from './contract.mjs';

const org = fcosSalesforceEnvironment('devee');
const actor = '005HF000006agBlYAI';
const originalHashes = ['09699b78814238ed457859edd937e000ae4e5aa1d945466cfab612bb9bb74adf', '93739d082cacc9e4e82354188ea4dc0f276555e5da9d364297a8825b46f3fc2f'];
const revisionApplicationSha = 'bf1fe71e8fcecc0bb2f1df92500e31a39f9ac67f';
export const revisionFixtureHashes = Object.freeze([
  '7063a685449a99e920f30994d8ced203b42a918d2808c6402bfc9e39559a5fca',
  originalHashes[1],
]);
const id = x => typeof x === 'string' && /^[A-Za-z0-9]{18}$/.test(x);
const keys = ['account', 'port', 'stemBody', 'stemPdf', 'stemOther', 'nomBody', 'nomPdf', 'nomOther', 'grantBody', 'grantPdf'];

// Persist this original plan before any write. A unique caller-generated nonce is
// part of each marker so an interrupted operation can only adopt its own rows.
export function planDeveeRollbackFixture({ nonce, date, issuedAt, expiresAt, recordTypes, applicationSha }) {
  check(/^[a-f0-9]{32}$/.test(nonce || '') && /^\d{4}-\d{2}-\d{2}$/.test(date || '')
    && new Date(date).toISOString().slice(0, 10) === date && Number.isSafeInteger(expiresAt)
    && Number.isSafeInteger(issuedAt) && expiresAt === issuedAt + 300000
    && recordTypes && ['account', 'stem', 'nomination'].every(k => id(recordTypes[k])), 'DEVEE_FIXTURE_PLAN_INVALID');
  check(applicationSha === undefined || applicationSha === revisionApplicationSha, 'DEVEE_FIXTURE_PLAN_INVALID');
  const revision = applicationSha === revisionApplicationSha;
  const hashes = revision ? revisionFixtureHashes : originalHashes;
  const fields = { version: revision ? 2 : 1, ...(revision ? {applicationSha} : {}), orgId: org.orgId, actorId: actor, nonce, date, issuedAt, expiresAt,
    recordTypes: { account: recordTypes.account, stem: recordTypes.stem, nomination: recordTypes.nomination }, hashes };
  return { ...fields, hash: digest(fields) };
}
function verifyPlan(plan) {
  check(plan && canonical(plan) === canonical(planDeveeRollbackFixture(plan)), 'DEVEE_FIXTURE_PLAN_CHANGED');
}
const marker = (plan, key) => `FCOS DEVEE JWT ROLLBACK ${plan.nonce} ${key}`;
// The reviewed endpoint compares nomination names literally. The exact STEM
// relationship distinguishes the duplicate-name control from the enrolled row.
const nominationMarker = label => 'FCOS DEVEE JWT ROLLBACK ' + (label === 'Pdf' ? 'PDF' : 'BODY');
function specs(plan, ids) {
  const common = { Account__c: ids.account, Port__c: ids.port };
  return {
    account: ['Account', { Name: marker(plan, 'account'), RecordTypeId: plan.recordTypes.account, Inactive_Suspended__c: false }],
    port: ['Port__c', { Name: marker(plan, 'port'), Port_Area__c: 'SINGAPORE', Country__c: 'SINGAPORE' }],
    ...Object.fromEntries(['Body', 'Pdf', 'Other'].flatMap(label => [
      ['stem' + label, ['STEM__c', { Name: marker(plan, label), ...common, RecordTypeId: plan.recordTypes.stem, Delivery_Date__c: plan.date }]],
      ['nom' + label, ['Nomination__c', { Name: nominationMarker(label), ...common, STEM__c: ids['stem' + label], RecordTypeId: plan.recordTypes.nomination, Expected_Delivery_Date__c: plan.date, Received__c: '🔴', Deprecated__c: false }]],
    ])),
    ...Object.fromEntries(['Body', 'Pdf'].map((label, i) => ['grant' + label, ['FCOS_NomB_Pilot_Scope__c', {
      Organization_Id__c: plan.orgId, Actor_Id__c: actor, OwnerId: actor, Nomination_Id__c: ids['nom' + label],
      File_SHA256__c: plan.hashes[i], Expires_At__c: new Date(plan.expiresAt).toISOString(),
    }]])),
  };
}
// Call only after persisting the plan and prior IDs. The caller must establish
// an empty marker preimage and journal an intent before each native submission.
export function deveeRollbackFixtureFields({ plan, key, ids = {}, now = Date.now() }) {
  verifyPlan(plan);
  check(keys.includes(key) && Object.keys(ids).every(k => keys.includes(k) && id(ids[k])), 'DEVEE_FIXTURE_FIELDS_INVALID');
  if (key.startsWith('grant')) check(now >= plan.issuedAt && now < plan.expiresAt, 'DEVEE_FIXTURE_GRANT_EXPIRED');
  const [type, fields] = specs(plan, ids)[key];
  check(Object.values(fields).every(v => v !== undefined), 'DEVEE_FIXTURE_DEPENDENCY_MISSING');
  return { type, fields };
}

// Each inventory is a complete query of the exact marker and parent STEM
// for nominations, or the exact grant scope for grants,
// including duplicates. Missing rows are permitted only for partial recovery.
export function reconcileDeveeRollbackFixture({ plan, inventories, persistedIds = {}, deletedIds = {} }) {
  verifyPlan(plan);
  check(inventories && Object.keys(persistedIds).every(k => keys.includes(k) && id(persistedIds[k]))
    && Object.entries(deletedIds).every(([k, v]) => persistedIds[k] === v), 'DEVEE_FIXTURE_INVENTORY_INVALID');
  const ids = {};
  for (const key of keys) {
    const inventory = inventories[key];
    check(inventory?.complete === true && Array.isArray(inventory.records) && inventory.records.length <= 1, 'DEVEE_FIXTURE_INVENTORY_INVALID');
    const row = inventory.records[0];
    if (!row) { check(!persistedIds[key] || deletedIds[key] === persistedIds[key], 'DEVEE_FIXTURE_PERSISTED_ROW_MISSING'); continue; }
    check(!deletedIds[key], 'DEVEE_FIXTURE_DELETED_ROW_PRESENT');
    const [type, fields] = specs(plan, ids)[key];
    check(id(row.Id) && row.type === type && Object.values(fields).every(v => v !== undefined)
      && Object.entries(fields).every(([k, v]) => row[k] === v)
      && (!persistedIds[key] || persistedIds[key] === row.Id), 'DEVEE_FIXTURE_ROW_MISMATCH');
    ids[key] = row.Id;
  }
  check(new Set(Object.values(ids)).size === Object.keys(ids).length, 'DEVEE_FIXTURE_DUPLICATE_ID');
  return { planHash: plan.hash, ids, complete: keys.every(k => ids[k]) };
}
// The caller must establish complete relationship inventories immediately before
// deletion and verify each native deletion/readback. No bulk delete is authorized.
export function prepareDeveeRollbackCleanup({ plan, inventories, persistedIds, deletedIds = {}, dependencies, identity }) {
  check(identity?.orgId === org.orgId && identity?.isSandbox === true && identity?.username === org.username
    && identity?.instanceUrl === org.instanceUrl && identity?.active === true && identity?.isAdmin === true, 'DEVEE_FIXTURE_IDENTITY_INVALID');
  const result = reconcileDeveeRollbackFixture({ plan, inventories, persistedIds, deletedIds });
  check(canonical({ ...result.ids, ...deletedIds }) === canonical(persistedIds), 'DEVEE_FIXTURE_IDS_NOT_PERSISTED');
  check(dependencies?.complete === true && Array.isArray(dependencies.records), 'DEVEE_FIXTURE_DEPENDENCIES_INVALID');
  const allowed = new Set(Object.values(result.ids));
  check(dependencies.records.every(r => allowed.has(r.id) && allowed.has(r.parentId)), 'DEVEE_FIXTURE_FOREIGN_DEPENDENCY');
  return { planHash: plan.hash, deleteOrder: [...keys].reverse().filter(k => result.ids[k]).map(k => ({ key: k, id: result.ids[k] })) };
}
