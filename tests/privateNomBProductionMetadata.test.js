import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import {
  privateNomBProductionManifest, privateNomBProductionMetadata,
  verifyPrivateNomBProductionDecision, verifyPrivateNomBProductionPackage, verifyPrivateNomBProductionSandbox,
} from '../scripts/lib/rapid-release/private-nom-b-production-metadata.mjs';
import { salesforceMetadataDecision, salesforceMetadataWorkflow } from '../scripts/lib/rapid-release/salesforce-metadata-release-owner.mjs';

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
