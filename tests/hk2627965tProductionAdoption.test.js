import test from 'node:test';
import assert from 'node:assert/strict';
import { readProductionAdoption } from '../scripts/lib/rapid-release/hk2627965t-production-adoption.mjs';
import { sandboxPlanDigest, sandboxReleaseId, fixtureKey } from '../scripts/release-hk2627965t-sandbox.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { baseline,candidate,sourceHash,fingerprint } from '../scripts/lib/rapid-release/hk2627965t-source.mjs';
import { fixtureCandidate,fixtureSourceHash } from '../scripts/lib/rapid-release/hk2627965t-fixture-source.mjs';
import { fixturePromotion } from '../scripts/lib/rapid-release/hk2627965t-fixture-promotion.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';

const controller='74d14fd216c2e7265d643bad846938e3a17b61b4', revision='a'.repeat(40), runId=12345, deveeId=8406716371, desktopId=8407438061;
const dv='0AfHF000007NtHa0AK', dd='0AfHF000007Nw480AC', fv=fixturePromotion.deveeValidationId, fd='0AfHF000007Nw490AC', qv='0AfHF000007NoGH0A0', qd='0AfHF000007Ns5J0AS', old='0AfBh000006qXfeKAE';
const pkg='c'.repeat(64), installed='b'.repeat(64), timestamp='2026-12-09T08:00:00.000Z';
function fixture() {
  const rows=[];
  const append=(id,event,data)=>{
    const content={schemaVersion:1,kind:'fcos_rapid_release_event',releaseId:sandboxReleaseId,manifestHash:sandboxPlanDigest,sequence:rows.length,previousHash:rows.at(-1)?.payload.recordHash||null,event,data};
    rows.push({id,created_at:'2026-12-09T08:00:00Z',creator:{id:41898282},payload:{...content,recordHash:digest(content)}});
  };
  const cp=(id,fp,stage,operation,outcome,job)=>append(id,'salesforce.checkpoint',{fingerprint:fp,stage,operation,outcome,job});
  append(deveeId,'release.waiting',{runId:48282761551,revision:'bd8497c7f1fa3ac1847cece042aee08a052cbda0',candidate,sourceHash,fingerprint,validationJob:dv,deploymentJob:dd,state:'awaiting_desktop_acceptance'});
  cp(1,fingerprint,'devee','validation','resolved',{id:dv,validationId:null}); cp(2,fingerprint,'devee','deployment','resolved',{id:dd,validationId:dv});
  append(8410718081,'salesforce.checkpoint',{fingerprint,stage:'shared_mirror',operation:'publication',outcome:'resolved',mirror:fixturePromotion.originalMirror});
  cp(8410722003,fingerprint,'qat','validation','pending',{id:null,validationId:null,submittedAt:timestamp,packageSha256:pkg});
  cp(8410723615,fingerprint,'qat','validation','pending',{id:old,validationId:null,submittedAt:timestamp,packageSha256:pkg});
  cp(3,fingerprint,'qat','validation','resolved',{id:old,validationId:null,submittedAt:timestamp,packageSha256:pkg});
  const fp=fixturePromotion.fingerprint;
  cp(4,fp,'devee','validation','resolved',{id:fv,validationId:null}); cp(5,fp,'devee','deployment','resolved',{id:fd,validationId:fv});
  append(6,'salesforce.checkpoint',{fingerprint:fp,stage:'shared_mirror',operation:'publication',outcome:'resolved',mirror:{pullRequest:9,commit:'d'.repeat(40)}});
  cp(7,fp,'qat','validation','resolved',{id:qv,validationId:null,packageSha256:pkg}); cp(8,fp,'qat','deployment','resolved',{id:qd,validationId:qv});
  append(99,'release.complete',{runId,revision,deveeReceiptId:deveeId,desktopReceiptId:desktopId,candidate:fixtureCandidate,sourceHash:fixtureSourceHash,fingerprint:fp,productionWrites:0,ownerDigest:'e'.repeat(64),devee:{validationJob:fv,deploymentJob:fd,installedDigest:installed},qat:{validationJob:qv,deploymentJob:qd,installedDigest:installed},mirrorCommit:'d'.repeat(40)});
  const desktop={id:desktopId,created_at:'2026-12-09T08:10:00Z',sha:baseline,environment:'fcos-sandbox-desktop-acceptance-v1',creator:{id:265701760,login:'hocheunglai-oss'},payload:{kind:'fcos_hk2627965t_desktop_acceptance_v2',fingerprint,candidate,deveeReceiptId:deveeId,deveeDeploymentJob:dd,orgId:fcosSalesforceEnvironment('devee').orgId,synthetic:true,literalBrowser:true,reviewed:true,recorded:true,proformas:1,pdfFiles:1,operationIds:1,pdfVerified:true,settingsRestored:true,permissionsRestored:true,fixtureDisposition:'retained',fixtureKey,fixtureDigest:'a'.repeat(64),evidenceDigest:'b'.repeat(64)}};
  const run={id:runId,repository:{id:1278654816},head_sha:revision,head_branch:'main',actor:{id:265701760},triggering_actor:{id:265701760},run_attempt:1,path:'.github/workflows/fcos-hk2627965t-sandbox.yml@refs/heads/main',status:'completed',conclusion:'success',event:'workflow_dispatch',display_title:'FCOS HK2627965T sandbox fixture 8406716371 8407438061'};
  const jobs={total_count:2,jobs:[{name:'preflight',conclusion:'success'},{name:'sandbox',conclusion:'success'}]};
  return {rows,desktop,run,jobs,github:{candidateSha:baseline,pages:async()=>rows,read:async path=>path.endsWith('/jobs?filter=all&per_page=100')?jobs:path.endsWith('/deployments/'+desktopId)?desktop:run}};
}
const adopt=f=>readProductionAdoption(f.github,runId,controller,revision);
function rehash(rows){let prev=null; for(let i=0;i<rows.length;i++){const {recordHash,...payload}=rows[i].payload; const p={...payload,sequence:i,previousHash:prev}; prev=digest(p);rows[i].payload={...p,recordHash:prev};}}
test('adopts exact fixture continuation and two-component evidence',async()=>{
  const result=await adopt(fixture());
  assert.equal(result.qatDeployment,qd); assert.equal(result.deveeFixtureDeployment,fd); assert.equal(result.sourceHash,fixtureSourceHash);
  assert.equal(result.qatRevision,revision); assert.equal(result.packageSha256,pkg); assert.equal(result.scope.length,2); assert.equal(result.files.length,7);
});
test('requires pinned revision, controller, exact run and original desktop acceptance',async()=>{
  let f=fixture(); await assert.rejects(()=>readProductionAdoption(f.github,runId,controller));
  await assert.rejects(()=>readProductionAdoption(f.github,runId,'a'.repeat(40),revision));
  f=fixture(); f.desktop.payload.pdfVerified=false; await assert.rejects(()=>adopt(f));
  f=fixture(); f.run.head_sha=controller; await assert.rejects(()=>adopt(f));
  f=fixture(); f.run.conclusion='failure'; await assert.rejects(()=>adopt(f));
});
test('rejects altered resolved lineage, package, mirror, installed proof, and Production writes',async()=>{
  const mutations=[
    rows=>rows.find(r=>r.id===3).payload.data.job.id=qv,
    rows=>rows.find(r=>r.id===7).payload.data.job.packageSha256='invalid',
    rows=>rows.find(r=>r.id===6).payload.data.mirror.commit='f'.repeat(40),
    rows=>rows.at(-1).payload.data.qat.installedDigest='f'.repeat(64),
    rows=>rows.at(-1).payload.data.productionWrites=1,
    rows=>rows.find(r=>r.id===8).payload.data.outcome='pending',
    rows=>rows.find(r=>r.id===8).payload.data.stage='production',
  ];
  for (const mutate of mutations){const f=fixture(); mutate(f.rows); rehash(f.rows); await assert.rejects(()=>adopt(f));}
});
