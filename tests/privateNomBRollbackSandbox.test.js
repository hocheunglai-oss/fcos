import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { createRollbackProductionNative, createRollbackSandboxNative, normalizeRollbackPermission } from '../scripts/lib/rapid-release/private-nom-b-rollback-native.mjs';
import { readRollbackMirrorDraft } from '../scripts/lib/rapid-release/private-nom-b-rollback-sandbox.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { assertRollbackArchiveMembers, readRollbackArchive, readRollbackSandboxManifest, rollbackMembers, rollbackSandbox,
  rollbackRecovery, rollbackSandboxManifest, rollbackSandboxReleaseId, verifyRollbackQualification } from '../scripts/lib/rapid-release/private-nom-b-rollback-plan.mjs';

import { readRollbackProductionManifest, rollbackProductionManifest, withRollbackProductionDirectory }
  from '../scripts/lib/rapid-release/private-nom-b-rollback-production.mjs';

const sha='a'.repeat(40);
function workflow(plan,override={}){
  return {FCOS_METADATA_PHASE:'sandbox',FCOS_METADATA_CANDIDATE_SHA:plan.application,
    FCOS_METADATA_MANIFEST:JSON.stringify(plan),FCOS_METADATA_MANIFEST_HASH:digest(plan),...override};
}

test('private rollback intake is sandbox-only and its plan and three components cannot be substituted',()=>{
  const plan=rollbackSandboxManifest(sha,'check');
  assert.deepEqual(readRollbackSandboxManifest(workflow(plan),sha),plan);
  assert.throws(()=>readRollbackSandboxManifest(workflow(plan,{FCOS_METADATA_PHASE:'production'})),/SANDBOX_ONLY/u);
  assert.throws(()=>readRollbackSandboxManifest(workflow(plan,{FCOS_RAPID_SALESFORCE_PRODUCTION_CLIENT_ID:'x'})),/SANDBOX_ONLY/u);
  assert.throws(()=>readRollbackSandboxManifest(workflow({...plan,archive:'0'.repeat(64)}),sha),/PLAN_CHANGED/u);
  assert.throws(()=>rollbackSandboxManifest(sha,'apply'),/PLAN_INVALID/u);
  assert.throws(()=>readRollbackArchive(Buffer.from('other').toString('base64')),/ARCHIVE_CHANGED/u);
  assert.throws(()=>assertRollbackArchiveMembers([...Object.keys(rollbackMembers),'../outside'],()=>Buffer.alloc(0)),/SCOPE_CHANGED/u);
  assert.throws(()=>assertRollbackArchiveMembers(Object.keys(rollbackMembers),()=>Buffer.alloc(0)),/BYTES_CHANGED/u);
});

test('apply adopts only a current qualified sandbox run for this exact controller, archive and DEVEE report',async()=>{
  const apply=rollbackSandboxManifest(sha,'apply',123), prior=rollbackSandboxManifest(sha,'check');
  const terminal={
    releaseId:'outlook-nom-b-private-rollback-sandbox-check-v1',event:'release.complete',manifestHash:digest(prior),
    data:{state:'private_nom_b_rollback_sandbox_preflight_verified',controllerSha:sha,handoverId:456,
      archiveSha256:rollbackSandbox.archive,validation:rollbackSandbox.originalJob,nativeReport:rollbackSandbox.originalReport,
      providerWrites:0,productionFilingOff:true,bothPreviewsProtected:true,runId:789},
  };
  const row={id:123,sha:prior.application,creator:{id:41898282},environment:'fcos-release-journal-v1',
    created_at:'2026-12-30T17:00:00Z',payload:{...terminal,recordHash:digest(terminal)}};
  const run={id:789,repository:{id:1278654816},actor:{id:265701760},run_attempt:1,event:'workflow_dispatch',
    head_branch:'main',path:'.github/workflows/fcos-salesforce-metadata-release.yml',status:'completed',
    conclusion:'success',display_title:'FCOS Salesforce metadata sandbox '+digest(prior)};
  const github={read:async path=>path.endsWith('/123')?row:run};
  const now=Date.parse('2026-12-30T17:10:00Z');
  await verifyRollbackQualification(github,apply,456,now);
  await assert.rejects(verifyRollbackQualification(github,apply,457,now),/QUALIFICATION_CHANGED/u);
  await assert.rejects(verifyRollbackQualification(github,apply,456,now+60*60_000),/QUALIFICATION_CHANGED/u);
  run.conclusion='failure';
  await assert.rejects(verifyRollbackQualification(github,apply,456,now),/QUALIFICATION_RUN_CHANGED/u);
});

test('native sandbox rollback cannot start Production or revalidate DEVEE and scopes Quick Deploy to its original job',()=>{
  const sourceFiles=Object.fromEntries(Object.keys(rollbackMembers).map(name=>[name,Buffer.from(name.endsWith('.cls-meta.xml')
    ? '<apiVersion>64.0</apiVersion><status>Active</status>' : 'fixture')]));
  const calls=[];
  const sandbox=createRollbackSandboxNative({cwd:'/test',auth:{},archive:'/validated.zip',directory:'/test',sourceFiles,
    run:(_command,args)=>{
      calls.push(args);
      return JSON.stringify({status:0,result:{id:'0Af000000000001AAA'}});
    }});
  const devee=fcosSalesforceEnvironment('devee'), qat=fcosSalesforceEnvironment('qat'), production=fcosSalesforceEnvironment('production');
  assert.throws(()=>sandbox.deploy(production,rollbackSandbox.originalJob),/SANDBOX_ONLY/u);
  assert.throws(()=>sandbox.prepareValidation(devee),/REUSE_ORIGINAL_DEVEE/u);
  assert.throws(()=>sandbox.deploy(qat,rollbackSandbox.originalJob),/VALIDATION_SCOPE_CHANGED/u);
  assert.throws(()=>sandbox.deploy(devee,'0Af000000000001AAA'),/VALIDATION_SCOPE_CHANGED/u);
  assert.deepEqual(calls,[]);
  sandbox.deploy(devee,rollbackSandbox.originalJob);
  sandbox.prepareValidation(qat).submit();
  assert.deepEqual(calls[0],['project','deploy','quick','--job-id',rollbackSandbox.originalJob,'--async','--target-org',devee.alias,'--json']);
  assert.ok(calls[1].includes('--dry-run'));
  assert.ok(calls[1].includes(qat.alias));
});

test('permission readback ignores only XML layout and keeps class and object access significant',()=>{
  const permission=xml=>normalizeRollbackPermission(Buffer.from(xml));
  const exact='<PermissionSet><classAccesses><apexClass>FCOSNomBLiveRollback</apexClass></classAccesses></PermissionSet>';
  assert.equal(permission("<?xml version='1.0' encoding='utf-8'?>\n"+exact.replaceAll('><','>\r\n    <')),exact);
  assert.notEqual(permission(exact.replace('FCOSNomBLiveRollback','FCOSNominationFilingRest')),exact);
  assert.notEqual(permission(exact.replace('</PermissionSet>','<objectPermissions><object>Account</object></objectPermissions></PermissionSet>')),exact);
});

test('missing or elevated QAT test profile prevents protected preparation',()=>{
  const sourceFiles=Object.fromEntries(Object.keys(rollbackMembers).map(name=>[name,Buffer.from(name.endsWith('.cls-meta.xml')
    ? '<apiVersion>64.0</apiVersion><status>Active</status>' : 'fixture')]));
  const qat=fcosSalesforceEnvironment('qat');
  const profile={Id:'00e000000000001AAA',UserLicense:{Name:'Salesforce'},PermissionsViewAllData:false,PermissionsModifyAllData:false};
  const parent={Id:'0PS000000000001AAA'};
  for(const [rows,error] of [[[],/MINIMUM_TEST_PROFILE_REQUIRED/u],[[{...profile,PermissionsModifyAllData:true}],/MINIMUM_TEST_PROFILE_REQUIRED/u]]) {
    const reader=createRollbackSandboxNative({cwd:'/test',auth:{},archive:'/reviewed.zip',directory:'/test',sourceFiles,
      run:()=>JSON.stringify({status:0,result:{done:true,totalSize:rows.length,records:rows}})});
    assert.throws(()=>reader.assertTestProfile(qat),error);
  }
  const reader=createRollbackSandboxNative({cwd:'/test',auth:{},archive:'/reviewed.zip',directory:'/test',sourceFiles,
    run:(_cmd,args)=>{
      const query=args[args.indexOf('--query')+1];
      const rows=query.includes('FROM Profile')?[profile]:query.includes('FROM PermissionSet')?[parent]:[];
      return JSON.stringify({status:0,result:{done:true,totalSize:rows.length,records:rows}});
    }});
  assert.doesNotThrow(()=>reader.assertTestProfile(qat));
});

test('reads the native REST draft before Salesforce work and refuses an inaccessible or wrong draft',()=>{
  const parent=rollbackSandbox.mirrorParent;
  const ref=rollbackSandbox.mirrorBranch;
  const draft={number:9,state:'open',draft:true,base:{repo:{id:1318388488}},head:{repo:{id:1318388488},sha:parent,ref}};
  const target=readRollbackMirrorDraft(endpoint=>{
    assert.equal(endpoint,'repos/ivanyk20/fcbhk/pulls/9');
    return draft;
  });
  assert.deepEqual(target,{pullRequest:9,branch:ref,head:parent,state:'OPEN',isDraft:true});
  assert.throws(()=>readRollbackMirrorDraft(()=>{throw new Error('Private transport details');}),/MIRROR_DRAFT_READ_FAILED/u);
  assert.throws(()=>readRollbackMirrorDraft(()=>({...draft,draft:false})),/MIRROR_DRAFT_CHANGED/u);
});

test('mirror recovery binds the failed run and terminal DEVEE chain in a separate sandbox manifest',()=>{
  const check=rollbackSandboxManifest(sha,'recovery-check');
  const apply=rollbackSandboxManifest(sha,'recovery-apply',456);
  assert.equal(check.originalApplyRun,52811743466);
  assert.equal(apply.originalJournalTip,rollbackRecovery.tip);
  assert.notEqual(digest(check),digest(rollbackSandboxManifest(sha,'check')));
  assert.notEqual(rollbackSandboxReleaseId(check.mode),rollbackSandboxReleaseId('check'));
  assert.deepEqual(readRollbackSandboxManifest(workflow(apply),sha),apply);
  assert.throws(()=>readRollbackSandboxManifest(workflow({...apply,originalJournalTip:'0'.repeat(64)}),sha),/PLAN_CHANGED/u);
  assert.throws(()=>rollbackSandboxManifest(sha,'recovery-apply'),/PLAN_INVALID/u);
});

test('the separate production manifest permits only the exact metadata package and completed sandbox receipt',()=>{
  const plan=rollbackProductionManifest(sha);
  const env=manifest=>({...workflow(manifest),FCOS_METADATA_PHASE:'production',FCOS_METADATA_SANDBOX_RECEIPT:'8967489032'});
  assert.deepEqual(readRollbackProductionManifest(env(plan),sha),{manifest:plan,hash:digest(plan)});
  assert.deepEqual(plan.components,['ApexClass:FCOSNomBLiveRollback','ApexClass:FCOSNomBLiveRollbackTest','PermissionSet:FCOS_NomB_Rollback_Only']);
  assert.throws(()=>readRollbackProductionManifest({...env(plan),FCOS_METADATA_SANDBOX_RECEIPT:'8967373352'},sha),/MANIFEST_CHANGED/u);
  assert.throws(()=>readRollbackProductionManifest(env({...plan,filingEnablement:true}),sha),/MANIFEST_CHANGED/u);
  assert.throws(()=>readRollbackProductionManifest(env({...plan,pilotAccessChange:true}),sha),/MANIFEST_CHANGED/u);
  assert.throws(()=>readRollbackProductionManifest(env({...plan,originalProductionRun:123}),sha),/MANIFEST_CHANGED/u);
  assert.throws(()=>readRollbackProductionManifest(workflow(plan),sha),/MANIFEST_CHANGED/u);
});

test('the production metadata provider refuses a sandbox target before invoking Salesforce',()=>{
  const sourceFiles={
    'permissionsets/FCOS_NomB_Rollback_Only.permissionset':Buffer.from('<PermissionSet/>'),
    ...Object.fromEntries(rollbackSandbox.components.flatMap(name=>[
      ['classes/'+name+'.cls',Buffer.from('class '+name+' {}')],
      ['classes/'+name+'.cls-meta.xml',Buffer.from('<apiVersion>64.0</apiVersion><status>Active</status>')],
    ])),
  };
  const native=createRollbackProductionNative({sourceFiles,run:()=>assert.fail('Salesforce should not be called')});
  assert.throws(()=>native.prepareValidation(fcosSalesforceEnvironment('devee')),/SANDBOX_ONLY/u);
  assert.throws(()=>native.assertPilotClosed(fcosSalesforceEnvironment('qat'),'005000000000000AAA'),/SANDBOX_ONLY/u);
});

test('retains the Production archive directory across async owner admission and removes it on settle',async()=>{
  const root=mkdtempSync(join(tmpdir(),'fcos-test-rollback-dir-'));
  try{
    let directory, authorize;
    const pending=withRollbackProductionDirectory(root,async path=>{
      directory=path;
      await new Promise(resolve=>{authorize=resolve;});
      writeFileSync(join(path,'reviewed.zip'),'fixture',{flag:'wx'});
      return 'applied';
    });
    assert.ok(existsSync(directory));
    authorize();
    assert.equal(await pending,'applied');
    assert.equal(existsSync(directory),false);
    await assert.rejects(withRollbackProductionDirectory(root,async path=>{
      directory=path;
      throw new Error('owner refused');
    }),/owner refused/u);
    assert.equal(existsSync(directory),false);
  }finally{rmSync(root,{recursive:true,force:true});}
});
