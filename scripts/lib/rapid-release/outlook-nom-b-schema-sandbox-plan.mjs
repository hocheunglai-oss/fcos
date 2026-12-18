import { FCOS_CONNECTION_POLICY } from '../../../config/fcosConnections.js';

// Admission only: callers must independently verify the controller, candidate,
// reviewed plan and converted package, and enforce ownership and journaling.
export const NOM_B_BRIDGE_CANDIDATE = '6721a560c1ed92aa9015301fa3c1ec19000d8eed';
export const NOM_B_BRIDGE_SOURCE_TREE = '576aa05823486a073965981b28ecba5cdaa654c6f6ee1134236fbb321d74ea94';
export const NOM_B_BRIDGE_COMPONENTS = Object.freeze([
  'ApexClass:FCOSNominationFilingRest',
  'ApexClass:FCOSNominationFilingRestTest',
  'ApexTrigger:FCOSNominationReceiptGuard',
  'CustomField:FCOS_NomB_Pilot_Scope__c.Actor_Id__c',
  'CustomField:FCOS_NomB_Pilot_Scope__c.Expires_At__c',
  'CustomField:FCOS_NomB_Pilot_Scope__c.File_SHA256__c',
  'CustomField:FCOS_NomB_Pilot_Scope__c.Nomination_Id__c',
  'CustomField:FCOS_NomB_Pilot_Scope__c.Organization_Id__c',
  'CustomField:FCOS_Nomination_Filing__c.Actor__c',
  'CustomField:FCOS_Nomination_Filing__c.Nomination__c',
  'CustomField:FCOS_Nomination_Filing__c.Request_Hash__c',
  'CustomField:FCOS_Nomination_Filing__c.Request_Key__c',
  'CustomField:FCOS_Nomination_Filing__c.Result__c',
  'CustomField:FCOS_Nomination_Filing__c.Slot__c',
  'CustomObject:FCOS_NomB_Pilot_Scope__c',
  'CustomObject:FCOS_Nomination_Filing__c',
  'CustomPermission:FCOS_Nomination_Filing',
  'PermissionSet:FCOS_Nomination_Filing',
]);
export const NOM_B_BRIDGE_SCHEMA_COMPONENTS = Object.freeze(NOM_B_BRIDGE_COMPONENTS.filter(item => /^Custom(?:Object|Field):/u.test(item)));
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const isSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value);
const sameSet = (actual, expected) => Array.isArray(actual) && actual.length === expected.length
  && new Set(actual).size === actual.length && expected.every(value => actual.includes(value));
const requireScope = condition => { if (!condition) throw new Error('NOM_B_SCHEMA_SANDBOX_ADMISSION_REJECTED'); };

/** The expected values must come from the protected controller's verified release
 * evidence, not from the candidate or the manifest being checked. This function
 * grants no authority and performs no provider operation. */
export function verifyNomBSchemaSandboxPlan({ admission, reviewed, expected, target, actualPackageSha256 }) {
  const salesforce = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce');
  const environment = salesforce?.environments.find(item => item.key === target?.key);
  requireScope(admission?.phase === 'sandbox' && isSha(admission.candidateSha)
    && admission.candidateSha === expected?.candidateSha && isSha(expected?.controllerSha)
    && expected.bridgeSourceSha === NOM_B_BRIDGE_CANDIDATE && expected.sourceTreeHash === NOM_B_BRIDGE_SOURCE_TREE
    && admission.controllerSha === expected.controllerSha
    && ['devee', 'qat'].includes(target?.key) && environment?.isSandbox === true
    && target.orgId === environment.orgId && target.isSandbox === true);
  for (const key of ['reviewedFingerprint', 'sourceTreeHash', 'convertedPackageSha256', 'bootstrapSha256']) {
    requireScope(isHash(expected?.[key]) && admission[key] === expected[key]);
  }
  requireScope(actualPackageSha256 === expected.convertedPackageSha256);
  requireScope(reviewed?.fingerprint === expected.reviewedFingerprint
    && reviewed.binding?.sourceTreeHash === expected.sourceTreeHash
    && reviewed.finalInventory?.sourceTreeHash === expected.sourceTreeHash
    && reviewed.binding?.bootstrapSha256 === expected.bootstrapSha256
    && sameSet(reviewed.manifest, NOM_B_BRIDGE_COMPONENTS)
    && sameSet(reviewed.review?.bootstrap?.components, NOM_B_BRIDGE_SCHEMA_COMPONENTS)
    && Array.isArray(reviewed.binding?.permissionSets) && reviewed.binding.permissionSets.length === 0
    && Array.isArray(reviewed.review.bootstrap.permissionSets) && reviewed.review.bootstrap.permissionSets.length === 0
    && reviewed.binding.testPlan?.level === 'RunLocalTests'
    && !reviewed.paymentLayoutPlacement && !reviewed.invoiceAppPlacement
    && admission.assignments === false && admission.production === false);
  return { candidateSha: admission.candidateSha, controllerSha: admission.controllerSha,
    reviewedFingerprint: admission.reviewedFingerprint, sourceTreeHash: admission.sourceTreeHash,
    convertedPackageSha256: admission.convertedPackageSha256, bootstrapSha256: admission.bootstrapSha256,
    phase: 'sandbox', target: { key: environment.key, orgId: environment.orgId, isSandbox: true } };
}
