import { digest, requireCondition as check } from './contract.mjs';
import { nomBRevisionDeveeAdmission as revision } from './outlook-nom-b-revision-devee-admission.mjs';

export const privateNomBSandbox = Object.freeze({
  application: revision.applicationSha,
  source: revision.salesforceSha,
  live: '163e32fb499a451e1360d289ac406d6e76b37d41',
  archive: 'a84da0cd0bceccb6679ff757c7453b5d2a32d97d6e4faaca6a0fad16281a8e46',
  mirrorParent: 'fc8877db890dab79fa764fe8f1a31ddc1153cabf',
  mirrorBranch: 'codex/salesforce-metadata-sync-20260929-071213812',
  mirrorPullRequest: 9,
  mirrorBaseline: '4cd72e0ebfee12d6a62c37c33b191cbf88b05c0d25e3ae2b4eaf36711f290cde',
  mirrorFullBaseline: '085384e5828850af888bf973f5f07ebba9be050895ede08dc658ca9b931d4dc1',
  mirrorRevised: '5d0334318415376c2427018b0765170fe12cf0e2f2847b3bb3ed11aec9041fe8',
  mirrorFullRevised: 'bb17a7fe441063731b67773affe828dcb30812329c2c9312b8d17319ed3a5635',
  approvalReceipt: 8953231608,
  profiles: Object.freeze(['check', 'apply']),
  components: Object.freeze(['FCOSNomBFileVersion', 'FCOSNominationFilingRest',
    'FCOSNominationFilingRestTest', 'FileUploadBinderController']),
  tests: Object.freeze(['FCOSNominationFilingRestTest', 'FileUploadBinderControllerTest']),
});

const pin = privateNomBSandbox;
export const privateNomBArchiveFiles = Object.freeze(['package.xml', ...pin.components.flatMap(
  name => ['cls','cls-meta.xml'].map(ext => 'classes/' + name + '.' + ext),
)]);

export function privateNomBMirrorOwnership(manifest, fullFiles) {
  const files = manifest?.files;
  check(manifest?.sourceTreeHash === pin.mirrorBaseline && Array.isArray(files) && files.length === 1280
    && new Set(files).size === files.length && files.every(path => typeof path === 'string'
      && !path.startsWith('/') && path.split('/').every(part => part && part !== '.' && part !== '..')),
  'PRIVATE_NOM_B_MIRROR_OWNERSHIP_CHANGED');
  const existing = new Set(fullFiles);
  check(files.every(path => existing.has(path)), 'PRIVATE_NOM_B_MIRROR_OWNED_FILE_MISSING');
  return { baseline: files, revised: [...new Set([...files, ...privateNomBArchiveFiles.slice(1)])] };
}

export function privateNomBManifest(controllerSha, mode, qualificationReceipt = null) {
  check(/^[a-f0-9]{40}$/.test(controllerSha) && pin.profiles.includes(mode), 'PRIVATE_NOM_B_RELEASE_INVALID');
  check(mode === 'check' ? qualificationReceipt === null : Number.isSafeInteger(qualificationReceipt) && qualificationReceipt > 0,
    'PRIVATE_NOM_B_QUALIFICATION_REQUIRED');
  return { kind: 'fcos-private-nom-b-sandbox/v1', controllerSha, mode, qualificationReceipt, application:pin.application,
    source:pin.source, archive:pin.archive, mirror:pin.mirrorParent, live:pin.live,
    outlookReceipt:8949962868, stageReceipt:8950792671, smokeReceipt:8950886206 };
}

export function readPrivateNomBManifest(env, controllerSha) {
  check(env.FCOS_METADATA_PHASE === 'sandbox' && !env.FCOS_METADATA_SANDBOX_RECEIPT
    && env.FCOS_METADATA_CANDIDATE_SHA === pin.application
    && !Object.keys(env).some(key => key.startsWith('FCOS_RAPID_SALESFORCE_PRODUCTION_')),
  'PRIVATE_NOM_B_SANDBOX_ONLY');
  const input = env.FCOS_METADATA_MANIFEST;
  check(typeof input === 'string' && input.length < 2048, 'PRIVATE_NOM_B_RELEASE_INVALID');
  const supplied = JSON.parse(input);
  const expected = privateNomBManifest(controllerSha, supplied.mode, supplied.qualificationReceipt);
  check(digest(supplied) === digest(expected) && env.FCOS_METADATA_MANIFEST_HASH === digest(expected),
    'PRIVATE_NOM_B_PLAN_CHANGED');
  return expected;
}

export function readPrivateNomBArchive(value) {
  check(typeof value === 'string' && value.length === 34868 && /^[A-Za-z0-9+/]+={0,2}$/.test(value),
    'PRIVATE_NOM_B_ARCHIVE_REQUIRED');
  const result = Buffer.from(value, 'base64');
  check(result.toString('base64') === value && digest(result) === pin.archive, 'PRIVATE_NOM_B_ARCHIVE_CHANGED');
  return result;
}

export async function readPrivateNomBPrerequisites(github, owner, head) {
  const base = '/repos/hocheunglai-oss/fcos';
  const active = await github.read(base + '/deployments/' + owner);
  const parent = active?.payload?.plan?.supersedes;
  check(active?.id === owner && active.creator?.id === 265701760
    && active.sha === head && active.payload.controllerSha === head
    && parent?.deploymentId === pin.approvalReceipt && parent.controllerSha === 'f8327edd11be0ef3dffb3c11aeac9a59c50283e3'
    && parent.databaseReceiptId === 444 && active.payload.plan.candidateSha === pin.live,
  'PRIVATE_NOM_B_ACTIVE_OWNER_CHANGED');
  return readPrivateNomBRevisionProofs(github);
}

export async function readPrivateNomBRevisionProofs(github) {
  const base = '/repos/hocheunglai-oss/fcos';
  const records = [
    [8949962868, 265701760, 'release.complete', 'cde606d7dc7edccf0e0c548680301ae25c0f076dcafd7ffc6781437067e618b5'],
    [8950792671, 41898282, 'stage.result', 'df54887e4070bc47a8472b0dba63dcab4352b77dbc0bdbed0e7a882db14e32c4'],
    [8950886206, 41898282, 'smoke.passed', 'febf7fd210bb7714e3a3d94d45a3d747ca9ac79aff1fb8df36535e581c08dcca'],
  ];
  const rows = await Promise.all(records.map(([id]) => github.read(base + '/deployments/' + id)));
  const results = rows.map((row, index) => {
    const [id, actor, event, hash] = records[index];
    const { recordHash, ...entry } = row?.payload ?? {};
    check(row?.id === id && row.creator?.id === actor && row.sha === pin.application
      && row.environment === 'fcos-release-journal-v1' && entry.event === event
      && recordHash === hash && digest(entry) === hash, 'PRIVATE_NOM_B_PREREQUISITES_CHANGED');
    return entry.data;
  });
  const [filing, stage, smoke] = results;
  check(filing.cases?.length === 2 && filing.cases.every(item => item.signedMailboxVerified && item.rolledBack)
    && filing.exactFixtureIdsRemoved && filing.temporaryWrapperRemoved && filing.temporaryPermissionSetRemoved
    && stage.result?.id === 'dpl_2cxvDnViGJ6fTKjWh6p7aJiRmXKU'
    && smoke.deploymentId === stage.result.id && smoke.passed && smoke.businessWrites === 0,
  'PRIVATE_NOM_B_PREREQUISITES_CHANGED');
}

export async function verifyPrivateNomBQualification(github, manifest, handoverId) {
  if (manifest.mode === 'check') return;
  const base = '/repos/hocheunglai-oss/fcos';
  const row = await github.read(base + '/deployments/' + manifest.qualificationReceipt);
  const { recordHash, ...entry } = row?.payload ?? {};
  const data = entry.data;
  const checkHash = digest(privateNomBManifest(manifest.controllerSha, 'check'));
  check(row?.id === manifest.qualificationReceipt && row.sha === pin.application && row.creator?.id === 41898282
    && row.environment === 'fcos-release-journal-v1' && entry.releaseId === 'outlook-nom-b-private-sandbox-check-v1'
    && entry.event === 'release.complete' && entry.manifestHash === checkHash && recordHash === digest(entry)
    && data.controllerSha === manifest.controllerSha && data.handoverId === handoverId
    && data.archiveSha256 === pin.archive && data.state === 'private_nom_b_sandbox_preflight_verified'
    && data.providerWrites === 0 && data.productionFilingOff === true && data.bothPreviewsProtected === true
    && Number.isSafeInteger(data.runId) && Date.now()-Date.parse(row.created_at) >= 0
    && Date.now()-Date.parse(row.created_at) < 60*60000, 'PRIVATE_NOM_B_QUALIFICATION_CHANGED');
  const run = await github.read(base + '/actions/runs/' + data.runId);
  check(run.id === data.runId && run.repository?.id === 1278654816 && run.actor?.id === 265701760
    && run.run_attempt === 1 && run.event === 'workflow_dispatch' && run.head_branch === 'main'
    && run.path === '.github/workflows/fcos-salesforce-metadata-release.yml' && run.status === 'completed'
    && run.conclusion === 'success' && run.display_title === 'FCOS Salesforce metadata sandbox ' + checkHash,
  'PRIVATE_NOM_B_QUALIFICATION_RUN_CHANGED');
}

export function assertPrivateNomBFreshValidation(id) {
  check(/^0Af[A-Za-z0-9]{15}$/u.test(id ?? '')
    && ![revision.installValidation,revision.wrapperValidation,revision.preimagesValidation].includes(id),
  'PRIVATE_NOM_B_HISTORICAL_VALIDATION_NOT_DEPLOYABLE');
}
