import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import {
  privateNomBProductionManifest, privateNomBProductionMetadata, privateNomBProductionReleaseManifest,
  readPrivateNomBProductionRelease, verifyPrivateNomBHostedJwtReceipt, verifyPrivateNomBProductionMembers,
  verifyPrivateNomBProductionDecision, verifyPrivateNomBProductionPackage, verifyPrivateNomBProductionSandbox,
} from '../scripts/lib/rapid-release/private-nom-b-production-metadata.mjs';
import { salesforceMetadataDecision, salesforceMetadataWorkflow, timedSalesforceMetadataDecision } from '../scripts/lib/rapid-release/salesforce-metadata-release-owner.mjs';

const controllerSha = 'a'.repeat(40), dispatcherSha = 'b'.repeat(40);
const actor = { id:265701760, login:'hocheunglai-oss' };

function nativeReview(manifestHash) {
  const runId = 99, gateId = 23178773471, gateName = 'fcos-production-release';
  const decision = salesforceMetadataDecision({ phase:'production', manifestHash,
    sandboxReceiptId:privateNomBProductionMetadata.sandboxReceipt });
  const completed = name => ({ name, run_id:runId, run_attempt:1, status:'completed', conclusion:'success' });
  return {
    runId, dispatcherSha,
    run:{ id:runId, repository:{id:1278654816, full_name:'hocheunglai-oss/fcos'}, head_sha:dispatcherSha,
      head_branch:'main', run_attempt:1, event:'workflow_dispatch', status:'in_progress', display_title:decision.title,
      path:salesforceMetadataWorkflow + '@refs/heads/main', actor, triggering_actor:actor },
    jobs:{ jobs:[completed('preflight'),completed('sandbox-evidence'),
      {name:'production',run_id:runId,run_attempt:1,status:'in_progress'}] },
    branch:{protected:true,commit:{sha:dispatcherSha}},
    gate:{id:gateId,name:gateName,can_admins_bypass:false,deployment_branch_policy:{protected_branches:true},
      protection_rules:[{type:'required_reviewers',reviewers:[{reviewer:actor}]}]},
    reviews:[{state:'approved',user:actor,comment:decision.comment,environments:[{id:gateId,name:gateName}]}],
  };
}

test('Production package scope binds only the four revised classes and exact completed sandbox', () => {
  const manifest = privateNomBProductionManifest(controllerSha);
  assert.equal(manifest.sandboxReceipt,8954653606);
  assert.equal(manifest.mirror,'14fc46e07a6d40c9f78d58a73f3240754a2dd099');
  assert.equal(manifest.components.length,4);
  assert.deepEqual(manifest.testPlan,{level:'RunSpecifiedTests',tests:['FCOSNominationFilingRestTest','FileUploadBinderControllerTest'],minimumTests:31});
  assert.equal(manifest.filingOff,true);
  assert.equal(manifest.bothPreviewsProtected,true);
  assert.throws(() => privateNomBProductionManifest('unbound'),/CONTROLLER_REQUIRED/u);
});

test('package and sandbox evidence cannot be admitted from an unverified replacement', () => {
  assert.throws(() => verifyPrivateNomBProductionPackage({archiveBase64:'A'.repeat(34868),members:[]}),
    /PRIVATE_NOM_B_ARCHIVE_CHANGED/u);
  assert.throws(() => verifyPrivateNomBProductionSandbox({receipt:{id:8954653607,payload:{}},run:{},mirror:{}}),
    /PRIVATE_NOM_B_PRODUCTION_SANDBOX_CHANGED/u);
});

test('a Production submission requires the exact native review even after package qualification', () => {
  const manifest = privateNomBProductionManifest(controllerSha);
  const manifestHash = digest(manifest);
  const native = nativeReview(manifestHash);
  assert.match(verifyPrivateNomBProductionDecision({controllerSha,manifestHash,native}),/^[a-f0-9]{64}$/u);
  assert.throws(() => verifyPrivateNomBProductionDecision({controllerSha,manifestHash,native:{...native,reviews:[]}}),
    /EXACT_REVIEW_REQUIRED/u);
  assert.throws(() => verifyPrivateNomBProductionDecision({controllerSha,manifestHash,
    native:{...native,reviews:[{...native.reviews[0],comment:'approve'}]}}),/EXACT_REVIEW_REQUIRED/u);
  assert.throws(() => verifyPrivateNomBProductionDecision({controllerSha,manifestHash,
    native:{...native,jobs:{jobs:[native.jobs.jobs[0],native.jobs.jobs[2]]}}}),/NATIVE_EVIDENCE_REQUIRED/u);
  assert.throws(() => verifyPrivateNomBProductionDecision({controllerSha,manifestHash:'f'.repeat(64),native}),
    /MANIFEST_CHANGED/u);
});


test('the Production plan binds the original hosted JWT receipt and rejects broader scope', () => {
  const plan = privateNomBProductionReleaseManifest(controllerSha, 991);
  const env = {
    FCOS_METADATA_PHASE:'production',FCOS_METADATA_CANDIDATE_SHA:plan.application,
    FCOS_METADATA_SANDBOX_RECEIPT:String(plan.sandboxReceipt),FCOS_METADATA_MANIFEST:JSON.stringify(plan),
    FCOS_METADATA_MANIFEST_HASH:digest(plan),
  };
  assert.deepEqual(readPrivateNomBProductionRelease(env,controllerSha).manifest,plan);
  for (const patch of [
    {FCOS_METADATA_PHASE:'sandbox'},
    {FCOS_METADATA_SANDBOX_RECEIPT:'10'},
    {FCOS_METADATA_MANIFEST_HASH:'0'.repeat(64)},
    {FCOS_METADATA_MANIFEST:JSON.stringify({...plan,filingOff:false})},
  ]) assert.throws(()=>readPrivateNomBProductionRelease({...env,...patch},controllerSha),/MANIFEST_CHANGED/u);
  assert.throws(()=>privateNomBProductionReleaseManifest(controllerSha,0),/HOSTED_JWT_RECEIPT_REQUIRED/u);
});

test('only the exact terminal identity receipt without business writes admits Production', () => {
  const pin = privateNomBProductionMetadata, plan = privateNomBProductionManifest(controllerSha);
  const manifestHash = 'd'.repeat(64);
  const proof = {
    manifestHash, application:pin.application, sandboxReceipt:pin.sandboxReceipt, stageReceipt:8950792671,
    hostDeployment:'dpl_TestHost', org:plan.org, actor:'005fu00000OCWKrAAP', hostedJwtVerified:true,
    sessionRevoked:true,filingOff:true,previewsProtected:2,businessWrites:0,
  };
  const wrap = candidate => {
    const entry = {manifestHash, releaseId:'outlook-nom-b-revision-jwt-' + manifestHash,
      event:'outlook_nom_b_isolated_host.result',
      data:{manifestHash,action:'identity-readiness',proof:candidate,proofHash:digest(candidate)}};
    return {id:991,creator:actor,environment:'fcos-release-journal-v1',sha:pin.application,payload:{...entry,recordHash:digest(entry)}};
  };
  assert.equal(verifyPrivateNomBHostedJwtReceipt(wrap(proof),991).actor,proof.actor);
  for (const patch of [{sessionRevoked:false},{businessWrites:1},{stageReceipt:9},{previewsProtected:1}]) {
    assert.throws(()=>verifyPrivateNomBHostedJwtReceipt(wrap({...proof,...patch}),991),/HOSTED_JWT_RECEIPT_CHANGED/u);
  }
  assert.throws(()=>verifyPrivateNomBHostedJwtReceipt(wrap(proof),992),/HOSTED_JWT_RECEIPT_CHANGED/u);
  assert.throws(()=>verifyPrivateNomBProductionMembers([{name:'package.xml',bytes:Buffer.alloc(0)}],{mirrorOnly:true}),
    /PACKAGE_SCOPE_CHANGED/u);
});

test('the private Production clock starts from the exact review time and rejects expired authority', () => {
  const hash = digest(privateNomBProductionReleaseManifest(controllerSha,991));
  const native = nativeReview(hash);
  const decision = salesforceMetadataDecision({phase:'production',manifestHash:hash,
    sandboxReceiptId:privateNomBProductionMetadata.sandboxReceipt});
  native.run.created_at = '2026-12-30T11:50:00.000Z';
  native.jobs.jobs.at(-1).started_at = '2026-12-30T12:04:00.000Z';
  const approvedAt = '2026-12-30T12:00:00.000Z';
  const at = Date.parse('2026-12-30T12:05:00.000Z');
  assert.throws(()=>timedSalesforceMetadataDecision({...native,decision},at),/TIMED_REVIEW_REQUIRED/u);
  native.reviews[0].comment += ' | approved-at ' + approvedAt;
  assert.equal(timedSalesforceMetadataDecision({...native,decision},at).comment,native.reviews[0].comment);
  assert.throws(()=>timedSalesforceMetadataDecision({...native,decision},Date.parse(approvedAt)+120*60_000),
    /TIMED_REVIEW_EXPIRED_OR_INVALID/u);
});

test('the private Production runner receives credentials only at the existing protected gate', () => {
  const workflow = readFileSync(new URL('../' + salesforceMetadataWorkflow, import.meta.url),'utf8');
  const [readOnly, apply] = workflow.split('\n  apply:');
  assert.match(readOnly,/release-private-nom-b-production\.mjs --preflight/u);
  assert.match(readOnly,/release-private-nom-b-production\.mjs --verify-sandbox-evidence/u);
  assert.doesNotMatch(readOnly,/FCOS_RAPID_SALESFORCE_PRODUCTION_PRIVATE_KEY|FCOS_PRIVATE_NOM_B_(?:PRODUCTION_)?ARCHIVE/u);
  const ordinary = "if: inputs.phase == 'production' && !inputs.private_nom_b_revision";
  const privateApply = apply.split("if: inputs.phase == 'production' && inputs.private_nom_b_revision").at(-1);
  assert.ok(apply.includes(ordinary));
  assert.match(apply,/fcos-production-release/u);
  assert.match(privateApply,/FCOS_PRIVATE_NOM_B_PRODUCTION_ARCHIVE/u);
  assert.match(privateApply,/run: node scripts\/release-private-nom-b-production\.mjs/u);
  assert.doesNotMatch(privateApply,/SALESFORCE_DEVEE_PRIVATE_KEY|SALESFORCE_QAT_PRIVATE_KEY|VERCEL_TOKEN/u);
});
