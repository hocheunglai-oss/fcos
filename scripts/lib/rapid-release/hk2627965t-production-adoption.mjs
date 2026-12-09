import assert from 'node:assert/strict';
import { pendingOperations } from './journal.mjs';
import { assertDesktopReceipt, createSandboxJournal } from '../../release-hk2627965t-sandbox.mjs';
import { baseline, candidate as originalCandidate, fingerprint as originalFingerprint, sourceHash as originalSourceHash } from './hk2627965t-source.mjs';
import { fixtureCandidate, fixtureComponentFiles, fixtureQatScope, fixtureReadbackFiles, fixtureSourceHash } from './hk2627965t-fixture-source.mjs';
import { fixturePromotion } from './hk2627965t-fixture-promotion.mjs';

const approvedController='74d14fd216c2e7265d643bad846938e3a17b61b4';
const workflow='.github/workflows/fcos-hk2627965t-sandbox.yml';
const api='/repos/hocheunglai-oss/fcos', owner=265701760;
const deveeId=8406716371, desktopId=8407438061;
const oldMirrorId=8410718081, oldIntentId=8410722003, oldSubmissionId=8410723615;
const oldValidation='0AfBh000006qXfeKAE';
const jobId=id=>typeof id==='string' && /^0Af[a-zA-Z0-9]{15}$/u.test(id);
const sha=value=>typeof value==='string' && /^[a-f0-9]{40}$/u.test(value);
const hash=value=>typeof value==='string' && /^[a-f0-9]{64}$/u.test(value);

// Read-only adoption: the caller must pin the exact merged fixture dispatcher revision.
export async function readProductionAdoption(github, qatRunId, activeController, expectedQatRevision) {
  assert.equal(activeController, approvedController, 'Unapproved active controller.');
  assert.ok(sha(expectedQatRevision), 'Exact QAT dispatcher revision required.');
  assert.ok(Number.isSafeInteger(qatRunId) && qatRunId>0);
  const journal=createSandboxJournal(github), chain=await journal.read();
  assert.deepEqual(pendingOperations(chain),[], 'An original provider operation is unresolved.');
  assert.ok(!chain.some(row=>row.payload.event==='salesforce.checkpoint' && row.payload.data.stage==='production'), 'Production checkpoint exists.');
  const original=chain.find(row=>row.id===deveeId), final=chain.at(-1);
  assert.equal(original?.payload.event,'release.waiting');
  assert.deepEqual([original.payload.data.runId,original.payload.data.revision,original.payload.data.candidate,original.payload.data.sourceHash,original.payload.data.fingerprint,original.payload.data.validationJob,original.payload.data.deploymentJob,original.payload.data.state],
    [48282761551,'bd8497c7f1fa3ac1847cece042aee08a052cbda0',originalCandidate,originalSourceHash,originalFingerprint,'0AfHF000007NtHa0AK','0AfHF000007Nw480AC','awaiting_desktop_acceptance']);
  assert.equal(final?.payload.event,'release.complete', 'Fixture QAT must complete before generating a Production proposal.');
  const data=final.payload.data;
  assert.deepEqual([data.runId,data.revision,data.deveeReceiptId,data.desktopReceiptId,data.candidate,data.sourceHash,data.fingerprint,data.productionWrites],
    [qatRunId,expectedQatRevision,deveeId,desktopId,fixtureCandidate,fixtureSourceHash,fixturePromotion.fingerprint,0]);
  assert.ok(hash(data.ownerDigest) && sha(data.mirrorCommit) && data.mirrorCommit!==fixturePromotion.originalMirror.commit);
  for (const item of [data.devee,data.qat]) assert.ok(jobId(item?.validationJob) && jobId(item?.deploymentJob)
    && item.validationJob!==item.deploymentJob && hash(item.installedDigest));
  assert.equal(data.devee.validationJob,fixturePromotion.deveeValidationId);
  assert.equal(data.devee.installedDigest,data.qat.installedDigest);

  const byId=id=>chain.find(row=>row.id===id && row.payload.event==='salesforce.checkpoint');
  const oldMirror=byId(oldMirrorId)?.payload.data, intent=byId(oldIntentId)?.payload.data, submission=byId(oldSubmissionId)?.payload.data;
  assert.deepEqual([oldMirror?.fingerprint,oldMirror?.stage,oldMirror?.operation,oldMirror?.outcome,oldMirror?.mirror?.pullRequest,oldMirror?.mirror?.commit],
    [originalFingerprint,'shared_mirror','publication','resolved',fixturePromotion.originalMirror.pullRequest,fixturePromotion.originalMirror.commit]);
  for (const [entry,id] of [[intent,null],[submission,oldValidation]]) assert.deepEqual(
    [entry?.fingerprint,entry?.stage,entry?.operation,entry?.outcome,entry?.job?.id,entry?.job?.validationId],
    [originalFingerprint,'qat','validation','pending',id,null]);
  assert.ok(hash(intent.job.packageSha256));
  assert.equal(intent.job.packageSha256,submission.job.packageSha256);
  assert.equal(intent.job.submittedAt,submission.job.submittedAt);
  assert.ok(byId(oldMirrorId).payload.sequence<byId(oldIntentId).payload.sequence && byId(oldIntentId).payload.sequence<byId(oldSubmissionId).payload.sequence);
  const originalRows=await journal.readSalesforceCheckpoints(originalFingerprint);
  const oldFinal=originalRows.find(row=>row.stage==='qat' && row.operation==='validation');
  assert.deepEqual([oldFinal?.outcome,oldFinal?.job?.id,oldFinal?.job?.validationId,oldFinal?.job?.packageSha256,oldFinal?.job?.submittedAt],
    ['resolved',oldValidation,null,submission.job.packageSha256,submission.job.submittedAt]);
  const originalDevee=(operation,id,validationId)=>{
    const row=originalRows.find(item=>item.stage==='devee'&&item.operation===operation);
    assert.deepEqual([row?.outcome,row?.job?.id,row?.job?.validationId],['resolved',id,validationId]);
  };
  originalDevee('validation',original.payload.data.validationJob,null);
  originalDevee('deployment',original.payload.data.deploymentJob,original.payload.data.validationJob);

  const checkpoints=await journal.readSalesforceCheckpoints(fixturePromotion.fingerprint);
  const entry=(stage,operation)=>{
    const hits=checkpoints.filter(row=>row.stage===stage && row.operation===operation);
    assert.equal(hits.length,1); assert.equal(hits[0].outcome,'resolved'); return hits[0];
  };
  assert.deepEqual([entry('devee','validation').job?.id,entry('devee','validation').job?.validationId,
    entry('devee','deployment').job?.id,entry('devee','deployment').job?.validationId],
    [data.devee.validationJob,null,data.devee.deploymentJob,data.devee.validationJob]);
  assert.deepEqual([entry('shared_mirror','publication').mirror?.pullRequest,entry('shared_mirror','publication').mirror?.commit],
    [fixturePromotion.originalMirror.pullRequest,data.mirrorCommit]);
  const qatValidation=entry('qat','validation'), qatDeployment=entry('qat','deployment');
  assert.deepEqual([qatValidation.job?.id,qatValidation.job?.validationId,qatDeployment.job?.id,qatDeployment.job?.validationId],
    [data.qat.validationJob,null,data.qat.deploymentJob,data.qat.validationJob]);
  assert.ok(hash(qatValidation.job.packageSha256));
  const [run,jobs,desktop]=await Promise.all([
    github.read(api+'/actions/runs/'+qatRunId),github.read(api+'/actions/runs/'+qatRunId+'/jobs?filter=all&per_page=100'),
    github.read(api+'/deployments/'+desktopId),
  ]);
  assert.deepEqual([run.id,run.repository?.id,run.head_sha,run.head_branch,run.actor?.id,run.triggering_actor?.id,
    run.run_attempt,run.path?.split('@')[0],run.status,run.conclusion,run.event,run.display_title?.trim()],
    [qatRunId,1278654816,expectedQatRevision,'main',owner,owner,1,workflow,'completed','success','workflow_dispatch',
      'FCOS HK2627965T sandbox fixture 8406716371 8407438061']);
  assert.equal(jobs.total_count,2);
  assert.deepEqual(jobs.jobs.map(row=>[row.name,row.conclusion]).sort(),[['preflight','success'],['sandbox','success']]);
  assertDesktopReceipt(desktop,desktopId,original);
  return {packageSha256:qatValidation.job.packageSha256,baseline,candidate:fixtureCandidate,sourceHash:fixtureSourceHash,
    fingerprint:fixturePromotion.fingerprint,scope:[...fixtureQatScope],files:[...fixtureReadbackFiles],componentFiles:fixtureComponentFiles,
    testPlan:fixturePromotion.testPlan,controller:activeController,qatRevision:expectedQatRevision,deveeReceiptId:deveeId,
    desktopReceiptId:desktopId,qatRunId,qatReceiptId:final.id,mirrorCommit:data.mirrorCommit,
    deveeFixtureValidation:data.devee.validationJob,deveeFixtureDeployment:data.devee.deploymentJob,
    qatValidation:data.qat.validationJob,qatDeployment:data.qat.deploymentJob,
    deveeInstalledDigest:data.devee.installedDigest,qatInstalledDigest:data.qat.installedDigest};
}
