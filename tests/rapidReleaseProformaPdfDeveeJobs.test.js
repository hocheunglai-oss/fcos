import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inspectProformaPdfDeveeJobs } from '../scripts/lib/rapid-release/proforma-pdf-devee-jobs.mjs';
const members = ['FcosNativeInvoiceController','FcosNativeInvoiceControllerTest','FcosBuyerInvoiceValuationV2','FcosBuyerInvoiceValuationV2Test','FcosBuyerInvoicePdfV2','FcosTradeProformaService','FcosTradeDocumentValuationV2','InvoiceController','FcosBuyerInvoiceForeignV2Fixtures','FcosSupplierInvoiceValuationV2Test','FcosNativeEntryIntegrationTest'];
const names = ['FcosNativeInvoiceControllerTest','FcosBuyerInvoiceValuationV2Test','FcosBuyerInvoiceEurV2Test','FcosBuyerInvoiceHkdV2Test','FcosTradeProformaServiceTest','FcosSupplierInvoiceValuationV2Test','FcosNativeInvoiceValuationV2Test','InvoiceControllerTest','FcosNativeEntryIntegrationTest','InvoiceReplacementTest'];
function args() {
  const components = [...members.map(fullName => ({componentType:'ApexClass', fullName, success:true, deleted:false})),
    {componentType:'ApexPage',fullName:'FcosBuyerProforma',success:true,deleted:false},
    {componentType:'PermissionSet',fullName:'Fcos_Trading_FX_Access',success:true,deleted:false}];
  const base = { status:'Succeeded', success:true, done:true, rollbackOnError:true, numberComponentErrors:0, numberTestErrors:0,
    numberComponentsTotal:13, numberComponentsDeployed:13, details:{componentSuccesses:components,runTestResult:{successes:names.map(name => ({name})),codeCoverageWarnings:[]}} };
  return { validationReport:{...structuredClone(base), id:'0AfHF000007O9qv0AC', checkOnly:true, numberTestsTotal:56,numberTestsCompleted:56,completedDate:'2026-12-10T02:54:14Z'},
    deploymentReport:{...structuredClone(base),id:'0AfHF000007O91K0AS',checkOnly:false,runTestsEnabled:false,numberTestsTotal:0,numberTestsCompleted:0,createdDate:'2026-12-10T02:54:39Z',completedDate:'2026-12-10T02:54:43Z'} };
}
describe('original DEVEE PDF jobs', () => {
  it('reports observed facts while refusing to infer the missing native quick-deploy link', () => {
    const reports = args();
    assert.equal(inspectProformaPdfDeveeJobs(reports).validation.testsCompleted, 56);
    assert.equal(inspectProformaPdfDeveeJobs(reports).linkedQuickDeployVerified, false);
    assert.match(inspectProformaPdfDeveeJobs(reports).missingEvidence.join(' '), /native Quick Deploy linkage/);
  });
  it('refuses an unexpected component even if all expected components exist', () => {
    const reports = args();
    reports.deploymentReport.details.componentSuccesses.push({ componentType: 'ApexClass', fullName: 'Unexpected', success: true, deleted: false });
    assert.throws(() => inspectProformaPdfDeveeJobs(reports), /PROFORMA_DEVEE_UNEXPECTED_COMPONENTS/);
  });
  it('refuses a missing reviewed test and unsuccessful validation', () => {
    const reports = args();
    reports.validationReport.details.runTestResult.successes = reports.validationReport.details.runTestResult.successes.filter(x => x.name !== 'InvoiceReplacementTest');
    assert.throws(() => inspectProformaPdfDeveeJobs(reports));
    reports.validationReport.status = 'Failed';
    assert.throws(() => inspectProformaPdfDeveeJobs(reports));
  });
});
