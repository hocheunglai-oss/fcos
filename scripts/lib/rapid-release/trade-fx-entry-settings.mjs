import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { cliSalesforceProvider } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { buildTradeFxStaffGrantApex, planTradeFxStaffGrants, tradeFxStaffAccessQuery, verifyTradeFxStaffAccess } from './trade-fx-staff-access.mjs';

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
    let staffPlan;
    const readStaffGrantPlan = manifest => {
      staffPlan=undefined;
      let roster;
      try { roster=JSON.parse(env.FCOS_TRADE_FX_REVIEWED_STAFF_JSON || 'null'); }
      catch { throw Object.assign(new Error('TRADE_FX_STAFF_GRANT_PLAN_UNVERIFIED'),{code:'TRADE_FX_STAFF_GRANT_PLAN_UNVERIFIED'}); }
      staffPlan=planTradeFxStaffGrants({ roster,manifest,query:sql=>run(['data','query','--query',sql]) });
      return { ...staffPlan.scope };
    };
    const submitStaffGrants = async scope => {
      const plan=staffPlan;
      staffPlan=undefined;
      assert.deepEqual(scope,plan?.scope);
      assert.ok(plan.missing.length>0);
      const file=join(directory,'assign-reviewed-staff.apex');
      writeFileSync(file,buildTradeFxStaffGrantApex(org.orgId,plan.missing),{flag:'wx',mode:0o600});
      const result=run(['apex','run','--file',file]);
      assert.ok(result.compiled===true&&result.success===true);
      const markers=String(result.logs).split(/\r?\n/u)
        .filter(line=>/\|USER_DEBUG\|\[\d+\]\|ERROR\|FCOS_TRADE_FX_STAFF_GRANTS_APPLIED=/u.test(line));
      assert.equal(markers.length,1);
      assert.ok(markers[0].endsWith('='+plan.missing.length));
    };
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
    return await work({ readEntry, activateEntry, readStaffAccess, readStaffGrantPlan, submitStaffGrants });
  } catch (error) {
    if (['TRADE_FX_STAFF_ACCESS_UNVERIFIED','TRADE_FX_STAFF_GRANT_PLAN_UNVERIFIED'].includes(error?.code)) throw error;
    throw new Error('TRADE_FX_NATIVE_ENTRY_SETTINGS_UNVERIFIED');
  } finally {
    rmSync(directory,{ recursive:true,force:true });
  }
}
