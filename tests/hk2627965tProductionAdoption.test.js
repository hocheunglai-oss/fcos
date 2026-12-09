import test from 'node:test';
import assert from 'node:assert/strict';
import { proformaPackageSha256, readProductionAdoption } from '../scripts/lib/rapid-release/hk2627965t-production-adoption.mjs';
import { sandboxPlanDigest, sandboxReleaseId, fixtureKey } from '../scripts/release-hk2627965t-sandbox.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { baseline,candidate,sourceHash,fingerprint } from '../scripts/lib/rapid-release/hk2627965t-source.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';

const controller='74d14fd216c2e7265d643bad846938e3a17b61b4', runId=12345, deveeId=8406716371, desktopId=8407438061;
const approvedRevision='dfe4bcbc6d258e8bf35e1dd3a96067ed89114536';
const dv='0AfHF000007NtHa0AK', dd='0AfHF000007Nw480AC', qv='0AfHF000007NoGH0A0', qd='0AfHF000007Ns5J0AS';
function fixture() {
  const rows=[];
  const append=(id,event,data)=>{
    const content={schemaVersion:1,kind:'fcos_rapid_release_event',releaseId:sandboxReleaseId,manifestHash:sandboxPlanDigest,sequence:rows.length,previousHash:rows.at(-1)?.payload.recordHash||null,event,data};
    rows.push({id,created_at:'2026-12-09T08:00:00Z',creator:{id:41898282},payload:{...content,recordHash:digest(content)}});
  };
  append(deveeId,'release.waiting',{runId:48282761551,revision:'bd8497c7f1fa3ac1847cece042aee08a052cbda0',candidate,sourceHash,fingerprint,validationJob:dv,deploymentJob:dd,state:'awaiting_desktop_acceptance'});
  let n=1;
  for (const [stage,operation,job,validationId] of [['devee','validation',dv,null],['devee','deployment',dd,dv],['qat','validation',qv,null],['qat','deployment',qd,qv]]) append(n++,'salesforce.checkpoint',{fingerprint,stage,operation,outcome:'resolved',job:{id:job,validationId,...(operation==='validation'&&{packageSha256:proformaPackageSha256})}});
  append(n++,'salesforce.checkpoint',{fingerprint,stage:'shared_mirror',operation:'publication',outcome:'resolved',mirror:{pullRequest:9,commit:'a'.repeat(40)}});
  append(99,'release.complete',{runId,revision:approvedRevision,deveeReceiptId:deveeId,desktopReceiptId:desktopId,candidate,sourceHash,fingerprint,productionWrites:0,validationJob:qv,deploymentJob:qd,mirrorCommit:'a'.repeat(40),bundleDigest:'b'.repeat(64)});
  const desktop={id:desktopId,created_at:'2026-12-09T08:10:00Z',sha:baseline,environment:'fcos-sandbox-desktop-acceptance-v1',creator:{id:265701760,login:'hocheunglai-oss'},payload:{kind:'fcos_hk2627965t_desktop_acceptance_v2',fingerprint,candidate,deveeReceiptId:deveeId,deveeDeploymentJob:dd,orgId:fcosSalesforceEnvironment('devee').orgId,synthetic:true,literalBrowser:true,reviewed:true,recorded:true,proformas:1,pdfFiles:1,operationIds:1,pdfVerified:true,settingsRestored:true,permissionsRestored:true,fixtureDisposition:'retained',fixtureKey,fixtureDigest:'a'.repeat(64),evidenceDigest:'b'.repeat(64)}};
  const run={id:runId,repository:{id:1278654816},head_sha:approvedRevision,head_branch:'main',actor:{id:265701760},triggering_actor:{id:265701760},run_attempt:1,path:'.github/workflows/fcos-hk2627965t-sandbox.yml@refs/heads/main',status:'completed',conclusion:'success',event:'workflow_dispatch',display_title:'FCOS HK2627965T sandbox qat 8406716371 8407438061'};
  const jobs={total_count:2,jobs:[{name:'preflight',conclusion:'success'},{name:'sandbox',conclusion:'success'}]};
  return {rows,desktop,run,jobs,github:{candidateSha:baseline,pages:async()=>rows,read:async path=>path.endsWith('/jobs?filter=all&per_page=100')?jobs:path.endsWith('/deployments/'+desktopId)?desktop:run}};
}

test('adopts exact completed sandbox lineage',async()=>{
  const f=fixture(), result=await readProductionAdoption(f.github,runId,controller);
  assert.equal(result.qatDeployment,qd); assert.equal(result.deveeReceiptId,deveeId); assert.equal(result.sourceHash,sourceHash); assert.equal(result.qatRevision,approvedRevision);
});
test('rejects unapproved controller, altered desktop, failed workflow, and broken lineage',async()=>{
  let f=fixture(); await assert.rejects(()=>readProductionAdoption(f.github,runId,'a'.repeat(40)));
  f=fixture(); f.desktop.payload.pdfVerified=false; await assert.rejects(()=>readProductionAdoption(f.github,runId,controller));
  f=fixture(); f.run.head_sha=controller; await assert.rejects(()=>readProductionAdoption(f.github,runId,controller));
  f=fixture(); f.run.conclusion='failure'; await assert.rejects(()=>readProductionAdoption(f.github,runId,controller));
  f=fixture(); f.rows[0].payload.data.deploymentJob=qd; await assert.rejects(()=>readProductionAdoption(f.github,runId,controller));
});

test('rejects pending operations and Production checkpoints even in valid journal chains',async()=>{
  for (const data of [
    {fingerprint,stage:'qat',operation:'deployment',outcome:'pending',job:{id:qd,validationId:qv}},
    {fingerprint,stage:'production',operation:'validation',outcome:'resolved',job:{id:qv,validationId:null}},
  ]) {
    const f=fixture();
    const final=f.rows.pop();
    const previous=f.rows.at(-1).payload.recordHash;
    const content={schemaVersion:1,kind:'fcos_rapid_release_event',releaseId:sandboxReleaseId,manifestHash:sandboxPlanDigest,sequence:f.rows.length,previousHash:previous,event:'salesforce.checkpoint',data};
    const row={id:88,creator:{id:41898282},payload:{...content,recordHash:digest(content)}};
    f.rows.push(row);
    const {recordHash: _recordHash,...last}=final.payload;
    const revised={...last,sequence:f.rows.length,previousHash:row.payload.recordHash};
    f.rows.push({...final,payload:{...revised,recordHash:digest(revised)}});
    await assert.rejects(()=>readProductionAdoption(f.github,runId,controller));
  }
});
