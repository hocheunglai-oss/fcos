import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRecoveryReview, recoveryDecision } from '../scripts/lib/rapid-release/proforma-lifecycle-recovery-gates.mjs';
import { correctionPackageSha256, correctionValidationJob } from '../scripts/lib/rapid-release/proforma-lifecycle-recovery-source.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';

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
