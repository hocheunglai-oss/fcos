import { assertAuthorization, digest, isDigest, isSha, requireCondition as check, targets, validateManifest } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { verifyLocalMirrorReceipt } from './local-mirror-handoff.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';

export const stemProductionOriginal = Object.freeze({
  runId: 47380340576,
  goLiveJobId: 145212040799,
  controller: '35c35853d997e8ed288d5f26b0a23966c779376c',
  dispatcher: '35c35853d997e8ed288d5f26b0a23966c779376c',
  workflowBlob: 'dd1f40249a0658e0fb012f580df2978e4f8e12f5',
  releaseId: 'rapid-61b883c04f0e-stem-charge-protected-stage-bootstrap-recovery',
  candidate: '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead',
  manifestHash: 'd6bd38137a80e8370facdcb01d0e376bdd0fd735c6923de4c03503ed2f34d4cf',
  createdAt: '2026-12-04T16:49:46.724Z',
  repoId: 1278654816, ownerId: 265701760, botId: 41898282,
  activePointer: 8291678352, environmentId: 23178773471,
  chainHead: '02f76e221d52eaecbfe3e5850fa31db0ca5ad82ce798f47c98162c5a0a738c20',
  bootstrapIntentId: 8293064129,
  bootstrapPackageSha256: '055696d5bad7bee93f49f055dd567f49e493ea85ed76b355412685ffd6eaa3b8',
  bootstrapSubmittedAt: '2026-12-04T17:46:49.941Z',
  stagedDeployment: 'dpl_6rNAoPh7S6VpdUobRYgvpy2A8nxG',
  stagedResultDigest: '13767082479273a3e01e0d63a1e3f438ad0f25861d4fe8795e655c5b67db3b55',
  buildReceiptDigest: '274c32bcc58ba207556bb60be03b98d4080a523cff372a87a0b59022c2ef7c82',
  archiveId: 15862703294,
  archiveDigest: 'sha256:1fe8b3074001ad3fd7e7226979ce30dd7fc34e90c561ad9a6098083ae106aebd',
  expiresAt: '2026-12-11T16:50:37Z',
  sourceTreeHash: '80769eca7b9adf49928d9edbe8c745713b747479d6ad731df013bd31d63ffa92',
  salesforceFingerprint: '09eeca8710e38d3faac199f919412853e99f1be6bbc0010727cae353cd89be5c',
});
const original = stemProductionOriginal;
const prefixLength = 32;
const originalBootstrapAdoption = Object.freeze({receiptId:8291218070,jobId:'0AfHF000007MxS10AK'});
const archivedAdapter = '94e8801864c15e4863c2cf8f0ca21fd0b27384b9c6f9b919e9813b2d5ffad161';
const base = '/repos/' + targets().repository;
const workflow = '.github/workflows/fcos-rapid-stem-production-bootstrap-closure.yml';
const workflowTitle = 'Close FCOS STEM Production bootstrap 47380340576';
const isId = value => Number.isSafeInteger(value) && value > 0;
const owner = person => person?.id === original.ownerId && person.login === targets().account;
const bot = person => person?.id === original.botId && person.login === 'github-actions[bot]';
const validReview = reviews => reviews.filter(item => item.state === 'approved' && owner(item.user)
  && item.environments?.some(environment => environment.id === original.environmentId && environment.name === 'fcos-production-release')).length === 1;
export const stemProductionSuccessorReleaseId = 'rapid-61b883c04f0e-stem-charge-protected-stage-production-recovery';
export const isStemProductionSuccessor = manifest => manifest?.releaseId === stemProductionSuccessorReleaseId;

export function sameStemProductionSuccessor(manifest) {
  if (!isStemProductionSuccessor(manifest) || !isSha(manifest.controllerSha) || manifest.controllerSha === original.controller) return false;
  const prerequisites = manifest.prerequisites;
  const {stemProductionClosureId, ...plan} = prerequisites?.plan || {};
  if (!isId(stemProductionClosureId) || Object.hasOwn(plan,'deveeBootstrapAdoption')
    || !isDigest(prerequisites?.adapterDigest) || prerequisites.adapterDigest === archivedAdapter) return false;
  return digest({
    ...manifest, releaseId:original.releaseId, controllerSha:original.controller, createdAt:original.createdAt,
    prerequisites:{...prerequisites, adapterDigest:archivedAdapter, plan:{...plan,deveeBootstrapAdoption:originalBootstrapAdoption}},
  }) === original.manifestHash;
}

export function stemProductionClosureRecords(evidence, {closureRunId, closureController, bootstrapClosureRunId = closureRunId, bootstrapClosureController = closureController} = {}) {
  const hashes = ['alias','deveeInventory','qatInventory','productionInventory','deployRequestEvidence','packageSha256'];
  check(isId(closureRunId) && isSha(closureController) && closureController !== original.controller
    && isId(bootstrapClosureRunId) && isSha(bootstrapClosureController) && bootstrapClosureController!==original.controller && evidence
    && Object.keys(evidence).length === hashes.length + 1 && hashes.every(key => isDigest(evidence[key]))
    && evidence.packageSha256 === original.bootstrapPackageSha256 && Number.isFinite(Date.parse(evidence.observedAt))
    && Date.parse(evidence.observedAt) >= Date.parse(original.bootstrapSubmittedAt) + 120000,
  'STEM_PRODUCTION_CLOSURE_EVIDENCE_INVALID');
  const common={evidence,originalBootstrapIntent:original.bootstrapIntentId};
  const checkpointProof={...common,closureRunId:bootstrapClosureRunId,closureController:bootstrapClosureController};
  const proof={...common,closureRunId,closureController,bootstrapClosureRunId,bootstrapClosureController};
  return {
    checkpoint: {
      fingerprint:original.salesforceFingerprint, stage:'production', operation:'bootstrap', outcome:'resolved',
      terminalOutcome:'unsubmitted_verified', evidenceDigest:digest(checkpointProof), ...checkpointProof,
    },
    prerequisites: {
      operationId:original.releaseId+'-prerequisites', outcome:'stopped_before_production_metadata_submission',
      originalRunId:original.runId, retainedStage:original.stagedDeployment, evidenceDigest:digest(proof), ...proof,
    },
  };
}

export async function readStemProductionHistory(github) {
  const path=base+'/actions/runs/'+original.runId;
  const deploy=base+'/deployments/';
  const [run, attempt, reviews, records, req, mirrorReceipt, workflowProof] = await Promise.all([
    github.read(path), github.read(path+'/attempts/1/jobs?per_page=100'), github.read(path+'/approvals'),
    github.pages(base+'/deployments?environment=fcos-release-journal-v1&sha='+original.candidate+'&per_page=100'),
    github.read(deploy+8292984948),github.read(deploy+8293013962),
    assertFrozenWorkflow({github, controllerSha:original.controller, dispatcherSha:original.dispatcher}),
  ]);
  const goLive=attempt.jobs?.find(job=>job.name==='go-live');
  check(run.id===original.runId && run.run_attempt===1 && run.status==='completed' && run.conclusion==='cancelled'
    && run.event==='workflow_dispatch' && run.head_branch==='main' && run.head_sha===original.dispatcher
    && run.repository?.id===original.repoId && owner(run.actor) && owner(run.triggering_actor)
    && nativeWorkflowPath(run)==='.github/workflows/fcos-rapid-release.yml' && workflowProof.blobSha===original.workflowBlob
    && run.display_title===`FCOS rapid resume ${original.manifestHash} ${original.candidate}`
    && goLive?.id===original.goLiveJobId && goLive.run_id===original.runId && goLive.run_attempt===1
    && goLive.status==='completed' && goLive.conclusion==='cancelled' && validReview(reviews)
    && Date.parse(goLive.started_at)<Date.parse(original.bootstrapSubmittedAt)
    && Date.parse(goLive.completed_at)-Date.parse(original.bootstrapSubmittedAt)>=0
    && Date.parse(goLive.completed_at)-Date.parse(original.bootstrapSubmittedAt)<=10000
    && Date.parse(goLive.completed_at)-Date.parse(goLive.started_at)>=45*60000
    && ['quality','stage-and-smoke'].every(name=>attempt.jobs.some(job=>job.name===name&&job.conclusion==='success')),
  'STEM_PRODUCTION_ORIGINAL_RUN_CHANGED');

  const chain=validateChain(records.filter(row=>row.payload?.releaseId===original.releaseId),original.manifestHash,original.releaseId);
  const prefix=chain.slice(0,prefixLength);
  const last=prefix.at(-1);
  check(chain.length>=prefixLength && chain.length<=prefixLength+2 && last?.id===original.bootstrapIntentId
    && last.payload.recordHash===original.chainHead && prefix.every(row=>bot(row.creator)&&row.sha===original.candidate
      && row.environment==='fcos-release-journal-v1'),'STEM_PRODUCTION_ORIGINAL_CHAIN_CHANGED');
  const byId=id=>prefix.find(row=>row.id===id);
  const prior=byId(8291777006).payload.data.manifest;
  const build=byId(8291777221).payload.data;
  const stageResult=byId(8291785252).payload.data;
  const stage=stageResult.result;
  const smoke=byId(8291930993).payload.data;
  const approval=byId(8292031660).payload.data;
  const intent=byId(8292038675).payload.data;
  const bootstrap=last.payload.data;
  check(validateManifest(prior)===original.manifestHash && prior.controllerSha===original.controller
    && prior.authorization.financialAuthority===false && prior.selection.salesforce===true && prior.selection.database===false
    && stageResult.outcome==='applied' && stage.id===original.stagedDeployment && digest(stage)===original.stagedResultDigest
    && digest(build)===original.buildReceiptDigest && smoke.passed===true && smoke.deploymentId===stage.id
    && smoke.businessWrites===0 && smoke.normalRole===true && approval.runId===run.id
    && intent.operationId===original.releaseId+'-prerequisites' && bootstrap.stage==='production' && bootstrap.operation==='bootstrap'
    && bootstrap.outcome==='pending' && bootstrap.fingerprint===original.salesforceFingerprint
    && digest(bootstrap.job)===digest({id:null,validationId:null,packageSha256:original.bootstrapPackageSha256,submittedAt:original.bootstrapSubmittedAt}),
  'STEM_PRODUCTION_ORIGINAL_SCOPE_CHANGED');
  assertAuthorization(approval,prior,stage,Date.parse(goLive.started_at));
  const jobs=[8292137392,8292422284,8292454297,8292608785,8292937813,8292965157].map(byId);
  const checkpoint=byId(8293021164);
  check(jobs.every(row=>row?.payload.event==='salesforce.checkpoint' && row.payload.data.outcome==='resolved')
    && checkpoint.payload.data.stage==='shared_mirror' && checkpoint.payload.data.operation==='publication'
    && checkpoint.payload.data.outcome==='resolved' && req.payload.mode==='check' && req.payload.sequence===2
    && req.payload.runId===run.id && req.payload.runAttempt===1 && req.payload.manifestHash===original.manifestHash
    && req.payload.deploymentJobId===jobs[2].payload.data.job.id, 'STEM_PRODUCTION_UPSTREAM_BINDING_CHANGED');
  const proof=verifyLocalMirrorReceipt({request:req.payload, requestDeployment:req,receiptDeployment:mirrorReceipt,
    reviewed:{fingerprint:original.salesforceFingerprint,binding:{sourceTreeHash:original.sourceTreeHash}},
    workflowActorId:original.botId,publisherId:original.ownerId,now:Date.parse(mirrorReceipt.created_at)});
  check(proof.commit===checkpoint.payload.data.mirror.commit && proof.pullRequest.number===checkpoint.payload.data.mirror.pullRequest,
    'STEM_PRODUCTION_MIRROR_BINDING_CHANGED');

  const [bootstrapClosure,receipt]=chain.slice(prefixLength);
  if (bootstrapClosure) {
    const proofData=bootstrapClosure.payload.data;
    const expected=stemProductionClosureRecords(proofData.evidence,proofData);
    check(owner(bootstrapClosure.creator) && bootstrapClosure.sha===original.candidate
      && bootstrapClosure.environment==='fcos-release-journal-v1' && bootstrapClosure.payload.event==='salesforce.checkpoint'
      && digest(proofData)===digest(expected.checkpoint) && proofData.evidence.alias===digest(prior.previous),
    'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_CHANGED');
    if(receipt) check(owner(receipt.creator) && receipt.sha===original.candidate && receipt.environment==='fcos-release-journal-v1'
      && receipt.payload.event==='prerequisites.result' && digest(receipt.payload.data)===digest(
        stemProductionClosureRecords(proofData.evidence,{closureRunId:receipt.payload.data.closureRunId,
          closureController:receipt.payload.data.closureController,bootstrapClosureRunId:proofData.closureRunId,
          bootstrapClosureController:proofData.closureController}).prerequisites),
    'STEM_PRODUCTION_PREREQUISITE_CLOSURE_CHANGED');
  }
  const pending=pendingOperations(chain);
  check(pending.length===(receipt?0:bootstrapClosure?1:2)
    && (receipt || pending[0].event==='prerequisites.intent'&&digest(pending[0].data)===digest(intent))
    && (bootstrapClosure || digest(pending[1].data)===digest(bootstrap)), 'STEM_PRODUCTION_PENDING_SCOPE_CHANGED');
  return {prior,stage,build,receipt,bootstrapClosure,jobs,mirror:{request:req,receipt:mirrorReceipt,checkpoint},smoke,
    finishedAt:goLive.completed_at};
}

export async function readStemProductionRecovery({github,manifest}) {
  check(sameStemProductionSuccessor(manifest),'STEM_PRODUCTION_SUCCESSOR_SCOPE_CHANGED');
  const history=await readStemProductionHistory(github);
  const {receipt}=history;
  check(receipt?.id===manifest.prerequisites.plan.stemProductionClosureId,'STEM_PRODUCTION_CLOSURE_REQUIRED');
  const {closureRunId,closureController}=receipt.payload.data;
  const path=base+'/actions/runs/'+closureRunId;
  const [run,attempt,reviews,frozen] = await Promise.all([
    github.read(path),github.read(path+'/attempts/1/jobs?per_page=100'),github.read(path+'/approvals'),
    github.read(base+'/contents/'+workflow+'?ref='+closureController),
  ]);
  check(run.id===closureRunId && run.run_attempt===1 && run.repository?.id===original.repoId && run.head_sha===closureController
    && owner(run.actor) && owner(run.triggering_actor) && run.event==='workflow_dispatch' && run.head_branch==='main'
    && run.status==='completed' && run.conclusion==='success' && nativeWorkflowPath(run)===workflow && run.display_title===workflowTitle
    && frozen.type==='file' && isSha(frozen.sha) && validReview(reviews)
    && attempt.jobs?.some(job=>job.name==='close-stem-production-bootstrap' && job.run_id===run.id && job.run_attempt===1
      && job.status==='completed' && job.conclusion==='success'
      && Date.parse(job.started_at)<=Date.parse(receipt.created_at) && Date.parse(receipt.created_at)<=Date.parse(job.completed_at)),
  'STEM_PRODUCTION_CLOSURE_NATIVE_EXECUTION_REQUIRED');
  return history;
}
