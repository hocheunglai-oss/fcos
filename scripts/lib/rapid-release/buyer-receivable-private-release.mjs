import { buyerReceivableRecoveryPin as recovery, isOriginalBuyerReceivableMirrorIntent } from './buyer-receivable-mirror-recovery-pin.mjs';
import { execFileSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { assertSharedMirrorHead, executeSharedMirror, readSharedMirrorSuccessor, sourceInventory } from '../../sync-salesforce-shared-repository.mjs';
import { digest, git, isSha, requireCondition as check, targets } from './contract.mjs';
import { applyExactReviewedMetadata, exactBundleReport } from './exact-reviewed-metadata-operations.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { assertFrozenWorkflow, githubClient, nativeWorkflowPath } from './providers.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { salesforceSandboxEvidenceProof } from './salesforce-metadata-release-plan.mjs';
import { publishSalesforceMetadataMirror } from './salesforce-metadata-release-mirror.mjs';
import { readSalesforceMetadataEvidenceOwner, salesforceMetadataDecision, salesforceMetadataWorkflow,
  withSalesforceMetadataReleaseOwner } from './salesforce-metadata-release-owner.mjs';
import { buyerReceivableMirrorPins as mirror, prepareBuyerReceivableMirrorOverlay as prepareOverlay } from './buyer-receivable-private-mirror-overlay.mjs';
import { createPrivateReceivableNative, preparePrivateReceivableArchive, receivablePackage as pin } from './buyer-receivable-private-native.mjs';
import { readRollbackMirrorDraft } from './private-nom-b-rollback-sandbox.mjs';
import { verifyNomBProductionFilingOff } from './outlook-nom-b-production-pilot-proof.mjs';

const releaseId = 'private-buyer-receivables-final-invoice-priority-v1';
export const receivableLiveApp = '163e32fb499a451e1360d289ac406d6e76b37d41';
const repository = '/repos/' + targets().repository;
const draftBranch = 'codex/salesforce-metadata-sync-20260929-071213812';
const locator = { pullRequest:mirror.pullRequest, branch:draftBranch, parent:mirror.parent };
const headFor = commit => ({ pullRequest:mirror.pullRequest, commit });
const testPlan = { binding:{ testPlan:pin.testPlan } };
const save = (journal,event,data,previous) => journal.append(event,data,{expectedPreviousHash:previous});

export function privateReceivableManifest(controller) {
  check(isSha(controller),'BUYER_RECEIVABLE_CONTROLLER_REQUIRED');
  return { kind:releaseId, controller, app:receivableLiveApp, archive:pin.archive, originalCheck:pin.originalCheck,
    components:pin.components, testPlan:pin.testPlan, mirrorParent:mirror.parent,
    ownedBefore:mirror.beforeHash, ownedAfter:mirror.afterHash, fullAfter:mirror.fullAfterHash,
    ...(controller!==recovery.controller && { recovery }) };
}
export function readPrivateReceivableRequest(env, controller) {
  const manifest = privateReceivableManifest(controller);
  const manifestHash = digest(manifest);
  const phase = env.FCOS_METADATA_PHASE;
  const receipt = env.FCOS_METADATA_SANDBOX_RECEIPT || '';
  check(['sandbox','production'].includes(phase) && env.FCOS_METADATA_CANDIDATE_SHA === receivableLiveApp
    && env.FCOS_METADATA_MANIFEST_HASH === manifestHash && digest(JSON.parse(env.FCOS_METADATA_MANIFEST || '{}')) === manifestHash
    && (phase==='sandbox' ? receipt==='' : /^[1-9]\d*$/u.test(receipt) && Number.isSafeInteger(Number(receipt))),
  'BUYER_RECEIVABLE_RELEASE_REQUEST_CHANGED');
  return { manifest, manifestHash, journalHash:manifest.recovery ? recovery.manifest : manifestHash, phase, sandboxReceiptId:phase==='sandbox'?null:Number(receipt),
    candidateSha:receivableLiveApp };
}

function mirrorProof(hash,job) {
  return inventory => {
    check(inventory.sourceTreeHash === hash,'BUYER_RECEIVABLE_MIRROR_BYTES_CHANGED');
    return {sourceTreeHash:hash, releaseMode:job?'reviewed-manifest-incremental-v1':'reviewed-prior-inventory-readback',
      deploymentJobId:job};
  };
}

function prepareMirror({ directory, env, commit, candidateRoot }) {
  const mirrorEnv = { PATH:env.PATH, HOME:directory, GH_HOST:'github.com', GH_TOKEN:env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN,
    GH_PROMPT_DISABLED:'1', GIT_TERMINAL_PROMPT:'0' };
  const exec = (command,args,cwd=directory) => execFileSync(command,args,{ cwd,env:mirrorEnv,
    encoding:'utf8',timeout:60000,maxBuffer:8<<20,stdio:['ignore','pipe','pipe'] });
  const readApi = path => JSON.parse(exec('gh',['api',path]));
  const assertPrivate = () => {
    const account=readApi('user');
    const repo=readApi('repos/ivanyk20/fcbhk');
    check(account.id===265701760 && account.login===targets().account
      && repo.id===1318388488 && repo.full_name==='ivanyk20/fcbhk' && repo.private===true,
    'BUYER_RECEIVABLE_PRIVATE_MIRROR_UNVERIFIED');
  };
  const readDraft = () => {
    assertPrivate();
    return readRollbackMirrorDraft(readApi);
  };
  check(readDraft().head === commit,'BUYER_RECEIVABLE_MIRROR_HEAD_CHANGED');
  const checkout = join(directory,'private-parent');
  exec('git',['-c','credential.helper=','-c','credential.helper=!gh auth git-credential','clone','--no-tags',
    '--single-branch','--branch',draftBranch,'https://github.com/ivanyk20/fcbhk.git',checkout]);
  check(exec('git',['rev-parse','HEAD'],checkout).trim()===commit,'BUYER_RECEIVABLE_MIRROR_HEAD_CHANGED');
  const tree = exec('git',['ls-tree','-rz','HEAD','--','src','.fcos-salesforce-mirror.json'],checkout);
  check(tree.length>0 && tree.endsWith('\0')
    && tree.slice(0,-1).split('\0').every(entry=>entry.startsWith('100644 blob ')),
  'BUYER_RECEIVABLE_MIRROR_SCOPE_CHANGED');
  if (commit!==mirror.parent) {
    const successor = readSharedMirrorSuccessor({pullRequest:mirror.pullRequest,parent:mirror.parent,files:mirror.changedPaths});
    check(successor?.commit===commit && sourceInventory(join(checkout,'src')).sourceTreeHash===mirror.fullAfterHash,
      'BUYER_RECEIVABLE_MIRROR_SUCCESSOR_CHANGED');
    if (!candidateRoot) {
      candidateRoot=join(directory,'mirror-reviewed-components');
      for (const name of mirror.members) {
        const source=join(checkout,'src',name), target=join(candidateRoot,name);
        check(lstatSync(source).isFile(),'BUYER_RECEIVABLE_MIRROR_SCOPE_CHANGED');
        mkdirSync(dirname(target),{recursive:true,mode:0o700});
        copyFileSync(source,target);
      }
    }
  }
  check(typeof candidateRoot==='string','BUYER_RECEIVABLE_PACKAGE_NOT_ADMITTED');
  exec('git',['checkout','--detach',mirror.parent],checkout);
  const projected=prepareOverlay({checkout,directory,candidateRoot});
  check(readDraft().head===commit,'BUYER_RECEIVABLE_MIRROR_HEAD_CHANGED');
  return {...projected,readDraft};
}

function checkMirror(source,commit,job) {
  source.assertUnchanged();
  const result=executeSharedMirror({ mode:'check',metadataRoot:job?source.metadataRoot:source.baselineMetadataRoot,
    expectedHead:headFor(commit),proofResolver:mirrorProof(job?mirror.afterHash:mirror.beforeHash,job) });
  check(result.commit===commit && result.pullRequest?.number===mirror.pullRequest
    && result.pullRequest?.headRefOid===commit,'BUYER_RECEIVABLE_MIRROR_HEAD_CHANGED');
}

function verifyNativeJobs(provider,org,checkpoints,record) {
  check(provider.readInventory(org)===pin.after,'BUYER_RECEIVABLE_NATIVE_POSTIMAGE_CHANGED');
  const validation=checkpoints.find(row=>row.stage===org.key && row.operation==='validation');
  const deployment=checkpoints.find(row=>row.stage===org.key && row.operation==='deployment');
  check(validation?.outcome==='resolved' && deployment?.outcome==='resolved'
    && validation.job.id===(record?.validationJob ?? recovery.validation) && validation.job.validationId===null
    && validation.job.packageSha256===pin.archive && deployment.job.id===(record?.deploymentJob ?? recovery.deployment)
    && deployment.job.validationId===validation.job.id,
  'BUYER_RECEIVABLE_NATIVE_CHECKPOINT_CHANGED');
  const checked=provider.readReport(org,validation.job.id);
  const applied=provider.readReport(org,deployment.job.id);
  const validationProof=exactBundleReport(checked,org,validation.job,pin.testPlan,pin.components);
  const deploymentProof=exactBundleReport(applied,org,deployment.job,pin.testPlan,pin.components,
    {id:validation.job.id,report:checked});
  for (const [checkpoint,proof,savedDigest] of [
    [validation,validationProof,record?.validationReportDigest ?? validationProof.reportSha256],
    [deployment,deploymentProof,record?.deploymentReportDigest ?? deploymentProof.reportSha256],
  ]) {
    const job=checkpoint.job;
    check(proof.reportSha256===savedDigest && checkpoint.evidenceDigest===digest({
      status:'Succeeded',jobId:job.id,validationJobId:job.validationId,submittedAt:job.submittedAt,
      ...(job.packageSha256 && {packageSha256:job.packageSha256}),reportDigest:savedDigest,
    }),'BUYER_RECEIVABLE_NATIVE_REPORT_CHANGED');
  }
  const verified={validationJob:validation.job.id,deploymentJob:deployment.job.id,inventoryDigest:pin.after,
    validationReportDigest:validationProof.reportSha256,deploymentReportDigest:deploymentProof.reportSha256,packageSha256:pin.archive};
  check(record===undefined || digest(record)===digest(verified),'BUYER_RECEIVABLE_NATIVE_REPORT_CHANGED');
  return verified;
}

function evidenceProof(scope,receipt,ownership) {
  return salesforceSandboxEvidenceProof({
    scope:{...scope,controllerSha:scope.manifest.controller},sandbox:receipt.payload.recordHash,ownership,
  });
}

async function readSandboxReceipt(journal,scope,github) {
  const chain=await journal.read();
  const receipt=chain.at(-1);
  const data=receipt?.payload?.data;
  check(receipt?.id===scope.sandboxReceiptId && receipt.payload.event==='release.waiting'
    && data?.state==='buyer_receivable_awaiting_production' && data.archive===pin.archive
    && data.controller===scope.manifest.controller && data.requestHash===scope.manifestHash
    && data.ownedAfter===mirror.afterHash
    && data.mirror?.pullRequest===mirror.pullRequest && isSha(data.mirror.commit) && !pendingOperations(chain).length,
  'BUYER_RECEIVABLE_SANDBOX_RECEIPT_CHANGED');
  const run=await github.read(repository+'/actions/runs/'+data.runId);
  const decision=salesforceMetadataDecision({phase:'sandbox',manifestHash:scope.manifestHash,sandboxReceiptId:null});
  check(run?.id===data.runId && run.repository?.id===1278654816 && run.status==='completed' && run.conclusion==='success'
    && run.run_attempt===1 && run.actor?.id===265701760 && run.triggering_actor?.id===265701760
    && run.head_branch==='main' && run.event==='workflow_dispatch' && nativeWorkflowPath(run)===salesforceMetadataWorkflow
    && run.display_title===decision.title,'BUYER_RECEIVABLE_SANDBOX_RUN_CHANGED');
  return receipt;
}

function createStage({provider,journal,scope,owner}) {
  return (org,beforeQuickDeploy) => applyExactReviewedMetadata({provider,environment:org,plan:testPlan,
    fingerprint:scope.journalHash,packageSha256:pin.archive,expected:pin.components,now:()=>new Date(),
    beforeDigest:pin.before,afterDigest:pin.after,
    journal:{checkpoint:values=>journal.checkpoint(values),
      readSalesforceCheckpoints:async hash=>(await journal.readSalesforceCheckpoints(hash)).filter(row=>row.stage===org.key)},
    readInventory:()=>provider.readInventory(org),assertOwner:owner,beforeQuickDeploy,reportTerminalValidation:true});
}

function journalFor(github,scope) {
  return new DeploymentJournal({github,releaseId,manifestHash:scope.journalHash,actorIds:[41898282],
    otherReleaseActorIds:[41898282,265701760]});
}

async function sandboxApply({scope,env,cwd,directory,archiveInput,owner}) {
  const {github,assertOwner,runId,controllerSha}=owner;
  const journal=journalFor(github,scope);
  await journal.assertNoUnresolvedOtherRelease();
  if (scope.manifest.recovery) return resumeSandbox({scope,env,cwd,directory,archiveInput,owner,journal});
  check((await journal.read()).length===0,'BUYER_RECEIVABLE_ORIGINAL_OPERATION_REQUIRES_READBACK');
  const source=prepareMirror({directory,env,commit:mirror.parent,candidateRoot:archiveInput.candidateRoot});
  checkMirror(source,mirror.parent,null);
  const auth=authenticateHostedSalesforce({directory,cwd,env:{...env,HOME:directory},sandboxOnly:true});
  const provider=createPrivateReceivableNative({directory,cwd,auth,archive:archiveInput.archive,stages:['devee','qat']});
  const devee=fcosSalesforceEnvironment('devee'), qat=fcosSalesforceEnvironment('qat');
  for (const org of [devee,qat]) {
    provider.verifyIdentity(org);
    provider.assertQuiet(org);
    check(provider.readInventory(org)===pin.before,'BUYER_RECEIVABLE_NATIVE_PREIMAGE_CHANGED');
  }
  const original=provider.readReport(devee,pin.originalCheck);
  exactBundleReport(original,devee,{id:pin.originalCheck,submittedAt:pin.originalSubmittedAt},pin.testPlan,pin.components);
  const own = async () => {
    await verifyNomBProductionFilingOff(receivableLiveApp);
    return assertOwner();
  };
  const base={runId,controller:controllerSha,requestHash:scope.manifestHash,archive:pin.archive,ownedAfter:mirror.afterHash,originalCheck:pin.originalCheck};
  await save(journal,'release.prepared',{...base,ownerDigest:await own()},null);
  const stage=createStage({provider,journal,scope,owner:own});
  const appliedDevee=await stage(devee,()=>assertSharedMirrorHead(headFor(mirror.parent)));
  const published=await publishSalesforceMetadataMirror({ journal,fingerprint:scope.manifestHash,locator,
    changedPaths:mirror.changedPaths,metadataRoot:source.metadataRoot,baselineMetadataRoot:source.baselineMetadataRoot,
    proofResolver:mirrorProof(mirror.afterHash,appliedDevee.deploymentJob),baselineProofResolver:mirrorProof(mirror.beforeHash,null),
    assertOwner:own,assertPublicationCurrent:()=>{
      source.assertUnchanged();
      source.readDraft();
      check(provider.readInventory(devee)===pin.after,'BUYER_RECEIVABLE_NATIVE_POSTIMAGE_CHANGED');
    },transport:{readTarget:source.readDraft}});
  prepareMirrorSuccessor(published.commit,source,appliedDevee.deploymentJob);
  const appliedQat=await stage(qat,()=>assertSharedMirrorHead(headFor(published.commit)));
  checkMirror(source,published.commit,appliedDevee.deploymentJob);
  const chain=await journal.read();
  check(!pendingOperations(chain).length,'BUYER_RECEIVABLE_ORIGINAL_OPERATION_REQUIRES_READBACK');
  const result={...base,state:'buyer_receivable_awaiting_production',devee:appliedDevee,qat:appliedQat,
    mirror:{pullRequest:mirror.pullRequest,commit:published.commit},filingOff:true,bothPreviewsProtected:true};
  const stored=await save(journal,'release.waiting',result,chain.at(-1).payload.recordHash);
  return {state:result.state,receipt:stored.id};
}

async function verifyOriginalMirrorIntent(journal,github) {
  const chain=await journal.read();
  const pending=pendingOperations(chain);
  check(isOriginalBuyerReceivableMirrorIntent(chain) && pending.length===1
    && pending[0].data.stage==='shared_mirror' && pending[0].data.operation==='publication',
  'BUYER_RECEIVABLE_ORIGINAL_MIRROR_INTENT_CHANGED');
  const route=repository+'/actions/runs/'+recovery.run;
  const decision=salesforceMetadataDecision({phase:'sandbox',manifestHash:recovery.manifest,sandboxReceiptId:null});
  const run=await github.read(route);
  check(run.id===recovery.run && run.run_attempt===1 && run.status==='completed' && run.conclusion==='failure'
    && run.repository?.id===1278654816 && run.actor?.id===265701760 && run.triggering_actor?.id===265701760
    && run.head_sha===recovery.dispatcher && run.head_branch==='main' && run.event==='workflow_dispatch'
    && nativeWorkflowPath(run)===salesforceMetadataWorkflow && run.display_title===decision.title,
  'BUYER_RECEIVABLE_ORIGINAL_SANDBOX_RUN_CHANGED');
  const [jobs,reviews]=await Promise.all([github.read(route+'/attempts/1/jobs?per_page=100'),github.read(route+'/approvals')]);
  check(reviews.length===0 && jobs.jobs.some(job=>job.name==='preflight' && job.conclusion==='success')
    && jobs.jobs.some(job=>job.name==='sandbox' && job.conclusion==='failure')
    && !jobs.jobs.some(job=>job.name==='production'),'BUYER_RECEIVABLE_ORIGINAL_SANDBOX_RUN_CHANGED');
  return chain.at(-1);
}

async function resumeSandbox({scope,env,cwd,directory,archiveInput,owner,journal}) {
  const {github,assertOwner,runId,controllerSha}=owner;
  const original=await verifyOriginalMirrorIntent(journal,github);
  const source=prepareMirror({directory,env,commit:recovery.mirror,candidateRoot:archiveInput.candidateRoot});
  prepareMirrorSuccessor(recovery.mirror,source,recovery.deployment);
  const auth=authenticateHostedSalesforce({directory,cwd,env:{...env,HOME:directory},sandboxOnly:true});
  const devee=fcosSalesforceEnvironment('devee'), qat=fcosSalesforceEnvironment('qat');
  const deveeRead=createPrivateReceivableNative({directory,cwd,auth,stages:['devee']});
  const qatApply=createPrivateReceivableNative({directory,cwd,auth,archive:archiveInput.archive,stages:['qat']});
  const checkpoints=await journal.readSalesforceCheckpoints(scope.journalHash);
  const appliedDevee=verifyNativeJobs(deveeRead,devee,checkpoints);
  qatApply.verifyIdentity(qat);
  qatApply.assertQuiet(qat);
  check(qatApply.readInventory(qat)===pin.before,'BUYER_RECEIVABLE_NATIVE_PREIMAGE_CHANGED');
  const own=async()=>{
    await verifyNomBProductionFilingOff(receivableLiveApp);
    return assertOwner();
  };
  const base={runId,controller:controllerSha,requestHash:scope.manifestHash,archive:pin.archive,ownedAfter:mirror.afterHash,
    originalRun:recovery.run,originalMirrorIntent:recovery.intent};
  const receipt=await save(journal,'release.prepared',{...base,ownerDigest:await own()},original.payload.recordHash);
  // Adopt the published successor using the existing mirror helper with a read-only transport.
  const published=await publishSalesforceMetadataMirror({journal,fingerprint:scope.journalHash,locator,
    changedPaths:mirror.changedPaths,metadataRoot:source.metadataRoot,baselineMetadataRoot:source.baselineMetadataRoot,
    proofResolver:mirrorProof(mirror.afterHash,recovery.deployment),baselineProofResolver:mirrorProof(mirror.beforeHash,null),
    assertOwner:own,assertPublicationCurrent:()=>{
      source.assertUnchanged();
      check(source.readDraft().head===recovery.mirror,'BUYER_RECEIVABLE_MIRROR_HEAD_CHANGED');
    },transport:{readTarget:source.readDraft,execute:values=>{
      check(values.mode==='check' && values.expectedHead.commit===recovery.mirror,'BUYER_RECEIVABLE_MIRROR_REPUBLICATION_REFUSED');
      return executeSharedMirror(values);
    }}});
  check(receipt?.id && published.commit===recovery.mirror,'BUYER_RECEIVABLE_MIRROR_SUCCESSOR_CHANGED');
  const appliedQat=await createStage({provider:qatApply,journal,scope,owner:own})(qat,
    ()=>assertSharedMirrorHead(headFor(recovery.mirror)));
  checkMirror(source,recovery.mirror,recovery.deployment);
  const chain=await journal.read();
  check(!pendingOperations(chain).length,'BUYER_RECEIVABLE_ORIGINAL_OPERATION_REQUIRES_READBACK');
  const result={...base,state:'buyer_receivable_awaiting_production',devee:appliedDevee,qat:appliedQat,
    mirror:{pullRequest:mirror.pullRequest,commit:recovery.mirror},filingOff:true,bothPreviewsProtected:true};
  const stored=await save(journal,'release.waiting',result,chain.at(-1).payload.recordHash);
  return {state:result.state,receipt:stored.id};
}

function prepareMirrorSuccessor(commit,source,job) {
  const published=readSharedMirrorSuccessor({pullRequest:mirror.pullRequest,parent:mirror.parent,files:mirror.changedPaths});
  check(published?.commit===commit,'BUYER_RECEIVABLE_MIRROR_SUCCESSOR_CHANGED');
  checkMirror(source,commit,job);
}

async function productionEvidence({scope,env,cwd,directory}) {
  const ownership=await readSalesforceMetadataEvidenceOwner({env,cwd,...scope});
  const {github}=ownership;
  const journal=journalFor(github,scope);
  const receipt=await readSandboxReceipt(journal,scope,github);
  const data=receipt.payload.data;
  const source=prepareMirror({directory,env,commit:data.mirror.commit});
  checkMirror(source,data.mirror.commit,data.devee.deploymentJob);
  const auth=authenticateHostedSalesforce({directory,cwd,env:{...env,HOME:directory},sandboxOnly:true});
  const provider=createPrivateReceivableNative({directory,cwd,auth,stages:['devee','qat']});
  const checkpoints=await journal.readSalesforceCheckpoints(scope.journalHash);
  for (const key of ['devee','qat']) verifyNativeJobs(provider,fcosSalesforceEnvironment(key),checkpoints,data[key]);
  await verifyNomBProductionFilingOff(receivableLiveApp);
  return {state:'buyer_receivable_sandbox_evidence_verified',proof:evidenceProof(scope,receipt,ownership)};
}

async function productionApply({scope,env,cwd,directory,archiveInput,owner}) {
  const {github,runId,assertOwner}=owner;
  const journal=journalFor(github,scope);
  await journal.assertNoUnresolvedOtherRelease();
  const receipt=await readSandboxReceipt(journal,scope,github);
  const data=receipt.payload.data;
  check(env.FCOS_METADATA_SANDBOX_EVIDENCE===evidenceProof(scope,receipt,owner),
    'BUYER_RECEIVABLE_SANDBOX_EVIDENCE_CHANGED');
  const source=prepareMirror({directory,env,commit:data.mirror.commit,candidateRoot:archiveInput.candidateRoot});
  checkMirror(source,data.mirror.commit,data.devee.deploymentJob);
  const auth=authenticateHostedSalesforce({directory,cwd,env:{...env,HOME:directory},productionMetadataOnly:true});
  const provider=createPrivateReceivableNative({directory,cwd,auth,archive:archiveInput.archive,stages:['production']});
  const org=fcosSalesforceEnvironment('production');
  provider.verifyIdentity(org);
  provider.assertQuiet(org);
  check(provider.readInventory(org)===pin.before,'BUYER_RECEIVABLE_NATIVE_PREIMAGE_CHANGED');
  const own=async()=>{
    await verifyNomBProductionFilingOff(receivableLiveApp);
    return assertOwner();
  };
  await save(journal,'release.prepared',{runId,sandboxReceiptId:receipt.id,archive:pin.archive,
    ownerDigest:await own()},receipt.payload.recordHash);
  const installed=await createStage({provider,journal,scope,owner:own})(org,()=>assertSharedMirrorHead(headFor(data.mirror.commit)));
  checkMirror(source,data.mirror.commit,data.devee.deploymentJob);
  await own();
  const chain=await journal.read();
  check(!pendingOperations(chain).length,'BUYER_RECEIVABLE_ORIGINAL_OPERATION_REQUIRES_READBACK');
  const result={runId,sandboxReceiptId:receipt.id,state:'buyer_receivable_production_live',installed,
    filingOff:true,bothPreviewsProtected:true};
  const stored=await save(journal,'release.complete',result,chain.at(-1).payload.recordHash);
  return {...result,receipt:stored.id};
}

export async function runPrivateBuyerReceivable({args,env,cwd,encodedArchive}) {
  check(!Object.hasOwn(env,'FCOS_PRIVATE_BUYER_RECEIVABLE_ARCHIVE'),'BUYER_RECEIVABLE_ARCHIVE_ENVIRONMENT_NOT_SCRUBBED');
  const controller=git(cwd,['rev-parse','HEAD']);
  const scope=readPrivateReceivableRequest(env,controller);
  if (args.length===1 && args[0]==='--preflight') {
    const github=githubClient({token:env.GITHUB_TOKEN,candidateSha:scope.candidateSha,actions:true});
    await assertFrozenWorkflow({github,controllerSha:controller,dispatcherSha:env.GITHUB_SHA,path:salesforceMetadataWorkflow});
    const journal=journalFor(github,scope);
    if (scope.phase==='production') await readSandboxReceipt(journal,scope,github);
    else if (scope.manifest.recovery) await verifyOriginalMirrorIntent(journal,github);
    else check((await journal.read()).length===0,'BUYER_RECEIVABLE_ORIGINAL_OPERATION_REQUIRES_READBACK');
    await verifyNomBProductionFilingOff(receivableLiveApp);
    return {state:'buyer_receivable_plan_verified',manifestHash:scope.manifestHash};
  }
  const evidence=args.length===1 && args[0]==='--verify-sandbox-evidence' && scope.phase==='production';
  check(!args.length || evidence,'BUYER_RECEIVABLE_RELEASE_COMMAND_REFUSED');
  const directory=mkdtempSync(join(env.RUNNER_TEMP,'buyer-receivable-release-'));
  try {
    if (evidence) return await productionEvidence({scope,env,cwd,directory});
    return await withSalesforceMetadataReleaseOwner({env,cwd,...scope,execute:owner=>{
      const archiveInput=preparePrivateReceivableArchive(encodedArchive,directory);
      const apply=scope.phase==='sandbox'?sandboxApply:productionApply;
      return apply({scope,env,cwd,directory,archiveInput,owner});
    }});
  } finally {
    rmSync(directory,{recursive:true,force:true});
  }
}
