import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { bindTradeFxStaffAccess, planTradeFxStaffGrants, verifyTradeFxStaffAccess, tradeFxStaffAccessQuery } from '../scripts/lib/rapid-release/trade-fx-staff-access.mjs';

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

test('plans only missing direct assignments for the exact active staff and native sets',()=>{
  const entryId='0PS000000000001AAA', settlementId='0PS000000000002AAA';
  const nativeSet=(Id,Name)=>({Id,Name,IsOwnedByProfile:false,PermissionsViewAllData:false,PermissionsModifyAllData:false});
  const scripts={
    'FROM User':[{Id:entry},{Id:settlement}],
    'FROM PermissionSet WHERE':[nativeSet(entryId,'Fcos_Trading_FX_Access'),nativeSet(settlementId,'Fcos_Trading_FX_Settlement')],
    'FROM PermissionSetAssignment':[{AssigneeId:entry,PermissionSetId:entryId,IsActive:true}],
  };
  const argumentsFor=overrides=>({roster,manifest:{staffAccessDigest:expected,reportingActorHash:'0'.repeat(64)},
    query:sql=>result(Object.entries({...scripts,...overrides}).find(([fragment])=>sql.includes(fragment))[1])});
  const plan=planTradeFxStaffGrants(argumentsFor());
  assert.deepEqual(plan.missing,[{AssigneeId:settlement,PermissionSetId:settlementId}]);
  assert.equal(plan.scope.missingCount,1);
  assert.ok(!JSON.stringify(plan.scope).includes(settlement));
  const rejected=[
    {'FROM User':[{Id:entry}]},
    {'FROM PermissionSet WHERE':scripts['FROM PermissionSet WHERE'].map(row=>({...row,PermissionsModifyAllData:true}))},
    {'FROM PermissionSetAssignment':[{AssigneeId:entry,PermissionSetId:entryId,IsActive:false}]},
    {'FROM PermissionSetAssignment':[{AssigneeId:settlement,PermissionSetId:entryId,IsActive:true}]},
  ];
  for(const changed of rejected) assert.throws(()=>planTradeFxStaffGrants(argumentsFor(changed)),/STAFF_GRANT_PLAN_UNVERIFIED/u);
});

test('only the protected signed go-live receives the reviewed private roster',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/fcos-rapid-release.yml',import.meta.url),'utf8');
  const name='FCOS_TRADE_FX_REVIEWED_STAFF_JSON';
  const [before,goLive]=workflow.split('\n  go-live:\n');
  assert.ok(!before.includes(name));
  assert.equal(goLive.match(new RegExp('^ +'+name+':','gm')).length,1);
  assert.match(goLive,/name: fcos-production-release/u);
  assert.match(goLive,/FCOS_TRADE_FX_REVIEWED_STAFF_JSON:.*runtimeProfile == 'eur-hkd-signed-runtime-v1'.*secrets\.FCOS_TRADE_FX_REVIEWED_STAFF_JSON/u);
});
