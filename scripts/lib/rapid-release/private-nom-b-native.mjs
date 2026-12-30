import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { assertPrivateNomBFreshValidation, privateNomBSandbox as pin } from './private-nom-b-sandbox-plan.mjs';
import { normalizeRoutineSalesforceReport } from './salesforce-native-report-proof.mjs';

const inventoryHash = images => digest(images);

export function privateNomBNativeAdapter({ cwd, auth, archive, descriptors, targetScope }) {
  const call = (org,args) => {
    const configured = fcosSalesforceEnvironment(org.key);
    check(configured?.orgId === org.orgId && configured.alias === org.alias
      && (targetScope === 'sandbox' ? ['devee','qat'].includes(org.key) : targetScope === 'production' && org.key === 'production'),
    'PRIVATE_NOM_B_SF_TARGET_CHANGED');
    const full = [...args,'--target-org',org.alias,'--json'];
    let text;
    try { text = execFileSync('sf', full, { cwd, env:auth,encoding:'utf8',timeout:55_000,
      maxBuffer:16 << 20,stdio:['ignore','pipe','pipe'] }); }
    catch (error) {
      if (args[2] !== 'report' || typeof error.stdout !== 'string') throw error;
      text = error.stdout;
    }
    const result = JSON.parse(text);
    check(result.result && (result.status === 0 || args[2] === 'report'), 'PRIVATE_NOM_B_SF_RESULT_INVALID');
    return result.result;
  };
  const query = (org, soql, tooling = false) => {
    const result = call(org,['data','query',...(tooling ? ['--use-tooling-api'] : []),'--query',soql]);
    check(result.done === true && result.records.length === result.totalSize,'PRIVATE_NOM_B_SF_INCOMPLETE');
    return result.records;
  };
  function verifyIdentity(org) {
    const allowed = targetScope === 'sandbox' ? ['devee','qat'] : targetScope === 'production' ? ['production'] : [];
    check(allowed.includes(org.key) && org.isSandbox === (targetScope === 'sandbox'), 'PRIVATE_NOM_B_SF_TARGET_CHANGED');
    const info = call(org,['org','display']);
    check(info.id === org.orgId && info.username === org.username && info.instanceUrl === org.instanceUrl,
      'PRIVATE_NOM_B_SF_IDENTITY_CHANGED');
    const rows = query(org,'SELECT Id,IsSandbox FROM Organization');
    check(rows.length === 1 && rows[0].Id === org.orgId && rows[0].IsSandbox === org.isSandbox,'PRIVATE_NOM_B_SF_ORG_CHANGED');
  }
  function readInventory(org, phase) {
    const names = pin.components.map(name => "'" + name + "'").join(',');
    const rows = query(org,'SELECT Name, Body, ApiVersion, Status FROM ApexClass WHERE NamespacePrefix = null AND Name IN ('+names+')',true);
    const images = {};
    check(rows.every(row => pin.components.includes(row.Name)) && new Set(rows.map(row => row.Name)).size === rows.length,
      'PRIVATE_NOM_B_SF_CLASS_SCOPE_CHANGED');
    for (const name of pin.components) {
      const row = rows.find(item => item.Name === name);
      images[name] = row ? digest(row.Body.replace(/\r\n/g,'\n').replace(/\n$/,'')) : null;
      if (row && phase === 'after') {
        check(row.Status === descriptors[name].status && Number(row.ApiVersion) === descriptors[name].apiVersion,
          'PRIVATE_NOM_B_SF_CLASS_DESCRIPTOR_CHANGED');
      }
    }
    return inventoryHash(images);
  }
  function assertQuiet(org) {
    check(query(org,"SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 2",true).length===0,
      'PRIVATE_NOM_B_OTHER_SF_DEPLOYMENT_ACTIVE');
  }
  function prepareValidation(org) {
    return { packageSha256:pin.archive, submit:() => call(org,['project','deploy','start','--metadata-dir',archive,
      '--single-package','--api-version','64.0','--dry-run','--async','--test-level','RunSpecifiedTests',
      ...pin.tests.flatMap(name=>['--tests',name])]) };
  }
  const deploy = (org,id) => {
    if (targetScope === 'sandbox') assertPrivateNomBFreshValidation(id);
    return call(org,['project','deploy','quick','--job-id',id,'--async']);
  };
  async function report(org,id) {
    for (let attempt=0;attempt<105;attempt+=1) {
      const result = call(org,['project','deploy','report','--job-id',id]);
      check(result.id === id,'PRIVATE_NOM_B_SF_REPORT_CHANGED');
      if (result.done) return normalizeRoutineSalesforceReport(result);
      await delay(6000);
    }
    throw Error('PRIVATE_NOM_B_SF_PENDING_RECONCILE_ORIGINAL');
  }
  function assertPilotClosed(org, actor) {
    check(org.key === 'production' && /^005[A-Za-z0-9]{15}$/u.test(actor ?? ''), 'PRIVATE_NOM_B_SF_ACTOR_CHANGED');
    check(query(org, "SELECT Id FROM FCOS_NomB_Pilot_Scope__c WHERE Actor_Id__c = '" + actor + "' LIMIT 1").length === 0
      && query(org, "SELECT Id FROM AuthSession WHERE UsersId = '" + actor + "' LIMIT 1").length === 0,
    'PRIVATE_NOM_B_SF_PILOT_ACTIVITY_PRESENT');
  }
  const readReport = (org,id) => normalizeRoutineSalesforceReport(call(org,['project','deploy','report','--job-id',id]));
  return { verifyIdentity, readInventory, assertQuiet, assertPilotClosed, prepareValidation, deploy, report, readReport };
}

