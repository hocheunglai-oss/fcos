import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest, git, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { applyExactReviewedMetadata, exactBundleReport } from './lib/rapid-release/exact-reviewed-metadata-operations.mjs';
import { githubRequestDiagnostic } from './lib/rapid-release/github-request-diagnostic.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { nomBRevisionDeveeAdmission as revision } from './lib/rapid-release/outlook-nom-b-revision-devee-admission.mjs';
import { verifyNomBProductionFilingOff } from './lib/rapid-release/outlook-nom-b-production-pilot-proof.mjs';
import { rollbackProductionKind, runRollbackProduction } from './lib/rapid-release/private-nom-b-rollback-production.mjs';
import { privateNomBNativeAdapter } from './lib/rapid-release/private-nom-b-native.mjs';
import { privateNomBProductionMetadata as pin, readPrivateNomBProductionRelease, verifyPrivateNomBHostedJwtReceipt,
  verifyPrivateNomBProductionMembers, verifyPrivateNomBProductionSandbox } from './lib/rapid-release/private-nom-b-production-metadata.mjs';
import { privateNomBArchiveFiles, privateNomBSandbox, readPrivateNomBArchive, readPrivateNomBRevisionProofs } from
  './lib/rapid-release/private-nom-b-sandbox-plan.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { readSalesforceMetadataEvidenceOwner, salesforceMetadataWorkflow, withSalesforceMetadataReleaseOwner } from
  './lib/rapid-release/salesforce-metadata-release-owner.mjs';

const cwd = process.cwd(), env = process.env;
const repo = '/repos/' + targets().repository;
const mirrorRepo = '/repos/ivanyk20/fcbhk';
const images = values => digest(Object.fromEntries(pin.components.map(name => [name,values[name]])));
const expectedBefore = images(revision.preimages), expectedAfter = images(revision.postimages);

async function checkedFilingProof(github, manifest) {
  await readPrivateNomBRevisionProofs(github);
  const record = await github.read(repo + '/deployments/' + manifest.hostedJwtReceipt);
  const jwt = verifyPrivateNomBHostedJwtReceipt(record, manifest.hostedJwtReceipt);
  await verifyNomBProductionFilingOff(privateNomBSandbox.live);
  return jwt;
}

function mirrorReader(directory) {
  check(env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN, 'PRIVATE_NOM_B_PRODUCTION_MIRROR_TOKEN_REQUIRED');
  const get = path => JSON.parse(execFileSync('gh',['api',path],{
    cwd, encoding:'utf8', timeout:20_000, maxBuffer:4 << 20, stdio:['ignore','pipe','pipe'],
    env:{PATH:env.PATH,HOME:directory,GH_HOST:'github.com',GH_TOKEN:env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN,GH_PROMPT_DISABLED:'1'},
  }));
  const identity = get('/user'), repository = get(mirrorRepo);
  check(identity.login === targets().account && identity.id === 265701760 && repository.id === 1318388488
    && repository.private === true && repository.full_name === 'ivanyk20/fcbhk', 'PRIVATE_NOM_B_PRODUCTION_MIRROR_IDENTITY_CHANGED');
  return get;
}

async function readEvidence(github, manifest, get) {
  const [receipt, run, jwt] = await Promise.all([
    github.read(repo + '/deployments/' + pin.sandboxReceipt),
    github.read(repo + '/actions/runs/' + pin.sandboxRun),
    checkedFilingProof(github, manifest),
  ]);
  const mirrorPath = mirrorRepo + '/pulls/9';
  const sandbox = verifyPrivateNomBProductionSandbox({receipt,run,mirror:get(mirrorPath)});
  const members = privateNomBArchiveFiles.filter(name => name !== 'package.xml').map(name => {
    const item = get(mirrorRepo + '/contents/src/' + name + '?ref=' + pin.mirror);
    check(item.type === 'file' && item.path === 'src/' + name && item.encoding === 'base64',
      'PRIVATE_NOM_B_PRODUCTION_MIRROR_MEMBER_CHANGED');
    return {name,bytes:Buffer.from(item.content,'base64')};
  });
  verifyPrivateNomBProductionMembers(members,{mirrorOnly:true});
  check(get(mirrorPath).head.sha === pin.mirror, 'PRIVATE_NOM_B_PRODUCTION_MIRROR_CHANGED');
  const descriptors = Object.fromEntries(pin.components.map(name => {
    const text = members.find(item => item.name === 'classes/' + name + '.cls-meta.xml').bytes.toString();
    return [name,{apiVersion:Number(text.match(/<apiVersion>(\d+\.\d+)<\/apiVersion>/u)[1]),status:'Active'}];
  }));
  return { sandbox, jwt, descriptors, jobs:receipt.payload.data };
}

function readArchive(directory) {
  const bytes = readPrivateNomBArchive(env.FCOS_PRIVATE_NOM_B_PRODUCTION_ARCHIVE);
  delete env.FCOS_PRIVATE_NOM_B_PRODUCTION_ARCHIVE;
  const archive = join(directory,'reviewed.zip');
  writeFileSync(archive,bytes,{mode:0o600,flag:'wx'});
  bytes.fill(0);
  const unzip = args => execFileSync('unzip',args,{timeout:15_000,maxBuffer:1 << 20,stdio:['ignore','pipe','pipe']});
  const paths = unzip(['-Z1',archive]).toString().trim().split('\n');
  check(paths.length === privateNomBArchiveFiles.length && new Set(paths).size === paths.length
    && paths.every(name => privateNomBArchiveFiles.includes(name)), 'PRIVATE_NOM_B_PRODUCTION_ARCHIVE_PATH_CHANGED');
  verifyPrivateNomBProductionMembers(paths.map(name => ({name,bytes:unzip(['-p',archive,name])})));
  return archive;
}

function evidenceHash(hash, evidence) {
  return digest({manifest:hash,sandbox:evidence.sandbox,jwt:evidence.jwt});
}

async function verifySandboxes(directory, manifest, hash, get) {
  const context = await readSalesforceMetadataEvidenceOwner({
    env,cwd,manifestHash:hash,candidateSha:manifest.application,sandboxReceiptId:pin.sandboxReceipt,
  });
  const evidence = await readEvidence(context.github,manifest,get);
  const auth = authenticateHostedSalesforce({directory,cwd,env:{...env,HOME:directory},sandboxOnly:true});
  const native = privateNomBNativeAdapter({cwd,auth,descriptors:evidence.descriptors,targetScope:'sandbox'});
  for (const key of ['devee','qat']) {
    const org = fcosSalesforceEnvironment(key), saved = evidence.jobs[key];
    native.verifyIdentity(org);
    const validation = native.readReport(org,saved.validationJob), deployment = native.readReport(org,saved.deploymentJob);
    const verify = (report, linked) => exactBundleReport(report,org,{id:report.id,submittedAt:report.createdDate},
      manifest.testPlan,manifest.components,linked).reportSha256;
    check(validation.id === saved.validationJob && deployment.id === saved.deploymentJob
      && verify(validation) === saved.validationReportDigest
      && verify(deployment,{id:validation.id,report:validation}) === saved.deploymentReportDigest
      && native.readInventory(org,'after') === evidence.sandbox.inventoryDigest,
    'PRIVATE_NOM_B_PRODUCTION_NATIVE_SANDBOX_CHANGED');
  }
  return {state:'private_nom_b_native_sandbox_verified',proof:evidenceHash(hash,evidence)};
}

async function apply(directory, manifest, hash, get) {
  return withSalesforceMetadataReleaseOwner({
    env,cwd,phase:'production',manifestHash:hash,candidateSha:manifest.application,
    sandboxReceiptId:pin.sandboxReceipt,timedProduction:true,
    execute:async ({ github, assertOwner, runId }) => {
      const evidence = await readEvidence(github,manifest,get);
      check(env.FCOS_METADATA_SANDBOX_EVIDENCE === evidenceHash(hash,evidence), 'PRIVATE_NOM_B_PRODUCTION_EVIDENCE_CHANGED');
      const journal = new DeploymentJournal({github,releaseId:'outlook-nom-b-private-production-v1',
        manifestHash:hash,actorIds:[41898282],otherReleaseActorIds:[265701760,41898282]});
      await journal.assertNoUnresolvedOtherRelease();
      check((await journal.read()).length === 0, 'PRIVATE_NOM_B_PRODUCTION_ORIGINAL_REQUIRES_READBACK');
      const archive = readArchive(directory);
      const auth = authenticateHostedSalesforce({directory,cwd,env:{...env,HOME:directory},productionMetadataOnly:true});
      const native = privateNomBNativeAdapter({cwd,auth,archive,descriptors:evidence.descriptors,targetScope:'production'});
      const org = fcosSalesforceEnvironment('production');
      const mirrorCurrent = () => {
        const mirror = get(mirrorRepo + '/pulls/9');
        check(mirror.head.sha === pin.mirror && mirror.state === 'open' && mirror.draft === true
          && mirror.head.repo.id === 1318388488,'PRIVATE_NOM_B_PRODUCTION_MIRROR_CHANGED');
      };
      const own = async () => {
        const receipt = await assertOwner();
        mirrorCurrent();
        await verifyNomBProductionFilingOff(privateNomBSandbox.live);
        native.verifyIdentity(org);
        native.assertPilotClosed(org,evidence.jwt.actor);
        native.assertQuiet(org);
        return receipt;
      };
      const state = {runId,controllerSha:manifest.controllerSha,archiveSha256:pin.archive,
        sandboxReceipt:pin.sandboxReceipt,hostedJwtReceipt:manifest.hostedJwtReceipt,ownerDigest:await own()};
      check(native.readInventory(org,'before') === expectedBefore,'PRIVATE_NOM_B_PRODUCTION_PREIMAGE_CHANGED');
      await journal.append('release.prepared',state,{expectedPreviousHash:null});
      const installed = await applyExactReviewedMetadata({
        provider:native,environment:org,plan:{binding:{testPlan:manifest.testPlan}},fingerprint:hash,packageSha256:pin.archive,
        expected:manifest.components,now:()=>new Date(),beforeDigest:expectedBefore,afterDigest:expectedAfter,
        journal,readInventory:phase=>native.readInventory(org,phase),assertOwner:own,reportTerminalValidation:true,
        beforeQuickDeploy:mirrorCurrent,
      });
      const ownerDigest = await own();
      const completed = await journal.read();
      check(!pendingOperations(completed).length,'PRIVATE_NOM_B_PRODUCTION_OPERATIONS_OPEN');
      const result = {...state,ownerDigest,state:'private_nom_b_production_verified',installed,filingOff:true,bothPreviewsProtected:true};
      const receipt = await journal.append('release.complete',result,{expectedPreviousHash:completed.at(-1)?.payload.recordHash});
      return {...result,receipt:receipt.id};
    },
  });
}

async function main() {
  const controllerSha = git(cwd,['rev-parse','HEAD']);
  if (JSON.parse(env.FCOS_METADATA_MANIFEST || '{}')?.kind === rollbackProductionKind) {
    return runRollbackProduction({env,cwd,controllerSha,mode:process.argv[2]});
  }
  const {manifest,hash} = readPrivateNomBProductionRelease(env,controllerSha);
  const mode = process.argv[2];
  if (mode === '--preflight') {
    const github = githubClient({token:env.GITHUB_TOKEN,candidateSha:manifest.application,actions:true});
    const handover = await github.read(repo + '/deployments/' + Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID));
    assertPermanentHandover(handover,{controllerSha},265701760);
    await assertFrozenWorkflow({github,controllerSha,dispatcherSha:env.GITHUB_SHA,path:salesforceMetadataWorkflow});
    await checkedFilingProof(github,manifest);
    return {state:'private_nom_b_production_plan_verified',manifestHash:hash};
  }
  check(!mode || mode === '--verify-sandbox-evidence','PRIVATE_NOM_B_PRODUCTION_ARGUMENT_INVALID');
  const directory = mkdtempSync(join(env.RUNNER_TEMP,'fcos-private-nom-b-production-'));
  try {
    const get = mirrorReader(directory);
    return mode ? await verifySandboxes(directory,manifest,hash,get) : await apply(directory,manifest,hash,get);
  } finally {
    rmSync(directory,{recursive:true,force:true});
  }
}

try { console.log(JSON.stringify(await main())); }
catch (error) {
  const diagnostic = githubRequestDiagnostic(error);
  if (diagnostic) console.error(JSON.stringify(diagnostic));
  const name = error.code ?? error.message;
  console.error(/^[A-Z][A-Z_0-9]+$/u.test(name ?? '') ? name : 'PRIVATE_NOM_B_PRODUCTION_REFUSED');
  process.exitCode = 1;
}
