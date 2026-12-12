import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { collectTradeFxProductionEntrySettings } from '../scripts/lib/rapid-release/trade-fx-reporting-readiness.mjs';

const org = fcosSalesforceEnvironment('production');
const actorId = '005000000000001AAA';
const grant = { AssigneeId:actorId, Assignee:{IsActive:true}, PermissionSet:{Name:'Fcos_Trading_FX_Reporting_Read'} };
const disabled = { SetupOwnerId:org.orgId, Valuation_V2_Enabled__c:false, Valuation_V2_Entry_Enabled__c:false };

function sources(records, extras = {}, assignments = [grant]) {
  let scratch;
  const calls = [];
  const cliEnv = { fixture:'private' };
  return { calls, scratch:() => scratch,
    options:{
      runtimeActorId:actorId,
      authenticate({directory,requireMirrorCredential,onlyProductionForSigningRead}) {
        scratch=directory;
        assert.equal(existsSync(scratch),true);
        assert.equal(requireMirrorCredential,false);
        assert.equal(onlyProductionForSigningRead,true);
        calls.push('authenticate');
        return cliEnv;
      },
      makeSalesforce({commandEnvironment}) {
        assert.equal(commandEnvironment,cliEnv);
        return {verifyIdentity(target) {
          assert.deepEqual(target,org);
          calls.push('identity');
          return {instanceUrl:org.instanceUrl};
        }};
      },
      execute(command,args,options) {
        assert.equal(command,'sf');
        assert.equal(args[3],org.alias);
        assert.deepEqual(options.stdio,['ignore','pipe','pipe']);
        if (args[5].includes('PermissionSetAssignment')) {
          assert.ok(args[5].includes("AssigneeId = '"+actorId+"' AND PermissionSet.Name = 'Fcos_Trading_FX_Reporting_Read' LIMIT 2"));
          calls.push('grant');
          return JSON.stringify({status:0,result:{done:true,totalSize:assignments.length,records:assignments}});
        }
        assert.ok(args[5].endsWith("WHERE SetupOwnerId = '"+org.orgId+"' LIMIT 2"));
        calls.push('query');
        return JSON.stringify({status:0,result:{done:true,totalSize:records.length,records,...extras}});
      },
    },
  };
}

test('accepts an absent or explicitly disabled org default and removes the temporary credential directory',async()=>{
  for (const records of [[],[disabled]]) {
    const x=sources(records);
    assert.deepEqual(await collectTradeFxProductionEntrySettings(x.options),
      {orgId:org.orgId,valuationEnabled:false,valuationEntryEnabled:false,businessWrites:0,reportingGrantVerified:true,reportingActorId:actorId});
    assert.deepEqual(x.calls,['authenticate','identity','query','grant']);
    assert.equal(existsSync(x.scratch()),false);
  }
});

for (const [label,records,extras] of [
  ['V2 enabled',[{...disabled,Valuation_V2_Enabled__c:true}]],
  ['V2 entry enabled',[{...disabled,Valuation_V2_Entry_Enabled__c:true}]],
  ['non-org default',[{...disabled,SetupOwnerId:'005000000000000AAA'}]],
  ['ambiguous defaults',[disabled,disabled]],
  ['partial result',[disabled],{done:false}],
]) test('rejects '+label+' and removes private scratch',async()=>{
  const x=sources(records,extras);
  await assert.rejects(collectTradeFxProductionEntrySettings(x.options),/TRADE_FX_PRODUCTION_ENTRY_SETTINGS_UNVERIFIED/);
  assert.equal(existsSync(x.scratch()),false);
});

test('wrong native host stops before any settings query',async()=>{
  const x=sources([disabled]);
  x.options.makeSalesforce=()=>({verifyIdentity:()=>({instanceUrl:'https://example.invalid'})});
  await assert.rejects(collectTradeFxProductionEntrySettings(x.options),/TRADE_FX_PRODUCTION_ENTRY_SETTINGS_UNVERIFIED/);
  assert.deepEqual(x.calls,['authenticate']);
});

for (const [label,assignments] of [
  ['no explicit application reporting grant',[]],
  ['grant for the deployment user',[{...grant,AssigneeId:'005000000000003AAA'}]],
  ['inactive application user',[{...grant,Assignee:{IsActive:false}}]],
  ['different permission set',[{...grant,PermissionSet:{Name:'Fcos_Trading_FX_Settlement'}}]],
  ['multiple matching assignments',[grant,grant]],
]) test('refuses '+label,async()=>{
  const x=sources([disabled],{},assignments);
  await assert.rejects(collectTradeFxProductionEntrySettings(x.options),/TRADE_FX_PRODUCTION_ENTRY_SETTINGS_UNVERIFIED/);
  assert.deepEqual(x.calls,['authenticate','identity','query','grant']);
});
