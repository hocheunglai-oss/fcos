import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { assertReviewedJobReport } from '../salesforce-reviewed-release.mjs';
import { assertSuccessfulSalesforceReport } from '../salesforce-promotion-journal.mjs';
import { digest } from './contract.mjs';

// Historical report inspection only. This does not establish package bytes, org
// identity, source provenance, current state, or authority to adopt/deploy.
export const original = Object.freeze({
  candidate: '516da2b802488001d2c4fd6bad1545b6bddc40a1',
  validationId: '0AfHF000007O9qv0AC', deploymentId: '0AfHF000007O91K0AS',
});
const components = Object.freeze([
  'ApexClass:FcosNativeInvoiceController', 'ApexClass:FcosNativeInvoiceControllerTest',
  'ApexClass:FcosBuyerInvoiceValuationV2', 'ApexClass:FcosBuyerInvoiceValuationV2Test',
  'ApexClass:FcosBuyerInvoicePdfV2', 'ApexClass:FcosTradeProformaService',
  'ApexClass:FcosTradeDocumentValuationV2', 'ApexClass:InvoiceController',
  'ApexClass:FcosBuyerInvoiceForeignV2Fixtures', 'ApexClass:FcosSupplierInvoiceValuationV2Test',
  'ApexPage:FcosBuyerProforma', 'PermissionSet:Fcos_Trading_FX_Access', 'ApexClass:FcosNativeEntryIntegrationTest',
]);
const tests = Object.freeze(['FcosNativeInvoiceControllerTest', 'FcosBuyerInvoiceValuationV2Test',
  'FcosBuyerInvoiceEurV2Test', 'FcosBuyerInvoiceHkdV2Test', 'FcosTradeProformaServiceTest',
  'FcosSupplierInvoiceValuationV2Test', 'FcosNativeInvoiceValuationV2Test', 'InvoiceControllerTest',
  'FcosNativeEntryIntegrationTest', 'InvoiceReplacementTest']);
const same = (a, b) => a.length === b.length && new Set(a).size === a.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
function scope(report) {
  const entries = [report.details?.componentSuccesses || []].flat();
  const actual = entries.filter(x => !(x.componentType === '' && x.fullName === 'package.xml' && x.fileName === 'package.xml' && x.success === true));
  if (actual.some(x => x.success !== true || x.deleted !== false) || !same(actual.map(x => `${x.componentType}:${x.fullName}`), components)
      || Number(report.numberComponentsTotal) !== components.length || Number(report.numberComponentsDeployed) !== components.length) {
    throw new Error('PROFORMA_DEVEE_UNEXPECTED_COMPONENTS');
  }
}
export function inspectProformaPdfDeveeJobs({ validationReport, deploymentReport }) {
  const target = fcosSalesforceEnvironment('devee');
  const testPlan = { level: 'RunSpecifiedTests', tests, minimumTests: tests.length };
  assertReviewedJobReport(validationReport, { environment: target, jobId: original.validationId, validation: true, testPlan, expectedComponents: components });
  scope(validationReport);
  assertSuccessfulSalesforceReport(deploymentReport, { environment: target, jobId: original.deploymentId, validation: false });
  scope(deploymentReport);
  if (deploymentReport.runTestsEnabled !== false || Number(deploymentReport.numberTestsTotal) !== 0
      || Number(deploymentReport.numberTestsCompleted) !== 0 || !Number.isFinite(Date.parse(validationReport.completedDate))
      || !(Date.parse(validationReport.completedDate) <= Date.parse(deploymentReport.createdDate))
      || !(Date.parse(deploymentReport.createdDate) <= Date.parse(deploymentReport.completedDate))) {
    throw new Error('PROFORMA_DEVEE_DEPLOYMENT_REPORT_UNVERIFIED');
  }
  return Object.freeze({ validation: { jobId: original.validationId, reportSha256: digest(validationReport), reviewedComponents: [...components], reviewedTests: [...tests], testsCompleted: Number(validationReport.numberTestsCompleted) },
    deployment: { jobId: original.deploymentId, reportSha256: digest(deploymentReport), components: [...components], testsCompleted: 0 },
    missingEvidence: ['native Quick Deploy linkage to the exact validation', 'package-byte and source provenance', 'independently verified org identity'], linkedQuickDeployVerified: false });
}
