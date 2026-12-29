import { buyerFingerprint, stagePackage } from './buyer-invoice-assignment.mjs';
import { isBuyerAssignment } from '../salesforce-invoice-app-placement.mjs';
import { readFileSync } from 'node:fs';
import { assertSalesforceProductionSettingCompatibility, loadReviewedSalesforcePlan } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { safeProjectFile } from '../salesforce-reviewed-release.mjs';
import { reviewedNomBOAuthRegistration } from '../salesforce-nom-b-oauth-registration.mjs';
import { reviewedNomBPilotFixtureScope } from '../salesforce-nom-b-fixture-scope.mjs';
import { digest, git, isDigest, isSha, requireCondition as check } from './contract.mjs';
import { FCOS_CONNECTION_POLICY } from '../../../config/fcosConnections.js';
import { NOM_B_BRIDGE_CANDIDATE, NOM_B_REPAIRED_SCHEMA, NOM_B_QAT_CONTINUATION, isNomBRepairedSchemaCandidate, verifyNomBSchemaSandboxPlan } from './outlook-nom-b-schema-sandbox-plan.mjs';
import { nomBProductionEvidence } from './outlook-nom-b-production-evidence.mjs';
import { nomBOutlookProof } from './outlook-nom-b-production-pilot-proof.mjs';

export const salesforceMetadataManifestKind = 'fcos-salesforce-metadata-release/v1';
const manifestKeys = ['kind', 'releaseId', 'candidateSha', 'controllerSha', 'liveAppSha', 'priorMirror',
  'manifestPath', 'reviewPath', 'reviewedFingerprint', 'ownedSourceSha256', 'convertedPackageSha256'];
const mirrorKeys = ['pullRequest', 'commit', 'ownedSourceSha256'];
export const proformaEmailSandboxRecovery = Object.freeze({
  failedProductionRunId: 48744361375,
  sandboxRunId: 48742850618,
  sandboxReceiptId: 8466051142,
  candidateSha: '8edd51947789dc5ce08893ec978d0d0702d0f0b0',
  controllerSha: 'a415c8b9f7cd6f3582b3ad0f1d4da04cb3e1b076',
  releaseId: 'proforma-email-snapshot-fixture-dec11',
  recoveryReleaseId: 'proforma-email-snapshot-production-recovery-dec11',
  manifestHash: '70e5ecac707650398fad485ffa6e4b046d6577f37440d4afa63201597b2d34de',
});

export const invoiceOverviewSandboxRecovery = Object.freeze({
  releaseId: 'invoicing-overview-dec14-e88a39e8',
  recoveryReleaseId: 'invoicing-overview-dec14-protected-recovery',
  controllerSha: '9f5b9e943a275e33e4af70f9617cd0bbd1cb708b',
  candidateSha: 'e88a39e81ece96dc7a12391f5dcf9fc7eaf136d7',
  originalLiveAppSha: '226cfb8a5b0974f35bfb313970ab57f58376631a',
  liveAppSha: 'd05e9afc9b3013c4e804df94094f63cc1d361644',
  manifestHash: 'c20430e1f6b25f42e4fc3df8f0c637a20d69b85f7cb4dfcd012e5f262234713f',
  sandboxReceiptId: 8526023028,
  sandboxRunId: 49215708124,
  originalProductionCheckSince: '2026-12-14T04:55:55Z',
});

export const elektraSandboxRecovery = Object.freeze({
  releaseId: 'elektra-bdn-native-projection-after-outlook-third-cleanup',
  recoveryReleaseId: 'elektra-bdn-native-projection-after-app-promotion',
  controllerSha: '1f3291c62a5387aa0143c150c5971025797bf138',
  candidateSha: '239f2a02c9cd1fc4af76985ee3165069dd7b2715',
  originalLiveAppSha: '68f709ee89bb002eb5e75bc378c07d1bfb057dac',
  liveAppSha: '59882ea38f608fe89ee5cd234f34ce631dee1e4b',
  manifestHash: 'fa08059422c53af876c6e02131898bf86f837e45e265d9dbafcc8729ced9c109',
  sandboxReceiptId: 8656028661,
  sandboxRunId: 50242369441,
  failedProductionRunId: 50243384694,
  retiredProductionRunId: 50257711531,
  retiredManifestHash: 'a9343288f0dce9c1d1bbd00221632721a2f36ace0f05efb76b381020d455c165',
  originalDispatcherSha: '355fddc57032e50ae74cc0a738d0fdee495ca964',
});

export function assertOriginalSalesforceProductionAbsent(history, originalTitle) {
  const records = history?.workflow_runs;
  check(Array.isArray(records) && history.total_count === records.length
    && new Set(records.map(run => run.id)).size === records.length
    && records.every(run => typeof run.display_title === 'string' && run.display_title !== originalTitle),
  'SALESFORCE_METADATA_ORIGINAL_PRODUCTION_RUN_PRESENT_OR_UNVERIFIED');
}

const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const releaseId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{7,119}$/u.test(value);
const metadataPath = (path, extension) => typeof path === 'string' && path.length < 256
  && /^[A-Za-z0-9._/-]+$/u.test(path) && path.endsWith(extension)
  && path.split('/').every(part => part && part !== '.' && part !== '..');
const supportedComponents = /^(?:ApexClass|ApexPage|FlexiPage|Layout|LightningComponentBundle|PermissionSet):[^\r\n]+$/u;

// Every varying value is data. The activated controller is supplied separately
// by the protected handover reader, never selected by the candidate checkout.
export function verifySalesforceMetadataReleasePlan({ manifest, manifestHash, activeController, candidateSha }) {
  const adopting = Object.hasOwn(manifest || {}, 'adoptedSandbox');
  const probing = Object.hasOwn(manifest || {}, 'sandboxPreflightOnly');
  const nomBSchema = Object.hasOwn(manifest || {}, 'nomBSchemaSandbox');
  const continuation = Object.hasOwn(manifest || {}, 'nomBQatContinuation');
  const nomBProduction = Object.hasOwn(manifest || {}, 'nomBProduction');
  const keys = [...manifestKeys, ...(adopting ? ['adoptedSandbox'] : []), ...(probing ? ['sandboxPreflightOnly'] : []),
    ...(nomBSchema ? ['nomBSchemaSandbox'] : []), ...(continuation ? ['nomBQatContinuation'] : []),
    ...(nomBProduction ? ['nomBProduction'] : [])];
  check(exactKeys(manifest, keys) && (!probing || (manifest.sandboxPreflightOnly === true && !adopting))
    && manifest.kind === salesforceMetadataManifestKind
    && releaseId(manifest.releaseId) && isSha(activeController) && manifest.controllerSha === activeController
    && isSha(candidateSha) && manifest.candidateSha === candidateSha && isSha(manifest.liveAppSha)
    && isDigest(manifestHash) && digest(manifest) === manifestHash
    && isDigest(manifest.reviewedFingerprint) && isDigest(manifest.ownedSourceSha256) && isDigest(manifest.convertedPackageSha256)
    && metadataPath(manifest.manifestPath, '.xml') && metadataPath(manifest.reviewPath, '.json'),
  'SALESFORCE_METADATA_RELEASE_PLAN_CHANGED');
  check(!continuation || (nomBSchema && exactKeys(manifest.nomBQatContinuation, ['originalRun', 'originalClosure', 'qatDiagnostic'])
    && ['originalRun', 'originalClosure', 'qatDiagnostic'].every(key => manifest.nomBQatContinuation[key] === NOM_B_QAT_CONTINUATION[key])), 'SALESFORCE_NOM_B_CONTINUATION_REFUSED');
  if (nomBProduction) {
    const pins = nomBProductionEvidence;
    const { nomBProduction: proof, ...sandbox } = manifest;
    check(nomBSchema && continuation && !adopting && !probing
      && manifest.releaseId === pins.releaseId && activeController !== pins.controllerSha
      && exactKeys(proof, ['sandboxReceiptId', 'outlookReceiptId', 'outlookPayloadHash'])
      && proof.sandboxReceiptId === pins.sandboxReceiptId
      && proof.outlookReceiptId === nomBOutlookProof.receiptId && proof.outlookPayloadHash === nomBOutlookProof.payloadHash
      && digest({ ...sandbox, releaseId: pins.sourceSandboxReleaseId, controllerSha: pins.controllerSha }) === pins.sandboxManifestHash,
    'SALESFORCE_NOM_B_PRODUCTION_PLAN_REFUSED');
  }
  if (nomBSchema) {
    const schema = manifest.nomBSchemaSandbox;
    const repaired = schema?.bridgeSourceSha === NOM_B_REPAIRED_SCHEMA.candidateSha;
    check(!adopting && !probing
      && exactKeys(schema, ['bridgeSourceSha', 'bootstrapManifestSha256', 'convertedBootstrapSha256'])
      && ['bootstrapManifestSha256', 'convertedBootstrapSha256'].every(key => isDigest(schema[key]))
      && (repaired
        ? (continuation ? manifest.candidateSha === NOM_B_QAT_CONTINUATION.candidateSha
          && manifest.reviewedFingerprint === NOM_B_QAT_CONTINUATION.reviewedFingerprint
          && manifest.convertedPackageSha256 === NOM_B_QAT_CONTINUATION.convertedPackageSha256
          && manifest.ownedSourceSha256 === NOM_B_QAT_CONTINUATION.sourceTreeHash
          && manifest.liveAppSha === NOM_B_QAT_CONTINUATION.liveAppSha
          : isNomBRepairedSchemaCandidate(manifest.candidateSha)
          && manifest.reviewedFingerprint === NOM_B_REPAIRED_SCHEMA.reviewedFingerprint
          && manifest.convertedPackageSha256 === NOM_B_REPAIRED_SCHEMA.convertedPackageSha256
          && manifest.ownedSourceSha256 === NOM_B_REPAIRED_SCHEMA.sourceTreeHash)
          && ['manifestPath', 'reviewPath'].every(key => manifest[key] === NOM_B_REPAIRED_SCHEMA[key])
          && schema.bootstrapManifestSha256 === NOM_B_REPAIRED_SCHEMA.bootstrapSha256
          && schema.convertedBootstrapSha256 === NOM_B_REPAIRED_SCHEMA.convertedBootstrapSha256
          && (nomBProduction || manifest.releaseId === (continuation ? 'nom-b-qat-invoice-fixture-continuation-dec21' : 'nom-b-pilot-schema-fixture-recovery-dec20'))
          && manifest.priorMirror?.pullRequest === 9
          && manifest.priorMirror.commit === (continuation ? '21466e6ce8ee823026f93fc0f8d26c1caf8647a7' : '33784360eb00d57795fcf99c28c6daced8a30bf4')
          && (!continuation || manifest.priorMirror.ownedSourceSha256 === NOM_B_REPAIRED_SCHEMA.sourceTreeHash)
        : schema.bridgeSourceSha === NOM_B_BRIDGE_CANDIDATE && manifest.manifestPath === 'manifest/outlook-nom-b-pilot-bridge.xml'),
    'SALESFORCE_NOM_B_SCHEMA_PLAN_REFUSED');
  }
  const mirror = manifest.priorMirror;
  check(exactKeys(mirror, mirrorKeys) && Number.isSafeInteger(mirror.pullRequest) && mirror.pullRequest > 0
    && isSha(mirror.commit) && isDigest(mirror.ownedSourceSha256), 'SALESFORCE_METADATA_RELEASE_MIRROR_REQUIRED');
  let adoptedSandbox;
  if (adopting) {
    const { adoptedSandbox: reviewed, ...original } = manifest;
    if (exactKeys(reviewed, ['releaseId', 'controllerSha', 'manifestHash', 'sandboxReceiptId'])) {
      // This sandbox predates the FCOS application-only releases. Reconstruct its
      // exact original manifest while keeping the successor live check current.
      const acceptedInvoice = reviewed.sandboxReceiptId === 8476272332
        && reviewed.manifestHash === '98284287799e3dbf381d41214fcf519e3729747f69789a42b27ffaba51199e18'
        && manifest.releaseId === 'deprecated-invoice-status-accepted-dec13'
        && manifest.liveAppSha === '8de43093dec0e90f9293e8ea431124897349b812';
      const overview = invoiceOverviewSandboxRecovery;
      const acceptedOverview = manifest.releaseId === overview.recoveryReleaseId;
      if (acceptedOverview) {
        check(candidateSha === overview.candidateSha && manifest.liveAppSha === overview.liveAppSha
          && reviewed.releaseId === overview.releaseId && reviewed.controllerSha === overview.controllerSha
          && reviewed.manifestHash === overview.manifestHash && reviewed.sandboxReceiptId === overview.sandboxReceiptId
          && activeController !== overview.controllerSha, 'SALESFORCE_METADATA_RELEASE_RECOVERY_SOURCE_CHANGED');
      }
      const elektra = elektraSandboxRecovery;
      const acceptedElektra = manifest.releaseId === elektra.recoveryReleaseId;
      if (acceptedElektra) {
        check(candidateSha === elektra.candidateSha && manifest.liveAppSha === elektra.liveAppSha
          && reviewed.releaseId === elektra.releaseId && reviewed.controllerSha === elektra.controllerSha
          && reviewed.manifestHash === elektra.manifestHash && reviewed.sandboxReceiptId === elektra.sandboxReceiptId
          && activeController !== elektra.controllerSha, 'SALESFORCE_METADATA_RELEASE_RECOVERY_SOURCE_CHANGED');
      }
      const originalLiveAppSha = acceptedElektra ? elektra.originalLiveAppSha
        : acceptedOverview ? overview.originalLiveAppSha
        : acceptedInvoice ? 'aa715cdab5fedd6d9db501d2b0f00b8ca9dca393' : original.liveAppSha;
      const historical = { ...original, liveAppSha: originalLiveAppSha };
      check(releaseId(reviewed.releaseId) && reviewed.releaseId !== manifest.releaseId && isSha(reviewed.controllerSha)
        && Number.isSafeInteger(reviewed.sandboxReceiptId) && reviewed.sandboxReceiptId > 0
        && digest({ ...historical, releaseId: reviewed.releaseId, controllerSha: reviewed.controllerSha }) === reviewed.manifestHash,
      'SALESFORCE_METADATA_RELEASE_RECOVERY_SOURCE_CHANGED');
      adoptedSandbox = acceptedElektra ? elektra : { ...reviewed, ...(acceptedOverview && { sandboxRunId: overview.sandboxRunId,
        originalProductionCheckSince: overview.originalProductionCheckSince }) };
    } else {
      const anchor = proformaEmailSandboxRecovery;
      check(exactKeys(reviewed, ['failedProductionRunId', 'sandboxReceiptId', 'manifestHash'])
        && reviewed.failedProductionRunId === anchor.failedProductionRunId
        && reviewed.sandboxReceiptId === anchor.sandboxReceiptId && reviewed.manifestHash === anchor.manifestHash
        && manifest.releaseId === anchor.recoveryReleaseId && activeController !== anchor.controllerSha
        && candidateSha === anchor.candidateSha
        && digest({ ...original, releaseId: anchor.releaseId, controllerSha: anchor.controllerSha }) === anchor.manifestHash,
      'SALESFORCE_METADATA_RELEASE_RECOVERY_SOURCE_CHANGED');
      adoptedSandbox = anchor;
    }
  }
  return { releaseId: manifest.releaseId, manifestHash, candidateSha, controllerSha: activeController,
    liveAppSha: manifest.liveAppSha, manifestPath: manifest.manifestPath, reviewPath: manifest.reviewPath,
    reviewedFingerprint: manifest.reviewedFingerprint, ownedSourceSha256: manifest.ownedSourceSha256,
    convertedPackageSha256: manifest.convertedPackageSha256,
    priorMirror: { ...mirror }, ...(adoptedSandbox && { adoptedSandbox }), ...(probing && { sandboxPreflightOnly: true }),
    ...(nomBSchema && { nomBSchemaSandbox: { ...manifest.nomBSchemaSandbox } }),
    ...(continuation && { nomBQatContinuation: { ...manifest.nomBQatContinuation } }),
    ...(nomBProduction && { nomBProduction: { ...manifest.nomBProduction } }) };
}

export function salesforceSandboxEvidenceProof({ scope, sandbox, ownership }) {
  return digest({ kind: 'fcos-salesforce-sandbox-evidence/v1', manifestHash: scope.manifestHash,
    candidateSha: scope.candidateSha, controllerSha: scope.controllerSha, sandboxReceiptId: scope.sandboxReceiptId,
    runId: ownership.runId, dispatcherSha: ownership.dispatcherSha, handoverId: ownership.handoverId, sandbox });
}

export function assertSalesforceSandboxAvailable(records, scope) {
  check(!records.some(({ payload }) => payload?.kind === 'fcos_rapid_release_event'
    && payload.event === 'release.prepared' && payload.data?.adoptedSandboxReceiptId === scope.sandboxReceiptId
    && (payload.releaseId !== scope.releaseId || payload.manifestHash !== scope.manifestHash)),
  'SALESFORCE_METADATA_RELEASE_SANDBOX_ALREADY_CLAIMED');
}

// This is the ordinary schema-free lane. Other reviewed metadata operations
// retain their existing dedicated qualification and authorization paths.
export function verifyRoutineSalesforceMetadataScope(binding, plan) {
  const components = plan?.manifest;
  const buyer = Boolean(plan && isBuyerAssignment(plan));
  check(buyer === (binding.reviewedFingerprint === buyerFingerprint), 'BUYER_INVOICE_SCOPE_CHANGED');
  if (buyer) stagePackage(binding, 'devee');
  check(plan?.fingerprint === binding.reviewedFingerprint && plan.binding?.sourceTreeHash === binding.ownedSourceSha256
    && plan.finalInventory?.sourceTreeHash === binding.ownedSourceSha256
    && plan.binding?.baselineSourceTreeHash === binding.priorMirror.ownedSourceSha256,
  'SALESFORCE_METADATA_RELEASE_SOURCE_CHANGED');
  check(Array.isArray(components) && components.length > 0 && new Set(components).size === components.length
    && (components.every(component => supportedComponents.test(component))
      || reviewedNomBOAuthRegistration(components, plan.baselineInventory, plan.finalInventory)
      || reviewedNomBPilotFixtureScope(components, plan.baselineInventory, plan.finalInventory, plan.binding.testPlan))
    && !plan.review?.bootstrap && !plan.paymentLayoutPlacement && (!plan.invoiceAppPlacement || buyer)
    && Array.isArray(plan.binding.permissionSets) && plan.binding.permissionSets.length === 0
    && plan.binding.testPlan?.level === 'RunSpecifiedTests'
    && plan.binding.testPlan.tests?.length > 0 && plan.binding.testPlan.minimumTests > 0,
  'SALESFORCE_METADATA_RELEASE_SPECIALIZED_SCOPE');
  return plan;
}


export function loadRoutineSalesforceMetadataCandidate({ cwd, binding }) {
  check(git(cwd, ['rev-parse', 'HEAD']) === binding.candidateSha
    && !git(cwd, ['status', '--porcelain', '--untracked-files=all'])
    && !git(cwd, ['ls-files', '--others', '--ignored', '--exclude-standard', '--', 'force-app/main/default']),
  'SALESFORCE_METADATA_RELEASE_CANDIDATE_CHANGED');
  const project = JSON.parse(readFileSync(safeProjectFile(cwd, 'sfdx-project.json'), 'utf8'));
  check(project.namespace === '' && project.packageDirectories?.length === 1
    && project.packageDirectories[0].path === 'force-app' && project.packageDirectories[0].default === true,
  'SALESFORCE_METADATA_RELEASE_CANDIDATE_PROJECT_CHANGED');
  const tracked = paths => git(cwd, ['--literal-pathspecs', 'ls-files', '--error-unmatch', '--', ...paths]);
  tracked(['sfdx-project.json', binding.manifestPath, binding.reviewPath]);
  const review = JSON.parse(readFileSync(safeProjectFile(cwd, binding.reviewPath), 'utf8'));
  const referencePaths = [ ...Object.values(review.invoiceAppPlacement || {}).flatMap(row => [row.before.path, row.after.path]),
    review.baselineWorkflowPath, review.bootstrap?.manifestPath].filter(Boolean);
  for (const descriptor of Object.values(review.inventoryManifests || {})) {
    for (const file of [descriptor, descriptor.apex, descriptor.metadata].filter(Boolean)) {
      check(digest(readFileSync(safeProjectFile(cwd, file.path))) === file.sha256, 'SALESFORCE_METADATA_RELEASE_RETRIEVAL_INPUT_CHANGED');
      referencePaths.push(file.path);
    }
  }
  if (referencePaths.length) tracked(referencePaths);
  const plan = loadReviewedSalesforcePlan({ cwd, manifestPath: binding.manifestPath, reviewPath: binding.reviewPath });
  if (binding.nomBSchemaSandbox) {
    const pinnedSource = binding.nomBSchemaSandbox.bridgeSourceSha;
    const pinnedPaths = pinnedSource === NOM_B_REPAIRED_SCHEMA.candidateSha ? [binding.reviewPath, ...referencePaths] : [];
    const changed = git(cwd, ['diff', '--name-only', pinnedSource, '--', 'force-app/main/default',
      binding.manifestPath, review.bootstrap.manifestPath, ...pinnedPaths]);
    const permittedChanges = ['force-app/main/default/classes/InvoiceControllerTest.cls', binding.manifestPath, binding.reviewPath,
      ...['inventory', 'supplement-bridge', 'supplement-devee', 'supplement-existing', 'supplement-schema']
        .map(name => `manifest/outlook-nom-b-pilot-recovery-${name}.xml`)].sort();
    const diffAllowed = binding.nomBQatContinuation ? JSON.stringify(changed.split('\n').filter(Boolean).sort()) === JSON.stringify(permittedChanges) : !changed;
    check((binding.nomBQatContinuation
      ? plan.binding.baselineSourceTreeHash === 'f6109409f71300211fb69fafbcbf2fb943d4f6407ecf48c1ded0e9cd8e727a50'
        && binding.priorMirror.ownedSourceSha256 === NOM_B_REPAIRED_SCHEMA.sourceTreeHash
      : plan.binding.baselineSourceTreeHash === binding.priorMirror.ownedSourceSha256)
      && review.bootstrap?.manifestPath === 'manifest/outlook-nom-b-pilot-schema-bootstrap.xml'
      && git(cwd, ['merge-base', pinnedSource, 'HEAD']) === pinnedSource
      && diffAllowed,
    'SALESFORCE_NOM_B_SCHEMA_BASELINE_REFUSED');
    const evidence = nomBSchemaPackageEvidence(binding);
    const sandbox = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce').environments[0];
    verifyNomBSchemaSandboxPlan({ ...evidence, reviewed: plan, target: sandbox,
      actualPackageSha256: binding.convertedPackageSha256 });
  } else verifyRoutineSalesforceMetadataScope(binding, plan);
  check(!plan.review.nativeDeveeDesktop, 'SALESFORCE_METADATA_RELEASE_NATIVE_DESKTOP_SCOPE_REQUIRED');
  assertSalesforceProductionSettingCompatibility(cwd, plan);
  return plan;
}

export function assertNomBSchemaSandboxPhase(binding, phase, sandboxReceiptId) {
  if (binding.nomBProduction) {
    check(phase === 'production' && sandboxReceiptId === binding.nomBProduction.sandboxReceiptId,
      'SALESFORCE_NOM_B_PRODUCTION_PHASE_REQUIRED');
    return;
  }
  check(!binding.nomBSchemaSandbox || (phase === 'sandbox' && sandboxReceiptId === null),
    'SALESFORCE_NOM_B_SCHEMA_SANDBOX_PHASE_REQUIRED');
}

export function nomBSchemaPackageEvidence(binding) {
  const expected = {
    candidateSha: binding.candidateSha, controllerSha: binding.controllerSha,
    reviewedFingerprint: binding.reviewedFingerprint, sourceTreeHash: binding.ownedSourceSha256,
    bridgeSourceSha: binding.nomBSchemaSandbox.bridgeSourceSha,
    convertedPackageSha256: binding.convertedPackageSha256,
    bootstrapSha256: binding.nomBSchemaSandbox.bootstrapManifestSha256,
    convertedBootstrapSha256: binding.nomBSchemaSandbox.convertedBootstrapSha256,
  };
  return { expected, admission: { ...expected, phase: 'sandbox', production: false, assignments: false,
    ...(binding.nomBQatContinuation && { nomBQatContinuation: true }) } };
}
