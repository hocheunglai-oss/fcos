import { digest, isDigest, isSha, requireCondition as check } from './contract.mjs';

const manifestKeys = ['kind', 'releaseId', 'candidateSha', 'controllerSha', 'liveAppSha', 'priorMirror',
  'manifestPath', 'reviewPath', 'reviewedFingerprint', 'ownedSourceSha256', 'convertedPackageSha256'];
const mirrorKeys = ['pullRequest', 'commit', 'ownedSourceSha256'];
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
  check(exactKeys(manifest, manifestKeys) && manifest.kind === 'fcos-salesforce-metadata-release/v1'
    && releaseId(manifest.releaseId) && isSha(activeController) && manifest.controllerSha === activeController
    && isSha(candidateSha) && manifest.candidateSha === candidateSha && isSha(manifest.liveAppSha)
    && isDigest(manifestHash) && digest(manifest) === manifestHash
    && isDigest(manifest.reviewedFingerprint) && isDigest(manifest.ownedSourceSha256) && isDigest(manifest.convertedPackageSha256)
    && metadataPath(manifest.manifestPath, '.xml') && metadataPath(manifest.reviewPath, '.json'),
  'SALESFORCE_METADATA_RELEASE_PLAN_CHANGED');
  const mirror = manifest.priorMirror;
  check(exactKeys(mirror, mirrorKeys) && Number.isSafeInteger(mirror.pullRequest) && mirror.pullRequest > 0
    && isSha(mirror.commit) && isDigest(mirror.ownedSourceSha256), 'SALESFORCE_METADATA_RELEASE_MIRROR_REQUIRED');
  return { releaseId: manifest.releaseId, manifestHash, candidateSha, controllerSha: activeController,
    liveAppSha: manifest.liveAppSha, manifestPath: manifest.manifestPath, reviewPath: manifest.reviewPath,
    reviewedFingerprint: manifest.reviewedFingerprint, ownedSourceSha256: manifest.ownedSourceSha256,
    convertedPackageSha256: manifest.convertedPackageSha256,
    priorMirror: { ...mirror } };
}

// This is the ordinary schema-free lane. Other reviewed metadata operations
// retain their existing dedicated qualification and authorization paths.
export function verifyRoutineSalesforceMetadataScope(binding, plan) {
  const components = plan?.manifest;
  check(plan?.fingerprint === binding.reviewedFingerprint && plan.binding?.sourceTreeHash === binding.ownedSourceSha256
    && plan.finalInventory?.sourceTreeHash === binding.ownedSourceSha256
    && plan.binding?.baselineSourceTreeHash === binding.priorMirror.ownedSourceSha256,
  'SALESFORCE_METADATA_RELEASE_SOURCE_CHANGED');
  check(Array.isArray(components) && components.length > 0 && new Set(components).size === components.length
    && components.every(component => supportedComponents.test(component))
    && !plan.review?.bootstrap && !plan.paymentLayoutPlacement && !plan.invoiceAppPlacement
    && Array.isArray(plan.binding.permissionSets) && plan.binding.permissionSets.length === 0
    && plan.binding.testPlan?.level === 'RunSpecifiedTests'
    && plan.binding.testPlan.tests?.length > 0 && plan.binding.testPlan.minimumTests > 0,
  'SALESFORCE_METADATA_RELEASE_SPECIALIZED_SCOPE');
  return plan;
}
