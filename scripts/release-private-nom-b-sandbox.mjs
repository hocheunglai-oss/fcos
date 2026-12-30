import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { assertSharedMirrorHead, executeSharedMirror, preflightSharedMirrorPublication,
  expectedManifest, sourceInventory } from './sync-salesforce-shared-repository.mjs';
import { digest, git, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { applyExactReviewedMetadata, exactBundleReport } from './lib/rapid-release/exact-reviewed-metadata-operations.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { nomBRevisionDeveeAdmission as revision } from './lib/rapid-release/outlook-nom-b-revision-devee-admission.mjs';
import { verifyNomBProductionFilingOff } from './lib/rapid-release/outlook-nom-b-production-pilot-proof.mjs';
import { privateNomBSandbox as pin, privateNomBArchiveFiles, privateNomBMirrorOwnership, readPrivateNomBArchive, readPrivateNomBManifest,
  assertPrivateNomBFreshValidation, readPrivateNomBPrerequisites, verifyPrivateNomBQualification } from './lib/rapid-release/private-nom-b-sandbox-plan.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { publishSalesforceMetadataMirror } from './lib/rapid-release/salesforce-metadata-release-mirror.mjs';
import { withSalesforceMetadataReleaseOwner } from './lib/rapid-release/salesforce-metadata-release-owner.mjs';
import { normalizeRoutineSalesforceReport } from './lib/rapid-release/salesforce-native-report-proof.mjs';

const cwd = process.cwd();
const env = process.env;
const bot = 41898282;
const repo = '/repos/' + targets().repository;
const mirrorRepo = '/repos/ivanyk20/fcbhk';
const expected = pin.components.map(name => 'ApexClass:' + name);
const plan = { binding: { testPlan: { level:'RunSpecifiedTests', tests:pin.tests, minimumTests:31 } } };
const sourceImages = images => Object.fromEntries(pin.components.map(name => [name,images[name]]));
const preimages = sourceImages(revision.preimages);
const postimages = sourceImages(revision.postimages);
const inventoryHash = images => digest(images);
const mirrorBaseline = { pullRequest:pin.mirrorPullRequest, commit:pin.mirrorParent };
const changedPaths = [
  '.fcos-salesforce-mirror.json', 'src/classes/FCOSNomBFileVersion.cls',
  'src/classes/FCOSNomBFileVersion.cls-meta.xml', 'src/classes/FCOSNominationFilingRest.cls',
  'src/classes/FCOSNominationFilingRestTest.cls', 'src/classes/FileUploadBinderController.cls',
];

function command(binary, args, options = {}) {
  return execFileSync(binary, args, { cwd, timeout:55_000, maxBuffer:16 << 20,
    stdio:['ignore','pipe','pipe'], ...options });
}

function preparePrivateInputs({ directory, body, mirrorEnv }) {
  const archive = join(directory, 'reviewed.zip');
  writeFileSync(archive, body, { flag:'wx', mode:0o600 });
  body.fill(0);
  const members = command('unzip',['-Z1',archive],{encoding:'utf8'}).trim().split('\n');
  check(members.length === privateNomBArchiveFiles.length
    && new Set(members).size === members.length
    && privateNomBArchiveFiles.every(name => members.includes(name)), 'PRIVATE_NOM_B_ARCHIVE_MEMBERS_CHANGED');
  const clone = join(directory,'mirror');
  command('git',['-c','credential.helper=','-c','credential.helper=!gh auth git-credential','clone','--no-tags',
    '--single-branch','--branch',pin.mirrorBranch,'https://github.com/ivanyk20/fcbhk.git',clone],{env:mirrorEnv});
  // Bind the full previously verified mirror tree, including unchanged metadata.
  command('git',['checkout','--detach',pin.mirrorParent],{cwd:clone,env:mirrorEnv});
  const fullBaseline = join(clone, 'src');
  const fullProjection = join(directory, 'complete-mirror-projection');
  const baseline = join(directory, 'owned-mirror-baseline');
  const projected = join(directory, 'owned-mirror-projection');
  const fullInventory = sourceInventory(fullBaseline);
  check(fullInventory.sourceTreeHash === pin.mirrorFullBaseline, 'PRIVATE_NOM_B_MIRROR_FULL_BASELINE_CHANGED');
  const manifest = JSON.parse(readFileSync(join(clone, '.fcos-salesforce-mirror.json'), 'utf8'));
  const files = privateNomBMirrorOwnership(manifest, fullInventory.files);
  const materialize = (source, target, paths) => {
    for (const path of paths) {
      const destination = join(target, path);
      mkdirSync(dirname(destination), { recursive:true });
      copyFileSync(join(source,path), destination);
    }
  };
  materialize(fullBaseline, baseline, files.baseline);
  check(JSON.stringify(expectedManifest(sourceInventory(baseline))) === JSON.stringify(manifest),
    'PRIVATE_NOM_B_MIRROR_BASELINE_CHANGED');
  cpSync(fullBaseline,fullProjection,{recursive:true,errorOnExist:true,force:false});
  const descriptors = {};
  for (const path of members) {
    if (path === 'package.xml') continue;
    const bytes = command('unzip',['-p',archive,path]);
    writeFileSync(join(fullProjection,path),bytes);
    if (!path.endsWith('.cls-meta.xml')) continue;
    const xml = bytes.toString('utf8');
    const apiVersion = xml.match(/<apiVersion>(\d+\.\d+)<\/apiVersion>/u)?.[1];
    const status = xml.match(/<status>([A-Za-z]+)<\/status>/u)?.[1];
    check(apiVersion && status === 'Active', 'PRIVATE_NOM_B_CLASS_DESCRIPTOR_INVALID');
    descriptors[path.slice('classes/'.length,-'.cls-meta.xml'.length)] = {apiVersion:Number(apiVersion),status};
  }
  check(sourceInventory(fullProjection).sourceTreeHash === pin.mirrorFullRevised, 'PRIVATE_NOM_B_MIRROR_FULL_PROJECTION_CHANGED');
  materialize(fullProjection, projected, files.revised);
  check(sourceInventory(projected).sourceTreeHash === pin.mirrorRevised, 'PRIVATE_NOM_B_MIRROR_PROJECTION_CHANGED');
  return { archive, baseline, projected, descriptors };
}

function nativeAdapter(auth, archive, descriptors) {
  const call = (org,args) => {
    const full = [...args,'--target-org',org.alias,'--json'];
    let text;
    try { text = command('sf',full,{ env:auth,encoding:'utf8' }); }
    catch (error) {
      if (args[2] !== 'report' || typeof error.stdout !== 'string') throw error;
      text = error.stdout;
    }
    const result = JSON.parse(text);
    check(result.result && (result.status === 0 || args[2] === 'report'), 'PRIVATE_NOM_B_SF_RESULT_INVALID');
    return result.result;
  };
  const query = (org, soql, tooling = false) => {
    const result = call(org,['data','query',...(tooling ? ['--use-tooling-api'] : []),'--query',soql]);
    check(result.done === true && result.records.length === result.totalSize,'PRIVATE_NOM_B_SF_INCOMPLETE');
    return result.records;
  };
  function verifyIdentity(org) {
    check(org.isSandbox === true && ['devee','qat'].includes(org.key), 'PRIVATE_NOM_B_SANDBOX_ONLY');
    const info = call(org,['org','display']);
    check(info.id === org.orgId && info.username === org.username && info.instanceUrl === org.instanceUrl,
      'PRIVATE_NOM_B_SF_IDENTITY_CHANGED');
    const rows = query(org,'SELECT Id,IsSandbox FROM Organization');
    check(rows.length === 1 && rows[0].Id === org.orgId && rows[0].IsSandbox === true,'PRIVATE_NOM_B_SF_ORG_CHANGED');
  }
  function readInventory(org, phase) {
    const names = pin.components.map(name => "'" + name + "'").join(',');
    const rows = query(org,'SELECT Name, Body, ApiVersion, Status FROM ApexClass WHERE NamespacePrefix = null AND Name IN ('+names+')',true);
    const images = {};
    check(rows.every(row => pin.components.includes(row.Name)) && new Set(rows.map(row => row.Name)).size === rows.length,
      'PRIVATE_NOM_B_SF_CLASS_SCOPE_CHANGED');
    for (const name of pin.components) {
      const row = rows.find(item => item.Name === name);
      images[name] = row ? digest(row.Body.replace(/\r\n/g,'\n').replace(/\n$/,'')) : null;
      if (row && phase === 'after') {
        check(row.Status === descriptors[name].status && Number(row.ApiVersion) === descriptors[name].apiVersion,
          'PRIVATE_NOM_B_SF_CLASS_DESCRIPTOR_CHANGED');
      }
    }
    return inventoryHash(images);
  }
  function assertQuiet(org) {
    check(query(org,"SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 2",true).length===0,
      'PRIVATE_NOM_B_OTHER_SF_DEPLOYMENT_ACTIVE');
  }
  function prepareValidation(org) {
    return { packageSha256:pin.archive, submit:() => call(org,['project','deploy','start','--metadata-dir',archive,
      '--single-package','--api-version','64.0','--dry-run','--async','--test-level','RunSpecifiedTests',
      ...pin.tests.flatMap(name=>['--tests',name])]) };
  }
  const deploy = (org,id) => {
    assertPrivateNomBFreshValidation(id);
    return call(org,['project','deploy','quick','--job-id',id,'--async']);
  };
  async function report(org,id) {
    for (let attempt=0;attempt<105;attempt+=1) {
      const result = call(org,['project','deploy','report','--job-id',id]);
      check(result.id === id,'PRIVATE_NOM_B_SF_REPORT_CHANGED');
      if (result.done) return normalizeRoutineSalesforceReport(result);
      await delay(6000);
    }
    throw Error('PRIVATE_NOM_B_SF_PENDING_RECONCILE_ORIGINAL');
  }
  return { verifyIdentity, readInventory, assertQuiet, prepareValidation, deploy, report };
}

async function execute({ manifest, ownership, manifestHash }) {
  const { github, assertOwner, runId, handoverId, controllerSha } = ownership;
  await readPrivateNomBPrerequisites(github,handoverId,controllerSha);
  await verifyPrivateNomBQualification(github,manifest,handoverId);
  const directory = mkdtempSync(join(env.RUNNER_TEMP,'fcos-private-nom-b-'));
  try {
    const body = readPrivateNomBArchive(env.FCOS_PRIVATE_NOM_B_ARCHIVE);
    delete env.FCOS_PRIVATE_NOM_B_ARCHIVE;
    const mirrorEnv = { PATH:env.PATH, HOME:directory, GH_HOST:'github.com',
      GH_TOKEN:env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN, GH_PROMPT_DISABLED:'1', GIT_TERMINAL_PROMPT:'0' };
    const {archive,baseline,projected,descriptors} = preparePrivateInputs({directory,body,mirrorEnv});
    const auth = authenticateHostedSalesforce({ directory,cwd,env:{...env,HOME:directory},sandboxOnly:true });
    const native = nativeAdapter(auth,archive,descriptors);
    const devee = fcosSalesforceEnvironment('devee'), qat = fcosSalesforceEnvironment('qat');
    const journal = new DeploymentJournal({ github,releaseId:'outlook-nom-b-private-sandbox' + (manifest.mode === 'check' ? '-check' : '') + '-v1',manifestHash,
      actorIds:[bot],otherReleaseActorIds:[265701760,bot] });
    const baselineDigest = inventoryHash(preimages), revisedDigest = inventoryHash(postimages);
    async function own(org) {
      await verifyNomBProductionFilingOff(pin.live);
      const receipt = await assertOwner();
      if (org) {
        native.verifyIdentity(org);
        native.assertQuiet(org);
      }
      return receipt;
    }
    await journal.assertNoUnresolvedOtherRelease();
    // No replacement dispatch may claim any partially completed operation.
    check((await journal.read()).length === 0,'PRIVATE_NOM_B_ORIGINAL_RUN_REQUIRES_READBACK');
    preflightSharedMirrorPublication(mirrorBaseline);
    const priorMirrorProof = current => {
      check(current.sourceTreeHash === pin.mirrorBaseline,'PRIVATE_NOM_B_MIRROR_BASELINE_CHANGED');
      return {releaseMode:'reviewed-prior-inventory-readback',sourceTreeHash:current.sourceTreeHash,deploymentJobId:null};
    };
    executeSharedMirror({mode:'check',metadataRoot:baseline,proofResolver:priorMirrorProof,expectedHead:mirrorBaseline});
    for(const org of [devee,qat]){
      native.verifyIdentity(org);
      check(native.readInventory(org,'before') === baselineDigest,'PRIVATE_NOM_B_SF_PREIMAGE_CHANGED');
    }
    const validation = await native.report(devee,revision.installValidation);
    exactBundleReport(validation,devee,{id:revision.installValidation,submittedAt:validation.createdDate},plan.binding.testPlan,expected);
    check(validation.checkOnly === true && validation.success === true && validation.numberTestsCompleted === 31,
      'PRIVATE_NOM_B_DEVEE_HISTORICAL_EVIDENCE_CHANGED');
    await own();
    if (manifest.mode === 'check') {
      const data = { state:'private_nom_b_sandbox_preflight_verified',runId,handoverId,controllerSha,productionFilingOff:true,
        bothPreviewsProtected:true,archiveSha256:pin.archive,validation:revision.installValidation,providerWrites:0 };
      const receipt = await journal.append('release.complete',data,{expectedPreviousHash:null});
      return {...data,qualificationReceipt:receipt.id};
    }
    const state = { runId,controllerSha,sourceSha:pin.source,archiveSha256:pin.archive,ownerDigest:await own() };
    await journal.append('release.prepared',state,{expectedPreviousHash:null});
    const stage = (org,mirror) => applyExactReviewedMetadata({
      provider:native, environment:org, plan, fingerprint:manifestHash, packageSha256:pin.archive,
      expected, now:()=>new Date(), beforeDigest:baselineDigest, afterDigest:revisedDigest,
      journal:{checkpoint: values=>journal.checkpoint(values),
        readSalesforceCheckpoints:async hash=>(await journal.readSalesforceCheckpoints(hash)).filter(row=>row.stage===org.key)},
      readInventory:phase=>native.readInventory(org,phase),
      assertOwner:()=>own(org), reportTerminalValidation:true,
      ...(org.key === 'qat' && {beforeQuickDeploy:()=>assertSharedMirrorHead({
        pullRequest:pin.mirrorPullRequest,commit:mirror.commit,
      })}),
    });
    const deveeResult = await stage(devee);
    const assertProjection = () => {
      check(sourceInventory(projected).sourceTreeHash===pin.mirrorRevised
        && native.readInventory(devee,'after')===revisedDigest,'PRIVATE_NOM_B_MIRROR_SOURCE_CHANGED');
    };
    const finalProof = current => {
      check(current.sourceTreeHash===pin.mirrorRevised,'PRIVATE_NOM_B_MIRROR_PROJECTION_CHANGED');
      return {releaseMode:'reviewed-manifest-incremental-v1',sourceTreeHash:current.sourceTreeHash,deploymentJobId:deveeResult.deploymentJob};
    };
    const mirror = await publishSalesforceMetadataMirror({
      journal,fingerprint:manifestHash,locator:{pullRequest:pin.mirrorPullRequest,branch:pin.mirrorBranch,parent:pin.mirrorParent},
      changedPaths,metadataRoot:projected,baselineMetadataRoot:baseline,
      assertOwner:()=>own(),assertPublicationCurrent:assertProjection,proofResolver:finalProof,
      baselineProofResolver:priorMirrorProof,
      transport:{readTarget:()=>{
        const json = command('gh',['api',mirrorRepo+'/pulls/9'],{env:mirrorEnv,encoding:'utf8'});
        const pr = JSON.parse(json);
        check(pr.base.repo.id===1318388488 && pr.head.repo.id===1318388488,'PRIVATE_NOM_B_WRONG_MIRROR');
        return {pullRequest:pr.number,branch:pr.head.ref,head:pr.head.sha,state:pr.state.toUpperCase(),isDraft:pr.draft};
      }},
    });
    const qatResult = await stage(qat,mirror);
    assertSharedMirrorHead({pullRequest:pin.mirrorPullRequest,commit:mirror.commit});
    executeSharedMirror({mode:'check',metadataRoot:projected,proofResolver:finalProof,
      expectedHead:{pullRequest:pin.mirrorPullRequest,commit:mirror.commit}});
    await own();
    const chain = await journal.read();
    check(!pendingOperations(chain).length,'PRIVATE_NOM_B_SANDBOX_OPERATIONS_OPEN');
    const result = { ...state,state:'private_nom_b_sandbox_verified',devee:deveeResult,qat:qatResult,mirror,
      proofAnchor:manifest.application,outlookReceipt:manifest.outlookReceipt,stagedReceipt:manifest.stageReceipt,
      productionFilingOff:true,bothPreviewsProtected:true,ownerDigest:await own() };
    await journal.append('release.complete',result,{expectedPreviousHash:chain.at(-1)?.payload.recordHash});
    return result;
  } finally {
    rmSync(directory,{recursive:true,force:true});
  }
}

async function main() {
  const controllerSha = git(cwd,['rev-parse','HEAD']);
  const manifest = readPrivateNomBManifest(env,controllerSha);
  const manifestHash = digest(manifest);
  if (process.argv[2] === '--preflight') {
    const github = githubClient({token:env.GITHUB_TOKEN,candidateSha:pin.application,actions:true});
    const handoverId = Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
    await readPrivateNomBPrerequisites(github,handoverId,controllerSha);
    await verifyPrivateNomBQualification(github,manifest,handoverId);
    await verifyNomBProductionFilingOff(pin.live);
    return {state:'private_nom_b_plan_verified',manifestHash,mode:manifest.mode};
  }
  check(!process.argv[2],'PRIVATE_NOM_B_ARGUMENT_INVALID');
  return withSalesforceMetadataReleaseOwner({env,cwd,phase:'sandbox',manifestHash,candidateSha:pin.application,
    sandboxReceiptId:null,execute:ownership=>execute({manifest,ownership,manifestHash})});
}

try { console.log(JSON.stringify(await main())); }
catch (error) {
  const name = error.code ?? error.message;
  console.error(/^[A-Z][A-Z_0-9]+$/u.test(name??'') ? name : 'PRIVATE_NOM_B_SANDBOX_REFUSED');
  process.exitCode = 1;
}
