import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FCOS_CONNECTION_POLICY, fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { executeSharedMirror, sourceInventory } from './sync-salesforce-shared-repository.mjs';
import { assertReviewedJobReport } from './lib/salesforce-reviewed-release.mjs';
import { canonical, digest, isDigest, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { applyExactReviewedMetadata, sameReviewedComponents } from './lib/rapid-release/exact-reviewed-metadata-operations.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { verifyProformaDateDeveeGithub, withProtectedProformaProductionOwner, withProtectedProformaSandboxOwner } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { liveSha } from './lib/rapid-release/proforma-date-devee-source.mjs';
import { assertQuietLifecycleOrg, lifecycleCommand } from './lib/rapid-release/proforma-lifecycle-native.mjs';
import { readLifecycleQatFailure } from './lib/rapid-release/proforma-lifecycle-qat-failure-proof.mjs';
import { createRecoveryReview, readPriorRecoveryRun, readRecoveryQatProof, recoveryDecision, recoveryReleaseId } from './lib/rapid-release/proforma-lifecycle-recovery-gates.mjs';
import { readRecoveryInventory } from './lib/rapid-release/proforma-lifecycle-recovery-inventory.mjs';
import { correctionMirrorAfter, correctionMirrorBefore, correctionPackageSha256, correctionValidationJob,
  prepareProformaLifecycleRecoverySource } from './lib/rapid-release/proforma-lifecycle-recovery-source.mjs';
import { fetchReviewedMirrorCommit, reviewedMirrorEnvironment } from './lib/rapid-release/proforma-pdf-mirror-source.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { publishSalesforceMetadataMirror } from './lib/rapid-release/salesforce-metadata-release-mirror.mjs';

const { publication }=FCOS_CONNECTION_POLICY.providers.find(provider=>provider.id==='salesforce');
const mirrorRepositoryId=1318388488;
const qualifiedDate='2026-12-11T04:28:00.000Z';
const qualifiedCompletion='2026-12-11T04:28:56.000Z';
const qualifiedUser='005HF000005Z2yY';
const validId=value=>/^[1-9]\d*$/u.test(value||'')&&Number.isSafeInteger(Number(value));
const released=(github,phase,fingerprint)=>new DeploymentJournal({github,releaseId:recoveryReleaseId(phase),
  manifestHash:fingerprint,actorIds:[41898282],otherReleaseActorIds:[265701760,41898282]});

async function assertLiveApplication() {
  const response=await fetch(targets().origin+'/app-version.json',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
  check(response.ok&&(await response.json()).commit===liveSha,'PROFORMA_RECOVERY_APPLICATION_CHANGED');
}

function mirrorTarget(cwd, env, pullRequest) {
  const gh=path=>lifecycleCommand('gh',['api',path],cwd,env);
  const actor=gh('/user');
  const repo=gh('/repos/'+publication.repository);
  check(actor.id===publication.requiredAccountId&&actor.login===publication.requiredAccount&&repo.id===mirrorRepositoryId
    &&repo.full_name===publication.repository&&repo.permissions?.push===true,'PROFORMA_RECOVERY_MIRROR_IDENTITY_CHANGED');
  return ()=>{
    const draft=gh('/repos/'+publication.repository+'/pulls/'+pullRequest);
    check(draft.number===pullRequest&&draft.base.repo.id===mirrorRepositoryId&&draft.head.repo.id===mirrorRepositoryId,
      'PROFORMA_RECOVERY_MIRROR_IDENTITY_CHANGED');
    return {pullRequest,branch:draft.head.ref,head:draft.head.sha,state:draft.state.toUpperCase(),isDraft:draft.draft};
  };
}

async function readJournal(journal, phase, fingerprint) {
  const chain=await journal.read();
  const stages=phase==='qat'?['devee','qat']:['production'];
  check(chain.every(({payload:{event,data}},index)=>index===0?event==='release.prepared'
    :event==='salesforce.checkpoint'&&data.fingerprint===fingerprint
    &&(stages.includes(data.stage)&&['validation','deployment'].includes(data.operation)
      ||phase==='qat'&&data.stage==='shared_mirror'&&data.operation==='publication')),
  'PROFORMA_RECOVERY_JOURNAL_SCOPE_CHANGED');
  check(pendingOperations(chain).every(({data})=>data.stage==='shared_mirror'?data.mirrorIntent:data.job?.id),
    'PROFORMA_RECOVERY_ORIGINAL_OPERATION_REQUIRED');
  await journal.assertNoUnresolvedOtherRelease();
  return chain;
}

async function reuseDeveeValidation({ journal, fingerprint, provider, environment, plan, assertOwner }) {
  const saved=(await journal.readSalesforceCheckpoints(fingerprint)).find(row=>row.stage==='devee'&&row.operation==='validation');
  const report=await provider.report(environment,correctionValidationJob);
  const proof=assertReviewedJobReport(report,{environment,jobId:correctionValidationJob,validation:true,
    testPlan:plan.binding.testPlan,expectedComponents:plan.manifest});
  const successes=report.details.componentSuccesses.filter(entry=>entry.fullName!=='package.xml');
  check(report.createdBy===qualifiedUser&&new Date(report.createdDate).toISOString()===qualifiedDate
    &&new Date(report.completedDate).toISOString()===qualifiedCompletion&&Number(report.numberTestsTotal)===60
    &&Number(report.numberComponentsTotal)===plan.manifest.length
    &&successes.every(entry=>entry.success===true&&entry.deleted===false)
    &&sameReviewedComponents(successes.map(entry=>entry.componentType+':'+entry.fullName),plan.manifest),
  'PROFORMA_RECOVERY_QUALIFIED_DEVEE_JOB_CHANGED');
  const ready=await provider.prepareValidation(environment,plan);
  try{
    check(ready.packageSha256===correctionPackageSha256,'PROFORMA_RECOVERY_QUALIFIED_PACKAGE_CHANGED');
  }finally{await ready.cleanup();}
  const record={status:'Succeeded',jobId:correctionValidationJob,validationJobId:null,submittedAt:qualifiedDate,
    packageSha256:correctionPackageSha256,reportDigest:proof.reportSha256};
  if(saved) check(saved.outcome==='resolved'&&saved.job?.id===correctionValidationJob&&saved.evidenceDigest===digest(record),
    'PROFORMA_RECOVERY_ADOPTED_DEVEE_JOB_CHANGED');
  else{
    await assertOwner();
    await journal.checkpoint({fingerprint,stage:'devee',operation:'validation',record});
  }
}

async function execute({ owner, env, cwd, phase, review, fingerprint }) {
  const { github,runId,handoverId,ownerDigest,assertOwner }=owner;
  const journal=released(github,phase,fingerprint);
  const chain=await readJournal(journal,phase,fingerprint);
  const bound={review,fingerprint,runId,handoverId,ownerDigest};
  if(chain.length){
    const prepared=chain[0].payload.data;
    check(prepared.fingerprint===fingerprint&&canonical(prepared.review)===canonical(review)&&prepared.handoverId===handoverId
      &&isDigest(prepared.ownerDigest)&&Number.isSafeInteger(prepared.runId)
      &&prepared.runId>0&&prepared.runId<=runId,'PROFORMA_RECOVERY_ORIGINAL_SCOPE_CHANGED');
    if(prepared.runId===runId){
      check(prepared.ownerDigest===ownerDigest,'PROFORMA_RECOVERY_ORIGINAL_OWNER_CHANGED');
    }else{
      await readPriorRecoveryRun(github,{phase,runId:prepared.runId,revision:review.revision,fingerprint});
    }
  }
  const directory=mkdtempSync(join(env.RUNNER_TEMP,'fcos-proforma-lifecycle-recovery-'));
  try{
    const mirrorEnv=reviewedMirrorEnvironment(env);
    const readTarget=mirrorTarget(cwd,mirrorEnv,review.original.mirror.pullRequest);
    const mirrorBase=fetchReviewedMirrorCommit(directory,review.original.mirror.commit,mirrorEnv);
    const prepared=prepareProformaLifecycleRecoverySource({cwd,mirrorCheckout:mirrorBase,directory:join(directory,'prepared')});
    const {source}=prepared;
    const auth=authenticateHostedSalesforce({cwd:source.cwd,directory,env:{...env,HOME:directory},
      ...(phase==='qat'?{sandboxOnly:true}:{onlyProductionForSigningRead:true,requireMirrorCredential:false})});
    const provider=cliSalesforceProvider({cwd:source.cwd,commandEnvironment:auth});
    const environments=Object.fromEntries((phase==='qat'?['devee','qat']:['production']).map(key=>[key,fcosSalesforceEnvironment(key)]));
    for(const environment of Object.values(environments)) provider.verifyIdentity(environment);
    const inventory=(environment,checkpoint)=>readRecoveryInventory({directory,source,environment,auth,phase:checkpoint});
    const own=async()=>{
      const current=await assertOwner();
      check(current===ownerDigest,'PROFORMA_RECOVERY_OWNER_CHANGED');
      return current;
    };
    const target=expected=>{
      const current=readTarget();
      check(current.pullRequest===expected.pullRequest&&current.branch===expected.branch&&current.head===expected.commit
        &&current.state==='OPEN'&&current.isDraft,'PROFORMA_RECOVERY_MIRROR_HEAD_CHANGED');
    };
    const assertSource=()=>check(sourceInventory(prepared.metadataRoot).sourceTreeHash===correctionMirrorAfter,
      'PROFORMA_RECOVERY_MIRROR_SOURCE_CHANGED');
    const mirrorProof=(sourceTreeHash,deploymentJobId)=>actual=>{
      check(actual.sourceTreeHash===sourceTreeHash,'PROFORMA_RECOVERY_MIRROR_INVENTORY_CHANGED');
      return { sourceTreeHash,deploymentJobId,releaseMode:'reviewed-composite-devee-inventory-v1' };
    };
    const checkMirror=(mirror,job)=>executeSharedMirror({mode:'check',metadataRoot:prepared.metadataRoot,
      expectedHead:{pullRequest:mirror.pullRequest,commit:mirror.commit},assertPublicationCurrent:assertSource,
      proofResolver:mirrorProof(correctionMirrorAfter,job)});
    const apply=(environment,pinnedMirror)=>applyExactReviewedMetadata({
      journal:{checkpoint:entry=>journal.checkpoint(entry),
        readSalesforceCheckpoints:async hash=>(await journal.readSalesforceCheckpoints(hash)).filter(row=>row.stage===environment.key)},
      provider,environment,plan:source.plan,fingerprint,expected:source.plan.manifest,
      packageSha256:correctionPackageSha256,now:()=>new Date(),reportTerminalValidation:true,
      readInventory:phase=>inventory(environment,phase),
      beforeDigest:review.inventory[environment.key].before,afterDigest:review.inventory[environment.key].after,
      assertOwner:async()=>{
        const current=await own();
        target(pinnedMirror);
        assertQuietLifecycleOrg({environment,cwd:source.cwd,auth});
        return current;
      },
    });
    await assertLiveApplication();
    if(!chain.length){
      target(phase==='qat'?review.original.mirror:review.sandbox.mirror);
      for(const environment of Object.values(environments))check(inventory(environment,'before')===review.inventory[environment.key].before,
        'PROFORMA_RECOVERY_NATIVE_PREIMAGE_CHANGED');
      await own();
      await journal.append('release.prepared',bound,{expectedPreviousHash:null});
    }
    if(phase==='production'){
      checkMirror(review.sandbox.mirror,review.sandbox.devee.deploymentJob);
      const production=await apply(environments.production,review.sandbox.mirror);
      checkMirror(review.sandbox.mirror,review.sandbox.devee.deploymentJob);
      await assertLiveApplication();
      await own();
      check(!pendingOperations(await readJournal(journal,phase,fingerprint)).length,'PROFORMA_RECOVERY_PENDING_OPERATION');
      const receipt=await journal.append('release.complete',{...bound,production,state:'production_metadata_verified'});
      return {receiptId:receipt.id,production};
    }
    const terminal=await provider.report(environments.qat,review.original.job.id,{allowTerminalValidation:true});
    check(terminal.id===review.original.job.id&&terminal.status==='Failed'&&terminal.done===true&&terminal.success===false
      &&terminal.checkOnly===true&&terminal.rollbackOnError===true&&Number(terminal.numberTestsTotal)===60
      &&Number(terminal.numberTestErrors)===3&&Number(terminal.numberComponentErrors)===0,
    'PROFORMA_RECOVERY_ORIGINAL_QAT_FAILURE_CHANGED');
    await reuseDeveeValidation({journal,fingerprint,provider,environment:environments.devee,plan:source.plan,assertOwner:own});
    const devee=await apply(environments.devee,review.original.mirror);
    const mirror=await publishSalesforceMetadataMirror({journal,fingerprint,metadataRoot:prepared.metadataRoot,
      baselineMetadataRoot:prepared.baselineRoot,changedPaths:prepared.changedPaths,assertOwner:own,
      assertPublicationCurrent:assertSource,locator:{pullRequest:review.original.mirror.pullRequest,
        branch:review.original.mirror.branch,parent:review.original.mirror.commit},
      proofResolver:mirrorProof(correctionMirrorAfter,devee.deploymentJob),
      baselineProofResolver:mirrorProof(correctionMirrorBefore,review.original.review.devee.quickDeploy),
      transport:{readTarget}});
    checkMirror(mirror,devee.deploymentJob);
    const qat=await apply(environments.qat,mirror);
    checkMirror(mirror,devee.deploymentJob);
    await assertLiveApplication();
    await own();
    check(!pendingOperations(await readJournal(journal,phase,fingerprint)).length,'PROFORMA_RECOVERY_PENDING_OPERATION');
    const receipt=await journal.append('release.waiting',{...bound,devee,mirror,qat,state:'awaiting_exact_production_approval'});
    return {receiptId:receipt.id,devee,mirror,qat};
  }finally{rmSync(directory,{recursive:true,force:true});}
}

async function main([phase, ...args], env, cwd) {
  check(['qat','production'].includes(phase)&&(args.length===0||args.length===1&&args[0]==='--preflight'),
    'PROFORMA_RECOVERY_COMMAND_REFUSED');
  if(args.length)check(!Object.keys(env).some(key=>/^FCOS_RAPID_(?:SALESFORCE_|DATABASE_|SUPABASE_ACCESS_TOKEN)/u.test(key)),
    'PROFORMA_RECOVERY_PREFLIGHT_CREDENTIAL_SCOPE');
  check(validId(env.FCOS_PROFORMA_LIFECYCLE_DESKTOP_RECEIPT)&&isDigest(env.FCOS_PROFORMA_LIFECYCLE_RECOVERY_SCOPE),
    'PROFORMA_RECOVERY_INPUT_REQUIRED');
  const github=githubClient({token:env.GITHUB_TOKEN,actions:true,candidateSha:liveSha});
  await verifyProformaDateDeveeGithub(github,{actions:true});
  const original=await readLifecycleQatFailure(github);
  check(Number(env.FCOS_PROFORMA_LIFECYCLE_DESKTOP_RECEIPT)===original.review.desktop.receiptId,
    'PROFORMA_RECOVERY_DESKTOP_RECEIPT_CHANGED');
  let sandbox=null;
  if(phase==='production'){
    check(validId(env.FCOS_PROFORMA_LIFECYCLE_QAT_RUN)&&validId(env.FCOS_PROFORMA_LIFECYCLE_QAT_RECEIPT),
      'PROFORMA_RECOVERY_QAT_RECEIPT_REQUIRED');
    sandbox=await readRecoveryQatProof(github,{runId:Number(env.FCOS_PROFORMA_LIFECYCLE_QAT_RUN),
      receiptId:Number(env.FCOS_PROFORMA_LIFECYCLE_QAT_RECEIPT),revision:env.GITHUB_SHA,original});
  }
  const review=createRecoveryReview(phase,env.GITHUB_SHA,original,sandbox);
  const fingerprint=digest(review);
  check(fingerprint===env.FCOS_PROFORMA_LIFECYCLE_RECOVERY_SCOPE,'PROFORMA_RECOVERY_REVIEW_CHANGED');
  const journal=released(github,phase,fingerprint);
  await readJournal(journal,phase,fingerprint);
  if(args.length)return {fingerprint,phase,preflight:true};
  const enter=phase==='qat'?withProtectedProformaSandboxOwner:withProtectedProformaProductionOwner;
  return enter({env,cwd,scope:recoveryDecision(phase,fingerprint),execute:owner=>execute({owner,env,cwd,phase,review,fingerprint})});
}

try{console.log(JSON.stringify(await main(process.argv.slice(2),process.env,process.cwd())));}
catch(error){console.error(error.code||error.message);process.exitCode=1;}
