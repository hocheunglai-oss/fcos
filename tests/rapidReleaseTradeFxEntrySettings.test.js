import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { withTradeFxNativeEntrySettings } from '../scripts/lib/rapid-release/trade-fx-entry-settings.mjs';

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
