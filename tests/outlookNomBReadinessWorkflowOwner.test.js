import assert from 'node:assert/strict';
import test from 'node:test';
import { assertFrozenWorkflow } from '../scripts/lib/rapid-release/providers.mjs';
import { assertNomBReadinessNativeRun, assertNomBReadinessLease, nomBReadinessRunTitle, nomBReadinessWorkflow } from
  '../scripts/lib/rapid-release/outlook-nom-b-revision-readiness-workflow-owner.mjs';

function evidence() {
  const dispatcherSha='a'.repeat(40), requestDigest='b'.repeat(64), runId=123;
  const actor={id:265701760,login:'hocheunglai-oss'};
  return {
    dispatcherSha,requestDigest,runId,
    run:{id:runId,head_sha:dispatcherSha,repository:{id:1278654816,full_name:'hocheunglai-oss/fcos'},
      head_branch:'main',run_attempt:1,actor,triggering_actor:actor,event:'workflow_dispatch',
      status:'in_progress',display_title:nomBReadinessRunTitle(requestDigest),path:nomBReadinessWorkflow},
    branch:{protected:true,commit:{sha:dispatcherSha}},
    jobs:{total_count:2,jobs:[{name:'preflight',run_id:runId,run_attempt:1,status:'completed',conclusion:'success'},
      {name:'identity',run_id:runId,run_attempt:1,status:'in_progress',conclusion:null}]},
    gate:{id:24559760405,name:'fcos-hosted-preview',can_admins_bypass:false,
      deployment_branch_policy:{protected_branches:true},protection_rules:[{type:'branch_policy'}]},
    reviews:[],
  };
}

test('only the exact protected staging run can perform a hosted readiness check',()=>{
  assert.doesNotThrow(()=>assertNomBReadinessNativeRun(evidence()));
  const input=evidence();
  input.run.path='.github/workflows/fcos-outlook-nom-b-protected-fixture.yml';
  assert.throws(()=>assertNomBReadinessNativeRun(input),/NATIVE_RUN_CHANGED/u);
});

test('a native Production gate and a skipped qualification both refuse the readiness operation',()=>{
  const input=evidence();
  input.gate.name='fcos-production-release';
  assert.throws(()=>assertNomBReadinessNativeRun(input),/NATIVE_STAGE_GATE_CHANGED/u);
  const noPreflight=evidence();
  noPreflight.jobs.jobs[0].conclusion='skipped';
  assert.throws(()=>assertNomBReadinessNativeRun(noPreflight),/NATIVE_JOBS_CHANGED/u);
});


test('an expired stage request can read its original deployment and cannot authorize a fresh upload',()=>{
  const now=Date.parse('2026-12-30T12:00:00Z');
  const operationId='c'.repeat(64),planHash='d'.repeat(64);
  const lease={expiresAt:new Date(now-1000).toISOString(),operationId,planHash};
  const intent={payload:{event:'outlook_nom_b_isolated_host.intent',
    data:{operationId,planHash,action:'revision-identity-host'}}};
  assert.doesNotThrow(()=>assertNomBReadinessLease({...lease,original:[intent]},now));
  assert.throws(()=>assertNomBReadinessLease({...lease,original:[]},now),/ORIGINAL_UPLOAD_REQUIRED/u);
  assert.throws(()=>assertNomBReadinessLease({...lease,planHash:'e'.repeat(64),original:[intent]},now),/ORIGINAL_UPLOAD_REQUIRED/u);
  assert.doesNotThrow(()=>assertNomBReadinessLease({...lease,expiresAt:new Date(now+300000).toISOString(),original:[]},now));
});

test('the readiness workflow admits matching native blobs and refuses dispatcher drift', async () => {
  const controllerSha = 'a'.repeat(40);
  const dispatcherSha = 'b'.repeat(40);
  const blobSha = 'c'.repeat(40);
  const path = nomBReadinessWorkflow;
  const sources = [];
  const github = {
    read: async source => {
      sources.push(source);
      return { type: 'file', sha: blobSha };
    },
  };

  const proof = await assertFrozenWorkflow({ github, controllerSha, dispatcherSha, path });
  assert.equal(proof.blobSha, blobSha);
  assert.deepEqual(sources, [controllerSha, dispatcherSha].map(
    ref => '/repos/hocheunglai-oss/fcos/contents/' + path + '?ref=' + ref,
  ));

  const drifted = {
    read: async source => ({
      type: 'file', sha: source.endsWith(dispatcherSha) ? 'd'.repeat(40) : blobSha,
    }),
  };
  await assert.rejects(assertFrozenWorkflow({ github: drifted, controllerSha, dispatcherSha, path }),
    /DISPATCHER_WORKFLOW_CHANGED/u);
});
