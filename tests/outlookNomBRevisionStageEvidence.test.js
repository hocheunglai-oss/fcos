import { nomBRevisionRetry } from '../scripts/lib/rapid-release/outlook-nom-b-revision-retry.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { nomBRevisionDeveeAdmission as scope } from '../scripts/lib/rapid-release/outlook-nom-b-revision-devee-admission.mjs';
import { nomBRevisionDeveePlanHash as planHash } from '../scripts/lib/rapid-release/outlook-nom-b-revision-devee-metadata.mjs';
import {
  assertSignedNomBRevisionCases, nomBRevisionDeveeReleaseId, nomBRevisionDeveeWorkflow, verifyNomBRevisionStageEvidence,
} from '../scripts/lib/rapid-release/outlook-nom-b-revision-stage-evidence.mjs';

const cases = ['email_body','pdf_attachment'].map((source) => ({
  source, signedMailboxVerified: true, synthetic: true,
  nominationDigest: digest(source + 'nomination'), pdfDigest: digest(source + 'pdf'),
  documentDigest: digest(source + 'document'), revisionDocumentDigest: digest(source + 'document'),
  initialVersion: 1, newVersion: 2, duplicateVersion: 2, historicalReceiptVerified: true, rolledBack: true,
}));
const failure = /NOM_B_REVISION_SIGNED_DEVEE_EVIDENCE_REQUIRED/u;
const repo = '/repos/' + targets().repository;
const controllerSha = 'a'.repeat(40);
const dispatcherSha = 'b'.repeat(40);
const runId = 1;
const ownerReceiptId = nomBRevisionRetry.predecessorReceipt + 1;
const installJob = '0AfHF00000700010AA';
const fullRestoreValidation = '0AfHF00000700020AA';
const restoreJob = '0AfHF00000700030AA';

function fixture(overrides = {}) {
  const chain=[];
  const append=(event,data)=>{
    const payload={schemaVersion:1,kind:'fcos_rapid_release_event',event,sequence:chain.length,
      manifestHash:planHash,releaseId:nomBRevisionDeveeReleaseId,previousHash:chain.at(-1)?.payload.recordHash??null,data};
    chain.push({id:chain.length+1,creator:{id:41898282},sha:scope.applicationSha,payload:{...payload,recordHash:digest(payload)}});
  };
  for (const [kind,nativeJob,validationId] of [
    ['install',installJob,null],['remove-validation',fullRestoreValidation,null],['remove',restoreJob,fullRestoreValidation],
  ]) {
    if (kind === 'remove') {
      const captureDigest=digest('signed capture');
      const pilot={planHash,operationId:planHash+':signed-rehearsal'};
      append('outlook_devee_rollback_rehearsal.intent',{...pilot,ownerRunId:runId,captureDigest,installJob,fullRestoreValidation});
      append('outlook_devee_rollback_rehearsal.result',{...pilot,result:{captureDigest,cases}});
      append('outlook_devee_rollback_rehearsal.witness',{
        planHash,operationId:planHash+':pilot-cleanup',outcome:'verified',closeoutDigest:digest('cleaned'),
      });
    }
    const bind={planHash,kind,operationId:planHash+':'+kind,ownerReceiptId};
    const archive=kind==='install'?{archiveDigest:scope.wrapperInstallArchive}:{};
    append('outlook_devee_rollback_metadata.intent',{...bind,...archive,validationId});
    append('outlook_devee_rollback_metadata.submitted',{...bind,jobId:nativeJob});
    append('outlook_devee_rollback_metadata.result',{...bind,...archive,jobId:nativeJob,outcome:'verified',
      ...(kind==='install'&&{testsPassed:35})});
  }
  append('release.complete',{state:'nom_b_revision_devee_rehearsal_verified',controllerSha,execution:'actions',ownerReceiptId,runId,
    applicationSha:scope.applicationSha,salesforceSha:scope.salesforceSha,orgId:fcosSalesforceEnvironment('devee').orgId,
    previousFailedRehearsal:nomBRevisionRetry.failedReceipt,workerArtifact:nomBRevisionRetry.correctedArtifact,
    originalFixtureClosure:scope.closureReceipt,restoreArchive:scope.restoreArchive,
    unrelatedRecordDenied:true,swappedSourceDenied:true,exactFixtureIdsRemoved:true,noOpenSession:true,
    noResidualFiles:true,noResidualGrants:true,noResidualScopes:true,pilotHostRetired:true,productionFilingOff:true,
    bothPreviewsProtected:true,temporaryWrapperRemoved:true,temporaryPermissionSetRemoved:true,cases,installJob,fullRestoreValidation,restoreJob,...overrides});
  const run={id:runId,run_attempt:1,repository:{id:1278654816},event:'workflow_dispatch',head_branch:'main',
    status:'completed',conclusion:'success',actor:{id:265701760},triggering_actor:{id:265701760},
    display_title:'FCOS NOM B revision DEVEE rehearsal '+planHash,path:nomBRevisionDeveeWorkflow,head_sha:dispatcherSha};
  const jobs={total_count:1,jobs:[{name:'rehearse-and-cleanup',run_id:runId,run_attempt:1,status:'completed',conclusion:'success'}]};
  const github={pages:async()=>chain,read:async path=>{
    if(path===repo+'/actions/runs/'+runId) return run;
    if(path===repo+'/actions/runs/'+runId+'/attempts/1/jobs?per_page=100') return jobs;
    if(path.startsWith(repo+'/contents/'+nomBRevisionDeveeWorkflow+'?ref=')) return {type:'file',sha:'c'.repeat(40)};
    throw new Error('unexpected provider read');
  }};
  return {github,run,chain};
}

test('requires both signed source cases and preserves document identity across revision and duplicate',()=>{
  assertSignedNomBRevisionCases(cases);
  for(const replaced of [
    {...cases[1],source:cases[0].source}, {...cases[1],signedMailboxVerified:false},
    {...cases[1],duplicateVersion:3}, {...cases[1],revisionDocumentDigest:'0'.repeat(64)},
    {...cases[1],pdfDigest:cases[0].pdfDigest}, {...cases[1],rolledBack:false},
  ]) assert.throws(()=>assertSignedNomBRevisionCases([cases[0],replaced]),failure);
});

test('stage requires verified cleanup and a successful frozen native rehearsal for this exact revision',async()=>{
  const current=fixture();
  assert.deepEqual(await verifyNomBRevisionStageEvidence({github:current.github,controllerSha}),{receiptId:13,runId});
  for(const change of [{previousFailedRehearsal:1},{workerArtifact:'0'.repeat(64)},{noResidualGrants:false},{pilotHostRetired:false},{applicationSha:'0'.repeat(40)},{originalFixtureClosure:1},{temporaryWrapperRemoved:false},{execution:'operator'},{temporaryPermissionSetRemoved:false},{ownerReceiptId:nomBRevisionRetry.predecessorReceipt},{ownerReceiptId:ownerReceiptId+1}]) {
    await assert.rejects(verifyNomBRevisionStageEvidence({github:fixture(change).github,controllerSha}),failure);
  }
  current.run.conclusion='failure';
  await assert.rejects(verifyNomBRevisionStageEvidence({github:current.github,controllerSha}),failure);
  await assert.rejects(verifyNomBRevisionStageEvidence({github:{pages:async()=>[]},controllerSha}),failure);
});
