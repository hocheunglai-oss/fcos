import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRecoveryReview, recoveryDecision, readPriorRecoveryRun } from '../scripts/lib/rapid-release/proforma-lifecycle-recovery-gates.mjs';
import { correctionPackageSha256, correctionValidationJob } from '../scripts/lib/rapid-release/proforma-lifecycle-recovery-source.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';

test('prior recovery run requires its exact terminal native job and approval',async()=>{
  const phase='qat',runId=123,revision='a'.repeat(40),fingerprint='b'.repeat(64);
  const decision=recoveryDecision(phase,fingerprint);
  const actor={id:265701760,login:'hocheunglai-oss'};
  const run={id:runId,repository:{id:1278654816},head_sha:revision,head_branch:'main',run_attempt:1,
    event:'workflow_dispatch',status:'completed',conclusion:'failure',path:decision.workflow,
    display_title:decision.title,actor,triggering_actor:actor};
  const jobs={total_count:2,jobs:[{id:1,name:'preflight',conclusion:'success'},
    {id:2,name:'qat',conclusion:'failure'}].map(job=>({...job,run_id:runId,run_attempt:1,status:'completed'}))};
  const approvals=[{state:'approved',user:actor,comment:decision.approval,
    environments:[{id:23178773471,name:'fcos-production-release'}]}];
  const github={read:async route=>route.endsWith('/approvals')?approvals:route.includes('/jobs?')?jobs:run};
  const input={phase,runId,revision,fingerprint};
  assert.equal(await readPriorRecoveryRun(github,input),run);
  approvals[0].comment='wrong approval';
  await assert.rejects(readPriorRecoveryRun(github,input),/PROFORMA_RECOVERY_PRIOR_APPROVAL_CHANGED/);
  approvals[0].comment=decision.approval;
  approvals[0].environments[0].id=1;
  await assert.rejects(readPriorRecoveryRun(github,input),/PROFORMA_RECOVERY_PRIOR_APPROVAL_CHANGED/);
  approvals[0].environments[0].id=23178773471;
  run.path='.github/workflows/other.yml';
  await assert.rejects(readPriorRecoveryRun(github,input),/PROFORMA_RECOVERY_PRIOR_RUN_CHANGED/);
});

test('the corrected scope binds the original terminal validation and positive DEVEE job',()=>{
  const revision='a'.repeat(40);
  const original={receiptId:8462229457,job:{id:'0AfBh000006qxmwKAA'},mirror:{pullRequest:9}};
  const review=createRecoveryReview('qat',revision,original);
  assert.equal(review.validationJob,correctionValidationJob);
  assert.equal(review.packageSha256,correctionPackageSha256);
  assert.notEqual(digest(review),digest(createRecoveryReview('qat',revision,{...original,receiptId:8462229458})));
  assert.throws(()=>createRecoveryReview('production',revision,original),/PROFORMA_RECOVERY_REVIEW_REQUIRED/);
  const production=createRecoveryReview('production',revision,original,{receiptId:9262229458});
  assert.notEqual(recoveryDecision('qat',digest(review)).approval,recoveryDecision('production',digest(production)).approval);
});

test('the recovery path keeps Production credentials and the QAT receipt behind its separate gate',()=>{
  const entry=new URL('../scripts/release-proforma-lifecycle-qat-recovery.mjs',import.meta.url);
  const qat=readFileSync(new URL('../.github/workflows/fcos-proforma-lifecycle-qat-recovery.yml',import.meta.url),'utf8');
  const production=readFileSync(new URL('../.github/workflows/fcos-proforma-lifecycle-recovery-production.yml',import.meta.url),'utf8');
  const [dryQat,applyQat]=qat.split('\n  qat:\n');
  const [dryProduction,applyProduction]=production.split('\n  production:\n');
  assert.doesNotMatch(dryQat+dryProduction,/secrets\./);
  assert.match(applyQat,/environment: fcos-production-release/);
  assert.match(applyQat,/FCOS_RAPID_SALESFORCE_QAT_PRIVATE_KEY/);
  assert.doesNotMatch(applyQat,/FCOS_RAPID_SALESFORCE_PRODUCTION_/);
  assert.match(applyProduction,/environment: fcos-production-release/);
  assert.match(applyProduction,/FCOS_PROFORMA_LIFECYCLE_QAT_RECEIPT/);
  assert.match(applyProduction,/FCOS_RAPID_SALESFORCE_PRODUCTION_PRIVATE_KEY/);
  assert.doesNotMatch(applyProduction,/FCOS_RAPID_SALESFORCE_(?:DEVEE|QAT)_/);
  const denied=spawnSync(process.execPath,[entry.pathname,'qat','--preflight'],{
    env:{PATH:process.env.PATH,HOME:process.env.HOME,FCOS_RAPID_SALESFORCE_QAT_PRIVATE_KEY:'fixture'},encoding:'utf8',
  });
  assert.equal(denied.status,1);
  assert.equal(denied.stderr.trim(),'PROFORMA_RECOVERY_PREFLIGHT_CREDENTIAL_SCOPE');
});
