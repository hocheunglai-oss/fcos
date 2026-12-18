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
const dolphin = new URLSearchParams(window.location.search).get('scenario') === 'dolphin';
const lightDuesId = 'a042x0000000003AAA';
if (dolphin) {
  const anchorageId = 'a042x0000000002AAA';
  const nrt = 7321;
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
}
window.variableChargeFixture = { requests: [], statutorySaves: [], gmReviews: [] };
appClient.functions.invoke = async (name, body) => {
  if (name === 'variableChargesList') return { data: { cases: [caseRow], capabilities: caseRow.capabilities } };
  if (name === 'variableChargesDetail') return { data: detail };
  if (name === 'variableChargesGmReviewBoth') {
    window.variableChargeFixture.gmReviews.push(structuredClone(body));
    return { data: { gmReviewId: 'synthetic-paired-review' } };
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
    return { data: { error: 'Synthetic approval captured; no external write performed.' } };
  }
  throw new Error(`Unexpected fixture operation: ${name}`);
};
createRoot(document.getElementById('root')).render(<MemoryRouter><div className="p-6"><p>Synthetic review fixture — no Salesforce writes</p><VariableCharges initialStemId={stemId} /></div></MemoryRouter>);
