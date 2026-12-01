import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { cliSalesforceProvider } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { tradeFxStaffAccessQuery, verifyTradeFxStaffAccess } from './trade-fx-staff-access.mjs';

const org=fcosSalesforceEnvironment('production');
const id=/^[a-zA-Z0-9]{18}$/u;
const settingObject='Fcos_Trading_FX_Setting__c';

export async function withTradeFxNativeEntrySettings({ env = process.env, cwd=process.cwd(), execute=execFileSync,
  authenticate=authenticateHostedSalesforce, makeSalesforce=cliSalesforceProvider }, work) {
  const directory=mkdtempSync(join(tmpdir(),'fcos-v2-entry-'));
  try {
    const cliEnv=authenticate({ directory, cwd, env, requireMirrorCredential:false, onlyProductionForSigningRead:true });
    const identity=await makeSalesforce({ cwd, commandEnvironment:cliEnv }).verifyIdentity(org);
    assert.equal(identity.instanceUrl,org.instanceUrl);
    function run(args) {
      const response=JSON.parse(execute('sf',[...args,'--target-org',org.alias,'--json'],{
        cwd,env:cliEnv,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:25000,maxBuffer:128000,
      }));
      assert.equal(response.status,0);
      return response.result;
    }
    let verifiedBefore;
    async function readEntry() {
      const result=run(['data','query','--query',
        'SELECT Id, SetupOwnerId, Enabled__c, Cash_Enabled__c, Valuation_V2_Enabled__c, Valuation_V2_Entry_Enabled__c'
        +" FROM "+settingObject+" WHERE SetupOwnerId = '"+org.orgId+"' LIMIT 2"]);
      assert.ok(result.done===true&&!result.nextRecordsUrl&&Array.isArray(result.records)
        &&result.totalSize===result.records.length&&result.records.length<=1);
      const [row]=result.records;
      if (!row) {
        verifiedBefore={ recordId:null,legacyFx:false,legacyCash:false,valuation:false,entry:false };
        return { ...verifiedBefore };
      }
      assert.equal(row.SetupOwnerId,org.orgId);
      assert.match(row.Id,id);
      for (const name of ['Enabled__c','Cash_Enabled__c','Valuation_V2_Enabled__c','Valuation_V2_Entry_Enabled__c']) {
        assert.equal(typeof row[name],'boolean');
      }
      verifiedBefore={ recordId:row.Id,legacyFx:row.Enabled__c,legacyCash:row.Cash_Enabled__c,
        valuation:row.Valuation_V2_Enabled__c,entry:row.Valuation_V2_Entry_Enabled__c };
      return { ...verifiedBefore };
    }
    async function activateEntry(before) {
      assert.deepEqual(before,verifiedBefore);
      verifiedBefore=undefined;
      assert.ok(before.valuation===false&&before.entry===false);
      const values='Valuation_V2_Enabled__c=true Valuation_V2_Entry_Enabled__c=true';
      if (before.recordId===null) {
        assert.ok(before.legacyFx===false&&before.legacyCash===false);
        const create=run(['data','create','record','--sobject',settingObject,'--values',
          'SetupOwnerId='+org.orgId+' Enabled__c=false Cash_Enabled__c=false '+values]);
        assert.equal(create.success,true);
      } else {
        assert.match(before.recordId,id);
        const update=run(['data','update','record','--sobject',settingObject,'--record-id',before.recordId,'--values',values]);
        assert.equal(update.success,true);
      }
    }
    const readStaffAccess = digest => verifyTradeFxStaffAccess(run(['data','query','--query',tradeFxStaffAccessQuery]),digest);
    return await work({ readEntry, activateEntry, readStaffAccess });
  } catch (error) {
    if (error?.code === 'TRADE_FX_STAFF_ACCESS_UNVERIFIED') throw error;
    throw new Error('TRADE_FX_NATIVE_ENTRY_SETTINGS_UNVERIFIED');
  } finally {
    rmSync(directory,{ recursive:true,force:true });
  }
}
