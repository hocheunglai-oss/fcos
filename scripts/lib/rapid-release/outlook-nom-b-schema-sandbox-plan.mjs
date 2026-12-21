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
export const NOM_B_REPAIRED_SCHEMA = Object.freeze({
  candidateSha: '1d1c546dd39dfab7e0784ddc2de980c78d8676f1',
  reviewRefCandidateSha: '520ec399c895b80c80927b48815b2e53dcd9b06f',
  sourceTreeHash: 'abe7f1de87eec38fb7471ea29deb95c0d2ae1156f22d00113eb96e6001405e66',
  reviewedFingerprint: 'd2fcfc29098ba7a0489fdbdbd6b6199a8f3343c9010f09a36bb781d9aa86b631',
  convertedPackageSha256: '57ac107f667f890cf806eb3404307ae93895d58c10c3625cf4e20a894b166186',
  bootstrapSha256: 'ad87478e1d924432cf569c321874fd1b38cc9f697ac2aa911dc5f53845a5e83b',
  convertedBootstrapSha256: '16d769a97195bd1304bb05dd8740d7a440285e03e1c26516df7ce7b630958250',
  manifestPath: 'manifest/outlook-nom-b-pilot-recovery-bridge.xml',
  reviewPath: 'manifest/outlook-nom-b-pilot-recovery-review.json',
  testComponents: Object.freeze([
    'FcosBuyerInvoiceForeignV2Fixtures', 'FcosTradeCashValuationV2Test',
    'FcosTradeCurrencyServiceTest', 'FcosTradeCurrencySharingTest', 'FcosTradeCurrencyV2Test',
    'FcosTradeDocumentLineSharingTest', 'FcosTradeDocumentValuationV2Test',
    'FcosTradePaymentIntegrationTest', 'OverviewReminderTest',
  ].map(name => 'ApexClass:' + name)),
});
export const NOM_B_QAT_CONTINUATION = Object.freeze({
  // Reviewed Salesforce bytes are unchanged from 7da5a608. The review-ref
  // source carries the protected dispatchers from the shared release baseline.
  candidateSha: '3dc467884e8f06c9fdbdbe3fbe15d9a8b77566c4',
  liveAppSha: 'bdfa3d053388bba5ddc9f11db32d8350966990ba',
  sourceTreeHash: 'ead3e5e526db64dc4bb10fa8c22d5e20583675971516b3259080b1ea8c29fb9f',
  reviewedFingerprint: 'de502aff9b5fb53b8bcd248c70265882a852950950c9ec02bb3c0ac4271e3f16',
  convertedPackageSha256: '07f71e0887cd25f7285f6e6daa6b7bf56d27ab64b914a78a36596c3f626a07d2',
  originalRun: 50582107760, originalClosure: 8699342131, qatDiagnostic: '0AfBh000006tKM3KAM',
});

export function isNomBRepairedSchemaCandidate(sha) {
  return sha === NOM_B_REPAIRED_SCHEMA.candidateSha || sha === NOM_B_REPAIRED_SCHEMA.reviewRefCandidateSha;
}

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
  const recovered = expected?.bridgeSourceSha === NOM_B_REPAIRED_SCHEMA.candidateSha;
  const continuation = admission?.nomBQatContinuation === true;
  const expectedComponents = recovered ? [...NOM_B_BRIDGE_COMPONENTS, ...NOM_B_REPAIRED_SCHEMA.testComponents, ...(continuation ? ['ApexClass:InvoiceControllerTest'] : [])] : NOM_B_BRIDGE_COMPONENTS;
  requireScope(admission?.phase === 'sandbox' && isSha(admission.candidateSha)
    && admission.candidateSha === expected?.candidateSha && isSha(expected?.controllerSha)
    && (recovered
      ? (continuation
        ? expected.candidateSha === NOM_B_QAT_CONTINUATION.candidateSha
          && ['sourceTreeHash', 'reviewedFingerprint', 'convertedPackageSha256'].every(key => expected[key] === NOM_B_QAT_CONTINUATION[key])
        : isNomBRepairedSchemaCandidate(expected.candidateSha)
          && ['sourceTreeHash', 'reviewedFingerprint', 'convertedPackageSha256'].every(key => expected[key] === NOM_B_REPAIRED_SCHEMA[key]))
        && ['bootstrapSha256', 'convertedBootstrapSha256'].every(key => expected[key] === NOM_B_REPAIRED_SCHEMA[key])
      : expected.bridgeSourceSha === NOM_B_BRIDGE_CANDIDATE && expected.sourceTreeHash === NOM_B_BRIDGE_SOURCE_TREE)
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
    && sameSet(reviewed.manifest, expectedComponents)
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
