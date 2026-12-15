import { updatesRecoveryId } from './routine-reporter-scope.mjs';
import { sameUpdatesBuild, updatesQualityRun, verifyUpdatesRecovery } from './updates-build-recovery.mjs';
import { isStaffPaymentStageRecovery, staffPaymentStageRecovery } from './staff-payment-cutover-policy.mjs';
import { digest, git, requireCondition as check, targets, validateManifest } from './contract.mjs';
import { original, verifyOriginal } from './fx-vercel-terminal-closure.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { sameStemChargeSuccessor, stemChargeOriginal, stemChargeSuccessorReleaseId, verifyStemChargeBuildAdoption } from './stem-charge-bootstrap-recovery.mjs';
import { isStemProductionSuccessor, readStemProductionHistory, readStemProductionRecovery, sameStemProductionSuccessor, stemProductionOriginal } from './stem-production-resumption.mjs';
import { readStemFixedQatClosure, stemFixedQatOriginal } from './stem-fixed-qat-closure.mjs';
import { isDashboardReporterContinuation, dashboardObservationRecoveryReleaseId, DASHBOARD_REPORTER_RELEASE, isMonthlyOfficeReporterContinuation, monthlyOfficeWorkbookRecoveryReleaseId, MONTHLY_OFFICE_REPORTER_RELEASE, stemFixedPaymentLayoutReleaseId, stemFixedUnitSuccessorId, usesTradeFxRuntimeContinuation } from './trade-fx-runtime-profile.mjs';
import { invoiceProfileOriginal, readInvoiceProfileClosure } from '../../rapid-release-invoice-profile-preflight-closure.mjs';
import { invoiceBootstrapOriginal, invoiceBootstrapReference, readInvoiceBootstrapClosure } from '../../rapid-release-invoice-post-bootstrap-closure.mjs';
import { invoiceFinalDeveeOriginal, invoiceFinalDeveeSuccessorReleaseId, readInvoiceFinalDeveeClosure } from '../../rapid-release-invoice-final-devee-closure.mjs';

const archiveId = 15395613871;
const archiveDigest = 'sha256:fb541075162345b9b419e37a1f72e1e4b4ca60de81f1cd9bccc62085fbb948a5';
const receiptDigest = 'b126af9b47f16095d79a31a0b70410839963385197db9dd8ae3570685696d0c6';
const successorReleaseId = original.releaseId + '-replacement';
const invoiceProfileSuccessorReleaseId = invoiceProfileOriginal.releaseId + '-replacement';
const runtimeContinuationReleaseId = 'rapid-61b883c04f0e-fx-runtime-continuation';
export function isFxRuntimeContinuationBuildAdoption(manifest) {
  return manifest?.releaseId === runtimeContinuationReleaseId && usesTradeFxRuntimeContinuation(manifest)
    && manifest.candidate?.sha === stemProductionOriginal.candidate
    && manifest.previous?.sha === stemProductionOriginal.candidate
    && manifest.previous?.deploymentId === stemProductionOriginal.stagedDeployment
    && Array.isArray(manifest.paths) && manifest.paths.length === 0 && manifest.prerequisites === null
    && manifest.selection?.salesforce === false && manifest.selection?.database === false;
}
export const invoiceBootstrapSuccessorReleaseId = invoiceBootstrapOriginal.releaseId + '-bootstrap-recovery';
const invoiceBootstrapAdapter = Object.freeze({
  archived: 'fbf177ca025a366b6a700f8b989ad80af2ad7bfbc70cfcddf919484d6b7f6c62',
  successor: '23be2c6876616ace329245e3b1c472534ca1677292632b96c049a14b1e6861fa',
  finalDevee: '9e3067ebf90831ec3497df4820d8abb529c8f0814efb110160b9fdc63f801158',
});
const invoiceProfileBuild = {
  runId: 47024306828,
  dispatcher: '1cb9685630df36c413be36bda415f74fd4a6bfbc',
  workflowBlob: 'dd1f40249a0658e0fb012f580df2978e4f8e12f5',
  archiveId: 15681775923,
  archiveDigest: 'sha256:f71f829e50303f62a92007ee62f8c6f138f64e0602030630010a468aecbdfd79',
  receiptDigest: '0341088a66c624f8857ad4b54bb21c685a38eccc36ca0e3d3d7920e6a867928b',
  createdAt: '2026-12-03T02:59:26.036Z',
};

const stemFixedUnitArchive = Object.freeze({
  runId: 48220652453,
  archiveId: 16245197891,
  archiveDigest: 'sha256:d4432b4c0d484d298902cf9178f0ea89318c1aa5cdaad8996bbaac8cdfc7f6f6',
  expiresAt: '2026-12-16T03:31:12Z',
  receiptDigest: '3b7c153e7df5aeb4cb4852c2a5f4337baed079a6e98bc601701ad28024b4fa2e',
  manifestHash: '48eeec8a5ddcb2078139b10b31fa17c6a0c92689c9a8dd540b413424d7922c0b',
  controller: '7a46d5003dcd9f0800078430eaefb4e706edb6c1',
  workflowBlob: '0d6989e63a908e1d1c617a96d251dc80bb80fa18',
  releaseId: 'rapid-958a485315cc-stem-fixed-unit',
  candidate: '958a485315cc24d7f056462eac659ebb4825e06e',
  journalTail: 'c24bf4af5663fcd9e4aa22bb7f1f34acd347000103f7b2b871574bce09b07680',
});

const monthlyOfficeWorkbookArchive = Object.freeze({
  runId: 48329706056,
  dispatcher: 'dcfa3177ac32b8cdcba19bc4302f6309a94ee2a5',
  controller: '74d14fd216c2e7265d643bad846938e3a17b61b4',
  workflowBlob: '0d6989e63a908e1d1c617a96d251dc80bb80fa18',
  archiveId: 16299316195,
  archiveDigest: 'sha256:b106a5d2a540cf2dad4ab52c7a2b83339976c2e480ff47f7cbab8a4afe7103ba',
  expiresAt: '2026-12-16T15:03:31Z',
  manifestHash: 'a51adc064648ab2c4ecae162d0bd04d051c93cdbee77f4c2a283a32abe2872a0',
  receiptDigest: '87b0839ac99d9ea1af9e87414f15b08bbb90f340f1185e0bffdf01de22a851d1',
  journalTail: '4046d2fb00a311228b22c25175084d5aa901e689b591a0ed2280d0fa14d33830',
});
const dashboardObservationArchive = Object.freeze({
  runId: 48412098896,
  failedRunId: 48449351581,
  dispatcher: '7f2ec92f877fd56d82f6dd9d94df34b866f45366',
  controller: 'c46096d6887771660fc69c91818c26858e152956',
  workflowBlob: 'b0e9f9f2688c27c3d95fe5de3df9a4d23c2698e0',
  archiveId: 16339781153,
  archiveDigest: 'sha256:037b9f32f6bb529ef01602ef135760d7790b05fa656fea1305213939b6f7787d',
  expiresAt: '2026-12-16T21:48:34Z',
  manifestHash: '928223532803ef6c2faab011865b66a74e5dbe846cc6a577b5b3c9af642b9a95',
  receiptDigest: 'c89634360aff38056cbf231b0db6c3eef782f6b7ab3f6d5538cd459af703bcc8',
  rollbackId: 8428553535,
  journalTail: '5704536dce7e84329d018e56919c4bc60539b284ce6d93f2dd2b87b814906cb9',
  stagedDeployment: 'dpl_GJBb9voETuhJCVYiFKMPwR1s4eu7',
});

export function fxBuildAdoptionRunId(manifest) {
  if (manifest.releaseId === updatesRecoveryId) return updatesQualityRun;
  if (manifest.releaseId === dashboardObservationRecoveryReleaseId) return dashboardObservationArchive.runId;
  if (manifest.releaseId === monthlyOfficeWorkbookRecoveryReleaseId) return monthlyOfficeWorkbookArchive.runId;
  if ([stemFixedUnitSuccessorId, stemFixedPaymentLayoutReleaseId].includes(manifest.releaseId)) return stemFixedUnitArchive.runId;
  if (isStaffPaymentStageRecovery(manifest)) return staffPaymentStageRecovery.qualityRun;
  if (isFxRuntimeContinuationBuildAdoption(manifest)) return stemProductionOriginal.runId;
  if (isStemProductionSuccessor(manifest)) return stemProductionOriginal.runId;
  if (manifest.releaseId === stemChargeSuccessorReleaseId) return stemChargeOriginal.runId;
  if (manifest.releaseId === successorReleaseId) return original.runId;
  if ([invoiceProfileSuccessorReleaseId, invoiceBootstrapSuccessorReleaseId, invoiceFinalDeveeSuccessorReleaseId].includes(manifest.releaseId)) return invoiceProfileBuild.runId;
  return null;
}
export const isFxBuildAdoption = manifest => fxBuildAdoptionRunId(manifest) !== null;

export function sameRecoveredFxBuild(receipt, manifest) {
  if (manifest.releaseId === updatesRecoveryId) return sameUpdatesBuild(receipt, manifest);
  if (manifest.releaseId === dashboardObservationRecoveryReleaseId) {
    return isDashboardReporterContinuation(manifest) && digest(receipt) === dashboardObservationArchive.receiptDigest;
  }
  if (manifest.releaseId === monthlyOfficeWorkbookRecoveryReleaseId) {
    return isMonthlyOfficeReporterContinuation(manifest) && digest(receipt) === monthlyOfficeWorkbookArchive.receiptDigest;
  }
  if ([stemFixedUnitSuccessorId, stemFixedPaymentLayoutReleaseId].includes(manifest.releaseId)) return manifest.candidate?.sha === stemFixedUnitArchive.candidate
    && digest(receipt) === stemFixedUnitArchive.receiptDigest;
  if (isStaffPaymentStageRecovery(manifest)) return digest(receipt) === staffPaymentStageRecovery.buildReceiptDigest;
  if (isFxRuntimeContinuationBuildAdoption(manifest)) {
    return digest(receipt) === stemProductionOriginal.buildReceiptDigest
      && receipt.candidateSha === manifest.candidate.sha && receipt.sourceDigest === manifest.candidate.sourceDigest
      && receipt.lockDigest === manifest.candidate.lockDigest && receipt.buildId === manifest.build?.buildId
      && receipt.node === manifest.build?.node && receipt.qualityPassed === true && receipt.performancePassed === true;
  }
  if (isStemProductionSuccessor(manifest)) {
    return sameStemProductionSuccessor(manifest) && digest(receipt) === stemProductionOriginal.buildReceiptDigest;
  }
  if (manifest.releaseId === stemChargeSuccessorReleaseId) {
    return sameStemChargeSuccessor(manifest) && digest(receipt) === stemChargeOriginal.buildReceiptDigest;
  }
  if (!isFxBuildAdoption(manifest)) return false;
  const bootstrapRecovery = manifest.releaseId === invoiceBootstrapSuccessorReleaseId;
  const finalDeveeRecovery = manifest.releaseId === invoiceFinalDeveeSuccessorReleaseId;
  const invoice = bootstrapRecovery || finalDeveeRecovery || manifest.releaseId === invoiceProfileSuccessorReleaseId;
  const source = invoice ? invoiceProfileOriginal : original;
  if (manifest.controllerSha === source.controller) return false;
  // Preserve all archived application and authorization inputs. The bootstrap
  // successor may also bind the exact recovery adapter and its original job receipt.
  const before = { ...manifest, releaseId: source.releaseId, controllerSha: source.controller,
    createdAt: invoice ? invoiceProfileBuild.createdAt : '2026-11-30T15:51:38.543Z' };
  if (bootstrapRecovery) {
    if (before.prerequisites?.adapterDigest !== invoiceBootstrapAdapter.successor) return false;
    const { deveeBootstrapAdoption, ...plan } = before.prerequisites.plan;
    if (deveeBootstrapAdoption?.jobId !== invoiceBootstrapReference.id || !Number.isSafeInteger(deveeBootstrapAdoption.receiptId)
      || deveeBootstrapAdoption.receiptId <= 0 || Object.keys(deveeBootstrapAdoption).length !== 2) return false;
    before.prerequisites = { ...before.prerequisites, adapterDigest: invoiceBootstrapAdapter.archived, plan };
  }
  if (finalDeveeRecovery) {
    if (before.prerequisites?.adapterDigest !== invoiceBootstrapAdapter.finalDevee) return false;
    const { deveePromotionAdoptionReceiptId, ...plan } = before.prerequisites.plan;
    if (!Number.isSafeInteger(deveePromotionAdoptionReceiptId) || deveePromotionAdoptionReceiptId <= 0) return false;
    before.prerequisites = { ...before.prerequisites, adapterDigest: invoiceBootstrapAdapter.archived, plan };
  }
  return digest(before) === source.manifestHash && digest(receipt) === (invoice ? invoiceProfileBuild.receiptDigest : receiptDigest);
}

function matchesStemFixedArchive(archive, pin) {
  return archive.id === pin.archiveId && archive.name === 'rapid-build-' + pin.runId
    && archive.digest === pin.archiveDigest && archive.workflow_run?.id === pin.runId
    && archive.workflow_run.head_sha === pin.controller && archive.expired === false && Date.parse(archive.expires_at) > Date.now();
}

export async function verifyFxBuildAdoption({ github, sourceManifest, manifest, build, run, jobs, workflowProof, controller }) {
  if (manifest.releaseId === updatesRecoveryId) return verifyUpdatesRecovery({ github, sourceManifest, manifest, build, run, workflowProof, controller });
  if (manifest.releaseId === dashboardObservationRecoveryReleaseId) {
    const pin = dashboardObservationArchive;
    const releaseId = DASHBOARD_REPORTER_RELEASE.releaseId;
    const original = { ...manifest, releaseId, controllerSha: pin.controller, createdAt: sourceManifest.createdAt,
      previous: { ...manifest.previous, observedAt: sourceManifest.previous.observedAt } };
    check(validateManifest(sourceManifest) === pin.manifestHash && digest(original) === pin.manifestHash
      && validateManifest(manifest) && sameRecoveredFxBuild(build, manifest)
      && git(controller, ['rev-parse', 'HEAD']) === manifest.controllerSha && manifest.controllerSha !== pin.controller
      && workflowProof.blobSha === pin.workflowBlob && run.id === pin.runId && run.head_sha === pin.dispatcher
      && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'success',
    'DASHBOARD_OBSERVATION_RECOVERY_SOURCE_CHANGED');
    const base = '/repos/' + targets().repository;
    const journal = new DeploymentJournal({ github: { ...github, candidateSha: manifest.candidate.sha },
      releaseId, manifestHash: pin.manifestHash, actorIds: [41898282] });
    const [archive, chain, failed] = await Promise.all([
      github.read(`${base}/actions/artifacts/${pin.archiveId}`), journal.read(),
      github.read(`${base}/actions/runs/${pin.failedRunId}`),
    ]);
    check(archive.id === pin.archiveId && archive.name === `rapid-build-${pin.runId}`
      && archive.digest === pin.archiveDigest && archive.workflow_run?.id === pin.runId
      && archive.workflow_run.head_sha === pin.dispatcher && archive.expired === false
      && archive.expires_at === pin.expiresAt && Date.parse(archive.expires_at) > Date.now(),
    'DASHBOARD_OBSERVATION_RECOVERY_ARCHIVE_CHANGED');
    const tail = chain.at(-1);
    const rollback = tail?.payload.data;
    const priorStage = chain.filter(row => row.payload.event === 'stage.result');
    const priorPromotion = chain.filter(row => row.payload.event === 'promote.result');
    check(failed.id === pin.failedRunId && failed.head_sha === pin.dispatcher && failed.run_attempt === 1
      && failed.status === 'completed' && failed.conclusion === 'failure'
      && tail?.id === pin.rollbackId && tail.payload.recordHash === pin.journalTail && tail.payload.event === 'rollback.result'
      && rollback?.outcome === 'applied' && rollback.result?.id === manifest.previous.deploymentId
      && priorStage.length === 1 && priorStage[0].payload.data.result?.id === pin.stagedDeployment
      && priorPromotion.length === 1 && priorPromotion[0].payload.data.result?.id === pin.stagedDeployment
      && pendingOperations(chain).length === 0 && !chain.some(row => row.payload.event === 'release.complete'),
    'DASHBOARD_OBSERVATION_RECOVERY_ROLLBACK_UNVERIFIED');
    return;
  }

  if (manifest.releaseId === monthlyOfficeWorkbookRecoveryReleaseId) {
    const pin = monthlyOfficeWorkbookArchive;
    const originalReleaseId = MONTHLY_OFFICE_REPORTER_RELEASE.releaseId;
    const original = { ...manifest, releaseId: originalReleaseId, controllerSha: pin.controller,
      createdAt: sourceManifest.createdAt, previous: { ...manifest.previous, observedAt: sourceManifest.previous.observedAt } };
    check(validateManifest(sourceManifest) === pin.manifestHash && digest(original) === pin.manifestHash
      && validateManifest(manifest) && sameRecoveredFxBuild(build, manifest)
      && git(controller, ['rev-parse', 'HEAD']) === manifest.controllerSha && manifest.controllerSha !== pin.controller
      && workflowProof.blobSha === pin.workflowBlob && run.id === pin.runId && run.head_sha === pin.dispatcher
      && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'failure',
    'MONTHLY_OFFICE_WORKBOOK_RECOVERY_SOURCE_CHANGED');
    const journal = new DeploymentJournal({ github: { ...github, candidateSha: MONTHLY_OFFICE_REPORTER_RELEASE.candidate.sha },
      releaseId: originalReleaseId, manifestHash: pin.manifestHash, actorIds: [41898282] });
    const [archive, chain] = await Promise.all([
      github.read(`/repos/${targets().repository}/actions/artifacts/${pin.archiveId}`), journal.read(),
    ]);
    check(chain.at(-1)?.payload.recordHash === pin.journalTail && pendingOperations(chain).length === 0,
      'MONTHLY_OFFICE_WORKBOOK_RECOVERY_HISTORY_CHANGED');
    check(archive.id === pin.archiveId && archive.name === `rapid-build-${pin.runId}`
      && archive.digest === pin.archiveDigest && archive.workflow_run?.id === pin.runId
      && archive.workflow_run.head_sha === pin.dispatcher && archive.expired === false
      && archive.expires_at === pin.expiresAt && Date.parse(archive.expires_at) > Date.now(),
    'MONTHLY_OFFICE_WORKBOOK_RECOVERY_ARCHIVE_CHANGED');
    return;
  }

  if (manifest.releaseId === stemFixedPaymentLayoutReleaseId) {
    const pin = stemFixedUnitArchive;
    // The replacement narrows the Salesforce prerequisite to the reviewed LWC bundle.
    // Its archived application, build and baseline identity fields still match.
    const original = { ...manifest, releaseId: pin.releaseId, controllerSha: pin.controller, createdAt: sourceManifest.createdAt,
      previous: { ...manifest.previous, observedAt: sourceManifest.previous.observedAt }, prerequisites: sourceManifest.prerequisites };
    check(validateManifest(sourceManifest) === pin.manifestHash && digest(original) === pin.manifestHash
      && validateManifest(manifest) && sameRecoveredFxBuild(build, manifest)
      && git(controller, ['rev-parse', 'HEAD']) === manifest.controllerSha
      && ![pin.controller, stemFixedQatOriginal.controller].includes(manifest.controllerSha)
      && workflowProof.blobSha === pin.workflowBlob && run.id === pin.runId && run.head_sha === pin.controller && run.run_attempt === 1,
    'STEM_FIXED_PAYMENT_LAYOUT_BUILD_CHANGED');
    const [archive, closure] = await Promise.all([
      github.read('/repos/' + targets().repository + '/actions/artifacts/' + pin.archiveId),
      readStemFixedQatClosure({ github, manifest }),
    ]);
    check(matchesStemFixedArchive(archive, pin) && archive.expires_at === pin.expiresAt,
      'STEM_FIXED_UNIT_RECOVERY_ARCHIVE_CHANGED');
    check(closure.receipt?.id === manifest.prerequisites.plan.stemFixedPaymentLayoutClosureId
      && validateManifest(closure.prior) === stemFixedQatOriginal.manifestHash && digest(closure.build) === digest(build),
    'STEM_FIXED_PAYMENT_LAYOUT_CLOSURE_REQUIRED');
    return;
  }

  if (manifest.releaseId === stemFixedUnitSuccessorId) {
    const pin = stemFixedUnitArchive;
    const { stemFixedPreQatClosureId: closureId, ...plan } = manifest.prerequisites.plan;
    const original = { ...manifest, releaseId: pin.releaseId, controllerSha: pin.controller, createdAt: sourceManifest.createdAt,
      previous: { ...manifest.previous, observedAt: sourceManifest.previous.observedAt },
      prerequisites: { ...manifest.prerequisites, plan } };
    check(validateManifest(sourceManifest) === pin.manifestHash && digest(original) === pin.manifestHash
      && validateManifest(manifest) && sameRecoveredFxBuild(build, manifest)
      && git(controller, ['rev-parse', 'HEAD']) === manifest.controllerSha && manifest.controllerSha !== pin.controller
      && workflowProof.blobSha === pin.workflowBlob && run.id === pin.runId && run.head_sha === pin.controller && run.run_attempt === 1,
    'STEM_FIXED_UNIT_RECOVERY_BUILD_CHANGED');
    const journal = new DeploymentJournal({ github: { ...github, candidateSha: pin.candidate },
      releaseId: pin.releaseId, manifestHash: pin.manifestHash, actorIds: [41898282, 265701760] });
    const [archive, chain] = await Promise.all([
      github.read('/repos/' + targets().repository + '/actions/artifacts/' + pin.archiveId), journal.read(),
    ]);
    check(matchesStemFixedArchive(archive, pin), 'STEM_FIXED_UNIT_RECOVERY_ARCHIVE_CHANGED');
    const closure = chain.at(-1);
    check(closure?.id === closureId && closure.creator?.id === 41898282 && closure.payload.previousHash === pin.journalTail
      && closure.payload.event === 'prerequisites.result' && closure.payload.data.outcome === 'not_applied'
      && closure.payload.data.reason === 'checkpoint_rejected_before_qat_submission'
      && pendingOperations(chain).length === 0, 'STEM_FIXED_UNIT_RECOVERY_CLOSURE_REQUIRED');
    return;
  }

  if (isStaffPaymentStageRecovery(manifest)) {
    const pin = staffPaymentStageRecovery;
    check(validateManifest(sourceManifest) === pin.originalManifest && validateManifest(manifest)
      && digest(sourceManifest.build) === digest(manifest.build) && sameRecoveredFxBuild(build, manifest)
      && git(controller, ['rev-parse', 'HEAD']) === manifest.controllerSha
      && workflowProof.blobSha === pin.qualityWorkflowBlob && run.id === pin.qualityRun
      && run.head_sha === pin.originalController && run.run_attempt === 1, 'FX_BUILD_ADOPTION_SOURCE_CHANGED');
    const archive = await github.read('/repos/' + targets().repository + '/actions/artifacts/' + pin.archiveId);
    check(archive.id === pin.archiveId && archive.name === 'rapid-build-' + pin.qualityRun
      && archive.digest === pin.archiveDigest && archive.workflow_run?.id === pin.qualityRun
      && archive.workflow_run.head_sha === pin.originalController && archive.expired === false
      && Date.parse(archive.expires_at) > Date.now(), 'FX_BUILD_ADOPTION_NATIVE_ARCHIVE_CHANGED');
    return;
  }
  if (isFxRuntimeContinuationBuildAdoption(manifest)) {
    const pinned = stemProductionOriginal;
    check(validateManifest(sourceManifest) === pinned.manifestHash && validateManifest(manifest)
      && digest(sourceManifest.candidate) === digest(manifest.candidate)
      && digest(sourceManifest.build) === digest(manifest.build)
      && digest(sourceManifest.moduleInventory) === digest(manifest.moduleInventory)
      && sameRecoveredFxBuild(build, manifest) && git(controller, ['rev-parse', 'HEAD']) === manifest.controllerSha
      && workflowProof.blobSha === pinned.workflowBlob && run.id === pinned.runId && run.head_sha === pinned.dispatcher,
    'FX_BUILD_ADOPTION_SOURCE_CHANGED');
    const [archive, history] = await Promise.all([
      github.read(`/repos/${targets().repository}/actions/artifacts/${pinned.archiveId}`),
      readStemProductionHistory(github),
    ]);
    check(history.receipt && digest(history.prior) === pinned.manifestHash && digest(history.build) === digest(build),
      'FX_BUILD_ADOPTION_TERMINAL_CLOSURE_REQUIRED');
    // Reuse the existing native closure verifier without adopting that release's
    // stage or its authorization. This synthetic descriptor is only a locator.
    const plan = { ...history.prior.prerequisites.plan };
    delete plan.deveeBootstrapAdoption;
    const closureLocator = { ...history.prior, releaseId: 'rapid-61b883c04f0e-stem-charge-protected-stage-production-recovery',
      controllerSha: manifest.controllerSha, prerequisites: { ...history.prior.prerequisites, adapterDigest: '0'.repeat(64),
        plan: { ...plan, stemProductionClosureId: history.receipt.id } } };
    const verified = await readStemProductionRecovery({ github, manifest: closureLocator });
    check(verified.receipt?.id === history.receipt.id && digest(verified.build) === digest(build),
      'FX_BUILD_ADOPTION_TERMINAL_CLOSURE_REQUIRED');
    check(archive.id === pinned.archiveId && archive.digest === pinned.archiveDigest && archive.name === `rapid-build-${pinned.runId}`
      && archive.workflow_run?.id === pinned.runId && archive.workflow_run.head_sha === pinned.dispatcher
      && archive.expired === false && archive.expires_at === pinned.expiresAt && Date.parse(archive.expires_at) > Date.now(),
    'FX_BUILD_ADOPTION_NATIVE_ARCHIVE_CHANGED');
    return;
  }
  if (isStemProductionSuccessor(manifest)) {
    const pinned = stemProductionOriginal;
    check(validateManifest(sourceManifest) === pinned.manifestHash && validateManifest(manifest)
      && sameRecoveredFxBuild(build, manifest) && git(controller, ['rev-parse', 'HEAD']) === manifest.controllerSha
      && workflowProof.blobSha === pinned.workflowBlob && run.id === pinned.runId && run.head_sha === pinned.dispatcher,
    'FX_BUILD_ADOPTION_SOURCE_CHANGED');
    const [archive, recovered] = await Promise.all([
      github.read(`/repos/${targets().repository}/actions/artifacts/${pinned.archiveId}`),
      readStemProductionRecovery({ github, manifest }),
    ]);
    check(digest(recovered.build) === digest(build), 'FX_BUILD_ADOPTION_TERMINAL_CLOSURE_REQUIRED');
    check(archive.id === pinned.archiveId && archive.digest === pinned.archiveDigest && archive.name === `rapid-build-${pinned.runId}`
      && archive.workflow_run?.id === pinned.runId && archive.workflow_run.head_sha === pinned.dispatcher
      && archive.expired === false && archive.expires_at === pinned.expiresAt && Date.parse(archive.expires_at) > Date.now(),
    'FX_BUILD_ADOPTION_NATIVE_ARCHIVE_CHANGED');
    return;
  }
  if (manifest.releaseId === stemChargeSuccessorReleaseId) {
    return verifyStemChargeBuildAdoption({ github, sourceManifest, manifest, build, run, workflowProof, controller });
  }
  if ([invoiceProfileSuccessorReleaseId, invoiceBootstrapSuccessorReleaseId, invoiceFinalDeveeSuccessorReleaseId].includes(manifest.releaseId)) {
    const pinned = invoiceProfileBuild;
    check(validateManifest(sourceManifest) === invoiceProfileOriginal.manifestHash && validateManifest(manifest)
      && sameRecoveredFxBuild(build, manifest) && git(controller, ['rev-parse', 'HEAD']) === manifest.controllerSha
      && workflowProof.blobSha === pinned.workflowBlob && run.id === pinned.runId && run.head_sha === pinned.dispatcher,
    'FX_BUILD_ADOPTION_SOURCE_CHANGED');
    const [archive, closure] = await Promise.all([
      github.read(`/repos/${targets().repository}/actions/artifacts/${pinned.archiveId}`), readInvoiceProfileClosure(github),
    ]);
    check(closure.receipt && digest(closure.manifest) === invoiceProfileOriginal.manifestHash, 'FX_BUILD_ADOPTION_TERMINAL_CLOSURE_REQUIRED');
    if (manifest.releaseId === invoiceBootstrapSuccessorReleaseId) {
      const preserved = await readInvoiceBootstrapClosure(github);
      check(preserved.receipt?.id === manifest.prerequisites.plan.deveeBootstrapAdoption.receiptId
        && digest(preserved.manifest) === invoiceBootstrapOriginal.manifestHash, 'FX_BUILD_ADOPTION_DEVEE_BOOTSTRAP_CLOSURE_REQUIRED');
    }
    if (manifest.releaseId === invoiceFinalDeveeSuccessorReleaseId) {
      const preserved = await readInvoiceFinalDeveeClosure(github);
      check(preserved.receipt?.id === manifest.prerequisites.plan.deveePromotionAdoptionReceiptId
        && digest(preserved.manifest) === invoiceFinalDeveeOriginal.manifestHash, 'FX_BUILD_ADOPTION_FINAL_DEVEE_CLOSURE_REQUIRED');
    }
    check(archive.id === pinned.archiveId && archive.digest === pinned.archiveDigest && archive.name === `rapid-build-${pinned.runId}`
      && archive.workflow_run?.id === pinned.runId && archive.workflow_run.head_sha === pinned.dispatcher
      && archive.expired === false && Date.parse(archive.expires_at) > Date.now(), 'FX_BUILD_ADOPTION_NATIVE_ARCHIVE_CHANGED');
    return;
  }
  check(validateManifest(sourceManifest) === original.manifestHash && validateManifest(manifest)
    && sameRecoveredFxBuild(build, manifest) && git(controller, ['rev-parse', 'HEAD']) === manifest.controllerSha
    && workflowProof.blobSha === '6efe087314275cc1c4848f8d189007d98d10bdfb',
  'FX_BUILD_ADOPTION_SOURCE_CHANGED');

  const journal = new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.manifestHash,
    actorIds: [original.actorId, original.botId] });
  const repo = '/repos/' + targets().repository;
  const [archive, chain] = await Promise.all([github.read(repo + '/actions/artifacts/' + archiveId), journal.read()]);
  const { receipt } = verifyOriginal({ run, jobs, chain });
  check(receipt && digest(chain.find(record => record.payload.event === 'build.passed')?.payload.data) === receiptDigest,
    'FX_BUILD_ADOPTION_TERMINAL_CLOSURE_REQUIRED');
  check(archive.id === archiveId && archive.digest === archiveDigest && archive.name === 'rapid-build-' + original.runId
    && archive.workflow_run?.id === original.runId && archive.workflow_run.head_sha === original.dispatcher
    && archive.expired === false && Date.parse(archive.expires_at) > Date.now(), 'FX_BUILD_ADOPTION_NATIVE_ARCHIVE_CHANGED');
}

const stemProductionReadyDigest = '6f8e223d51a6bb66940df6e8f3c8103a7152a42abcd139cd2072ba70cfdc8be2';

export function stemProductionStageReceipt(manifest, result) {
  const original = stemProductionOriginal;
  const closureReceiptId = manifest.prerequisites?.plan?.stemProductionClosureId;
  check(sameStemProductionSuccessor(manifest) && Number.isSafeInteger(closureReceiptId) && closureReceiptId > 0
    && result?.state === 'READY' && digest(result) === stemProductionReadyDigest, 'STEM_PRODUCTION_STAGE_CHANGED');
  return {
    operationId: `${manifest.releaseId}-stage-adoption`, outcome: 'applied', result,
    adoption: { kind: 'stem_production_stage_adoption', closureReceiptId, originalRunId: original.runId,
      originalStageResultDigest: original.stagedResultDigest },
  };
}

export function assertStemProductionStageReceipt(manifest, stage) {
  check(stage && digest(stage) === digest(stemProductionStageReceipt(manifest, stage.result)),
    'STEM_PRODUCTION_STAGE_ADOPTION_REQUIRED');
  return stage.result;
}
