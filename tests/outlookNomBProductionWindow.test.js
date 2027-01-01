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
const cases = [
  {source:'email_body',nominationId:'a0N000000000001AAA',pdfHash:'b'.repeat(64)},
  {source:'pdf_attachment',nominationId:'a0N000000000002AAA',pdfHash:'c'.repeat(64)},
];
const acceptance = {
  receipt:104, controllerReceipt:evidence.controllerReceipt, application:runtime.application, buildId:runtime.buildId,
  deployment:runtime.deployment, environmentDigest:runtime.environmentDigest, mailbox:'fcos-outlook-pilot@cosulich.com.hk',
  unrelatedRecordDenied:true, swappedSourceDenied:true, productionFilingOff:true, previewsProtected:2,
  openedAt:when(at-10_000),resultsObservedAt:when(at-5_000),closedAt:when(at-2_000),
  cases:cases.map(item=>({
    source:item.source,signedMailboxVerified:true,synthetic:true,nominationDigest:digest(item.nominationId),pdfDigest:item.pdfHash,
    documentDigest:digest('document:'+item.nominationId),revisionDocumentDigest:digest('document:'+item.nominationId),
    initialVersion:1,newVersion:2,duplicateVersion:2,historicalReceiptVerified:true,rolledBack:true,
  })),
  switchOff:{deployment:runtime.deployment,mailboxRetryDenied:true,activeGrants:0,activeSessions:0,
    residualFixtureRecords:0,residualFiles:0,observedAt:when(at-1_000)},
};
const plan = describeNomBProductionWindow({evidence,runtime,acceptance});
const approval = {
  manifestHash:digest(plan),application:plan.application,buildId:plan.buildId,deploymentId:plan.stage.deployment,
  previousDeploymentId:plan.previousDeployment,environment:'fcos-production-release',nativeReviewVerified:true,
  reviewer:'hocheunglai-oss',runId:103,attempt:1,approvedAt:when(at),
};
test('production needs hosted identity evidence and a distinct protected pilot stage on the same immutable build',()=>{
  assert.throws(()=>describeNomBProductionWindow({evidence:{...evidence,hostedJwtReceipt:null},runtime}),/EVIDENCE_CHANGED/u);
  assert.throws(()=>describeNomBProductionWindow({evidence,runtime:{...runtime,deployment:'dpl_2cxvDnViGJ6fTKjWh6p7aJiRmXKU'}}),
    /RUNTIME_NOT_STAGED/u);
  assert.throws(()=>describeNomBProductionWindow({evidence,runtime:{...runtime,zeroGrantsProven:false}}),/RUNTIME_NOT_STAGED/u);
});

test('requires both signed cases and an independent switch-off witness for the exact protected stage',()=>{
  assert.deepEqual(plan.stage.rehearsal,{ receipt:acceptance.receipt,proofDigest:digest(acceptance) });
  assert.throws(()=>describeNomBProductionWindow({evidence,runtime}),/ISOLATED_ACCEPTANCE_REQUIRED/u);
  for (const altered of [
    {...acceptance, receipt:evidence.outlookReceipt},
    {...acceptance, deployment:'dpl_IdentityOnly'},
    {...acceptance, controllerReceipt:99},
    {...acceptance, mailbox:'other@example.com'},
    {...acceptance, closedAt:when(at-6_000)},
    {...acceptance, switchOff:{...acceptance.switchOff, mailboxRetryDenied:false}},
    {...acceptance, switchOff:{...acceptance.switchOff, activeSessions:1}},
    {...acceptance, switchOff:{...acceptance.switchOff, residualFiles:1}},
  ]) assert.throws(()=>describeNomBProductionWindow({evidence,runtime,acceptance:altered}),/ISOLATED_ACCEPTANCE_REQUIRED/u);
  assert.throws(()=>describeNomBProductionWindow({evidence,runtime,acceptance:{...acceptance,
    cases:[{...acceptance.cases[0],pdfDigest:'f'.repeat(64)},acceptance.cases[1]]}}),/REVIEWED_PAIR_CHANGED/u);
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

test('protected read-only intake binds acceptance to the completed native producer and exact receipt', async () => {
  const { readNomBPilotWorkflowAcceptance } = await import('../scripts/lib/rapid-release/outlook-nom-b-pilot-workflow-acceptance.mjs');
  const { fixtureWorkflowDecision, protectedFixtureWorkflow } = await import('../scripts/lib/rapid-release/outlook-nom-b-fixture-workflow-admission.mjs');
  const controllerSha = 'e'.repeat(40), requestHash = 'f'.repeat(64);
  const dispatcherSha = 'd'.repeat(40), bot = { id:41898282,login:'github-actions[bot]' };
  const owner = { id:265701760,login:'hocheunglai-oss' };
  const decision = fixtureWorkflowDecision(requestHash,controllerSha);
  const {receipt,...proof} = acceptance;
  const runId = 789;
  const binding = { runId, reviewDigest: digest('the original protected decision'), accessPlanDigest: digest('exact access plan') };
  const restoredStateDigest = digest('restored native access');
  const records = [];
  const row = (id, event, data) => {
    const payload = { schemaVersion:1, kind:'fcos_rapid_release_event', releaseId:'nom-b-protected-fixture-'+requestHash,
      manifestHash:requestHash, event, sequence:records.length, previousHash:records.at(-1)?.payload.recordHash ?? null, data };
    const record = { id, creator:bot, sha:evidence.application, environment:'fcos-release-journal-v1',
      payload:{ ...payload, recordHash:digest(payload) } };
    records.push(record);
    return record;
  };
  for (const step of ['remove-committing', 'grant-rollback', 'revoke-rollback', 'restore-committing']) {
    if (step === 'revoke-rollback') {
      const operationId = digest('original cleanup');
      row(800 + records.length, 'outlook_nom_b_live_rehearsal.intent', { operationId });
      row(800 + records.length, 'outlook_nom_b_live_rehearsal.result', { operationId, proof:{ snapshotsRestored:true } });
    }
    const operationId = digest({ ...binding, step });
    row(800 + records.length, 'outlook_nom_b_rollback_actor_access.intent', { ...binding, step, operationId, unused:false });
    row(800 + records.length, 'outlook_nom_b_rollback_actor_access.result', { ...binding, step, operationId,
      outcome:'changed', stateDigest: step === 'restore-committing' ? restoredStateDigest : digest(step) });
  }
  const record = row(receipt, 'release.complete', {
    state:'nom_b_live_pilot_rehearsal_verified',controllerSha,productionBridgeReceipt:8964015990,
    hostedJwtReceipt:evidence.hostedJwtReceipt,originalStageReceipt:evidence.originalStageReceipt,
    controllerReceipt:evidence.controllerReceipt,runId,runtime,acceptance:proof,
    accessRestoration:{ verified:true, installedReceipt:8975974812, accessPlanDigest:binding.accessPlanDigest, restoredStateDigest },
  });
  const review = {controllerSha,rehearsalReceipt:record.id,rehearsalRecordHash:record.payload.recordHash};
  const completed = {
    id:runId,run_attempt:1,status:'completed',conclusion:'success',event:'workflow_dispatch',
    repository:{id:1278654816},head_repository:{id:1278654816},head_branch:'main',head_sha:dispatcherSha,
    path:protectedFixtureWorkflow,actor:owner,triggering_actor:owner,display_title:decision.title,
  };
  const jobs = {total_count:2,jobs:['preflight','rehearse'].map(name=>({name,run_id:runId,run_attempt:1,status:'completed',conclusion:'success'}))};
  const approved = [{state:'approved',user:owner,comment:decision.comment,environments:[{id:23178773471,name:'fcos-production-release'}]}];
  const paths = {
    ['/deployments/'+receipt]:record,
    ['/actions/runs/'+runId]:completed,
    ['/actions/runs/'+runId+'/attempts/1/jobs?per_page=100']:jobs,
    ['/actions/runs/'+runId+'/approvals']:approved,
    ['/contents/'+protectedFixtureWorkflow+'?ref='+controllerSha]:{type:'file',sha:'a'.repeat(40)},
    ['/contents/'+protectedFixtureWorkflow+'?ref='+dispatcherSha]:{type:'file',sha:'a'.repeat(40)},
  };
  const github = {
    candidateSha:evidence.application,
    read:async path=>structuredClone(paths[path.slice('/repos/hocheunglai-oss/fcos'.length)]),
    pages:async ()=>structuredClone(records),
  };
  assert.deepEqual(await readNomBPilotWorkflowAcceptance({github,review,evidence}),plan);
  // A native success and verified signed cases cannot pass without restored access.
  const restored = record.payload.data.accessRestoration;
  delete record.payload.data.accessRestoration;
  const { recordHash: oldHash, ...withoutRestore } = record.payload;
  record.payload.recordHash=digest(withoutRestore);
  await assert.rejects(readNomBPilotWorkflowAcceptance({github,review:{...review,rehearsalRecordHash:record.payload.recordHash},evidence}),
    /ROLLBACK_ACCESS_RESTORATION_UNVERIFIED/u);
  record.payload.data.accessRestoration=restored;
  record.payload.recordHash=oldHash;
  await assert.rejects(readNomBPilotWorkflowAcceptance({github,review:{...review,rehearsalRecordHash:'0'.repeat(64)},evidence}),
    /NOM_B_PILOT_NATIVE_ACCEPTANCE_REQUIRED/u);
  completed.path = '.github/workflows/fcos-outlook-nom-b-revision-readiness.yml';
  await assert.rejects(readNomBPilotWorkflowAcceptance({github,review,evidence}),/NOM_B_PILOT_NATIVE_ACCEPTANCE_REQUIRED/u);
  completed.path = protectedFixtureWorkflow;
  approved[0].comment += ' unrelated approval';
  await assert.rejects(readNomBPilotWorkflowAcceptance({github,review,evidence}),/NOM_B_PILOT_NATIVE_ACCEPTANCE_REQUIRED/u);
});

test('pilot acceptance runs only in credential-free preflight and cannot start the identity deployment', async () => {
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(new URL('../.github/workflows/fcos-outlook-nom-b-revision-readiness.yml',import.meta.url),'utf8');
  const [preflight,identity] = text.split('\n  identity:\n');
  const acceptanceStep = preflight.split('      - name: Verify exact signed pilot and switch-off evidence\n')[1];
  assert.match(acceptanceStep,/if: inputs.mode == 'pilot-acceptance'/u);
  assert.match(acceptanceStep,/stage-outlook-nom-b-revision-readiness\.mjs pilot-acceptance/u);
  assert.doesNotMatch(acceptanceStep,/secrets\./u);
  assert.match(preflight,/permissions:\n  contents: read\n  actions: read\n  deployments: read/u);
  assert.match(identity,/if: inputs.mode == 'identity'/u);
});
