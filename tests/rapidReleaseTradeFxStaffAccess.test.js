import assert from 'node:assert/strict';
import test from 'node:test';
import { bindTradeFxStaffAccess, verifyTradeFxStaffAccess, tradeFxStaffAccessQuery } from '../scripts/lib/rapid-release/trade-fx-staff-access.mjs';

const entry='005000000000001AAA', settlement='005000000000002AAA';
const roster=[{actorId:entry,role:'entry'},{actorId:settlement,role:'settlement'}];
const expected=bindTradeFxStaffAccess(roster);
const entryRow={AssigneeId:entry,PermissionSet:{Name:'Fcos_Trading_FX_Access'}};
const settlementRow={AssigneeId:settlement,PermissionSet:{Name:'Fcos_Trading_FX_Settlement'}};
const result=records=>({done:true,totalSize:records.length,records});

test('binds both explicitly reviewed roles and refuses additional role or identity fields',()=>{
  assert.equal(bindTradeFxStaffAccess([...roster].reverse()),expected);
  for (const bad of [[],[roster[0]],[...roster,roster[0]],[...roster,{actorId:entry,role:'amend'}],
    [{...roster[0],profile:'Trader'},roster[1]]]) assert.throws(()=>bindTradeFxStaffAccess(bad));
  assert.match(tradeFxStaffAccessQuery,/Assignee.IsActive = true AND IsActive = true AND PermissionSetGroupId = null/u);
});

test('verified receipt redacts identities and refuses missing, extra, mismatched or incomplete grants',()=>{
  const receipt=verifyTradeFxStaffAccess(result([settlementRow,entryRow]),expected);
  assert.deepEqual(receipt,{staffAccessDigest:expected,activeDirectGrants:2,businessWrites:0});
  assert.ok(!JSON.stringify(receipt).includes(entry));
  for (const bad of [result([]),result([entryRow]),result([entryRow,settlementRow,{...entryRow,AssigneeId:settlement}]),
    result([entryRow,{...settlementRow,AssigneeId:entry}]),{...result([entryRow,settlementRow]),done:false}]) {
    assert.throws(()=>verifyTradeFxStaffAccess(bad,expected),/TRADE_FX_STAFF_ACCESS_UNVERIFIED/u);
  }
});
