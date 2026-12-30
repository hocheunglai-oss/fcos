import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isSha, requireCondition as check, targets } from './contract.mjs';
import { applyExactReviewedMetadata, exactBundleReport } from './exact-reviewed-metadata-operations.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { verifyNomBProductionFilingOff } from './outlook-nom-b-production-pilot-proof.mjs';
import { verifyPrivateNomBHostedJwtReceipt } from './private-nom-b-production-metadata.mjs';
import { createRollbackProductionNative, createRollbackSandboxNative } from './private-nom-b-rollback-native.mjs';
import { assertRollbackArchiveMembers, readRollbackArchive, rollbackMembers, rollbackMirrorPath, rollbackRecovery,
  rollbackSandbox as pin, rollbackSandboxReleaseId } from './private-nom-b-rollback-plan.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath } from './providers.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { readSalesforceMetadataEvidenceOwner, salesforceMetadataWorkflow, withSalesforceMetadataReleaseOwner }
  from './salesforce-metadata-release-owner.mjs';

export const rollbackProductionKind = 'fcos-private-nom-b-rollback-production/v1';
const repository = '/repos/' + targets().repository;
const mirrorRepository = '/repos/ivanyk20/fcbhk';
const sandbox = Object.freeze({
  receipt: 8967489032, run: 52821542230, owner: 8967274633, database: 456,
  controller: '94f09b09c7f84aa15ef43f5046740f8d2d9b64ad',
  manifest: 'c5ccc6757450d547bee5534ca48914fbe928791fb9ad0a99a23aefe8b8703299',
  record: '39549307f77b09363278a74b8bbffb7ea13e7db25d2011638d1ff3ea62af95ec',
  mirror: 'd43eb3185904114a6792083482cb2ddd65400e7d',
});
const components = Object.freeze([...pin.components.map(name => 'ApexClass:' + name), 'PermissionSet:' + pin.permissionSet]);
const tests = Object.freeze({ level: 'RunSpecifiedTests', tests: pin.tests, minimumTests: pin.minimumTests });
const hostedJwtReceipt = 8963691716;

export function rollbackProductionManifest(controllerSha) {
  check(isSha(controllerSha) && controllerSha !== sandbox.controller, 'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_CONTROLLER_INVALID');
  return { kind: rollbackProductionKind, controllerSha, application: pin.application, live: pin.live,
    sandboxReceipt: sandbox.receipt, archive: pin.archive, mirror: sandbox.mirror, hostedJwtReceipt,
    components, tests, filingEnablement: false, pilotAccessChange: false };
}

export function readRollbackProductionManifest(env, controllerSha) {
  const manifest = rollbackProductionManifest(controllerSha);
  const hash = digest(manifest);
  check(env.FCOS_METADATA_PHASE === 'production' && env.FCOS_METADATA_CANDIDATE_SHA === pin.application
    && env.FCOS_METADATA_SANDBOX_RECEIPT === String(sandbox.receipt)
    && env.FCOS_METADATA_MANIFEST_HASH === hash && digest(JSON.parse(env.FCOS_METADATA_MANIFEST || '{}')) === hash,
  'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_MANIFEST_CHANGED');
  return { manifest, hash };
}

async function readProtectedRelease(github, handoverId, controllerSha) {
  const original = new DeploymentJournal({ github, releaseId: rollbackSandboxReleaseId('recovery-apply'),
    manifestHash: sandbox.manifest, actorIds: [41898282] });
  const [handover, run, chain, identity] = await Promise.all([
    github.read(repository + '/deployments/' + handoverId),
    github.read(repository + '/actions/runs/' + sandbox.run),
    original.read(),
    github.read(repository + '/deployments/' + hostedJwtReceipt),
  ]);
  assertPermanentHandover(handover, { controllerSha }, 265701760);
  const parent = handover.payload.plan.supersedes;
  check(parent?.deploymentId === sandbox.owner && parent.databaseReceiptId === sandbox.database
    && parent.controllerSha === sandbox.controller && handover.payload.plan.candidateSha === pin.live,
  'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_OWNER_CHANGED');
  const terminal = chain.at(-1), data = terminal?.payload.data;
  check(run?.id === sandbox.run && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.actor?.id === 265701760 && run.repository?.id === 1278654816
    && nativeWorkflowPath(run) === salesforceMetadataWorkflow && run.status === 'completed' && run.conclusion === 'success'
    && run.display_title === 'FCOS Salesforce metadata sandbox ' + sandbox.manifest
    && terminal?.id === sandbox.receipt && terminal.payload.event === 'release.complete'
    && terminal.payload.recordHash === sandbox.record && !pendingOperations(chain).length
    && data.state === 'private_nom_b_rollback_sandbox_verified' && data.runId === sandbox.run
    && data.handoverId === sandbox.owner && data.controllerSha === sandbox.controller
    && data.archiveSha256 === pin.archive && data.mirror.commit === sandbox.mirror
    && data.devee.deploymentJob === rollbackRecovery.deployment && data.productionFilingOff === true && data.bothPreviewsProtected === true,
  'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_SANDBOX_EVIDENCE_CHANGED');
  const jwt = verifyPrivateNomBHostedJwtReceipt(identity, hostedJwtReceipt);
  await verifyNomBProductionFilingOff(pin.live);
  return { data, jwt };
}

export function readRollbackProductionMirror(get) {
  const actor = get('/user'), repo = get(mirrorRepository);
  check(actor?.id === 265701760 && actor.login === targets().account && repo?.id === 1318388488
    && repo.full_name === 'ivanyk20/fcbhk' && repo.private === true, 'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_MIRROR_IDENTITY_CHANGED');
  const assertCurrent = () => {
    const draft = get(mirrorRepository + '/pulls/9');
    check(draft?.number === 9 && draft.state === 'open' && draft.draft === true && draft.head?.sha === sandbox.mirror
      && draft.head.ref === pin.mirrorBranch && draft.head.repo.id === 1318388488 && draft.base?.repo?.id === 1318388488,
    'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_MIRROR_CHANGED');
  };
  const readFile = path => {
    const blob = get(mirrorRepository + '/contents/' + path + '?ref=' + sandbox.mirror);
    check(blob?.type === 'file' && blob.path === path && blob.encoding === 'base64', 'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_MIRROR_MEMBER_CHANGED');
    return Buffer.from(blob.content,'base64');
  };
  assertCurrent();
  const owned = JSON.parse(readFile('.fcos-salesforce-mirror.json'));
  check(owned.sourceTreeHash === pin.mirrorRevised, 'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_MIRROR_CHANGED');
  const sourceFiles = Object.fromEntries(Object.entries(rollbackMembers).filter(([member]) => member !== 'package.xml')
    .map(([member, hash]) => {
      const bytes = readFile('src/' + rollbackMirrorPath(member));
      check(digest(bytes) === hash, 'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_MIRROR_MEMBER_CHANGED');
      return [member, bytes];
    }));
  assertCurrent();
  return { assertCurrent, sourceFiles };
}

function assertNativeSandbox(native, data) {
  for (const key of ['devee','qat']) {
    const org = fcosSalesforceEnvironment(key), saved = data[key];
    native.verifyIdentity(org);
    const validation = native.readReport(org,saved.validationJob), deployment = native.readReport(org,saved.deploymentJob);
    const proof = (report, linked) => exactBundleReport(report,org,{id:report.id,submittedAt:report.createdDate},tests,components,linked).reportSha256;
    check(validation.id === saved.validationJob && deployment.id === saved.deploymentJob
      && proof(validation) === saved.validationReportDigest
      && proof(deployment,{id:validation.id,report:validation}) === saved.deploymentReportDigest
      && native.readInventory(org,'after') === saved.inventoryDigest,
    'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_NATIVE_SANDBOX_CHANGED');
  }
}

function loadArchive(env, directory) {
  const bytes = readRollbackArchive(env.FCOS_PRIVATE_NOM_B_PRODUCTION_ARCHIVE);
  delete env.FCOS_PRIVATE_NOM_B_PRODUCTION_ARCHIVE;
  const archive = join(directory,'reviewed.zip');
  writeFileSync(archive,bytes,{mode:0o600,flag:'wx'});
  bytes.fill(0);
  const unzip = args => execFileSync('unzip',args,{timeout:15000,maxBuffer:1<<20,stdio:['ignore','pipe','pipe']});
  const files = unzip(['-Z1',archive]).toString().trim().split('\n');
  assertRollbackArchiveMembers(files, name=>unzip(['-p',archive,name]));
  return archive;
}

export async function runRollbackProduction({ env, cwd, controllerSha, mode }) {
  const {manifest,hash} = readRollbackProductionManifest(env,controllerSha);
  const handoverId = Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  check(Number.isSafeInteger(handoverId) && handoverId > 0,'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_OWNER_CHANGED');
  if (mode === '--preflight') {
    const github = githubClient({token:env.GITHUB_TOKEN,candidateSha:manifest.application,actions:true});
    await assertFrozenWorkflow({github,controllerSha,dispatcherSha:env.GITHUB_SHA,path:salesforceMetadataWorkflow});
    await readProtectedRelease(github,handoverId,controllerSha);
    return {state:'private_nom_b_rollback_production_plan_verified',manifestHash:hash};
  }
  check(!mode || mode === '--verify-sandbox-evidence','PRIVATE_NOM_B_ROLLBACK_PRODUCTION_MODE_INVALID');

  const directory = mkdtempSync(join(env.RUNNER_TEMP,'fcos-nom-b-rollback-production-'));
  try {
    const get = path => JSON.parse(execFileSync('gh',['api',path],{
      cwd,encoding:'utf8',timeout:25000,maxBuffer:4<<20,stdio:['ignore','pipe','pipe'],
      env:{PATH:env.PATH,HOME:directory,GH_HOST:'github.com',GH_TOKEN:env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN,GH_PROMPT_DISABLED:'1'},
    }));
    const mirror = readRollbackProductionMirror(get);
    const evidenceProof = evidence => digest({manifestHash:hash,sandboxRecord:sandbox.record,mirror:sandbox.mirror,jwt:evidence.jwt});
    if (mode === '--verify-sandbox-evidence') {
      const {github} = await readSalesforceMetadataEvidenceOwner({
        env,cwd,manifestHash:hash,candidateSha:manifest.application,sandboxReceiptId:sandbox.receipt,
      });
      const evidence = await readProtectedRelease(github,handoverId,controllerSha);
      const auth = authenticateHostedSalesforce({directory,cwd,env:{...env,HOME:directory},sandboxOnly:true});
      assertNativeSandbox(createRollbackSandboxNative({cwd,auth,directory,sourceFiles:mirror.sourceFiles}),evidence.data);
      mirror.assertCurrent();
      return {state:'private_nom_b_rollback_production_evidence_verified',proof:evidenceProof(evidence)};
    }

    return withSalesforceMetadataReleaseOwner({env,cwd,phase:'production',manifestHash:hash,candidateSha:manifest.application,
      sandboxReceiptId:sandbox.receipt,execute:async ({github,assertOwner,runId}) => {
        const evidence = await readProtectedRelease(github,handoverId,controllerSha);
        check(env.FCOS_METADATA_SANDBOX_EVIDENCE === evidenceProof(evidence),'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_EVIDENCE_CHANGED');
        const journal = new DeploymentJournal({github,releaseId:'outlook-nom-b-private-rollback-metadata-production-v1',
          manifestHash:hash,actorIds:[41898282],otherReleaseActorIds:[265701760,41898282]});
        await journal.assertNoUnresolvedOtherRelease();
        check((await journal.read()).length === 0,'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_ORIGINAL_REQUIRES_READBACK');
        const archive = loadArchive(env,directory);
        const auth = authenticateHostedSalesforce({directory,cwd,env:{...env,HOME:directory},productionMetadataOnly:true});
        const org = fcosSalesforceEnvironment('production');
        const native = createRollbackProductionNative({cwd,auth,archive,directory,sourceFiles:mirror.sourceFiles});
        const own = async () => {
          const owner = await assertOwner();
          mirror.assertCurrent();
          await verifyNomBProductionFilingOff(pin.live);
          native.verifyIdentity(org);
          native.assertPilotClosed(org,evidence.jwt.actor);
          native.assertQuiet(org);
          return owner;
        };
        const state = {runId,controllerSha,sandboxReceipt:sandbox.receipt,archiveSha256:pin.archive,mirror:sandbox.mirror};
        const ownerDigest = await own();
        native.assertTestProfile(org);
        check(native.readInventory(org,'before') === native.before,'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_PREIMAGE_CHANGED');
        await journal.append('release.prepared',{...state,ownerDigest},{expectedPreviousHash:null});
        const installed = await applyExactReviewedMetadata({provider:native,environment:org,plan:{binding:{testPlan:tests}},
          fingerprint:hash,packageSha256:pin.archive,expected:components,now:()=>new Date(),
          beforeDigest:native.before,afterDigest:native.after,journal,readInventory:phase=>native.readInventory(org,phase),
          assertOwner:own,beforeQuickDeploy:mirror.assertCurrent,reportTerminalValidation:true});
        await own();
        const chain = await journal.read();
        check(!pendingOperations(chain).length,'PRIVATE_NOM_B_ROLLBACK_PRODUCTION_OPERATIONS_OPEN');
        const result = {...state,installed,state:'private_nom_b_rollback_metadata_production_verified',
          pilotScopeClosed:true,filingOff:true,bothPreviewsProtected:true};
        const receipt = await journal.append('release.complete',result,{expectedPreviousHash:chain.at(-1).payload.recordHash});
        return {...result,receipt:receipt.id};
      }});
  } finally {rmSync(directory,{recursive:true,force:true});}
}
