import { isStaffPaymentStageRecovery, staffPaymentStageRecovery } from './staff-payment-cutover-policy.mjs';
import { digest, git, requireCondition as check, targets, validateManifest } from './contract.mjs';
import { original, verifyOriginal } from './fx-vercel-terminal-closure.mjs';
import { DeploymentJournal } from './journal.mjs';
import { sameStemChargeSuccessor, stemChargeOriginal, stemChargeSuccessorReleaseId, verifyStemChargeBuildAdoption } from './stem-charge-bootstrap-recovery.mjs';
import { isStemProductionSuccessor, readStemProductionHistory, readStemProductionRecovery, sameStemProductionSuccessor, stemProductionOriginal } from './stem-production-resumption.mjs';
import { usesTradeFxRuntimeContinuation } from './trade-fx-runtime-profile.mjs';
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

export function fxBuildAdoptionRunId(manifest) {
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

export async function verifyFxBuildAdoption({ github, sourceManifest, manifest, build, run, jobs, workflowProof, controller }) {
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
