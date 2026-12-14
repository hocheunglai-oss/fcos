import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createManifest, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { readDashboardAuditOriginal } from '../scripts/lib/rapid-release/dashboard-audit-closeout.mjs';
import { publishCompletedLabel } from '../scripts/lib/rapid-release/engine.mjs';

const sha='a'.repeat(40), hash='b'.repeat(64), controller='c'.repeat(40);
const deployedAt='2026-12-14T14:58:31.773Z';
const approvedAt='2026-12-14T14:45:01Z';

function fixture(change = () => {}) {
  const releaseId='rapid-audit-closeout-fixture';
  const manifest=createManifest({releaseId,controllerSha:controller,
    candidate:{sha,sourceDigest:hash,lockDigest:hash},
    previous:{sha:'d'.repeat(40),deploymentId:'dpl_old',configurationDigest:hash,schemaDigest:hash},
    paths:['src/components/dashboard/Table.jsx'],
    publicEnvironment:{VITE_SUPABASE_URL:'https://'+targets().supabaseProject+'.supabase.co',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_'+'p'.repeat(25)},
  });
  const manifestHash=digest(manifest),buildId=manifest.build.buildId;
  const staged={id:'dpl_audit',sha,manifestHash,buildId,artifactDigest:hash};
  const stamp={manifestHash,buildId,deploymentId:staged.id,activatedAt:deployedAt};
  const original={id:49312726928,run_attempt:1,status:'completed',conclusion:'success',head_sha:'e'.repeat(40),
    head_branch:'main',path:'.github/workflows/fcos-rapid-release.yml',actor:{id:265701760},repository:{id:1278654816},created_at:approvedAt};
  const events=[
    ['release.prepared',{manifest}], ['build.passed',{artifactDigest:hash}],
    ['stage.intent',{operationId:'stage'}], ['stage.result',{operationId:'stage',outcome:'applied',result:staged}],
    ['smoke.passed',{deploymentId:staged.id,businessWrites:0}],
    ['approval.accepted',{manifestHash,candidateSha:sha,buildId,deploymentId:staged.id,previousDeploymentId:'dpl_old',
      environment:'fcos-production-release',reviewer:targets().account,nativeReviewVerified:true,runId:original.id,approvedAt}],
    ['promote.intent',{operationId:'promote'}],['promote.result',{operationId:'promote',outcome:'applied',result:staged}],
    ['production.activated',stamp],
    ['live.passed',{passed:true,observationMs:300000,deploymentId:staged.id,buildId,businessWrites:0}],
    ['release.complete',{deploymentId:staged.id}],['label.publish_requested',{...stamp}],
  ];
  change(events);
  const records=[];
  function append(event,data) {
    const content={schemaVersion:1,kind:'fcos_rapid_release_event',releaseId,manifestHash,
      previousHash:records.at(-1)?.payload.recordHash??null,sequence:records.length,event,data};
    records.push({id:records.length+1,sha,ref:sha,creator:{id:41898282},environment:'fcos-release-journal-v1',
      task:'fcos-release-journal',payload:{...content,recordHash:digest(content)}});
  }
  for(const [event,data] of events) append(event,data);
  const request=records.find(row=>row.payload.event==='label.publish_requested');
  const pin={releaseId,originalRunId:original.id,originalDispatcher:original.head_sha,originalController:controller,
    manifestHash,candidate:sha,deploymentId:staged.id,activatedAt:deployedAt,
    labelRequestId:request?.id??12,labelRequestHash:request?.payload.recordHash};
  return { records, original, pin, stamp, append };
}

test('Dashboard audit closeout reuses the verified original timestamp and emits a single label event',async()=>{
  const f=fixture();
  const original=readDashboardAuditOriginal(f.records,f.original,f.pin);
  const calls=[];
  const publish=()=>publishCompletedLabel({...original,journal:{read:async()=>f.records,append:f.append},
    publishReleaseLabel:async facts=>calls.push(facts)});
  assert.deepEqual(await publish(),{status:'published'});
  assert.deepEqual(await publish(),{status:'published'});
  assert.deepEqual(calls,[{manifest:original.manifest,...f.stamp}]);
  assert.equal(readDashboardAuditOriginal(f.records,f.original,f.pin).stamp.activatedAt,deployedAt);
});

test('Dashboard audit closeout refuses incomplete and substituted release evidence',()=>{
  for(const change of [
    events=>events.find(([name])=>name==='live.passed')[1].observationMs=299999,
    events=>events.find(([name])=>name==='live.passed')[1].businessWrites=1,
    events=>events.find(([name])=>name==='label.publish_requested')[1].activatedAt='2026-12-15T00:00:00.000Z',
    events=>events.find(([name])=>name==='release.complete')[1].deploymentId='dpl_other',
    events=>events.find(([name])=>name==='stage.intent')[1].operationId='unresolved',
  ]){
    const f=fixture(change);
    assert.throws(()=>readDashboardAuditOriginal(f.records,f.original,f.pin),/DASHBOARD_AUDIT_ORIGINAL_EVIDENCE_REFUSED/u);
  }
  const f=fixture();
  assert.throws(()=>readDashboardAuditOriginal(f.records,{...f.original,run_attempt:2},f.pin),/DASHBOARD_AUDIT_ORIGINAL_EVIDENCE_REFUSED/u);
  f.records.splice(8,1);
  assert.throws(()=>readDashboardAuditOriginal(f.records,f.original,f.pin));
});

test('Dashboard audit closeout exposes database credentials only after protected preflight',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/fcos-rapid-dashboard-audit-closeout.yml',import.meta.url),'utf8');
  const [preflight,publish]=workflow.split('\n  publish:');
  assert.match(preflight,/rapid-dashboard-audit-closeout\.mjs preflight/u);
  assert.doesNotMatch(preflight,/secrets\.|VERCEL_TOKEN|DATABASE_URL/u);
  assert.match(publish,/needs: preflight\s+environment: fcos-production-release/u);
  assert.match(publish,/rapid-dashboard-audit-closeout\.mjs publish/u);
  const script=readFileSync(new URL('../scripts/rapid-dashboard-audit-closeout.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(script,/\b(?:stageRelease|promoteRelease|observeLive|executeOperation)\b/u);
});
