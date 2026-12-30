import assert from 'node:assert/strict';
import test from 'node:test';
import { targets } from '../scripts/lib/rapid-release/contract.mjs';
import { handoverDigest } from '../scripts/lib/rapid-release/handover.mjs';
import { assertFrozenWorkflow } from '../scripts/lib/rapid-release/providers.mjs';
import { assertNomBReadinessNativeRun, assertNomBReadinessLease, nomBReadinessRunTitle, nomBReadinessWorkflow, readNomBReadinessOwner } from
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

test('job-scoped ownership uses native run evidence and the latest locked handover receipt', async () => {
  const runEvidence = evidence();
  const target = targets();
  const repo = '/repos/' + target.repository;
  const runPath = repo + '/actions/runs/' + runEvidence.runId;
  const controllerSha = 'c'.repeat(40);
  const hash = 'd'.repeat(64);
  const plan = { controllerSha, handoverId: 'verified-controller' };
  const planHash = handoverDigest(plan);
  const active = {
    id: 200,
    creator: { login: target.account },
    payload: {
      kind: 'fcos_rapid_release_handover', attestationContract: 'fcos-owner-recorded-handover/v1',
      qualificationPublisher: { account: target.account, method: 'protected_controller_api' },
      controllerSha, plan, planHash, handoverId: plan.handoverId, databaseReceiptId: 12,
      repository: target.repository, projectId: target.projectId, teamId: target.teamId,
      unresolvedProductionOperations: 0, oldWritersRetired: true, hostedQualificationPassed: true,
      eventSubscribersReviewed: true, inventoryDigest: hash, nativeCoordinatorReadbackDigest: hash,
      qualificationDigest: hash,
      nativeReview: {
        planHash, reviewer: target.account, reviewerId: 265701760, state: 'approved',
        environment: 'fcos-production-release', environmentId: 10, runId: 11, jobId: 13,
        reviewDigest: hash, protectionDigest: hash, dispatcherSha: runEvidence.dispatcherSha,
        workflowBlobSha: controllerSha, workflowPath: '.github/workflows/fcos-rapid-handover.yml',
        observedAt: '2026-12-01T00:00:00Z',
      },
    },
  };
  const routes = new Map([
    [runPath, runEvidence.run],
    [runPath + '/attempts/1/jobs?per_page=100', runEvidence.jobs],
    [runPath + '/approvals', runEvidence.reviews],
    [repo + '/branches/main', runEvidence.branch],
    [repo + '/environments/fcos-hosted-preview', runEvidence.gate],
    [repo + '/deployments/' + active.id, active],
    ...[controllerSha, runEvidence.dispatcherSha].map(ref => [
      repo + '/contents/' + nomBReadinessWorkflow + '?ref=' + ref,
      { type: 'file', sha: controllerSha },
    ]),
  ]);
  const input = {
    github: { async read(route) {
      assert.ok(routes.has(route), 'Unexpected run-token route: ' + route);
      return routes.get(route);
    } },
    verifyDatabase: async native => {
      assert.equal(native.planHash, planHash);
      return { databaseReceiptId: 12 };
    },
    runId: runEvidence.runId, handoverId: active.id, dispatcherSha: runEvidence.dispatcherSha,
    controllerSha, requestDigest: runEvidence.requestDigest, candidateSha: 'e'.repeat(40),
  };

  assert.match(await readNomBReadinessOwner(input), /^[a-f0-9]{64}$/u);
  await assert.rejects(readNomBReadinessOwner({
    ...input, verifyDatabase: async () => ({ databaseReceiptId: 13 }),
  }), /NOM_B_READINESS_ACTIVE_OWNER_CHANGED/u);
});
