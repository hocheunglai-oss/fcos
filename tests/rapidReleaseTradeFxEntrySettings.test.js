import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { withTradeFxNativeEntrySettings } from '../scripts/lib/rapid-release/trade-fx-entry-settings.mjs';
import { bindTradeFxStaffAccess } from '../scripts/lib/rapid-release/trade-fx-staff-access.mjs';

const org=fcosSalesforceEnvironment('production');
const settingsId='a00000000000001AAA';
const fields={SetupOwnerId:org.orgId,Id:settingsId,Enabled__c:true,Cash_Enabled__c:false,
  Valuation_V2_Enabled__c:false,Valuation_V2_Entry_Enabled__c:false};
function native(records) {
  const requests=[];
  return {requests,options:{authenticate:()=>({}),makeSalesforce:()=>({
    verifyIdentity(environment){assert.deepEqual(environment,org);return {instanceUrl:org.instanceUrl};}
  }),execute(command,args) {
    assert.equal(command,'sf');
    assert.equal(args.at(-2),org.alias);
    if (args[1]==='query') {
      assert.match(args[3], new RegExp("WHERE SetupOwnerId = '"+org.orgId+"' LIMIT 2$"));
      return JSON.stringify({status:0,result:{done:true,totalSize:records.length,records}});
    }
    requests.push(args);
    assert.equal(args[4],'Fcos_Trading_FX_Setting__c');
    return JSON.stringify({status:0,result:{success:true}});
  }}};
}

test('updates only the two V2 fields on the verified existing defaults row',async()=>{
  const x=native([fields]);
  await withTradeFxNativeEntrySettings(x.options,async ({readEntry,activateEntry})=>{
    await assert.rejects(activateEntry({recordId:settingsId,valuation:false,entry:false}));
    await activateEntry(await readEntry());
  });
  assert.equal(x.requests.length,1);
  assert.deepEqual(x.requests[0].slice(0,9),['data','update','record','--sobject','Fcos_Trading_FX_Setting__c',
    '--record-id',settingsId,'--values','Valuation_V2_Enabled__c=true Valuation_V2_Entry_Enabled__c=true']);
});

test('creates only the org default while keeping both absent legacy switches off',async()=>{
  const x=native([]);
  await withTradeFxNativeEntrySettings(x.options,async ({readEntry,activateEntry})=>activateEntry(await readEntry()));
  assert.equal(x.requests.length,1);
  assert.deepEqual(x.requests[0].slice(0,7),['data','create','record','--sobject','Fcos_Trading_FX_Setting__c',
    '--values','SetupOwnerId='+org.orgId+' Enabled__c=false Cash_Enabled__c=false Valuation_V2_Enabled__c=true Valuation_V2_Entry_Enabled__c=true']);
});

test('refuses any effective settings row outside the pinned org default',async()=>{
  const x=native([{...fields,SetupOwnerId:'005000000000001AAA'}]);
  await assert.rejects(withTradeFxNativeEntrySettings(x.options,x=>x.readEntry()),/NATIVE_ENTRY_SETTINGS_UNVERIFIED/u);
  assert.deepEqual(x.requests,[]);
});

test('submits only planned permission pairs in one private all-or-none Salesforce transaction',async()=>{
  const x=native([]);
  const trader='005000000000001AAA', settler='005000000000002AAA';
  const access='0PS000000000001AAA', settlement='0PS000000000002AAA';
  const roster=[{actorId:trader,role:'entry'},{actorId:settler,role:'settlement'}];
  x.options.env={FCOS_TRADE_FX_REVIEWED_STAFF_JSON:JSON.stringify(roster)};
  const manifest={staffAccessDigest:bindTradeFxStaffAccess(roster),reportingActorHash:'0'.repeat(64)};
  let submissions=0;
  x.options.execute=(command,args)=>{
    assert.equal(command,'sf');
    assert.equal(args.at(-2),org.alias);
    if (args[0]==='apex') {
      assert.deepEqual(args.slice(0,3),['apex','run','--file']);
      assert.ok(!args.some(arg=>arg.includes(settler)));
      const apex=readFileSync(args[3],'utf8');
      assert.ok(apex.includes("AssigneeId=(Id)'"+settler+"',PermissionSetId=(Id)'"+settlement+"'"));
      assert.ok(!apex.includes(trader));
      assert.match(apex,/Database.insert\(records,true,AccessLevel.USER_MODE\)/u);
      assert.ok(apex.includes('Valuation_V2_Entry_Enabled__c'));
      submissions++;
      return JSON.stringify({status:0,result:{compiled:true,success:true,
        logs:'|USER_DEBUG|[23]|ERROR|FCOS_TRADE_FX_STAFF_GRANTS_APPLIED=1'}});
    }
    const set=(Id,Name)=>({Id,Name,IsOwnedByProfile:false,PermissionsViewAllData:false,PermissionsModifyAllData:false});
    assert.deepEqual(args.slice(0,2),['data','query']);
    const sql=args[3];
    const records=sql.includes('FROM User') ? [{Id:trader},{Id:settler}]
      : sql.includes('FROM PermissionSet WHERE') ? [set(access,'Fcos_Trading_FX_Access'),set(settlement,'Fcos_Trading_FX_Settlement')]
        : [{AssigneeId:trader,PermissionSetId:access,IsActive:true}];
    return JSON.stringify({status:0,result:{done:true,totalSize:records.length,records}});
  };
  await withTradeFxNativeEntrySettings(x.options,async ({readStaffGrantPlan,submitStaffGrants})=>{
    const plan=await readStaffGrantPlan(manifest);
    assert.equal(plan.missingCount,1);
    await assert.rejects(submitStaffGrants({...plan,missingCount:2}));
    const refreshed=await readStaffGrantPlan(manifest);
    await submitStaffGrants(refreshed);
    await assert.rejects(submitStaffGrants(refreshed));
  });
  assert.equal(submissions,1);
});
