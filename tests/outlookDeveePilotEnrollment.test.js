import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { outlookDeveeTransactionPlan } from '../scripts/lib/rapid-release/outlook-devee-pilot-transaction.mjs';
import { armOutlookDeveePilotScope, cleanupOutlookDeveePilotScope, readArmedOutlookDeveePilotScope } from '../scripts/lib/rapid-release/outlook-devee-pilot-enrollment.mjs';
const target = fcosSalesforceEnvironment('devee');
const hex = 'a'.repeat(64), id = '005000000000000AAA', scopeId = 'a00000000000000AAA', now = 1800000000000;
function fixture() {
  const plan = outlookDeveeTransactionPlan({ orgId: target.orgId, actorId:id, actorUsername:'fcos-outlook-pilot@cosulich.com.hk.devee', sourceKind:'body', sourceDigest:hex, fileSha256:hex, bridgeDigest:hex, fixturePlanHash:hex, fileSize:10, expiresAt:now+300000 });
  const chain = []; let rows = [], creates = 0, deletes = 0;
  const journal = { read: async () => [...chain], append: async (event, data, {expectedPreviousHash}) => {
    assert.equal(expectedPreviousHash, chain.at(-1)?.payload.recordHash ?? null);
    const entry = {payload:{event,data,recordHash:String(chain.length+1)}}; chain.push(entry); return entry;
  }};
  const provider = { readIdentity:async()=>({orgId:target.orgId,instanceUrl:target.instanceUrl,username:target.username,isSandbox:true,active:true,isAdmin:true}), readPilot:async()=>({id,username:plan.actorUsername,active:true,isAdmin:false}), readBridgeDigest:async()=>hex,
    readScopes:async()=>({done:true,totalSize:rows.length,records:rows}), createScope:async fields=>{creates++; rows=[{Id:scopeId,...fields}]; return {success:true,id:scopeId}}, deleteScope:async value=>{deletes++; assert.equal(value,scopeId); rows=[]; return {success:true,id:scopeId}} };
  const args = {plan,journal,provider,assertOwner:async()=>hex,now:()=>now};
  return {args,chain, provider, get rows(){return rows}, set rows(value){rows=value}, counts:()=>[creates,deletes]};
}
test('enrollment and exact cleanup are journaled, idempotent, and expiry does not prevent cleanup', async()=>{
  const f=fixture(); const e=await armOutlookDeveePilotScope(f.args); assert.equal(e.scopeId,scopeId);
  await armOutlookDeveePilotScope(f.args); await cleanupOutlookDeveePilotScope({...f.args,now:()=>now+999999}); await cleanupOutlookDeveePilotScope(f.args);
  assert.deepEqual(f.counts(),[1,1]); assert.equal(f.chain.length,4);
});
test('ambiguous create never retries and requires exact explicit reconciliation', async()=>{
  const f=fixture(), original=f.provider.createScope; f.provider.createScope=async fields=>{await original(fields); throw Error('timeout')};
  await assert.rejects(armOutlookDeveePilotScope(f.args),/timeout/);
  await assert.rejects(armOutlookDeveePilotScope(f.args),/OUTLOOK_SCOPE_CREATE_OUTCOME_UNKNOWN/);
  await armOutlookDeveePilotScope({...f.args,reconcile:true}); await cleanupOutlookDeveePilotScope(f.args);
  assert.deepEqual(f.counts(),[1,1]);
});
test('unexpected scopes and changed target prevent writes', async()=>{
  const f=fixture(); f.rows=[{Id:scopeId}]; await assert.rejects(armOutlookDeveePilotScope(f.args),/PREIMAGE/);
  assert.deepEqual(f.counts(),[0,0]);
});
test('uncertain deletion is reconciled only by absence without a retry', async()=>{
  const f=fixture(); await armOutlookDeveePilotScope(f.args); const del=f.provider.deleteScope;
  f.provider.deleteScope=async id=>{await del(id); throw Error('timeout')};
  await assert.rejects(cleanupOutlookDeveePilotScope(f.args),/timeout/);
  await cleanupOutlookDeveePilotScope(f.args); assert.deepEqual(f.counts(),[1,1]);
});

test('the browser can read a verified scope without ever arming or altering it', async () => {
  const f = fixture();
  await assert.rejects(readArmedOutlookDeveePilotScope(f.args), /OUTLOOK_SCOPE_NOT_ARMED/);
  assert.deepEqual(f.counts(), [0, 0]);
  await armOutlookDeveePilotScope(f.args);
  assert.equal((await readArmedOutlookDeveePilotScope(f.args)).scopeId, scopeId);
  f.rows[0].Nomination_Id__c = 'a00000000000001AAA';
  await assert.rejects(readArmedOutlookDeveePilotScope(f.args), /OUTLOOK_SCOPE_READBACK_MISMATCH/);
  assert.deepEqual(f.counts(), [1, 0]);
});
