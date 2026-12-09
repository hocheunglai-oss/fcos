import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { parseReviewedPackage } from '../scripts/lib/salesforce-reviewed-release.mjs';
import { assertDesktopReceipt, assertSingleBundleJob, createSandboxJournal, sandboxReleaseId } from '../scripts/release-hk2627965t-sandbox.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { baseline, candidate, fingerprint, materializeProformaSource, scope, xml } from '../scripts/lib/rapid-release/hk2627965t-source.mjs';

test('only the exact reviewed invoice bundle is packaged', () => {
  assert.deepEqual(parseReviewedPackage(xml),[scope]);
  assert.equal(materializeProformaSource(process.cwd()),candidate);
});

test('QAT requires owner-created literal desktop and PDF evidence for this DEVEE deployment', () => {
  const devee={id:123,created_at:'2026-12-09T08:00:00Z',payload:{data:{deploymentJob:'0AfHF000007NoGH0A0'}}};
  const receipt={id:456,created_at:'2026-12-09T08:10:00Z',sha:baseline,environment:'fcos-sandbox-desktop-acceptance-v1',
    creator:{id:265701760,login:'hocheunglai-oss'},payload:{kind:'fcos_hk2627965t_desktop_acceptance_v1',fingerprint,candidate,
      deveeReceiptId:devee.id,deveeDeploymentJob:devee.payload.data.deploymentJob,orgId:fcosSalesforceEnvironment('devee').orgId,
      synthetic:true,literalBrowser:true,reviewed:true,recorded:true,proformas:1,pdfFiles:1,operationIds:1,
      pdfVerified:true,settingsRestored:true,fixtureRemoved:true,evidenceDigest:'a'.repeat(64)}};
  assert.doesNotThrow(()=>assertDesktopReceipt(receipt,456,devee));
  for (const change of [{pdfVerified:false},{pdfFiles:2},{fixtureRemoved:false},{deveeReceiptId:999}]){
    assert.throws(()=>assertDesktopReceipt({...receipt,payload:{...receipt.payload,...change}},456,devee),/DESKTOP_ACCEPTANCE_REQUIRED/u);
  }
  assert.throws(()=>assertDesktopReceipt({...receipt,creator:{id:41898282,login:'github-actions[bot]'}},456,devee),/DESKTOP_ACCEPTANCE_REQUIRED/u);
});

test('Salesforce successful reports with extra metadata are rejected', () => {
  const id='0AfHF000007NoGH0A0';
  const report={id,done:true,status:'Succeeded',success:true,checkOnly:true,rollbackOnError:true,
    completedDate:'2026-12-09T08:00:00Z',numberComponentsTotal:1,numberComponentsDeployed:1,numberComponentErrors:0,
    numberTestsTotal:1,numberTestsCompleted:1,numberTestErrors:0,
    details:{componentSuccesses:[{success:true,componentType:'LightningComponentBundle',fullName:'fcbInvoiceForm'}],
      runTestResult:{successes:[{name:'FcosBuyerInvoiceValuationV2Test'}]}}};
  const environment=fcosSalesforceEnvironment('devee');
  assert.ok(assertSingleBundleJob(report,environment,id,true).apexTestProof);
  report.details.componentSuccesses.push({success:true,componentType:'Layout',fullName:'Payment__c-Payment Layout'});
  assert.throws(()=>assertSingleBundleJob(report,environment,id,true),/NATIVE_SCOPE_CHANGED/u);
});

test('sandbox workflow uses native protected serialization without Production credentials', () => {
  const workflow=readFileSync('.github/workflows/fcos-hk2627965t-sandbox.yml','utf8');
  assert.match(workflow,/group: fcos-production-release/u);
  assert.match(workflow,/github\.ref_protected/u);
  assert.match(workflow,/github\.run_attempt == '1'/u);
  assert.doesNotMatch(workflow,/FCOS_RAPID_SALESFORCE_PRODUCTION|VERCEL_TOKEN|SUPABASE_ACCESS_TOKEN/u);
});

function journalRecord(releaseId, creatorId) {
  const content={schemaVersion:1,kind:'fcos_rapid_release_event',releaseId,manifestHash:'fixture-manifest',sequence:0,
    previousHash:null,event:'release.complete',data:{}};
  return {creator:{id:creatorId},payload:{...content,recordHash:digest(content)}};
}

test('sandbox preflight accepts owner-authored prior journal entries but rejects unknown actors', async () => {
  const pages=async()=>[journalRecord('prior-release',265701760)];
  await assert.doesNotReject(()=>createSandboxJournal({pages}).assertNoUnresolvedOtherRelease());
  const untrustedPages=async()=>[journalRecord('prior-release',123456789)];
  await assert.rejects(()=>createSandboxJournal({pages:untrustedPages}).assertNoUnresolvedOtherRelease(),/JOURNAL_ACTOR_MISMATCH/u);
});

test('sandbox journal still rejects owner-authored records for its own workflow identity', async () => {
  const pages=async()=>[journalRecord(sandboxReleaseId,265701760)];
  await assert.rejects(()=>createSandboxJournal({pages}).read(),/JOURNAL_ACTOR_MISMATCH/u);
});
