import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { nomBRevisionDeveeAdmission as bridge } from './outlook-nom-b-revision-devee-admission.mjs';
import { rollbackSandbox as pin } from './private-nom-b-rollback-plan.mjs';
import { normalizeRoutineSalesforceReport } from './salesforce-native-report-proof.mjs';
import { privateNomBSandbox } from './private-nom-b-sandbox-plan.mjs';
import { privateNomBNativeAdapter } from './private-nom-b-native.mjs';

export const normalizeRollbackPermission = bytes => bytes.toString('utf8')
  .replace(/^\uFEFF?<\?xml version=(?:"1\.0"|'1\.0')(?: encoding=(?:"UTF-8"|'utf-8'))?\?>/u,'')
  .trim().replace(/>[ \r\n\t]+</gu,'><');
const clsNames = names => names.map(name=>"'"+name+"'").join(',');

export function createRollbackSandboxNative(input) {
  return createRollbackMetadataNative(input, 'sandbox');
}

export function createRollbackProductionNative(input) {
  return createRollbackMetadataNative(input, 'production');
}

function createRollbackMetadataNative({ cwd, auth, archive, directory, sourceFiles, run = execFileSync }, targetScope) {
  const sandbox = targetScope === 'sandbox';
  const orgGuard = org => {
    const target = fcosSalesforceEnvironment(org.key);
    check((sandbox ? ['devee','qat'].includes(org.key) : org.key === 'production')
      && target?.isSandbox === sandbox && org.isSandbox === sandbox
      && target.orgId === org.orgId && target.alias === org.alias && target.username === org.username,
    'PRIVATE_NOM_B_ROLLBACK_SANDBOX_ONLY');
  };
  const existing = privateNomBNativeAdapter({ cwd,auth,targetScope });
  const permissionName = 'permissionsets/' + pin.permissionSet + '.permissionset';
  const permissionBytes = sourceFiles[permissionName];
  const nativePermission = normalizeRollbackPermission(permissionBytes);
  const images = Object.fromEntries(pin.components.map(name=>{
    const body=sourceFiles['classes/'+name+'.cls'].toString('utf8');
    const descriptor=sourceFiles['classes/'+name+'.cls-meta.xml'].toString('utf8');
    const api=descriptor.match(/<apiVersion>(\d+\.\d+)<\/apiVersion>/u)?.[1];
    check(api && /<status>Active<\/status>/u.test(descriptor),'PRIVATE_NOM_B_ROLLBACK_DESCRIPTOR_CHANGED');
    return [name,{hash:digest(body.replace(/\r\n/g,'\n').replace(/\n$/u,'')),apiVersion:Number(api)}];
  }));
  const before = digest({classes:Object.fromEntries(pin.components.map(name=>[name,null])),permission:null});
  const after = digest({classes:images,permission:digest(nativePermission)});

  function call(org,args,{project = cwd,timeout = 45_000,report = false} = {}) {
    orgGuard(org);
    let stdout;
    try {
      stdout=run('sf',[...args,'--target-org',org.alias,'--json'],
        {cwd:project,env:auth,encoding:'utf8',timeout,maxBuffer:12<<20,stdio:['ignore','pipe','pipe']});
    } catch (error) {
      if (!report || typeof error.stdout !== 'string') throw error;
      stdout=error.stdout;
    }
    const value=JSON.parse(stdout);
    check((value.status===0 || report) && value.result,'PRIVATE_NOM_B_ROLLBACK_NATIVE_REFUSED');
    return value.result;
  }

  function query(org,soql,tooling=false) {
    const result=call(org,['data','query',...(tooling?['--use-tooling-api']:[]),'--query',soql]);
    check(result.done === true && Array.isArray(result.records) && result.totalSize === result.records.length,
      'PRIVATE_NOM_B_ROLLBACK_NATIVE_INCOMPLETE');
    return result.records;
  }

  function assertTestProfile(org) {
    const profiles=query(org,"SELECT Id, UserLicense.Name, PermissionsViewAllData, PermissionsModifyAllData FROM Profile"
      + " WHERE Name = 'Minimum Access - Salesforce' LIMIT 2");
    const profile=profiles[0];
    check(profiles.length===1 && /^00e[A-Za-z0-9]{15}$/u.test(profile?.Id ?? '')
      && profile.UserLicense?.Name==='Salesforce' && profile.PermissionsViewAllData===false && profile.PermissionsModifyAllData===false,
    'PRIVATE_NOM_B_ROLLBACK_MINIMUM_TEST_PROFILE_REQUIRED');
    const parents=query(org,"SELECT Id FROM PermissionSet WHERE IsOwnedByProfile = true AND ProfileId = '"+profile.Id+"' LIMIT 2");
    check(parents.length===1 && /^0PS[A-Za-z0-9]{15}$/u.test(parents[0]?.Id ?? ''),'PRIVATE_NOM_B_ROLLBACK_TEST_PROFILE_ACCESS_CHANGED');
    const rights=query(org,"SELECT Id FROM ObjectPermissions WHERE ParentId = '"+parents[0].Id
      +"' AND SObjectType IN ('Account','STEM__c','Nomination__c','FCOS_Nomination_Filing__c')"
      +" AND (PermissionsRead = true OR PermissionsCreate = true OR PermissionsEdit = true OR PermissionsDelete = true"
      +" OR PermissionsModifyAllRecords = true OR PermissionsViewAllRecords = true) LIMIT 1");
    check(rights.length===0,'PRIVATE_NOM_B_ROLLBACK_TEST_PROFILE_ACCESS_CHANGED');
  }

  function retrievePermission(org) {
    const project=mkdtempSync(join(directory,'rollback-permission-'));
    try {
      mkdirSync(join(project,'force-app'));
      writeFileSync(join(project,'sfdx-project.json'),JSON.stringify({
        packageDirectories:[{path:'force-app',default:true}],sourceApiVersion:'64.0',
      }));
      const output=call(org,['project','retrieve','start','--metadata','PermissionSet:'+pin.permissionSet,
        '--target-metadata-dir','native','--unzip','--wait','3'],{project,timeout:200_000});
      check(output.done && output.success && output.status === 'Succeeded' && /^09S[A-Za-z0-9]{15}$/u.test(output.id),
        'PRIVATE_NOM_B_ROLLBACK_PERMISSION_RETRIEVE_FAILED');
      const root=join(project,'native');
      const files=readdirSync(root,{recursive:true,withFileTypes:false});
      const paths=files.filter(path=>path.endsWith('/'+permissionName));
      check(paths.length===1 && /^(?:unpackaged\/){1,2}permissionsets\//u.test(paths[0]),
        'PRIVATE_NOM_B_ROLLBACK_PERMISSION_SCOPE_CHANGED');
      const exact=normalizeRollbackPermission(readFileSync(join(root,paths[0])));
      check(exact===nativePermission,'PRIVATE_NOM_B_ROLLBACK_PERMISSION_BYTES_CHANGED');
      return digest(exact);
    } finally {
      rmSync(project,{recursive:true,force:true});
    }
  }

  function readInventory(org, phase) {
    const names=[...privateNomBSandbox.components,...pin.components];
    const rows=query(org,'SELECT Name, Body, ApiVersion, Status FROM ApexClass WHERE NamespacePrefix = null AND Name IN ('+clsNames(names)+')',true);
    check(new Set(rows.map(row=>row.Name)).size===rows.length && rows.every(row=>names.includes(row.Name)),
      'PRIVATE_NOM_B_ROLLBACK_INVENTORY_CHANGED');
    const bodyDigest=row=>digest(row.Body.replace(/\r\n/g,'\n').replace(/\n$/u,''));
    check(privateNomBSandbox.components.every(name=>{
      const row=rows.find(item=>item.Name===name);
      return row?.Status==='Active' && bodyDigest(row)===bridge.postimages[name];
    }),'PRIVATE_NOM_B_ROLLBACK_BRIDGE_DRIFT');
    const classes=Object.fromEntries(pin.components.map(name=>{
      const row=rows.find(item=>item.Name===name);
      if(!row) return [name,null];
      check(row.Status==='Active','PRIVATE_NOM_B_ROLLBACK_CLASS_INACTIVE');
      return [name,{hash:bodyDigest(row),apiVersion:Number(row.ApiVersion)}];
    }));
    const psets=query(org,"SELECT Id FROM PermissionSet WHERE Name = '"+pin.permissionSet+"' LIMIT 2");
    check(psets.length<=1,'PRIVATE_NOM_B_ROLLBACK_PERMISSION_SCOPE_CHANGED');
    if (phase==='before') check(psets.length===0,'PRIVATE_NOM_B_ROLLBACK_PREIMAGE_CHANGED');
    check(query(org,"SELECT Id FROM PermissionSetAssignment WHERE PermissionSet.Name = '"+pin.permissionSet+"' LIMIT 1").length===0,
      'PRIVATE_NOM_B_ROLLBACK_GRANT_ALREADY_ASSIGNED');
    return digest({classes,permission:psets.length?retrievePermission(org):null});
  }

  const readReport = (org,id) => normalizeRoutineSalesforceReport(call(org,['project','deploy','report','--job-id',id],{report:true}));
  return {
    before,after, readInventory, readReport, assertTestProfile,
    verifyIdentity(org){orgGuard(org);existing.verifyIdentity(org);},
    assertPilotClosed(org, actor){orgGuard(org);existing.assertPilotClosed(org,actor);},
    assertQuiet(org){orgGuard(org);existing.assertQuiet(org);},
    prepareValidation(org){
      orgGuard(org);
      check(org.key!=='devee','PRIVATE_NOM_B_ROLLBACK_REUSE_ORIGINAL_DEVEE_VALIDATION');
      return {packageSha256:pin.archive,submit:()=>call(org,['project','deploy','start','--metadata-dir',archive,
        '--single-package','--api-version','64.0','--dry-run','--async','--test-level','RunSpecifiedTests','--tests',pin.tests[0]])};
    },
    deploy(org,id){
      orgGuard(org);
      check(/^0Af[A-Za-z0-9]{15}$/u.test(id ?? '') && (org.key==='devee')===(id===pin.originalJob),
        'PRIVATE_NOM_B_ROLLBACK_VALIDATION_SCOPE_CHANGED');
      return call(org,['project','deploy','quick','--job-id',id,'--async']);
    },
    async report(org,id){
      for(let i=0;i<105;i++){
        const report=readReport(org,id);
        check(report.id===id,'PRIVATE_NOM_B_ROLLBACK_REPORT_CHANGED');
        if(report.done) return report;
        await new Promise(resolve=>setTimeout(resolve,6000));
      }
      throw Error('PRIVATE_NOM_B_ROLLBACK_ORIGINAL_REPORT_PENDING');
    },
  };
}
