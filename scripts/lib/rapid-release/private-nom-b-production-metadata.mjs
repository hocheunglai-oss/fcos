import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { nomBRevisionDeveeAdmission as revision } from './outlook-nom-b-revision-devee-admission.mjs';
import { privateNomBArchiveFiles, privateNomBSandbox, readPrivateNomBArchive } from './private-nom-b-sandbox-plan.mjs';
import { salesforceMetadataDecision, verifySalesforceMetadataNativeDecision } from './salesforce-metadata-release-owner.mjs';

export const privateNomBProductionMetadata = Object.freeze({
  application: privateNomBSandbox.application,
  source: privateNomBSandbox.source,
  archive: privateNomBSandbox.archive,
  sandboxReceipt: 8954653606,
  sandboxRecordHash: 'e229bb567e5b3241afe5ff9e3ffe5224f0a338a507591879aeba6f267d447f51',
  sandboxRun: 52717790488,
  sandboxController: 'e72084dd3ff21af1dc8ecaea9c8c5badd475f783',
  mirror: '14fc46e07a6d40c9f78d58a73f3240754a2dd099',
  components: privateNomBSandbox.components,
  testPlan: Object.freeze({ level:'RunSpecifiedTests', tests:privateNomBSandbox.tests, minimumTests:31 }),
});

const packageMembers = Object.freeze({
  'classes/FCOSNomBFileVersion.cls': '92939049aa0270a0ad14586c7f43df8d5866624fb6e16465fcb6dbbd30aa9126',
  'classes/FCOSNomBFileVersion.cls-meta.xml': 'a242f6e22b472afffbd726be71165de394e417355cdf1edd81b5601278ddea32',
  'classes/FCOSNominationFilingRest.cls': 'ae728e47d870ffe398db492727d8cd676608c81f6339cc7f2fce6e543cd1c6e0',
  'classes/FCOSNominationFilingRest.cls-meta.xml': 'a242f6e22b472afffbd726be71165de394e417355cdf1edd81b5601278ddea32',
  'classes/FCOSNominationFilingRestTest.cls': '3b90ea9f14d6bb8ea37536e70aff9c271d71e7d3d0df8deba03d4fd7ea9157b5',
  'classes/FCOSNominationFilingRestTest.cls-meta.xml': 'a242f6e22b472afffbd726be71165de394e417355cdf1edd81b5601278ddea32',
  'classes/FileUploadBinderController.cls': 'adf80ce9b5865778e4c2dbfd06f1497effaaadd35f640c02f0e0a73e0435c739',
  'classes/FileUploadBinderController.cls-meta.xml': '588355382a7ba579ca59de6da0788c635697e99a588fd3a6ba4b505a5ce7086c',
  'package.xml': 'b945e04b4653b7c9222e1fce81fef6fb13b11ccabdb4c89eb46e886555477230',
});

const pin = privateNomBProductionMetadata;
const production = fcosSalesforceEnvironment('production');
const jobId = value => /^0Af[A-Za-z0-9]{15}$/u.test(value ?? '');

export function privateNomBProductionManifest(controllerSha) {
  check(isSha(controllerSha), 'PRIVATE_NOM_B_PRODUCTION_CONTROLLER_REQUIRED');
  return { kind:'fcos-private-nom-b-production-metadata/v1', controllerSha, application:pin.application,
    source:pin.source, archive:pin.archive, sandboxReceipt:pin.sandboxReceipt, mirror:pin.mirror,
    org:production.orgId, components:pin.components.map(name => 'ApexClass:' + name),
    testPlan:{ ...pin.testPlan, tests:[...pin.testPlan.tests] }, filingOff:true, bothPreviewsProtected:true };
}

// An exact package and completed sandbox evidence can be inspected before the
// Production gate. They do not grant authority to submit native metadata.
export function verifyPrivateNomBProductionSandbox({ receipt, run, mirror }) {
  const { recordHash, ...entry } = receipt?.payload ?? {};
  const data = entry.data;
  check(receipt?.id === pin.sandboxReceipt && receipt.creator?.id === 41898282
    && receipt.sha === pin.application && receipt.environment === 'fcos-release-journal-v1'
    && recordHash === pin.sandboxRecordHash && digest(entry) === recordHash
    && entry.releaseId === 'outlook-nom-b-private-sandbox-v1' && entry.event === 'release.complete'
    && data?.state === 'private_nom_b_sandbox_verified' && data.runId === pin.sandboxRun
    && data.controllerSha === pin.sandboxController && data.sourceSha === pin.source && data.archiveSha256 === pin.archive
    && data.productionFilingOff === true && data.bothPreviewsProtected === true
    && data.devee?.packageSha256 === pin.archive && data.qat?.packageSha256 === pin.archive
    && jobId(data.devee.validationJob) && jobId(data.devee.deploymentJob)
    && jobId(data.qat.validationJob) && jobId(data.qat.deploymentJob)
    && isDigest(data.devee.inventoryDigest) && data.devee.inventoryDigest === data.qat.inventoryDigest
    && data.mirror?.pullRequest === 9 && data.mirror.commit === pin.mirror,
  'PRIVATE_NOM_B_PRODUCTION_SANDBOX_CHANGED');
  check(run?.id === pin.sandboxRun && run.repository?.id === 1278654816
    && run.repository.full_name === targets().repository && run.actor?.id === 265701760
    && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'success'
    && run.head_branch === 'main' && run.event === 'workflow_dispatch'
    && String(run.path).split('@')[0] === '.github/workflows/fcos-salesforce-metadata-release.yml'
    && run.display_title === 'FCOS Salesforce metadata sandbox ' + entry.manifestHash,
  'PRIVATE_NOM_B_PRODUCTION_SANDBOX_RUN_CHANGED');
  check(mirror?.number === 9 && mirror.base?.repo?.id === 1318388488 && mirror.head?.repo?.id === 1318388488
    && mirror.head.sha === pin.mirror && mirror.state === 'open' && mirror.draft === true,
  'PRIVATE_NOM_B_PRODUCTION_MIRROR_CHANGED');
  return { sandboxReceipt:receipt.id, sandboxRecordHash:recordHash, archive:pin.archive, mirror:pin.mirror,
    inventoryDigest:data.qat.inventoryDigest };
}

// The trusted caller extracts ZIP members after the raw archive digest check.
// Verify every path and class body again before handing the archive to the CLI.
export function verifyPrivateNomBProductionPackage({ archiveBase64, members }) {
  const archive = readPrivateNomBArchive(archiveBase64);
  archive.fill(0);
  return verifyPrivateNomBProductionMembers(members);
}

export function verifyPrivateNomBProductionMembers(members, { mirrorOnly = false } = {}) {
  const paths = mirrorOnly ? privateNomBArchiveFiles.filter(name => name !== 'package.xml') : privateNomBArchiveFiles;
  check(Array.isArray(members) && members.length === paths.length
    && new Set(members.map(item => item?.name)).size === members.length
    && paths.every(name => members.some(item => item?.name === name && Buffer.isBuffer(item.bytes))),
  'PRIVATE_NOM_B_PRODUCTION_PACKAGE_SCOPE_CHANGED');
  check(members.every(item => digest(item.bytes) === packageMembers[item.name]),
    'PRIVATE_NOM_B_PRODUCTION_PACKAGE_MEMBER_CHANGED');
  for (const name of pin.components) {
    const body = members.find(item => item.name === 'classes/' + name + '.cls').bytes.toString('utf8');
    check(digest(body.replace(/\r\n/g,'\n').replace(/\n$/,'')) === revision.postimages[name],
      'PRIVATE_NOM_B_PRODUCTION_PACKAGE_SOURCE_CHANGED');
    const descriptor = members.find(item => item.name === 'classes/' + name + '.cls-meta.xml').bytes.toString('utf8');
    check(/<apiVersion>\d+\.\d+<\/apiVersion>/u.test(descriptor) && /<status>Active<\/status>/u.test(descriptor),
      'PRIVATE_NOM_B_PRODUCTION_PACKAGE_DESCRIPTOR_CHANGED');
  }
  return { archive:pin.archive, source:pin.source, components:pin.components.map(name => 'ApexClass:' + name) };
}

// Provider write code must run under withSalesforceMetadataReleaseOwner. This
// pure verifier reuses the native reviewer, exact run and evidence gate checks.
export function verifyPrivateNomBProductionDecision({ controllerSha, manifestHash, native }) {
  const manifest = privateNomBProductionManifest(controllerSha);
  check(manifestHash === digest(manifest), 'PRIVATE_NOM_B_PRODUCTION_MANIFEST_CHANGED');
  const decision = salesforceMetadataDecision({ phase:'production', manifestHash, sandboxReceiptId:pin.sandboxReceipt });
  return verifySalesforceMetadataNativeDecision({ ...native, decision });
}

const receiptId = value => Number.isSafeInteger(value) && value > 0;

export function privateNomBProductionReleaseManifest(controllerSha, hostedJwtReceipt) {
  check(receiptId(hostedJwtReceipt), 'PRIVATE_NOM_B_PRODUCTION_HOSTED_JWT_RECEIPT_REQUIRED');
  return { ...privateNomBProductionManifest(controllerSha), hostedJwtReceipt };
}

export function readPrivateNomBProductionRelease(env, controllerSha) {
  const requested = JSON.parse(env.FCOS_METADATA_MANIFEST || '{}');
  const expected = privateNomBProductionReleaseManifest(controllerSha, requested.hostedJwtReceipt);
  const hash = digest(expected);
  check(env.FCOS_METADATA_PHASE === 'production' && env.FCOS_METADATA_CANDIDATE_SHA === pin.application
    && env.FCOS_METADATA_SANDBOX_RECEIPT === String(pin.sandboxReceipt)
    && digest(requested) === hash && env.FCOS_METADATA_MANIFEST_HASH === hash, 'PRIVATE_NOM_B_PRODUCTION_MANIFEST_CHANGED');
  return { manifest:expected, hash };
}

export function verifyPrivateNomBHostedJwtReceipt(receipt, expectedId) {
  const { recordHash, ...entry } = receipt?.payload ?? {};
  const data = entry.data, proof = data?.proof;
  check(receiptId(expectedId) && receipt?.id === expectedId && receipt.creator?.id === 265701760
    && receipt.creator.login === targets().account && receipt.sha === pin.application
    && receipt.environment === 'fcos-release-journal-v1' && recordHash === digest(entry)
    && isDigest(entry.manifestHash) && entry.releaseId === 'outlook-nom-b-revision-jwt-' + entry.manifestHash
    && entry.event === 'outlook_nom_b_isolated_host.result' && data.action === 'identity-readiness'
    && data.manifestHash === entry.manifestHash && data.proofHash === digest(proof ?? null)
    && proof?.manifestHash === entry.manifestHash && proof.application === pin.application
    && proof.sandboxReceipt === pin.sandboxReceipt && proof.stageReceipt === 8950792671
    && /^dpl_[A-Za-z0-9]+$/u.test(proof.hostDeployment ?? '') && proof.org === production.orgId
    && /^005[A-Za-z0-9]{15}$/u.test(proof.actor ?? '') && proof.hostedJwtVerified === true
    && proof.sessionRevoked === true && proof.filingOff === true && proof.previewsProtected === 2
    && proof.businessWrites === 0, 'PRIVATE_NOM_B_PRODUCTION_HOSTED_JWT_RECEIPT_CHANGED');
  return { receiptId:expectedId, proofHash:data.proofHash, actor:proof.actor };
}
