import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { withTradeFxNativeReportingGrant, TRADE_FX_REPORTING_PERMISSION } from '../scripts/lib/rapid-release/trade-fx-reporting-grant.mjs';
import { tradeFxRuntimeActorHash } from '../scripts/lib/rapid-release/trade-fx-signed-runtime-readiness.mjs';

const org=fcosSalesforceEnvironment('production');
const reviewedActorId='005000000000001AAA', permissionSetId='0PS000000000001AAA';
function fixture() {
  const calls=[];
  const set={Id:permissionSetId,Name:TRADE_FX_REPORTING_PERMISSION,IsOwnedByProfile:false,
    PermissionsModifyAllData:false,PermissionsViewAllData:false};
  let privateDirectory, assigned=false;
  const options={reviewedActorId,manifest:{reportingActorHash:tradeFxRuntimeActorHash(reviewedActorId)},
    authenticate({directory,onlyProductionForSigningRead,requireMirrorCredential}) {
      privateDirectory=directory;
      assert.ok(existsSync(privateDirectory)&&onlyProductionForSigningRead&&!requireMirrorCredential);
      return {fixture:'private'};
    },
    makeSalesforce:()=>({verifyIdentity(environment){assert.deepEqual(environment,org);return {instanceUrl:org.instanceUrl};}}),
    execute(command,args) {
      assert.equal(command,'sf');
      assert.equal(args.at(-2),org.alias);
      if (args[1]==='create') {
        assert.deepEqual(args.slice(0,7),['data','create','record','--sobject','PermissionSetAssignment','--values',
          'AssigneeId='+reviewedActorId+' PermissionSetId='+permissionSetId]);
        calls.push('assign');
        assigned=true;
        return JSON.stringify({status:0,result:{success:true}});
      }
      const query=args[3];
      let records=[];
      if (query.includes('FROM User WHERE')) {
        assert.match(query,new RegExp(reviewedActorId+'\x27 LIMIT 2$'));
        records=[{Id:reviewedActorId,IsActive:true}];
      } else if (query.includes('FROM PermissionSet WHERE')) records=[set];
      else if (query.includes('FROM PermissionSetAssignment')&&assigned) records=[{AssigneeId:reviewedActorId,PermissionSetId:permissionSetId}];
      calls.push('read');
      return JSON.stringify({status:0,result:{done:true,totalSize:records.length,records}});
    },
  };
  return {options,set,calls,directory:()=>privateDirectory};
}

test('native reporting grant binds both exact identifiers and requires a verified set read',async()=>{
  const x=fixture();
  await withTradeFxNativeReportingGrant(x.options,async native=>{
    await assert.rejects(native.assign(permissionSetId));
    assert.deepEqual(await native.readGrant(),{assigned:false,permissionSetId});
    await assert.rejects(native.assign('0PS000000000003AAA'));
    await native.assign(permissionSetId);
    await assert.rejects(native.assign(permissionSetId));
    assert.deepEqual(await native.readGrant(),{assigned:true,permissionSetId});
  });
  assert.equal(x.calls.filter(x=>x==='assign').length,1);
  assert.equal(existsSync(x.directory()),false);
});
test('native reporting grant refuses a broad or profile-owned permission set',async()=>{
  for (const field of ['IsOwnedByProfile','PermissionsModifyAllData','PermissionsViewAllData']) {
    const x=fixture();
    x.set[field]=true;
    await assert.rejects(withTradeFxNativeReportingGrant(x.options,native=>native.readGrant()),/NATIVE_REPORTING_GRANT_UNVERIFIED/u);
    assert.ok(!x.calls.includes('assign'));
  }
});
test('native reporting grant rejects an unreviewed user before authenticating',async()=>{
  const x=fixture();
  x.options.reviewedActorId='005000000000003AAA';
  x.options.authenticate=()=>assert.fail('wrong user reached authority');
  await assert.rejects(withTradeFxNativeReportingGrant(x.options,()=>assert.fail('unexpected provider work')));
  assert.deepEqual(x.calls,[]);
});
