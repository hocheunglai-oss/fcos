import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readRollbackPilotAccess, runRollbackPilotAccess, rollbackPilotAccessCompileProbe } from '../scripts/lib/rapid-release/outlook-devee-rollback-native-access.mjs';

const actor='005HF000006agBlYAI', psl='0PL1m00000074cQGAQ';
const config={username:'pilot@example.test',profileId:'00e000000000001AAA',sets:[{name:'FCOS_Nomination_Filing',id:'0PS000000000001AAA'},{name:'FCOS_Devee_NomB_Rollback',id:'0PS000000000002AAA'}]};
const empty=()=>({active:false,assignments:[],licenses:[],sessions:[]});
function fixture() {
  let state=empty(), writes=0, behavior='commit';
  const native={verifyIdentity:()=>{},query:sql=>{
    if(sql.includes('FROM User WHERE')) return [{Id:actor,Username:config.username,IsActive:state.active,ProfileId:config.profileId,Profile:{Name:'Minimum Access - API Only Integrations',PermissionsApiEnabled:true,PermissionsApiUserOnly:true,PermissionsViewAllData:false,PermissionsModifyAllData:false}}];
    if(sql.includes('FROM PermissionSet WHERE')) return config.sets.map(x=>({Id:x.id,Name:x.name,PermissionsViewAllData:false,PermissionsModifyAllData:false}));
    if(sql.includes('FROM PermissionSetAssignment')) return state.assignments.map(x=>({Id:x.id,PermissionSetId:x.permissionSetId,PermissionSetGroupId:null,IsActive:true}));
    if(sql.includes('FROM PermissionSetLicenseAssign')) return state.licenses.map(x=>({Id:x.id,AssigneeId:actor,PermissionSetLicenseId:x.permissionSetLicenseId}));
    if(sql.includes('FROM AuthSession')) return state.sessions.map(x=>({Id:x.id,UsersId:actor}));
    throw Error('unexpected query');
  },executeApex:source=>{ writes++; assert.match(source,/IsSandbox/); assert.match(source,/SELECT count\(\) FROM AuthSession/);
    if(behavior==='no-effect') throw Error('unavailable');
    if(behavior==='rolled-back') return {outcome:'rolled-back',diagnostic:'runtime'};
    if(source.includes('pilot.IsActive=true')) state={active:true,assignments:config.sets.map((s,i)=>({id:`0Pa00000000000${i+1}AAA`,permissionSetId:s.id})),licenses:[{id:'2LA000000000001AAA',permissionSetLicenseId:psl}],sessions:[]};
    else state=empty();
    if(behavior==='unknown') throw Error('lost acknowledgement');
    return 'committed';
  }};
  return {native,get state(){return state},set state(v){state=v},get writes(){return writes},set behavior(v){behavior=v}};
}
test('enroll and revoke bind exact assignments and verify zero access',async()=>{
  const f=fixture(); const before=await readRollbackPilotAccess(f.native,config);
  const activated=await runRollbackPilotAccess({phase:'enroll',native:f.native,config,expected:before});
  assert.equal(activated.after.assignments.length,2); assert.equal(activated.after.licenses.length,1);
  const revoked=await runRollbackPilotAccess({phase:'revoke',native:f.native,config,expected:activated.after});
  assert.deepEqual(revoked.after,empty()); assert.equal(f.writes,2);
});
test('rejects changed grants and active sessions without a write',async()=>{
  const f=fixture(); const saved=await readRollbackPilotAccess(f.native,config);
  f.state.sessions=[{id:'0Ak000000000001AAA'}];
  await assert.rejects(runRollbackPilotAccess({phase:'enroll',native:f.native,config,expected:saved}),/PREIMAGE_MISMATCH/);
  f.state.sessions=[]; f.state.assignments=[{id:'0Pa000000000001AAA',permissionSetId:'0PS000000000003AAA'}];
  await assert.rejects(readRollbackPilotAccess(f.native,config),/EXTRANEOUS_ASSIGNMENT/); assert.equal(f.writes,0);
});
test('uncertain response reconciles exact readback without retry',async()=>{
  const f=fixture(); f.behavior='unknown';
  await assert.rejects(runRollbackPilotAccess({phase:'enroll',native:f.native,config,expected:empty()}), e=>e.message==='ROLLBACK_ACCESS_COMMITTED_ACK_UNKNOWN' && e.readback.assignments.length===2);
  assert.equal(f.writes,1);
  await assert.rejects(runRollbackPilotAccess({phase:'enroll',native:f.native,config,expected:empty()}),/PREIMAGE_MISMATCH/); assert.equal(f.writes,1);
});
test('Apex preconditions bind scope and exact retained IDs',()=>{
  const src=rollbackPilotAccessCompileProbe(config,'revoke');
  assert.match(src,/005HF000006agBlYAI/); assert.match(src,/0Pa000000000001AAA/); assert.match(src,/2LA000000000001AAA/);
  assert.match(src,/PermissionsModifyAllData/); assert.match(src,/delete assignments; delete licenses/);
});

test('an explicitly rolled-back enrollment verifies the zero-access preimage without replay', async () => {
  const f = fixture();
  f.behavior = 'rolled-back';
  const outcome = await runRollbackPilotAccess({phase:'enroll', native:f.native, config, expected:empty()});
  assert.equal(outcome.outcome,'rolled-back');
  assert.deepEqual(outcome.after,empty());
  assert.equal(f.writes,1);
});
