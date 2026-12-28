import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import VariableCharges from '@/components/payments/VariableCharges';
import { appClient } from '@/api/appClient';
import '@/index.css';
import { calculateHongKongAnchorageDues, ANCHORAGE_LOCATION_ELSEWHERE } from '@/lib/anchorageDues';
import { calculateHongKongLightDues, LIGHT_DUES_CATEGORY_ALL_OTHER } from '@/lib/lightDues';

const stemId = 'a0H2x0000000001AAA';
const supplierId = '0012x0000000001AAA';
const extraId = 'a042x0000000001AAA';
const side = (name) => ({ status: 'pending', revision: 1, fingerprint: name, permissions: { canEdit: false, canGmOverride: true }, currentAssignee: { id: name, name: `${name} trader` } });
const caseRow = {
  stemId, stemName: 'TEST - GIBRALTAR', portName: 'GIBRALTAR', currency: 'USD',
  pairedWorkflowEnabled: true, hongKongVariableCharges: false, status: 'review',
  canGmOverride: true, capabilities: { canGmOverride: true },
  buyerAccountName: 'Test buyer', salesforceStemLastModifiedAt: '2026-09-11T01:00:00.000Z',
  supplierAccounts: [{ id: supplierId, name: 'Test supplier', isAgent: true, agencyFeeCurrency: '', paymentTerm: '30 I' }],
  supplierRequirements: [{ supplierId, supplierName: 'Test supplier', effectiveRequired: true, status: 'Pending', sides: { cost: side('cost'), buyerCharge: side('buyer') } }],
};
const detail = {
  case: caseRow, pairedWorkflowEnabled: true, lineItems: [], products: [], salesforceFiles: [],
  variableChargeSettings: { usdHkdRate: 7.84, revision: 1 },
  extraCosts: [{ id: extraId, supplierId, productName: 'BASIC CALLING COST', description: '', fixed: true, fixedCost: 1771, fixedPrice: 2150, buyerChargeDecision: 'include', lastModifiedDate: '2026-09-11T01:00:00.000Z' }],
};
const scenario = new URLSearchParams(window.location.search).get('scenario');
if (scenario === 'port-clearance-conversion') {
  Object.assign(caseRow, { stemName: 'DOLPHIN 09 test fixture', portName: 'HONG KONG', hongKongVariableCharges: true });
  const { cost, buyerCharge } = caseRow.supplierRequirements[0].sides;
  for (const leg of [cost, buyerCharge]) {
    leg.permissions.canEdit = true;
    leg.currentAssignee = { id: 'trader', name: 'Assigned trader' };
  }
  detail.extraCosts.push({
    id: 'a042x0000000005AAA', supplierId, productName: 'PORT CLEARANCE EXTENSION',
    fixed: true, fixedPrice: 0, quantity: 1, hongKongVariableCharges: true,
    basicCallingBundleSupport: true, managedBasicCallingBundle: true, supplierCostLocked: true,
    buyerDefault: { decision: 'exclude', unitOrFixedUsd: 0, totalUsd: 0, locked: true },
    supplierCurrency: { inputCurrency: 'HKD', requiredInputCurrency: 'HKD', inputAmount: 58, usdHkdRate: 7.84 },
    portClearance: { complete: true, supplierHkd: 58, supplierTotalUsd: 7.40, buyerTotalUsd: 0, supplierConversionPending: true },
    lastModifiedDate: '2026-09-11T01:00:00.000Z',
  });
}

if (scenario === 'post-invoice-gm' || scenario === 'post-invoice-trader') {
  const gm = scenario === 'post-invoice-gm';
  Object.assign(caseRow, {
    stemName: 'NEW GLOBAL test fixture',
    status: 'post_invoice_changes',
    canGmOverride: gm,
    capabilities: { canEdit: !gm, canGmOverride: gm, canResolvePostInvoice: true },
  });
}
const agentReview = ['hk-agent', 'hk-agent-approved', 'hk-agent-gm', 'gm-denied', 'gm-wrong-id', 'gm-missing-id', 'gm-delayed'].includes(scenario);
const completeBundle = scenario === 'dolphin-complete-bundle' || agentReview;
const dolphin = scenario === 'dolphin' || completeBundle;
const lightDuesId = 'a042x0000000003AAA';
if (dolphin) {
  const anchorageId = 'a042x0000000002AAA';
  const nrt = completeBundle ? 4112 : 7321;
  const arrival = '2026-12-04T15:52:00.000Z';
  const departure = '2026-12-04T23:26:00.000Z';
  const location = ANCHORAGE_LOCATION_ELSEWHERE;
  const entryDate = '2026-12-04';
  const category = LIGHT_DUES_CATEGORY_ALL_OTHER;
  const period = { id: anchorageId, supplierId, arrival, departure, location };
  const anchorage = calculateHongKongAnchorageDues({ nrt, periods: [period] });
  const buyerDefault = { available: true, amountUsd: anchorage.buyer.totalUsd, applyCalculatedDefault: true };
  const calculation = calculateHongKongLightDues({ nrt, entryDate, category });
  Object.assign(caseRow, { stemName: 'DOLPHIN 09 test fixture', portName: 'HONG KONG', hongKongVariableCharges: true });
  const { cost, buyerCharge } = caseRow.supplierRequirements[0].sides;
  for (const leg of [cost, buyerCharge]) {
    leg.permissions.canEdit = true;
    leg.currentAssignee = { id: 'trader', name: 'Assigned trader' };
  }
  detail.anchorage = { vesselNrt: nrt, companyUsdHkdRate: 7.84, rows: [{ ...period, extraCostId: anchorageId, buyerDefault }] };
  detail.lightDues = { vesselNrt: nrt, companyUsdHkdRate: 7.84, rows: [{ extraCostId: lightDuesId, entryDate, arrival, category, calculation }] };
  Object.assign(detail.extraCosts[0], { fixedCost: 1220, fixedPrice: 1220 });
  detail.extraCosts.push(
    { id: anchorageId, supplierId, productName: 'ANCHORAGE DUES', fixed: true, fixedCost: 0, fixedPrice: null },
    { id: lightDuesId, supplierId, productName: 'LIGHT DUES', fixed: true, fixedCost: 0, fixedPrice: 0, buyerChargeDecision: 'exclude' },
  );
  if (completeBundle) {
    caseRow.financialSummary = {
      supplierCostTotal: 1220, buyerChargeTotal: 1720,
      bySupplier: [{ supplierId, supplierCostTotal: 1220, buyerChargeTotal: 1720, currency: 'USD' }],
    };
    caseRow.supplierRequirements[0].supplierName = 'LEAGUER SHIPPING LTD';
    caseRow.supplierAccounts[0].name = 'LEAGUER SHIPPING LTD';
    for (const row of detail.extraCosts) {
      row.hongKongVariableCharges = true;
      row.supplierCurrency = { inputCurrency: 'HKD', requiredInputCurrency: 'HKD', usdHkdRate: 7.84 };
    }
    Object.assign(detail.extraCosts[0], { fixedPrice: 1720, buyerOnlyBasicCalling: true, buyerOnlySupplierCostPending: true, supplierCostLocked: true });
    detail.extraCosts.push(
      { id: 'a042x0000000004AAA', supplierId, productName: 'AGENCY FEE', fixed: true, fixedPrice: 0, hongKongVariableCharges: true,
        supplierCurrency: { inputCurrency: 'HKD', inputAmount: 1950, usdHkdRate: 7.84 } },
      { id: 'a042x0000000005AAA', supplierId, productName: 'PORT CLEARANCE EXTENSION', fixed: true, fixedPrice: 0,
        hongKongVariableCharges: true, quantity: 1, supplierCurrency: { inputCurrency: 'HKD', inputAmount: 58, usdHkdRate: 7.84 } },
    );
  }
}
if (agentReview) {
  const [basic, anchorage, light, agency, clearance] = detail.extraCosts;
  for (const item of detail.extraCosts) {
    delete item.buyerChargeDecision;
    item.hongKongAgentCharge = true;
    item.supplierCurrency.requiredInputCurrency = 'HKD';
    item.basicCallingBundleSupport = item !== basic;
  }
  basic.fixedCost = 0;
  basic.buyerOnlySupplierCostPending = false;
  anchorage.supplierCurrency.inputAmount = 0;
  detail.anchorage.rows[0].allocationHkd = 0;
  light.supplierCurrency.inputAmount = detail.lightDues.rows[0].calculation.amountHkd;
  Object.assign(detail.lightDues.rows[0], { savedCalculationVersion: 'fixture', appliedEntryDate: detail.lightDues.rows[0].entryDate });
  for (const item of [agency, clearance, light]) item.buyerDefault = { decision: 'exclude', unitOrFixedUsd: 0, locked: true };
  clearance.portClearance = { complete: true, supplierHkd: 58, supplierTotalUsd: 7.40, buyerTotalUsd: 0 };
  caseRow.invoiceReadiness = { buyer: { checked: true, ready: false, supplierId, reason: 'Review buyer charges.' } };
  if (scenario === 'hk-agent-approved') {
    anchorage.fixedPrice = 12.34;
    const buyer = caseRow.supplierRequirements[0].sides.buyerCharge;
    buyer.status = 'verified';
    buyer.permissions.canEdit = false;
  }
}
const { cost, buyerCharge } = caseRow.supplierRequirements[0].sides;
if (scenario === 'hk-agent-gm' || scenario?.startsWith('gm-')) {
  for (const leg of [cost, buyerCharge]) {
    leg.permissions.canEdit = false;
    leg.status = 'invalidated';
  }
}
if (scenario === 'viewer') {
  caseRow.canGmOverride = caseRow.capabilities.canGmOverride = false;
  cost.permissions.canGmOverride = buyerCharge.permissions.canGmOverride = false;
}
if (scenario === 'partial') buyerCharge.permissions.canGmOverride = false;
if (scenario === 'unsynchronized') cost.revision = 0;
if (scenario === 'split') cost.permissions.canEdit = true;
if (scenario === 'survey') {
  caseRow.supplierAccounts[0].isAgent = false;
  detail.extraCosts[0].productName = 'SURVEY FEE';
  delete detail.extraCosts[0].buyerChargeDecision;
  for (const leg of [cost, buyerCharge]) {
    leg.status = 'invalidated';
    leg.currentAssignee = { id: 'other', name: 'Other trader' };
  }
}
if (scenario === 'other-supplier') {
  const second = structuredClone(caseRow.supplierRequirements[0]);
  second.supplierId = '0012x0000000002AAA';
  second.supplierName = 'Second supplier';
  caseRow.supplierRequirements.push(second);
  detail.extraCosts.push({ ...detail.extraCosts[0], id: 'a042x0000000002AAA', supplierId: second.supplierId });
}
window.variableChargeFixture = { requests: [], statutorySaves: [], gmReviews: [], resolutions: [] };
appClient.functions.invoke = async (name, body) => {
  if (name === 'variableChargesList') return { data: { cases: [caseRow], capabilities: caseRow.capabilities } };
  if (name === 'variableChargesDetail') return { data: detail };
  if (name === 'variableChargesPostInvoiceResolve') {
    window.variableChargeFixture.resolutions.push(structuredClone(body));
    return { data: { error: 'Synthetic resolution captured; no external write performed.' } };
  }
  if (name === 'variableChargesGmReviewBoth') {
    window.variableChargeFixture.gmReviews.push(structuredClone(body));
    if (scenario === 'gm-denied') return { data: { error: 'GM permission no longer active.' } };
    if (scenario === 'gm-missing-id') return { data: {} };
    if (scenario === 'gm-wrong-id') return { data: { gmReviewId: 'other-review' } };
    if (scenario === 'gm-delayed') await new Promise((resolve) => { window.releaseReview = resolve; });
    return { data: { gmReviewId: body.operationId } };
  }
  if (dolphin && ['variableChargesStatutorySave', 'variableChargesLightDuesSave'].includes(name)) {
    window.variableChargeFixture.statutorySaves.push({ name, ...structuredClone(body) });
    const row = detail.lightDues.rows[0];
    row.savedCalculationVersion = 'synthetic-saved';
    row.appliedEntryDate = row.entryDate;
    return { data: { lightDues: detail.lightDues } };
  }
  if (name === 'variableChargesSideConfirm') {
    window.variableChargeFixture.requests.push(structuredClone(body));
    if (agentReview) {
      caseRow.status = 'ready_for_invoice';
      caseRow.invoiceReadiness.buyer = { checked: true, ready: true };
      for (const leg of Object.values(caseRow.supplierRequirements[0].sides)) {
        leg.status = 'verified';
        leg.permissions.canEdit = false;
      }
      return { data: { stemId, supplierId, operationId: body.operationId, buyerChargesConfirmed: true } };
    }
    return { data: { error: 'Synthetic approval captured; no external write performed.' } };
  }
  throw new Error(`Unexpected fixture operation: ${name}`);
};
createRoot(document.getElementById('root')).render(<MemoryRouter><div className="p-6"><p>Synthetic review fixture — no Salesforce writes</p><VariableCharges initialStemId={stemId} /></div></MemoryRouter>);
