import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertBuyerAssignment, assertInvoiceAppPlacementReadback } from '../scripts/lib/salesforce-invoice-app-placement.mjs';
import { buyerFingerprint, buyerPackages, stagePackage, prepareBuyerPackages, checkBuyerApp, stageMembers } from '../scripts/lib/rapid-release/buyer-invoice-assignment.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';

const scope = { phase: 'sandbox', reviewedFingerprint: buyerFingerprint, convertedPackageSha256: digest(buyerPackages) };
const plan = { fingerprint: buyerFingerprint, manifest: ['FlexiPage:FCOS_Buyer_Invoice_Sales_Support'],
  invoiceAppPlacement: { devee: { buyer: true, app: 'FCB' }, qat: { buyer: true, app: 'FCB' }, production: { buyer: true, app: 'FCB_BT' } } };
const row = '<profileActionOverrides><actionName>View</actionName><content>FCOS_Buyer_Invoice_Sales_Support</content>'
  + '<formFactor>Large</formFactor><pageOrSobjectType>Invoice__c</pageOrSobjectType><type>Flexipage</type><profile>Sales Support</profile></profileActionOverrides>';
const app = value => '<CustomApplication xmlns="http://soap.sforce.com/2006/04/metadata"><label>Original</label>' + value + '</CustomApplication>';

test('only one Buyer Sales Support desktop override may be added', () => {
  assertBuyerAssignment(app(''), app(row));
  for (const bad of [row + row, '', row.replace('Large', 'Small'), row.replace('Sales Support', 'Admin'),
    row.replace('Invoice__c', 'Supplier_Invoice__c'), row.replace('View', 'Edit'), row + '<tabs>Other</tabs>']) {
    assert.throws(() => assertBuyerAssignment(app(''), app(bad)));
  }
  assert.throws(() => assertInvoiceAppPlacementReadback(app(row), app(''), true));
  assert.throws(() => assertInvoiceAppPlacementReadback(app(row), app(row).replace('Original', 'Other'), true));
});

test('exact packages remain isolated and all prepared files are cleaned on conversion failure', () => {
  const cleaned = [];
  const provider = { prepareValidation({ key }) {
    return { packageSha256: buyerPackages[key], cleanup: () => cleaned.push(key), submit: () => key };
  } };
  const batch = prepareBuyerPackages(provider, plan, scope);
  assert.equal(batch.forTarget(fcosSalesforceEnvironment('qat'), plan).submit(), 'qat');
  assert.throws(() => batch.forTarget(fcosSalesforceEnvironment('production'), plan));
  assert.throws(() => batch.forTarget(fcosSalesforceEnvironment('devee'), { ...plan }));
  batch.cleanup();
  assert.deepEqual(cleaned, ['devee', 'qat']);
  assert.throws(() => prepareBuyerPackages({ prepareValidation(target) {
    return { ...provider.prepareValidation(target), packageSha256: buyerPackages.devee };
  } }, plan, scope), /CONVERSION_CHANGED/);
  assert.deepEqual(cleaned, ['devee', 'qat', 'devee', 'qat']);
  assert.throws(() => stagePackage({ ...scope, convertedPackageSha256: buyerPackages.qat }, 'qat'));
  assert.equal(stageMembers(plan, 'production').at(-1), 'CustomApplication:FCB_BT');
  assert.equal(stageMembers(plan, 'devee').at(-1), 'CustomApplication:FCB');
});

test('live assignment receipts must bind the right environment and phase', async () => {
  const env = fcosSalesforceEnvironment('qat');
  const provider = { verifyInvoiceAppPlacement: () => ({ orgId: env.orgId, phase: 'after', evidenceSha256: digest('app') }) };
  await checkBuyerApp(provider, env, plan, true);
  await assert.rejects(checkBuyerApp(provider, env, plan, false));
  await assert.rejects(checkBuyerApp(provider, fcosSalesforceEnvironment('production'), plan, true));
});
