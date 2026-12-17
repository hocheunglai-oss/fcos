import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { outlookDeveeTransactionPlan } from './outlook-devee-pilot-transaction.mjs';

const target = fcosSalesforceEnvironment('devee');
const pilot = 'fcos-outlook-pilot@cosulich.com.hk.devee';
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9]{18}$/.test(value);
const events = { create: 'outlook_devee_scope_create.intent', created: 'outlook_devee_scope_create.result', delete: 'outlook_devee_scope_delete.intent', deleted: 'outlook_devee_scope_delete.result' };

function verifiedPlan(input) {
  const plan = outlookDeveeTransactionPlan(input);
  check(input.hash === plan.hash && input.requestKey === plan.requestKey, 'OUTLOOK_SCOPE_PLAN_CHANGED');
  return plan;
}
function fields(plan) {
  return { Name: 'RollbackPilot', Organization_Id__c: plan.orgId, Actor_Id__c: plan.actorId,
    File_SHA256__c: plan.fileSha256, Stem_Digest__c: plan.hash,
    Expires_At__c: new Date(plan.expiresAt).toISOString(), Nomination_Id__c: null };
}
function matches(row, plan) {
  const expected = fields(plan);
  return row && validId(row.Id) && Object.entries(expected).every(([key, value]) =>
    key === 'Nomination_Id__c' ? row[key] == null : row[key] === value);
}
async function verifyTarget(provider, plan, cleanup = false) {
  const identity = await provider.readIdentity();
  check(identity?.orgId === target.orgId && identity.instanceUrl === target.instanceUrl && identity.username === target.username
    && identity.isSandbox === true && identity.active === true && identity.isAdmin === true, 'OUTLOOK_SCOPE_ADMIN_INVALID');
  if (cleanup) return;
  const [actor, bridge] = await Promise.all([provider.readPilot(), provider.readBridgeDigest()]);
  check(actor?.id === plan.actorId && actor.username === pilot && actor.active === true && actor.isAdmin === false,
    'OUTLOOK_SCOPE_PILOT_INVALID');
  check(bridge === plan.bridgeDigest, 'OUTLOOK_SCOPE_BRIDGE_CHANGED');
}
async function scopes(provider) {
  const result = await provider.readScopes();
  check(result?.done === true && Array.isArray(result.records) && result.totalSize === result.records.length,
    'OUTLOOK_SCOPE_INVENTORY_INVALID');
  return result.records;
}
function history(chain, plan) {
  check(Array.isArray(chain), 'OUTLOOK_SCOPE_JOURNAL_INVALID');
  const rows = chain.filter(r => [plan.requestKey + ':scope-create', plan.requestKey + ':scope-delete'].includes(r?.payload?.data?.operationId) && Object.values(events).includes(r.payload.event));
  for (const event of Object.values(events)) check(rows.filter(r => r.payload.event === event).length <= 1, 'OUTLOOK_SCOPE_JOURNAL_DUPLICATE');
  for (const row of rows) check(row.payload.data.planHash === plan.hash, 'OUTLOOK_SCOPE_JOURNAL_PLAN_CHANGED');
  const get = event => rows.find(r => r.payload.event === event);
  const state = { intent: get(events.create), created: get(events.created), deletion: get(events.delete), deleted: get(events.deleted) };
  check((!state.created || state.intent) && (!state.deletion || state.created) && (!state.deleted || state.deletion), 'OUTLOOK_SCOPE_JOURNAL_SEQUENCE_INVALID');
  return state;
}
async function append(journal, chain, event, data, assertOwner) {
  const ownerDigest = await assertOwner();
  check(isDigest(ownerDigest), 'OUTLOOK_SCOPE_OWNER_INVALID');
  return journal.append(event, { ...data, ownerDigest }, { expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null });
}
const data = (plan, action = 'create') => ({ operationId: plan.requestKey + ':scope-' + action, planHash: plan.hash });

// A pending create is never submitted again. Explicit reconciliation binds only
// a unique exact row observed in the original zero-row inventory scope.
export async function armOutlookDeveePilotScope({ plan: input, assertOwner, journal, provider, now = Date.now, reconcile = false }) {
  const plan = verifiedPlan(input);
  await verifyTarget(provider, plan, reconcile);
  let chain = await journal.read();
  let state = history(chain, plan);
  check(!state.deletion && !state.deleted, 'OUTLOOK_SCOPE_ALREADY_CLOSED');
  let rows = await scopes(provider);
  if (state.created) {
    check(rows.length === 1 && matches(rows[0], plan) && rows[0].Id === state.created.payload.data.scopeId,
      'OUTLOOK_SCOPE_READBACK_MISMATCH');
  } else if (state.intent) {
    check(reconcile && rows.length === 1 && matches(rows[0], plan), 'OUTLOOK_SCOPE_CREATE_OUTCOME_UNKNOWN');
    await append(journal, chain, events.created, { ...data(plan), scopeId: rows[0].Id, reconciled: true }, assertOwner);
  } else {
    check(!reconcile, 'OUTLOOK_SCOPE_RECONCILIATION_WITHOUT_INTENT');
    check(now() < plan.expiresAt && plan.expiresAt <= now() + 900000, 'OUTLOOK_SCOPE_EXPIRED');
    check(rows.length === 0, 'OUTLOOK_SCOPE_PREIMAGE_NOT_EMPTY');
    const recorded = await append(journal, chain, events.create, { ...data(plan), fieldsDigest: digest(fields(plan)) }, assertOwner);
    // Recheck ownership immediately before the sole native submission.
    check(isDigest(await assertOwner()), 'OUTLOOK_SCOPE_OWNER_INVALID');
    check(now() < plan.expiresAt, 'OUTLOOK_SCOPE_EXPIRED');
    const response = await provider.createScope(fields(plan));
    check(validId(response?.id) && response.success === true, 'OUTLOOK_SCOPE_CREATE_OUTCOME_UNKNOWN');
    rows = await scopes(provider);
    check(rows.length === 1 && matches(rows[0], plan) && rows[0].Id === response.id, 'OUTLOOK_SCOPE_READBACK_MISMATCH');
    await append(journal, [recorded], events.created, { ...data(plan), scopeId: response.id, reconciled: false }, assertOwner);
  }
  if (reconcile) return { scopeId: rows[0].Id, reconciled: true };
  return enrollmentReadback(plan, rows[0].Id);
}

function enrollmentReadback(plan, scopeId) {
  return { orgId: plan.orgId, isSandbox: true, instanceUrl: target.instanceUrl, actorId: plan.actorId, username: pilot,
    active: true, isAdmin: false, scopeCount: 1, scopeName: 'RollbackPilot', nominationId: null,
    fileSha256: plan.fileSha256, requestHash: plan.hash, bridgeDigest: plan.bridgeDigest,
    fixturePlanHash: plan.fixturePlanHash, expiresAt: plan.expiresAt, scopeId };
}

export async function readArmedOutlookDeveePilotScope({ plan: input, journal, provider, now = Date.now }) {
  const plan = verifiedPlan(input);
  check(now() < plan.expiresAt && plan.expiresAt <= now() + 900000, 'OUTLOOK_SCOPE_EXPIRED');
  await verifyTarget(provider, plan);
  const state = history(await journal.read(), plan);
  check(state.created && !state.deletion, 'OUTLOOK_SCOPE_NOT_ARMED');
  const rows = await scopes(provider);
  check(rows.length === 1 && rows[0].Id === state.created.payload.data.scopeId && matches(rows[0], plan),
    'OUTLOOK_SCOPE_READBACK_MISMATCH');
  return enrollmentReadback(plan, rows[0].Id);
}

// Expiration does not prevent removal. A delete with unknown outcome is only
// reconciled by exact absence; it is never blindly resubmitted.
export async function cleanupOutlookDeveePilotScope({ plan: input, assertOwner, journal, provider }) {
  const plan = verifiedPlan(input);
  await verifyTarget(provider, plan, true);
  let chain = await journal.read();
  const state = history(chain, plan);
  check(state.created && validId(state.created.payload.data.scopeId), 'OUTLOOK_SCOPE_NOT_BOUND');
  const id = state.created.payload.data.scopeId;
  let rows = await scopes(provider);
  if (state.deleted) {
    check(rows.length === 0 && state.deleted.payload.data.scopeId === id, 'OUTLOOK_SCOPE_CLEANUP_MISMATCH');
    return state.deleted;
  }
  if (state.deletion) {
    check(state.deletion.payload.data.scopeId === id && rows.length === 0, 'OUTLOOK_SCOPE_DELETE_OUTCOME_UNKNOWN');
  } else {
    check(rows.length === 1 && rows[0].Id === id && matches(rows[0], plan), 'OUTLOOK_SCOPE_DELETE_PREIMAGE_MISMATCH');
    const intent = await append(journal, chain, events.delete, { ...data(plan, 'delete'), scopeId: id }, assertOwner);
    check(isDigest(await assertOwner()), 'OUTLOOK_SCOPE_OWNER_INVALID');
    const response = await provider.deleteScope(id);
    check(response?.success === true && response.id === id, 'OUTLOOK_SCOPE_DELETE_OUTCOME_UNKNOWN');
    rows = await scopes(provider);
    check(rows.length === 0, 'OUTLOOK_SCOPE_STILL_PRESENT');
    chain = [intent];
  }
  return append(journal, chain, events.deleted, { ...data(plan, 'delete'), scopeId: id }, assertOwner);
}
