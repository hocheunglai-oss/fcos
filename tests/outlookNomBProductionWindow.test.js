import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { privateNomBSandbox as revision } from '../scripts/lib/rapid-release/private-nom-b-sandbox-plan.mjs';
import { assertNomBGrantWindow, assertNomBProductionWriteWindow, describeNomBProductionWindow, nomBApprovedWindow, readNomBProductionWindowNativeApproval } from
  '../scripts/lib/rapid-release/outlook-nom-b-production-window.mjs';

const at = Date.parse('2026-12-30T11:00:00Z');
const when = value=>new Date(value).toISOString();
const evidence = {
  application:revision.application,sandboxReceipt:8954653606,outlookReceipt:8949962868,originalStageReceipt:8950792671,
  originalSmokeReceipt:8950886206,archive:revision.archive,mirror:'14fc46e07a6d40c9f78d58a73f3240754a2dd099',
  filingOff:true,previewsProtected:2,hostedJwtReceipt:100,controllerReceipt:101,
  reviewedPairDigest:digest(['b'.repeat(64),'c'.repeat(64)]),
};
const runtime = {
  application:revision.application,buildId:'27824d4d0f6310943d7fe98880fbc4ee78e04ca04d7fcee665f208a012ed3a9e',
  deployment:'dpl_SyntheticStage',liveDeployment:'dpl_9dKWa65yfGyvyqPZfAtGVUXQXhDm',
  protectionVerified:true,productionAlias:false,target:'production',
  zeroGrantsProven:true,rollbackCompatible:true,environmentDigest:'a'.repeat(64),smokeReceipt:102,
};
const plan = describeNomBProductionWindow({evidence,runtime});
const approval = {
  manifestHash:digest(plan),application:plan.application,buildId:plan.buildId,deploymentId:plan.stage.deployment,
  previousDeploymentId:plan.previousDeployment,environment:'fcos-production-release',nativeReviewVerified:true,
  reviewer:'hocheunglai-oss',runId:103,attempt:1,approvedAt:when(at),
};
const cases = [
  {source:'email_body',nominationId:'a0N000000000001AAA',pdfHash:'b'.repeat(64)},
  {source:'pdf_attachment',nominationId:'a0N000000000002AAA',pdfHash:'c'.repeat(64)},
];

test('production needs hosted identity evidence and a distinct protected pilot stage on the same immutable build',()=>{
  assert.throws(()=>describeNomBProductionWindow({evidence:{...evidence,hostedJwtReceipt:null},runtime}),/EVIDENCE_CHANGED/u);
  assert.throws(()=>describeNomBProductionWindow({evidence,runtime:{...runtime,deployment:'dpl_2cxvDnViGJ6fTKjWh6p7aJiRmXKU'}}),
    /RUNTIME_NOT_STAGED/u);
  assert.throws(()=>describeNomBProductionWindow({evidence,runtime:{...runtime,zeroGrantsProven:false}}),/RUNTIME_NOT_STAGED/u);
});

test('the clock is tied to the original exact native review',()=>{
  assert.throws(()=>nomBApprovedWindow(plan,null,at),/EXACT_APPROVAL_REQUIRED/u);
  assert.throws(()=>nomBApprovedWindow(plan,{...approval,attempt:2},at),/EXACT_APPROVAL_REQUIRED/u);
  const window = nomBApprovedWindow(plan,approval,at + 10_000);
  assert.equal(window.deadline,at + 120 * 60_000);
  assertNomBProductionWriteWindow(plan,approval,window.deadline-1);
  assert.throws(()=>assertNomBProductionWriteWindow(plan,approval,window.deadline),/DEADLINE_EXCEEDED/u);
  assert.equal(nomBApprovedWindow(plan,approval,window.deadline+1).deadline,window.deadline);
});

test('after minute 70 no grant can open, and any opened pair must expire within ten minutes',()=>{
  const grant={plan,approval,cases,grantExpiresAt:when(at + 80 * 60_000)};
  assertNomBGrantWindow(grant,at + 70 * 60_000);
  assert.throws(()=>assertNomBGrantWindow(grant,at + 70 * 60_000 + 1),/GRANTS_REFUSED/u);
  assert.throws(()=>assertNomBGrantWindow({...grant,grantExpiresAt:when(at + 80 * 60_000 + 1)},at + 70 * 60_000),/GRANTS_REFUSED/u);
  assert.throws(()=>assertNomBGrantWindow({...grant,cases:[cases[0],{...cases[1],pdfHash:cases[0].pdfHash}]},
    at + 70 * 60_000),/REVIEWED_PAIR_CHANGED/u);
  assert.throws(()=>assertNomBGrantWindow({...grant,cases:[cases[0],{...cases[1],pdfHash:'d'.repeat(64)}]},
    at + 70 * 60_000),/REVIEWED_PAIR_CHANGED/u);
});


test('the exact native production decision preserves approval time across workflow queue delays',()=>{
  const reviewer={id:265701760,login:'hocheunglai-oss'};
  const sha='d'.repeat(40);
  const gate={name:'fcos-production-release',id:23178773471,can_admins_bypass:false,
    deployment_branch_policy:{protected_branches:true},protection_rules:[{type:'required_reviewers',reviewers:[{reviewer}]}]};
  const jobs={jobs:['preflight','sandbox-evidence','production'].map(name=>({
    name,run_id:103,run_attempt:1,status:name==='production'?'in_progress':'completed',
    conclusion:name==='production'?null:'success',started_at:when(at + 7 * 60_000),
  }))};
  const run={id:103,repository:{id:1278654816,full_name:'hocheunglai-oss/fcos'},head_sha:sha,head_branch:'main',
    run_attempt:1,event:'workflow_dispatch',status:'in_progress',path:'.github/workflows/fcos-salesforce-metadata-release.yml',
    actor:reviewer,triggering_actor:reviewer,created_at:when(at - 5 * 60_000),
    display_title:'FCOS Salesforce metadata production '+digest(plan)};
  const comment='Approve FCOS Salesforce metadata production '+digest(plan)+' after sandbox receipt 8954653606';
  const review={state:'approved',user:reviewer,environments:[{id:gate.id,name:gate.name}],comment:comment+' | approved-at '+when(at)};
  const native={run,jobs,branch:{protected:true,commit:{sha}},gate,reviews:[review],runId:103,dispatcherSha:sha};
  const now=at+8*60_000;
  const observed=readNomBProductionWindowNativeApproval({plan,native},now);
  assert.equal(observed.approvedAt,when(at));
  assert.equal(nomBApprovedWindow(plan,observed,now).deadline,at+120*60_000);
  assert.throws(()=>readNomBProductionWindowNativeApproval({plan,native:{...native,reviews:[{...review,comment}]}},now),
    /APPROVAL_TIMESTAMP_REQUIRED/u);
  assert.throws(()=>readNomBProductionWindowNativeApproval({plan,native:{...native,reviews:[{...review,
    comment:comment+' | approved-at '+when(now)}]}},now),/APPROVAL_TIMESTAMP_INVALID/u);
});
