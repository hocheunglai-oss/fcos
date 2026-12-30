import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { assertSharedMirrorHead, executeSharedMirror, expectedManifest, preflightSharedMirrorPublication, sourceInventory }
  from '../../sync-salesforce-shared-repository.mjs';
import { digest, requireCondition as check } from './contract.mjs';
import { applyExactReviewedMetadata, exactBundleReport } from './exact-reviewed-metadata-operations.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { createRollbackSandboxNative } from './private-nom-b-rollback-native.mjs';
import { assertRollbackArchiveMembers, readRollbackArchive, readRollbackPrerequisites, readRollbackSandboxManifest,
  rollbackIsCheck, rollbackIsRecovery, rollbackMirrorFiles, rollbackMirrorPath, rollbackRecovery,
  rollbackSandbox as pin, rollbackSandboxReleaseId, verifyRollbackQualification } from './private-nom-b-rollback-plan.mjs';
import { verifyNomBProductionFilingOff } from './outlook-nom-b-production-pilot-proof.mjs';
import { githubClient } from './providers.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { publishSalesforceMetadataMirror } from './salesforce-metadata-release-mirror.mjs';
import { withSalesforceMetadataReleaseOwner } from './salesforce-metadata-release-owner.mjs';

const testPlan = {level:'RunSpecifiedTests',tests:pin.tests,minimumTests:pin.minimumTests};
const expected = [...pin.components.map(name=>'ApexClass:'+name),'PermissionSet:'+pin.permissionSet];
const locator = {pullRequest:pin.mirrorPullRequest,branch:pin.mirrorBranch,parent:pin.mirrorParent};
const prior = {pullRequest:locator.pullRequest,commit:locator.parent};
const mirrorRepo = 'ivanyk20/fcbhk';

export function readRollbackMirrorDraft(read) {
  let pullRequest;
  try {
    pullRequest = read('repos/' + mirrorRepo + '/pulls/' + locator.pullRequest);
  } catch {
    throw new Error('PRIVATE_NOM_B_ROLLBACK_MIRROR_DRAFT_READ_FAILED');
  }
  check(pullRequest?.number === locator.pullRequest && pullRequest.base?.repo?.id === 1318388488
    && pullRequest.head?.repo?.id === 1318388488 && pullRequest.head.ref === locator.branch
    && /^[a-f0-9]{40}$/u.test(pullRequest.head.sha) && pullRequest.state === 'open' && pullRequest.draft === true,
  'PRIVATE_NOM_B_ROLLBACK_MIRROR_DRAFT_CHANGED');
  return {pullRequest:pullRequest.number,branch:pullRequest.head.ref,head:pullRequest.head.sha,state:'OPEN',isDraft:true};
}

function command(binary,args,options={}){
  return execFileSync(binary,args,{timeout:55_000,maxBuffer:16<<20,stdio:['ignore','pipe','pipe'],...options});
}

export function buildRollbackMirrorProjection({ checkout, directory, sourceFiles }) {
  const full=join(checkout,'src'), baseline=join(directory,'owned-prior'), projected=join(directory,'owned-successor');
  const fullAfter=join(directory,'full-successor');
  const manifest=JSON.parse(readFileSync(join(checkout,'.fcos-salesforce-mirror.json'),'utf8'));
  check(sourceInventory(full).sourceTreeHash===pin.mirrorFullBaseline && manifest.sourceTreeHash===pin.mirrorBaseline
    && Array.isArray(manifest.files) && manifest.files.length===1284 && new Set(manifest.files).size===1284
    && manifest.files.every(path=>typeof path==='string' && !path.startsWith('/') && path.split('/').every(part=>part && part!=='.' && part!=='..')),
  'PRIVATE_NOM_B_ROLLBACK_MIRROR_BASELINE_CHANGED');
  for(const path of manifest.files){
    const destination=join(baseline,path);
    mkdirSync(dirname(destination),{recursive:true});
    copyFileSync(join(full,path),destination);
  }
  check(digest(expectedManifest(sourceInventory(baseline)))===digest(manifest),'PRIVATE_NOM_B_ROLLBACK_MIRROR_OWNERSHIP_CHANGED');
  cpSync(full,fullAfter,{recursive:true,errorOnExist:true,force:false});
  cpSync(baseline,projected,{recursive:true,errorOnExist:true,force:false});
  for(const [name,bytes] of Object.entries(sourceFiles)){
    if(name==='package.xml') continue;
    const path=rollbackMirrorPath(name);
    check(rollbackMirrorFiles.includes(path) && !existsSync(join(full,path)),'PRIVATE_NOM_B_ROLLBACK_MIRROR_PATH_CHANGED');
    for(const root of [fullAfter,projected]){
      const dest=join(root,path);
      mkdirSync(dirname(dest),{recursive:true});
      writeFileSync(dest,bytes,{flag:'wx'});
    }
  }
  check(sourceInventory(fullAfter).sourceTreeHash===pin.mirrorFullRevised
    && sourceInventory(projected).sourceTreeHash===pin.mirrorRevised,'PRIVATE_NOM_B_ROLLBACK_MIRROR_PROJECTION_CHANGED');
  return {baseline,projected};
}

export async function readRollbackRecoveryWitness({ github, native, org, validation }) {
  const original = new DeploymentJournal({github,releaseId:rollbackSandboxReleaseId('apply'),
    manifestHash:rollbackRecovery.manifestHash,actorIds:[41898282]});
  const [run, rows] = await Promise.all([
    github.read('/repos/hocheunglai-oss/fcos/actions/runs/'+rollbackRecovery.runId), original.read(),
  ]);
  check(run?.id === rollbackRecovery.runId && run.run_attempt === 1 && run.actor?.id === 265701760
    && run.repository?.id === 1278654816 && run.status === 'completed' && run.conclusion === 'failure'
    && run.path?.split('@')[0] === '.github/workflows/fcos-salesforce-metadata-release.yml'
    && run.display_title === 'FCOS Salesforce metadata sandbox '+rollbackRecovery.manifestHash
    && digest(rows.map(row=>row.id)) === digest(rollbackRecovery.chainIds)
    && rows.at(-1)?.payload.recordHash === rollbackRecovery.tip && pendingOperations(rows).length === 0
    && rows[0]?.payload.data.runId === rollbackRecovery.runId
    && rows[0].payload.data.handoverId === rollbackRecovery.owner
    && rows[0].payload.data.controllerSha === rollbackRecovery.controller,
  'PRIVATE_NOM_B_ROLLBACK_ORIGINAL_FAILURE_CHANGED');
  const deployment = rows.at(-1).payload.data;
  check(deployment.stage === 'devee' && deployment.operation === 'deployment' && deployment.outcome === 'resolved'
    && deployment.job.id === rollbackRecovery.deployment && deployment.job.submittedAt === rollbackRecovery.submittedAt
    && deployment.job.validationId === pin.originalJob,'PRIVATE_NOM_B_ROLLBACK_ORIGINAL_DEPLOYMENT_CHANGED');
  const report = native.readReport(org,rollbackRecovery.deployment);
  const proof = exactBundleReport(report,org,{id:rollbackRecovery.deployment,submittedAt:rollbackRecovery.submittedAt},
    testPlan,expected,{id:pin.originalJob,report:validation});
  const inventoryDigest = native.readInventory(org,'after');
  check(proof.reportSha256 === rollbackRecovery.deploymentProof && inventoryDigest === native.after,
    'PRIVATE_NOM_B_ROLLBACK_ORIGINAL_POSTIMAGE_CHANGED');
  return {validationJob:pin.originalJob,deploymentJob:rollbackRecovery.deployment,inventoryDigest,
    validationReportDigest:pin.originalProof,deploymentReportDigest:proof.reportSha256,packageSha256:pin.archive};
}

export async function runPrivateNomBRollbackSandbox({env,cwd,controllerSha,preflight}) {
  const manifest=readRollbackSandboxManifest(env,controllerSha);
  const manifestHash=digest(manifest);
  if(preflight){
    const github=githubClient({token:env.GITHUB_TOKEN,candidateSha:pin.application,actions:true});
    const handoverId=Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
    await readRollbackPrerequisites(github,handoverId,controllerSha,manifest.mode);
    await verifyRollbackQualification(github,manifest,handoverId);
    await verifyNomBProductionFilingOff(pin.live);
    return {state:'private_nom_b_rollback_plan_verified',mode:manifest.mode,manifestHash};
  }
  return withSalesforceMetadataReleaseOwner({env,cwd,phase:'sandbox',manifestHash,candidateSha:pin.application,
    sandboxReceiptId:null,execute:ownership=>execute({env,cwd,manifest,manifestHash,...ownership})});
}

async function execute({env,cwd,manifest,manifestHash,github,assertOwner,runId,handoverId,controllerSha}) {
  const recovery = rollbackIsRecovery(manifest.mode);
  await readRollbackPrerequisites(github,handoverId,controllerSha,manifest.mode);
  await verifyRollbackQualification(github,manifest,handoverId);
  const directory=mkdtempSync(join(env.RUNNER_TEMP,'fcos-private-nom-b-rollback-'));
  try{
    const bytes=readRollbackArchive(env.FCOS_PRIVATE_NOM_B_ARCHIVE);
    delete env.FCOS_PRIVATE_NOM_B_ARCHIVE;
    const archive=join(directory,'reviewed.zip');
    writeFileSync(archive,bytes,{flag:'wx',mode:0o600});
    bytes.fill(0);
    const members=command('unzip',['-Z1',archive],{encoding:'utf8'}).trim().split('\n');
    const get=path=>command('unzip',['-p',archive,path]);
    assertRollbackArchiveMembers(members,get);
    const sourceFiles=Object.fromEntries(members.map(name=>[name,get(name)]));
    const mirrorEnv={PATH:env.PATH,HOME:directory,GH_HOST:'github.com',GH_TOKEN:env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN,
      GH_PROMPT_DISABLED:'1',GIT_TERMINAL_PROMPT:'0'};
    const readDraft = () => readRollbackMirrorDraft(path =>
      JSON.parse(command('gh',['api',path],{env:mirrorEnv,encoding:'utf8'})));
    check(readDraft().head === locator.parent, 'PRIVATE_NOM_B_ROLLBACK_MIRROR_HEAD_CHANGED');
    const checkout=join(directory,'mirror');
    command('git',['-c','credential.helper=','-c','credential.helper=!gh auth git-credential','clone','--no-tags','--single-branch',
      '--branch',locator.branch,'https://github.com/'+mirrorRepo+'.git',checkout],{env:mirrorEnv});
    check(command('git',['rev-parse','HEAD'],{cwd:checkout,encoding:'utf8'}).trim()===locator.parent,'PRIVATE_NOM_B_ROLLBACK_MIRROR_HEAD_CHANGED');
    const {baseline,projected}=buildRollbackMirrorProjection({checkout,directory,sourceFiles});
    const auth=authenticateHostedSalesforce({directory,cwd,env:{...env,HOME:directory},sandboxOnly:true});
    const native=createRollbackSandboxNative({cwd,auth,archive,directory,sourceFiles});
    const devee=fcosSalesforceEnvironment('devee'), qat=fcosSalesforceEnvironment('qat');
    const journal=new DeploymentJournal({github,releaseId:rollbackSandboxReleaseId(manifest.mode),manifestHash,actorIds:[41898282],otherReleaseActorIds:[265701760,41898282]});
    await journal.assertNoUnresolvedOtherRelease();
    check((await journal.read()).length===0,'PRIVATE_NOM_B_ROLLBACK_ORIGINAL_REQUIRES_READBACK');
    const own=async org=>{
      const ownerDigest=await assertOwner();
      await verifyNomBProductionFilingOff(pin.live);
      if(org){native.verifyIdentity(org);native.assertQuiet(org);}
      return ownerDigest;
    };
    const priorProof=current=>{
      check(current.sourceTreeHash===pin.mirrorBaseline,'PRIVATE_NOM_B_ROLLBACK_MIRROR_BASELINE_CHANGED');
      return {releaseMode:'reviewed-prior-inventory-readback',sourceTreeHash:pin.mirrorBaseline,deploymentJobId:null};
    };
    preflightSharedMirrorPublication(prior);
    executeSharedMirror({mode:'check',metadataRoot:baseline,proofResolver:priorProof,expectedHead:prior});
    for(const org of [devee,qat]){
      await own(org);
      native.assertTestProfile(org);
      if (!recovery || org.key==='qat') {
        check(native.readInventory(org,'before')===native.before,'PRIVATE_NOM_B_ROLLBACK_PREIMAGE_CHANGED');
      }
    }
    const report=native.readReport(devee,pin.originalJob);
    const nativeProof=exactBundleReport(report,devee,{id:pin.originalJob,submittedAt:pin.originalCreatedAt},testPlan,expected);
    check(digest(report)===pin.originalReport && nativeProof.reportSha256===pin.originalProof && report.numberTestsCompleted===5,
      'PRIVATE_NOM_B_ROLLBACK_ORIGINAL_REPORT_CHANGED');
    const recovered = recovery ? await readRollbackRecoveryWitness({github,native,org:devee,validation:report}) : null;
    const base={runId,handoverId,controllerSha,archiveSha256:pin.archive,validation:pin.originalJob,nativeReport:pin.originalReport,
      productionFilingOff:true,bothPreviewsProtected:true,
      ...(recovered && {reusedDeveeDeployment:recovered.deploymentJob,originalJournalTip:rollbackRecovery.tip})};
    if(rollbackIsCheck(manifest.mode)){
      await own();
      const data={...base,state:'private_nom_b_rollback_sandbox_preflight_verified',providerWrites:0};
      const receipt=await journal.append('release.complete',data,{expectedPreviousHash:null});
      return {...data,qualificationReceipt:receipt.id};
    }
    await journal.append('release.prepared',{...base,ownerDigest:await own()},{expectedPreviousHash:null});
    const stage=(org,options)=>applyExactReviewedMetadata({provider:native,environment:org,plan:{binding:{testPlan}},
      fingerprint:manifestHash,packageSha256:pin.archive,expected,now:()=>new Date(),beforeDigest:native.before,afterDigest:native.after,
      journal:{checkpoint:values=>journal.checkpoint(values),
        readSalesforceCheckpoints:async hash=>(await journal.readSalesforceCheckpoints(hash)).filter(row=>row.stage===org.key)},
      readInventory:phase=>native.readInventory(org,phase),assertOwner:()=>own(org),reportTerminalValidation:true,...options});
    const deveeResult=recovered ?? await stage(devee,{
      adoptValidation:()=>({id:pin.originalJob,submittedAt:pin.originalCreatedAt,originalArchiveSha256:pin.archive,
        packageSha256:pin.archive,nativeReportDigest:pin.originalProof}),
      beforeQuickDeploy:()=>assertSharedMirrorHead(prior),
    });
    const finalProof=current=>{
      check(current.sourceTreeHash===pin.mirrorRevised,'PRIVATE_NOM_B_ROLLBACK_MIRROR_SOURCE_CHANGED');
      return {releaseMode:'reviewed-manifest-incremental-v1',sourceTreeHash:pin.mirrorRevised,deploymentJobId:deveeResult.deploymentJob};
    };
    const mirror=await publishSalesforceMetadataMirror({journal,fingerprint:manifestHash,locator,
      changedPaths:['.fcos-salesforce-mirror.json',...rollbackMirrorFiles.map(path=>'src/'+path)],
      metadataRoot:projected,baselineMetadataRoot:baseline,proofResolver:finalProof,baselineProofResolver:priorProof,
      assertOwner:()=>own(),assertPublicationCurrent:()=>{
        check(sourceInventory(projected).sourceTreeHash===pin.mirrorRevised
          && native.readInventory(devee,'after')===native.after,'PRIVATE_NOM_B_ROLLBACK_DEVEE_INVENTORY_CHANGED');
      },transport:{readTarget:readDraft},
    });
    const liveMirror={pullRequest:locator.pullRequest,commit:mirror.commit};
    const qatResult=await stage(qat,{beforeQuickDeploy:()=>assertSharedMirrorHead(liveMirror)});
    executeSharedMirror({mode:'check',metadataRoot:projected,proofResolver:finalProof,expectedHead:liveMirror});
    await own();
    const chain=await journal.read();
    check(!pendingOperations(chain).length,'PRIVATE_NOM_B_ROLLBACK_SANDBOX_OPERATIONS_OPEN');
    const result={...base,state:'private_nom_b_rollback_sandbox_verified',devee:deveeResult,qat:qatResult,mirror};
    await journal.append('release.complete',result,{expectedPreviousHash:chain.at(-1)?.payload.recordHash});
    return result;
  }finally{rmSync(directory,{recursive:true,force:true});}
}
