import { canonical, digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { nativeWorkflowPath } from './providers.mjs';
import {
  correctionCandidate, correctionMirrorAfter, correctionPackageSha256, correctionValidationJob,
} from './proforma-lifecycle-recovery-source.mjs';
import { correctedInventoryDigest } from './proforma-lifecycle-recovery-inventory.mjs';

export const recoveryWorkflow = Object.freeze({
  qat: '.github/workflows/fcos-proforma-lifecycle-qat-recovery.yml',
  production: '.github/workflows/fcos-proforma-lifecycle-recovery-production.yml',
});
export const recoveryReleaseId = phase => 'salesforce-buyer-proforma-lifecycle-recovery-' + phase;
const actor = user => user?.id === 265701760 && user.login === targets().account;
const api = '/repos/' + targets().repository;
const nativeJob = value => /^0Af[A-Za-z0-9]{15}$/u.test(value || '');
const nativeId = value => Number.isSafeInteger(value) && value > 0;

export function recoveryDecision(phase, fingerprint) {
  const stage = phase === 'qat' ? 'DEVEE mirror and QAT' : 'Production';
  return {
    workflow: recoveryWorkflow[phase], job: phase, sandboxMirrorAndQat: phase === 'qat', fingerprint,
    title: 'FCOS buyer proforma recovery ' + stage + ' ' + fingerprint,
    approval: 'Approve FCOS buyer proforma recovery ' + stage + ' scope ' + fingerprint,
  };
}

export function createRecoveryReview(phase, revision, original, sandbox = null) {
  check(isSha(revision) && ['qat','production'].includes(phase) && (phase === 'qat' ? sandbox === null : nativeId(sandbox?.receiptId)),
    'PROFORMA_RECOVERY_REVIEW_REQUIRED');
  return {
    kind: recoveryReleaseId(phase) + '/v1', revision, correctionCandidate,
    packageSha256: correctionPackageSha256, validationJob: correctionValidationJob,
    mirrorSourceTree: correctionMirrorAfter, original, sandbox,
    inventory: Object.fromEntries(['devee','qat','production'].map(stage=>[stage,correctedInventoryDigest(stage)])),
  };
}

export async function readPriorRecoveryRun(github, { phase, runId, revision, fingerprint }) {
  check(['qat','production'].includes(phase)&&nativeId(runId)&&isSha(revision)&&isDigest(fingerprint),
    'PROFORMA_RECOVERY_PRIOR_SCOPE_CHANGED');
  const route=api+'/actions/runs/'+runId;
  const [run,jobs,reviews]=await Promise.all([
    github.read(route),github.read(route+'/attempts/1/jobs?per_page=100'),github.read(route+'/approvals'),
  ]);
  const decision=recoveryDecision(phase,fingerprint);
  const terminal=['failure','cancelled','timed_out'];
  check(run?.id===runId&&run.repository?.id===1278654816&&run.head_sha===revision&&run.head_branch==='main'
    &&run.run_attempt===1&&run.event==='workflow_dispatch'&&run.status==='completed'&&terminal.includes(run.conclusion)
    &&nativeWorkflowPath(run)===decision.workflow&&run.display_title===decision.title&&actor(run.actor)&&actor(run.triggering_actor),
  'PROFORMA_RECOVERY_PRIOR_RUN_CHANGED');
  check(jobs?.total_count===2&&jobs.jobs?.length===2&&jobs.jobs.every(job=>nativeId(job.id)&&job.run_id===runId
    &&job.run_attempt===1&&job.status==='completed')
    &&jobs.jobs.some(job=>job.name==='preflight'&&job.conclusion==='success')
    &&jobs.jobs.some(job=>job.name===phase&&terminal.includes(job.conclusion)),
  'PROFORMA_RECOVERY_PRIOR_JOBS_CHANGED');
  const approvals=reviews.filter(row=>row.environments?.some(env=>env.id===23178773471&&env.name==='fcos-production-release'));
  check(approvals.length===1&&approvals[0].state==='approved'&&actor(approvals[0].user)
    &&approvals[0].comment===decision.approval,'PROFORMA_RECOVERY_PRIOR_APPROVAL_CHANGED');
  return run;
}

export async function readRecoveryQatProof(github, { runId, receiptId, revision, original }) {
  check(nativeId(runId)&&nativeId(receiptId)&&isSha(revision),'PROFORMA_RECOVERY_QAT_NATIVE_RECEIPT_REQUIRED');
  const route=api+'/actions/runs/'+runId;
  const [run,jobs,reviews,records]=await Promise.all([
    github.read(route),github.read(route+'/attempts/1/jobs?per_page=100'),github.read(route+'/approvals'),
    github.pages(api+'/deployments?environment=fcos-release-journal-v1&sha='+github.candidateSha+'&per_page=100'),
  ]);
  const review=createRecoveryReview('qat',revision,original);
  const fingerprint=digest(review);
  const decision=recoveryDecision('qat',fingerprint);
  check(run?.id===runId&&run.repository?.id===1278654816&&run.head_sha===revision&&run.head_branch==='main'
    && run.run_attempt===1&&run.event==='workflow_dispatch'&&run.status==='completed'&&run.conclusion==='success'
    && nativeWorkflowPath(run)===decision.workflow&&run.display_title===decision.title&&actor(run.actor)&&actor(run.triggering_actor),
  'PROFORMA_RECOVERY_QAT_NATIVE_RUN_CHANGED');
  check(jobs?.total_count===2&&jobs.jobs?.length===2&&new Set(jobs.jobs.map(job=>job.name)).size===2
    && jobs.jobs.every(job=>['preflight','qat'].includes(job.name)&&job.status==='completed'&&job.conclusion==='success'
      &&job.run_id===runId&&job.run_attempt===1),'PROFORMA_RECOVERY_QAT_NATIVE_JOBS_CHANGED');
  const approvals=reviews.filter(row=>row.environments?.some(env=>env.id===23178773471&&env.name==='fcos-production-release'));
  check(approvals.length===1&&approvals[0].state==='approved'&&actor(approvals[0].user)&&approvals[0].comment===decision.approval,
    'PROFORMA_RECOVERY_QAT_NATIVE_APPROVAL_CHANGED');
  const releaseId=recoveryReleaseId('qat');
  const journal=records.filter(({payload})=>payload?.releaseId===releaseId);
  const chain=validateChain(journal,fingerprint,releaseId);
  const last=chain.at(-1);
  const prepared=chain[0]?.payload;
  const data=last?.payload?.data;
  check(chain.length===14&&!pendingOperations(chain).length&&last?.id===receiptId
    &&chain.every(row=>row.creator?.id===41898282&&row.sha===github.candidateSha&&row.environment==='fcos-release-journal-v1')
    && prepared?.event==='release.prepared'&&last.payload.event==='release.waiting'
    &&nativeId(prepared.data.runId)&&prepared.data.runId<=runId&&data.runId===runId
    &&isDigest(prepared.data.ownerDigest)&&isDigest(data.ownerDigest)
    &&(prepared.data.runId!==runId||prepared.data.ownerDigest===data.ownerDigest)
    &&nativeId(data.handoverId)&&prepared.data.handoverId===data.handoverId
    &&prepared.data.fingerprint===fingerprint&&data.fingerprint===fingerprint
    &&canonical(prepared.data.review)===canonical(review)&&canonical(data.review)===canonical(review)
    &&data.state==='awaiting_exact_production_approval','PROFORMA_RECOVERY_QAT_JOURNAL_CHANGED');
  if(prepared.data.runId!==runId) await readPriorRecoveryRun(github,{
    phase:'qat',runId:prepared.data.runId,revision,fingerprint,
  });
  const checkpoints=chain.slice(1,-1).map(row=>row.payload);
  const expected=[
    ['devee','validation','resolved'],['devee','deployment','pending'],['devee','deployment','pending'],['devee','deployment','resolved'],
    ['shared_mirror','publication','pending'],['shared_mirror','publication','resolved'],
    ['qat','validation','pending'],['qat','validation','pending'],['qat','validation','resolved'],
    ['qat','deployment','pending'],['qat','deployment','pending'],['qat','deployment','resolved'],
  ];
  check(checkpoints.every(({event,data:row},index)=>event==='salesforce.checkpoint'&&row.fingerprint===fingerprint
    &&canonical([row.stage,row.operation,row.outcome])===canonical(expected[index])&&!row.validationTerminal),
  'PROFORMA_RECOVERY_QAT_CHECKPOINTS_CHANGED');
  const {devee,mirror,qat}=data;
  check(devee.validationJob===correctionValidationJob&&nativeJob(devee.deploymentJob)&&nativeJob(qat.validationJob)&&nativeJob(qat.deploymentJob)
    &&new Set([devee.validationJob,devee.deploymentJob,qat.validationJob,qat.deploymentJob]).size===4
    && [devee,qat].every((result,index)=>result.packageSha256===correctionPackageSha256
      &&result.inventoryDigest===correctedInventoryDigest(index===0?'devee':'qat').after
      &&isDigest(result.validationReportDigest)&&isDigest(result.deploymentReportDigest)),
  'PROFORMA_RECOVERY_QAT_LINKED_JOBS_CHANGED');
  for(const [validationIndex,deploymentIndex,result] of [[0,3,devee],[8,11,qat]]) {
    const validation=checkpoints[validationIndex].data;
    const deployment=checkpoints[deploymentIndex].data;
    check(validation.job?.id===result.validationJob&&validation.job.validationId===null
      &&validation.job.packageSha256===correctionPackageSha256&&deployment.job?.id===result.deploymentJob
      &&deployment.job.validationId===result.validationJob,'PROFORMA_RECOVERY_QAT_LINKED_JOBS_CHANGED');
    const submissions=resolvedIndex=>[checkpoints[resolvedIndex-2].data,checkpoints[resolvedIndex-1].data];
    for(const resolvedIndex of validationIndex===0?[deploymentIndex]:[validationIndex,deploymentIndex]){
      const resolved=checkpoints[resolvedIndex].data.job;
      const [intent,accepted]=submissions(resolvedIndex);
      check(canonical(intent.job)===canonical({...resolved,id:null})&&canonical(accepted.job)===canonical(resolved),
        'PROFORMA_RECOVERY_QAT_ORIGINAL_SUBMISSION_CHANGED');
    }
    for(const [row,key,reportDigest] of [[validation,null,result.validationReportDigest],[deployment,result.validationJob,result.deploymentReportDigest]]) {
      const validationOperation=key===null;
      check(row.evidenceDigest===digest({status:'Succeeded',jobId:row.job.id,validationJobId:key,submittedAt:row.job.submittedAt,
        ...(validationOperation&&{packageSha256:correctionPackageSha256}),reportDigest}),'PROFORMA_RECOVERY_QAT_LINKED_REPORTS_CHANGED');
    }
  }
  const intent=checkpoints[4].data.mirrorIntent;
  check(intent?.parent===original.mirror.commit&&intent.pullRequest===original.mirror.pullRequest
    &&isSha(mirror?.commit)&&mirror.commit!==intent.parent&&mirror.pullRequest===intent.pullRequest
    && canonical(mirror)===canonical({...intent,...checkpoints[5].data.mirror}),
  'PROFORMA_RECOVERY_QAT_MIRROR_CHANGED');
  return {runId,receiptId,recordHash:last.payload.recordHash,review,devee,mirror,qat};
}
