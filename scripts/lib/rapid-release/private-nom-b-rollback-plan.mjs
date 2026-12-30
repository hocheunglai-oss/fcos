import { digest, isSha, requireCondition as check, targets } from './contract.mjs';
import { nativeWorkflowPath } from './providers.mjs';
import { privateNomBSandbox, readPrivateNomBRevisionProofs } from './private-nom-b-sandbox-plan.mjs';

export const rollbackSandboxKind = 'fcos-private-nom-b-rollback-sandbox/v1';
const repository = '/repos/' + targets().repository;
const components = Object.freeze(['FCOSNomBLiveRollback','FCOSNomBLiveRollbackTest']);
const permissionSet = 'FCOS_NomB_Rollback_Only';
const psFile = 'permissionsets/' + permissionSet + '.permissionset';
export const rollbackMembers = Object.freeze({
  'classes/FCOSNomBLiveRollback.cls':'6a1606592c8aca7808dd0c5749fcd4c6a304d2b3023aa05ba6279a17253d8780',
  'classes/FCOSNomBLiveRollbackTest.cls':'10bec563b9a540afb8afbaf8004552c445f0d47993ea8a8b6da154c2608f9143',
  'classes/FCOSNomBLiveRollback.cls-meta.xml':'eb65541b37507969fa6cfd374d00ac66a8ad6fa4b9ee12555821fa441f99b8d7',
  'classes/FCOSNomBLiveRollbackTest.cls-meta.xml':'eb65541b37507969fa6cfd374d00ac66a8ad6fa4b9ee12555821fa441f99b8d7',
  [psFile]:'11157619824ba4bd96abb7bc06395b93f36f9c221e129cdc532873cf208d7e31',
  'package.xml':'a84713af278ede42c9e6e3df17a6ecd72d136f44d61fb5f46afb1a2c6e3ef072',
});
export const rollbackSandbox = Object.freeze({
  application:privateNomBSandbox.application, live:privateNomBSandbox.live,
  archive:'8b12972fb62ae4508d3d7a626b910603785fc82f0b87f1db62475fb9e7ed57e8',
  mirrorParent:'14fc46e07a6d40c9f78d58a73f3240754a2dd099',mirrorBranch:privateNomBSandbox.mirrorBranch,
  mirrorPullRequest:9,mirrorBaseline:privateNomBSandbox.mirrorRevised,mirrorFullBaseline:privateNomBSandbox.mirrorFullRevised,
  mirrorRevised:'d5a7214ed1b0e18f102ce35f370c30bec425aac9e120d351d206a4a61005d942',
  mirrorFullRevised:'d9c5d662f28390b1fda472413d2611acb1b44531a3079b26d41e4ce8fe8b4697',
  components, permissionSet, tests:Object.freeze(['FCOSNomBLiveRollbackTest']), minimumTests:5,
  originalJob:'0AfHF000007Tfi50AC', originalCreatedAt:'2026-12-30T17:40:00.000Z',
  originalReport:'624f25477f64b11214cbfb8a4d6b2aeecde26727aab227ba7d300a5516a131a4',
  originalProof:'a6a31af4904e3a44f0113e3f1df6194f46ce3bf1a4f561de35dca26159e892e8',
});

export const rollbackRecovery = Object.freeze({
  runId:52811743466, controller:'c85722b40435857eea38c4188ed36f2ce3e8d6f7',
  owner:8966105690, database:454,
  manifestHash:'4c611570f289622c2f25e1540393625ef1436c185be8eae691c5022991ff1870',
  chainIds:Object.freeze([8966280081,8966287855,8966296137,8966297690,8966306180]),
  tip:'aae5314b7022e6d45b5ed10693b13ebe9a79b71675c2e0431cff5da3a9d59666',
  deployment:'0AfHF000007TgEL0A0', submittedAt:'2026-12-30T18:23:30.839Z',
  deploymentProof:'cd804733de0c1cd64e223948f163b75984e09948b81beece35110f5455c8252c',
});

export const rollbackIsRecovery = mode => mode.startsWith('recovery-');
export const rollbackIsCheck = mode => mode === 'check' || mode === 'recovery-check';
export const rollbackSandboxReleaseId = mode => 'outlook-nom-b-private-rollback-sandbox'
  + (rollbackIsRecovery(mode) ? '-recovery' : '') + (rollbackIsCheck(mode) ? '-check' : '') + '-v1';

export const rollbackMirrorPath = path => path === psFile ? path + '-meta.xml' : path;
export const rollbackMirrorFiles = Object.keys(rollbackMembers).filter(path => path !== 'package.xml').map(rollbackMirrorPath);

export function rollbackSandboxManifest(controllerSha, mode, qualificationReceipt = null) {
  check(isSha(controllerSha) && ['check','apply','recovery-check','recovery-apply'].includes(mode)
    && (rollbackIsCheck(mode) ? qualificationReceipt === null : Number.isSafeInteger(qualificationReceipt) && qualificationReceipt > 0),
  'PRIVATE_NOM_B_ROLLBACK_PLAN_INVALID');
  return {
    kind:rollbackSandboxKind,controllerSha,mode,qualificationReceipt,application:rollbackSandbox.application,
    archive:rollbackSandbox.archive,mirror:rollbackSandbox.mirrorParent,live:rollbackSandbox.live,
    productionBridgeReceipt:8964015990,outlookReceipt:8949962868,stageReceipt:8950792671,smokeReceipt:8950886206,
    deveeValidation:rollbackSandbox.originalJob,
    ...(rollbackIsRecovery(mode) && {originalApplyRun:rollbackRecovery.runId, originalJournalTip:rollbackRecovery.tip}),
  };
}

export function readRollbackSandboxManifest(env, controllerSha) {
  check(env.FCOS_METADATA_PHASE === 'sandbox' && !env.FCOS_METADATA_SANDBOX_RECEIPT
    && env.FCOS_METADATA_CANDIDATE_SHA === rollbackSandbox.application
    && !Object.keys(env).some(key => key.startsWith('FCOS_RAPID_SALESFORCE_PRODUCTION_')),
  'PRIVATE_NOM_B_ROLLBACK_SANDBOX_ONLY');
  const input = env.FCOS_METADATA_MANIFEST;
  check(typeof input === 'string' && input.length < 2048, 'PRIVATE_NOM_B_ROLLBACK_PLAN_INVALID');
  const supplied = JSON.parse(input);
  const expected = rollbackSandboxManifest(controllerSha,supplied.mode,supplied.qualificationReceipt);
  check(digest(supplied) === digest(expected) && env.FCOS_METADATA_MANIFEST_HASH === digest(expected),
    'PRIVATE_NOM_B_ROLLBACK_PLAN_CHANGED');
  return expected;
}

export function readRollbackArchive(value) {
  check(typeof value === 'string' && value.length < 48_000 && /^[A-Za-z0-9+/]+={0,2}$/u.test(value),
    'PRIVATE_NOM_B_ROLLBACK_ARCHIVE_REQUIRED');
  const bytes = Buffer.from(value,'base64');
  check(bytes.toString('base64') === value && digest(bytes) === rollbackSandbox.archive,
    'PRIVATE_NOM_B_ROLLBACK_ARCHIVE_CHANGED');
  return bytes;
}

export function assertRollbackArchiveMembers(names, read) {
  check(names.length === Object.keys(rollbackMembers).length && new Set(names).size === names.length
    && names.every(name => Object.hasOwn(rollbackMembers,name)), 'PRIVATE_NOM_B_ROLLBACK_MEMBER_SCOPE_CHANGED');
  check(names.every(name => digest(read(name)) === rollbackMembers[name]), 'PRIVATE_NOM_B_ROLLBACK_MEMBER_BYTES_CHANGED');
}

export async function readRollbackPrerequisites(github, handoverId, controllerSha, mode) {
  const recovery = rollbackIsRecovery(mode);
  const expectedParent = recovery ? rollbackRecovery : {
    owner:8963468000,database:452,controller:'0aaded99c1d982f61a36ca33b8e42c5d1b41f66b',
  };
  const [active, bridge, nativeRun] = await Promise.all([
    github.read(repository+'/deployments/'+handoverId), github.read(repository+'/deployments/8964015990'),
    github.read(repository+'/actions/runs/52791133751'),
  ]);
  const parent = active?.payload?.plan?.supersedes;
  check(active?.id === handoverId && active.creator?.id === 265701760 && active.payload.controllerSha === controllerSha
    && active.payload.plan.candidateSha === rollbackSandbox.live && parent?.deploymentId === expectedParent.owner
    && parent.databaseReceiptId === expectedParent.database && parent.controllerSha === expectedParent.controller,
  'PRIVATE_NOM_B_ROLLBACK_ACTIVE_OWNER_CHANGED');
  const {recordHash,...entry} = bridge?.payload ?? {};
  check(bridge?.id === 8964015990 && bridge.sha === rollbackSandbox.application && bridge.creator?.id === 41898282
    && bridge.environment === 'fcos-release-journal-v1' && recordHash === digest(entry) && entry.event === 'release.complete'
    && entry.data?.state === 'private_nom_b_production_verified' && entry.data.runId === 52791133751
    && entry.data.filingOff === true && entry.data.bothPreviewsProtected === true
    && entry.data.installed?.packageSha256 === privateNomBSandbox.archive
    && nativeRun?.id === 52791133751 && nativeRun.run_attempt === 1 && nativeRun.status === 'completed'
    && nativeRun.conclusion === 'success' && nativeRun.repository?.id === 1278654816,
  'PRIVATE_NOM_B_ROLLBACK_BRIDGE_CHANGED');
  await readPrivateNomBRevisionProofs(github);
}

export async function verifyRollbackQualification(github, manifest, handoverId, now = Date.now()) {
  if (rollbackIsCheck(manifest.mode)) return;
  const row = await github.read(repository+'/deployments/'+manifest.qualificationReceipt);
  const {recordHash,...entry} = row?.payload ?? {};
  const data = entry.data;
  const checkMode = rollbackIsRecovery(manifest.mode) ? 'recovery-check' : 'check';
  const checkHash = digest(rollbackSandboxManifest(manifest.controllerSha,checkMode));
  const age = now-Date.parse(row?.created_at);
  check(row?.id === manifest.qualificationReceipt && row.sha === rollbackSandbox.application && row.creator?.id === 41898282
    && row.environment === 'fcos-release-journal-v1' && entry.releaseId === rollbackSandboxReleaseId(checkMode)
    && entry.event === 'release.complete' && entry.manifestHash === checkHash && recordHash === digest(entry)
    && data?.state === 'private_nom_b_rollback_sandbox_preflight_verified' && data.controllerSha === manifest.controllerSha
    && data.handoverId === handoverId && data.archiveSha256 === rollbackSandbox.archive
    && data.validation === rollbackSandbox.originalJob && data.nativeReport === rollbackSandbox.originalReport
    && (!rollbackIsRecovery(manifest.mode) || data.reusedDeveeDeployment === rollbackRecovery.deployment)
    && data.providerWrites === 0 && data.productionFilingOff === true && data.bothPreviewsProtected === true
    && Number.isSafeInteger(data.runId) && age >= 0 && age < 60*60_000, 'PRIVATE_NOM_B_ROLLBACK_QUALIFICATION_CHANGED');
  const run = await github.read(repository+'/actions/runs/'+data.runId);
  check(run.id === data.runId && run.repository?.id === 1278654816 && run.actor?.id === 265701760
    && run.run_attempt === 1 && run.event === 'workflow_dispatch' && run.head_branch === 'main'
    && nativeWorkflowPath(run) === '.github/workflows/fcos-salesforce-metadata-release.yml'
    && run.status === 'completed' && run.conclusion === 'success'
    && run.display_title === 'FCOS Salesforce metadata sandbox '+checkHash, 'PRIVATE_NOM_B_ROLLBACK_QUALIFICATION_RUN_CHANGED');
}
