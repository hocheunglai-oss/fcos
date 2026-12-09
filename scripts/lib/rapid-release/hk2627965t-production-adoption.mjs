import assert from 'node:assert/strict';
import { pendingOperations } from './journal.mjs';
import { assertDesktopReceipt, createSandboxJournal } from '../../release-hk2627965t-sandbox.mjs';
import { baseline, candidate, fingerprint, scope, sourceHash } from './hk2627965t-source.mjs';

const approvedQatController='74d14fd216c2e7265d643bad846938e3a17b61b4';
export const approvedQatRevision='dfe4bcbc6d258e8bf35e1dd3a96067ed89114536';
const workflow='.github/workflows/fcos-hk2627965t-sandbox.yml';
const api='/repos/hocheunglai-oss/fcos';
const owner=265701760;
export const proformaPackageSha256='12d7e60e9dd14fbaad9fc4cb8c543ed3013db1def0fe70aa947ee8a420840d71';
const jobId=id=>typeof id==='string' && /^0Af[a-zA-Z0-9]{15}$/u.test(id);
const sha=value=>typeof value==='string' && /^[a-f0-9]{40}$/u.test(value);

// Read-only adoption evidence. It grants no Production authority.
export async function readProductionAdoption(github, qatRunId, controller) {
  assert.equal(controller, approvedQatController, 'Unapproved QAT controller.');
  assert.ok(Number.isSafeInteger(qatRunId) && qatRunId>0);
  const journal=createSandboxJournal(github);
  const chain=await journal.read();
  assert.deepEqual(pendingOperations(chain),[],'An original provider operation is unresolved.');
  const [original,final]=[chain.find(row=>row.id===8406716371),chain.at(-1)];
  assert.equal(original?.payload.event,'release.waiting');
  assert.deepEqual([original.payload.data.runId,original.payload.data.revision,original.payload.data.candidate,original.payload.data.sourceHash,original.payload.data.fingerprint,original.payload.data.validationJob,original.payload.data.deploymentJob,original.payload.data.state],
    [48282761551,'bd8497c7f1fa3ac1847cece042aee08a052cbda0',candidate,sourceHash,fingerprint,'0AfHF000007NtHa0AK','0AfHF000007Nw480AC','awaiting_desktop_acceptance']);
  assert.equal(final?.payload.event,'release.complete','QAT must complete before generating a Production proposal.');
  const data=final.payload.data;
  assert.deepEqual([data.runId,data.revision,data.deveeReceiptId,data.desktopReceiptId,data.candidate,data.sourceHash,data.fingerprint,data.productionWrites],
    [qatRunId,approvedQatRevision,original.id,8407438061,candidate,sourceHash,fingerprint,0]);
  assert.ok(jobId(data.validationJob) && jobId(data.deploymentJob) && data.validationJob!==data.deploymentJob);
  assert.ok(sha(data.mirrorCommit));
  assert.match(data.bundleDigest || '',/^[a-f0-9]{64}$/u);
  assert.ok(!chain.some(row=>row.payload.event==='salesforce.checkpoint' && row.payload.data.stage==='production'), 'Production checkpoint exists.');
  const [run,jobs,desktop]=await Promise.all([
    github.read(api+'/actions/runs/'+qatRunId),
    github.read(api+'/actions/runs/'+qatRunId+'/jobs?filter=all&per_page=100'),
    github.read(api+'/deployments/8407438061'),
  ]);
  assert.deepEqual([run.id,run.repository?.id,run.head_sha,run.head_branch,run.actor?.id,run.triggering_actor?.id,
    run.run_attempt,run.path?.split('@')[0],run.status,run.conclusion,run.event,run.display_title?.trim()],
    [qatRunId,1278654816,approvedQatRevision,'main',owner,owner,1,workflow,'completed','success','workflow_dispatch',
      'FCOS HK2627965T sandbox qat 8406716371 8407438061']);
  assert.deepEqual(jobs.jobs.map(row=>[row.name,row.conclusion]).sort(),[['preflight','success'],['sandbox','success']]);
  assert.equal(jobs.total_count,2);
  assertDesktopReceipt(desktop,8407438061,original);
  const checkpoints=await journal.readSalesforceCheckpoints(fingerprint);
  const entry=(stage,operation)=>{
    const hits=checkpoints.filter(row=>row.stage===stage && row.operation===operation);
    assert.equal(hits.length,1);
    assert.equal(hits[0].outcome,'resolved');
    return hits[0];
  };
  assert.deepEqual([entry('devee','validation').job?.id,entry('devee','deployment').job?.id,entry('devee','deployment').job?.validationId],
    [original.payload.data.validationJob,original.payload.data.deploymentJob,original.payload.data.validationJob]);
  assert.deepEqual([entry('shared_mirror','publication').mirror?.pullRequest,entry('shared_mirror','publication').mirror?.commit],[9,data.mirrorCommit]);
  assert.deepEqual([entry('qat','validation').job?.id,entry('qat','deployment').job?.id,entry('qat','deployment').job?.validationId],
    [data.validationJob,data.deploymentJob,data.validationJob]);
  assert.equal(entry('devee','validation').job.packageSha256,proformaPackageSha256);
  assert.equal(entry('qat','validation').job.packageSha256,proformaPackageSha256);
  return {packageSha256:proformaPackageSha256,baseline,candidate,sourceHash,fingerprint,scope,controller:approvedQatController,qatRevision:approvedQatRevision,
    deveeReceiptId:original.id,desktopReceiptId:desktop.id,qatRunId,qatReceiptId:final.id,mirrorCommit:data.mirrorCommit,
    qatValidation:data.validationJob,qatDeployment:data.deploymentJob,bundleDigest:data.bundleDigest};
}
