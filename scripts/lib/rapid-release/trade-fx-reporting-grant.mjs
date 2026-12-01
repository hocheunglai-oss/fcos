import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { cliSalesforceProvider } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { tradeFxRuntimeActorHash } from './trade-fx-signed-runtime-readiness.mjs';

export const TRADE_FX_REPORTING_PERMISSION = 'Fcos_Trading_FX_Reporting_Read';
const org = fcosSalesforceEnvironment('production');

export async function withTradeFxNativeReportingGrant({ manifest, reviewedActorId, env = process.env, cwd = process.cwd(),
  authenticate = authenticateHostedSalesforce, makeSalesforce = cliSalesforceProvider, execute = execFileSync }, work) {
  assert.equal(tradeFxRuntimeActorHash(reviewedActorId),manifest.reportingActorHash);
  const directory = mkdtempSync(join(tmpdir(),'fcos-fx-reporting-grant-'));
  try {
    const cliEnv = authenticate({ directory, cwd, env, requireMirrorCredential:false, onlyProductionForSigningRead:true });
    const identity = await makeSalesforce({ cwd, commandEnvironment:cliEnv }).verifyIdentity(org);
    assert.equal(identity.instanceUrl,org.instanceUrl);

    function run(args) {
      const result = JSON.parse(execute('sf',[...args,'--target-org',org.alias,'--json'],
        { cwd, env:cliEnv, encoding:'utf8', stdio:['ignore','pipe','pipe'], timeout:25000, maxBuffer:128000 }));
      assert.equal(result.status,0);
      return result.result;
    }
    function read(query) {
      const data = run(['data','query','--query',query]);
      assert.ok(data.done === true && !data.nextRecordsUrl && Array.isArray(data.records)
        && data.records.length <= 1 && data.totalSize === data.records.length);
      return data.records[0];
    }
    let verifiedSetId;
    async function readGrant() {
      const settings = read("SELECT SetupOwnerId, Valuation_V2_Enabled__c, Valuation_V2_Entry_Enabled__c FROM Fcos_Trading_FX_Setting__c WHERE SetupOwnerId = '"+org.orgId+"' LIMIT 2");
      if (settings) {
        assert.equal(settings.SetupOwnerId,org.orgId);
        assert.equal(settings.Valuation_V2_Enabled__c,false);
        assert.equal(settings.Valuation_V2_Entry_Enabled__c,false);
      }
      const user = read("SELECT Id, IsActive FROM User WHERE Id = '"+reviewedActorId+"' LIMIT 2");
      assert.ok(user?.Id === reviewedActorId && user.IsActive === true);
      const set = read("SELECT Id, Name, IsOwnedByProfile, PermissionsModifyAllData, PermissionsViewAllData FROM PermissionSet WHERE Name = '"+TRADE_FX_REPORTING_PERMISSION+"' LIMIT 2");
      assert.ok(set?.Name === TRADE_FX_REPORTING_PERMISSION && /^0PS[a-zA-Z0-9]{15}$/u.test(set.Id)
        && set.IsOwnedByProfile === false && set.PermissionsModifyAllData === false && set.PermissionsViewAllData === false);
      const assigned = read("SELECT AssigneeId, PermissionSetId FROM PermissionSetAssignment WHERE AssigneeId = '"
        +reviewedActorId+"' AND PermissionSetId = '"+set.Id+"' LIMIT 2");
      if (assigned) assert.deepEqual([assigned.AssigneeId,assigned.PermissionSetId],[reviewedActorId,set.Id]);
      verifiedSetId=set.Id;
      return { assigned:Boolean(assigned), permissionSetId:set.Id };
    }
    async function assign(permissionSetId) {
      assert.ok(verifiedSetId && permissionSetId === verifiedSetId);
      verifiedSetId=undefined;
      const result = run(['data','create','record','--sobject','PermissionSetAssignment',
        '--values','AssigneeId='+reviewedActorId+' PermissionSetId='+permissionSetId]);
      assert.equal(result?.success,true);
    }
    return await work({ readGrant, assign });
  } catch {
    throw new Error('TRADE_FX_NATIVE_REPORTING_GRANT_UNVERIFIED');
  } finally {
    rmSync(directory,{ recursive:true, force:true });
  }
}
