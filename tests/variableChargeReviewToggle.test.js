import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { createServer } from 'vite';
import { renderToStaticMarkup } from 'react-dom/server';
import { variableChargeInternals } from '../api/_variableCharges.js';

globalThis.window = {
  localStorage: { getItem: () => null, setItem: () => {} },
  location: { hostname: 'localhost' },
};
window.self = window;
window.top = window;
globalThis.document = {};
const vite = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } });
after(() => vite.close());
const { variableChargeUiInternals: ui } = await vite.ssrLoadModule('/src/components/payments/VariableCharges.jsx');
const extraId = 'a042x0000000001AAA';
const supplierId = '0012x0000000001AAA';
const stemId = 'a0H2x0000000001AAA';
const account = { Is_Agent__c: true, Agency_Fee_Currency__c: 'HKD', Agency_Fee_USD__c: 1950 };
const accountsById = new Map([[supplierId, account], ['second', { ...account, Is_Agent__c: false, Is_Variable__c: true }]]);
function agentRow(name, fields = {}, options = {}, evidence = {}) {
  const stored = { Id: extraId, Supplier__c: supplierId, Fixed__c: true, Quantity__c: 1,
    Product2Id__r: { Name: name, IsActive: true }, Lumpsum_Cost__c: 100, Lumpsum_Price__c: 50, ...fields };
  const scope = { hongKongDelivery: true, accountsById, ...options };
  const item = variableChargeInternals.serializeLiveRow(stored, 'extra_cost', { usdHkdRate: 7.84, revision: 1 }, scope);
  return { sourceId: extraId, sourceType: 'extra_cost', item: { ...item, hongKongVariableCharges: scope.hongKongDelivery, ...evidence } };
}

function checkChoices(row, cost, buyer) {
  const original = structuredClone(row);
  const result = ui.initialReview(row);
  assert.equal(result.outcome, cost, row.item.productName);
  assert.equal(result.buyerChargeDecision, buyer, row.item.productName);
  assert.equal(result.reviewed, false);
  assert.deepEqual(row, original);
}

test('Hong Kong charge defaults follow the active agent for each row, never the entire STEM', () => {
  checkChoices(agentRow('AGENCY FEE'), 'correct', 'include');
  checkChoices(agentRow('AGENCY FEE', { Supplier__c: 'second' }), '', '');
  checkChoices(agentRow('AGENCY FEE', { Supplier__c: 'missing' }), '', '');
  checkChoices(agentRow('AGENCY FEE', {}, { hongKongDelivery: false }), '', '');
  checkChoices(agentRow('AGENCY FEE', { Cancelled__c: true }), '', '');
  checkChoices(agentRow('AGENCY FEE', {}, { accountsById: new Map([[supplierId, { ...account, Inactive_Suspended__c: true }]]) }), '', '');
  checkChoices(agentRow('LAUNCH SERVICE'), '', '');
  checkChoices(agentRow('BASIC CALLING COST', { Lumpsum_Price__c: 0 }), 'correct', 'include');
  checkChoices(agentRow('BASIC CALLING COST', { Lumpsum_Cost__c: null, Lumpsum_Price__c: null }), '', '');
  checkChoices(agentRow('AGENCY FEE', { Lumpsum_Cost__c: null, Lumpsum_Price__c: 0 }), '', 'exclude');
  checkChoices(agentRow('AGENCY FEE', { Lumpsum_Price__c: '  ' }), 'correct', '');
  checkChoices(agentRow('AGENCY FEE', { Lumpsum_Price__c: -1 }), 'correct', '');
  checkChoices(agentRow('AGENCY FEE', { Fixed__c: false, Quantity__c: null, Lumpsum_Cost__c: null,
    Lumpsum_Price__c: null, Unit_Cost__c: 5, Unit_Price__c: 1 }), '', '');
  const row = agentRow('AGENCY FEE');
  checkChoices({ ...row, sourceType: 'line_item' }, '', '');
});

test('the first clearance application is included, extra applications charge the buyer, missing evidence stays pending', () => {
  const scope = { basicCallingSupplierIds: new Set([supplierId]) };
  for (const name of ['PORT CLEARANCE EXTENSION', 'PORT CLEARANCE FEE']) {
    const first = agentRow(name, { Quantity__c: 1 }, scope);
    checkChoices(first, 'correct', 'exclude');
    assert.equal(ui.initialExtraDraft(first.item).supplierCost, 58);
    assert.equal(ui.initialExtraDraft(first.item).buyerPrice, 0);
    checkChoices(agentRow(name, { Quantity__c: 2, Lumpsum_Price__c: 0 }, scope), 'correct', 'include');
    checkChoices(agentRow(name, { Quantity__c: null }, scope), '', '');
  }
  checkChoices(agentRow('AGENCY FEE', {}, scope), 'correct', 'exclude');
  checkChoices(agentRow('AGENCY FEE', {}, { ...scope, accountsById: new Map([[supplierId, { ...account, Agency_Fee_USD__c: null }]]) }), '', 'exclude');
  const light = { lightDuesVerification: { calculation: { complete: true, amountHkd: 172 } } };
  checkChoices(agentRow('LIGHT DUES', {}, scope, light), 'correct', 'exclude');
  checkChoices(agentRow('LIGHT DUES', {}, {}, light), 'correct', 'include');
  checkChoices(agentRow('LIGHT DUES', { Lumpsum_Price__c: null }, {}, light), 'correct', '');
  checkChoices(agentRow('LIGHT DUES', {}, scope), '', '');
});

test('anchorage respects free hours, chargeable time, saved exclusions and adjusted buyer prices', () => {
  const anchor = (amountUsd, extra = {}, applyCalculatedDefault = true) => agentRow('ANCHORAGE DUES',
    { Lumpsum_Price__c: 0 }, {}, { anchorageVerification: { allocationHkd: 100,
      buyerDefault: { available: true, applyCalculatedDefault, amountUsd } }, ...extra });
  checkChoices(anchor(0), 'correct', 'exclude');
  checkChoices(anchor(15), 'correct', 'include');
  checkChoices(anchor(null, { fixedPrice: 12 }, false), '', '');
  checkChoices(anchor(15, { buyerChargeDecision: 'exclude', outcome: 'changed' }), 'changed', 'exclude');
  checkChoices(anchor(15, { buyerReviewApproved: true, costReviewApproved: true }), '', '');
  assert.equal(ui.initialExtraDraft(anchor(15, { buyerReviewApproved: true }).item).buyerPrice, 0);
  const adjusted = anchor(0, { fixedPrice: 12 }, false);
  checkChoices(adjusted, 'correct', 'include');
  assert.equal(ui.initialExtraDraft(adjusted.item).buyerPrice, 12);
  const approvedClearance = agentRow('PORT CLEARANCE EXTENSION', { Quantity__c: 2, Lumpsum_Price__c: 0 },
    {}, { buyerReviewApproved: true });
  assert.equal(ui.initialExtraDraft(approvedClearance.item).buyerPrice, 0);
  checkChoices(agentRow('ANCHORAGE DUES', { Anchorage_Buyer_Default_USD__c: 50 }), '', '');
});

test('invoice readiness requires a successful exact-STEM read and reports the native reason or unavailability', async () => {
  const check = variableChargeInternals.readBuyerInvoiceReadiness;
  const ok = { success: true, stemId, buyerInvoiceReady: true };
  const ready = await check(stemId, async (url, options) => {
    assert.equal(url, '/apexrest/fcos/variable-charges/' + stemId + '/buyer-readiness');
    assert.equal(options.readOnly, true);
    assert.equal(options.method ?? 'GET', 'GET');
    return ok;
  });
  const status = buyer => ({ status: 'ready_for_invoice', invoiceReadiness: { buyer },
    supplierRequirements: [{ supplierId, supplierName: 'Test Agent', sides: { buyerCharge: { status: 'invalidated' } } }] });
  const display = buyer => renderToStaticMarkup(ui.BuyerInvoiceStatus({ caseRow: status(buyer) }));
  assert.equal(ui.caseStatus(status(ready)), 'Ready for Invoice');
  assert.match(display(ready), /Buyer invoice ready/);
  assert.doesNotMatch(display({ ready: true }), /Buyer invoice ready/);
  const blocked = await check(stemId, async () => ({ ...ok, buyerInvoiceReady: false, supplierId, message: 'Review the current inputs.' }));
  assert.match(display(blocked), /previous approval is no longer valid.*Test Agent.*Review the current inputs/);
  assert.doesNotMatch(ui.caseStatus(status(blocked)), /Ready/);
  for (const raw of [null, {}, { ...ok, success: false }, { ...ok, stemId: 'different' },
    { ...ok, buyerInvoiceReady: 'true' }, { ...ok, message: 'Blocked' }, { ...ok, supplierId },
    { ...ok, buyerInvoiceReady: false, message: 'Invoice readiness could not be checked.' }]) {
    const response = await check(stemId, async () => raw);
    assert.equal(response.ready, false);
    assert.match(display(response), /check unavailable/);
  }
  const failed = await check(stemId, async () => { throw new Error('private transport failure'); });
  assert.doesNotMatch(display(failed), /private|ready/);
});
const basic = {
  sourceId: extraId, sourceType: 'extra_cost', readOnly: false,
  item: { productName: 'BASIC CALLING COST', description: 'STEM Charge', fixedCost: 1771, fixedPrice: 2150, hongKongVariableCharges: false },
};

test('a stale queue or an intervening change cannot produce a ready badge or replace a supplier task', () => {
  const current = { status: 'ready_for_invoice', currentStep: 'ready_for_invoices', confirmed: true,
    invoiceReadiness: { buyer: { checked: false, ready: false, confirmed: 2, required: 2 } },
    workflow: { progress: { readyForInvoices: 'complete' } } };
  const apply = variableChargeInternals.applyBuyerInvoiceReadiness;
  assert.equal(ui.caseStatus(current), 'Invoice check required');
  apply(current, { checked: true, ready: false, reason: 'Changed inputs', supplierId });
  assert.equal(ui.caseStatus(current), 'Review required');
  assert.equal(current.workflow.progress.readyForInvoices, 'waiting');
  assert.equal(current.nextAction, 'Review buyer charges');
  current.invoiceReadiness.buyer.confirmed = 1;
  apply(current, { checked: true, ready: true });
  assert.equal(ui.caseStatus(current), 'Invoice check required');
  current.invoiceReadiness.buyer.confirmed = 2;
  current.confirmed = false;
  apply(current, { checked: true, ready: true });
  assert.equal(current.invoiceReadiness.buyer.ready, false);
  current.confirmed = true;
  current.currentStep = 'supplier_costs';
  current.nextAction = 'Confirm supplier costs';
  apply(current, { checked: true, ready: true, reason: null, supplierId: null });
  assert.equal(current.nextAction, 'Confirm supplier costs');
  assert.equal(ui.caseStatus(current), 'Ready for Invoice');
});

test('an edited cost accepted as Correct remains a changed USD write that the server accepts', () => {
  const draft = { ...ui.initialExtraDraft(basic.item), supplierCost: '1888.25', buyerPrice: '2200' };
  const before = structuredClone(draft);
  const state = ui.supplierCostReviewState(basic, { outcome: 'correct', buyerChargeDecision: 'exclude' }, draft);
  assert.deepEqual(state, { outcome: 'changed', requiresUpdate: true, valid: true });
  assert.deepEqual(draft, before, 'review classification cannot mutate either commercial draft');
  const payload = {
    supplierReviewNote: 'GM checked supplier invoice',
    rowOutcomes: [{ sourceId: extraId, outcome: state.outcome }],
    extraCostUpdates: [{ extraCostId: extraId, supplierCost: Number(draft.supplierCost), inputCurrency: draft.inputCurrency }],
  };
  assert.doesNotThrow(() => variableChargeInternals.normalizeSupplierReviewPayload(payload, [{ Id: extraId, Supplier__c: supplierId }]));
  assert.equal(payload.extraCostUpdates[0].inputCurrency, 'USD');
  assert.equal(payload.extraCostUpdates[0].supplierCost, 1888.25);
  assert.throws(() => variableChargeInternals.normalizeSupplierReviewPayload({ ...payload, rowOutcomes: [{ sourceId: extraId, outcome: 'correct' }] }, [{ Id: extraId, Supplier__c: supplierId }]), { code: 'ROW_OUTCOME_CONFLICT' });
});

test('unchanged costs and buyer-only drafts do not create supplier writes', () => {
  for (const patch of [{}, { supplierCost: '1771.00' }, { buyerPrice: '2300', statutoryBuyerDefaultPending: true }]) {
    assert.deepEqual(ui.supplierCostReviewState(basic, { outcome: 'correct' }, { ...ui.initialExtraDraft(basic.item), ...patch }), { outcome: 'correct', requiresUpdate: false, valid: true });
  }
  assert.equal(ui.supplierCostReviewState(basic, { outcome: 'changed' }).valid, false);
  assert.equal(ui.supplierCostReviewState(basic, { outcome: '' }, { ...ui.initialExtraDraft(basic.item), supplierCost: 1888 }).valid, false);
});

test('paired reviews can record an edited cost and an exclusion without manual notes', () => {
  const rows = [{ Id: extraId, Supplier__c: supplierId }];
  const cost = variableChargeInternals.normalizeSupplierReviewPayload({
    rowOutcomes: [{ sourceId: extraId, outcome: 'changed' }],
    extraCostUpdates: [{ extraCostId: extraId, supplierCost: 486.48 }],
  }, rows, { optionalNote: true });
  assert.match(cost.supplierReviewNote, /No review note provided/);
  assert.equal(cost.reviews[0].referenceOrNote, cost.supplierReviewNote);
  assert.equal(cost.extraCostUpdates[0].supplierCost, 486.48);
  const buyer = variableChargeInternals.normalizeBuyerSide({
    rowChargeDecisions: [{ sourceId: extraId, decision: 'exclude' }],
  }, rows);
  assert.match(buyer.buyerReviewNote, /No review note provided/);
  assert.equal(buyer.reviews[0].referenceOrNote, buyer.buyerReviewNote);
  assert.equal(buyer.reviews[0].buyerChargeDecision, 'exclude');
});

test('buyer-only Basic Calling requires four active role links for the same Hong Kong parent and supplier', () => {
  const parent = { Id: extraId, Supplier__c: supplierId, Product2Id__r: { Name: 'BASIC CALLING COST' }, Lumpsum_Cost__c: 1220 };
  const support = ['AGENCY FEE', 'PORT CLEARANCE EXTENSION', 'LIGHT DUES', 'ANCHORAGE DUES'].map((Name, index) => ({
    Id: 'support-' + index, Supplier__c: supplierId, Product2Id__r: { Name }, Hong_Kong_Bundle_Source__c: extraId,
  }));
  const live = { stem: { Port__r: { Country__c: 'Hong Kong', Name: 'Hong Kong' } }, extraCosts: [parent, ...support] };
  const eligible = variableChargeInternals.buyerOnlyBasicCallingIds;
  assert.deepEqual([...eligible(live)], [extraId]);
  assert.equal(eligible({ ...live, extraCosts: [parent, ...support.slice(1)] }).size, 0);
  assert.equal(eligible({ ...live, extraCosts: [parent, ...support.slice(1), { ...support[0], Supplier__c: 'other' }] }).size, 0);
  assert.equal(eligible({ ...live, extraCosts: [...live.extraCosts, { ...support[0], Id: 'duplicate-role' }] }).size, 0);
  assert.equal(eligible({ ...live, stem: { Port__r: { Country__c: 'Singapore', Name: 'Singapore' } } }).size, 0);
  const assertReview = variableChargeInternals.assertBuyerOnlyBasicCallingReview;
  assert.throws(() => assertReview({}, live, supplierId), { code: 'BUYER_ONLY_BASIC_CALLING_REVIEW_REQUIRED' });
  assert.doesNotThrow(() => assertReview({ extraCostUpdates: [{ extraCostId: extraId, supplierCost: 0 }] }, live, supplierId));
  assert.throws(() => assertReview({ extraCostUpdates: [{ extraCostId: extraId, supplierCost: 0 }] }, {
    ...live, extraCosts: [{ ...parent, Supplier_Invoice__c: 'issued' }, ...support],
  }, supplierId), { code: 'BUYER_ONLY_BASIC_CALLING_COST_PROTECTED' });
});

test('managed port clearance exposes missing conversion evidence only for a matching unbilled HKD charge', () => {
  const { serializeLiveRow } = variableChargeInternals;
  const row = {
    Id: extraId, Supplier__c: supplierId, Product2Id__r: { Name: 'PORT CLEARANCE EXTENSION' },
    Fixed__c: true, Quantity__c: 1, Lumpsum_Price__c: 0, Supplier_Cost_Input_Currency__c: 'HKD',
    Supplier_Cost_Input_Value__c: 58, Port_Clearance_Rate_HKD__c: 58, Port_Clearance_Calculation_Version__c: 'HK-PC-2026-02',
  };
  const settings = { usdHkdRate: 7.84, revision: 1 };
  const options = {
    hongKongDelivery: true, basicCallingSupplierIds: new Set([supplierId]),
    accountsById: new Map([[supplierId, { Is_Agent__c: true, Agency_Fee_Currency__c: 'HKD' }]]),
  };
  const pending = (patch = {}) => serializeLiveRow({ ...row, ...patch }, 'extra_cost', settings, options).portClearance.supplierConversionPending;
  assert.equal(pending(), true);
  assert.equal(pending({ Supplier_Cost_Input_Value__c: 116 }), false);
  assert.equal(pending({ Lumpsum_Price__c: 5 }), false);
  assert.equal(pending({ Supplier_Invoice__c: 'issued' }), false);
  assert.equal(pending({ Lumpsum_Cost__c: 7.4, Supplier_Cost_USD_HKD_Rate__c: 7.84 }), false);
});

test('Correct cannot hide invalid edited amounts or incomplete per-unit costs', () => {
  for (const supplierCost of ['', 'invalid', -1]) {
    assert.equal(ui.supplierCostReviewState(basic, { outcome: 'correct' }, { ...ui.initialExtraDraft(basic.item), supplierCost }).valid, false);
  }
  for (const patch of [{ quantity: '' }, { quantity: 0 }, { unitOfMeasure: '' }]) {
    assert.equal(ui.supplierCostReviewState(basic, { outcome: 'correct' }, { ...ui.initialExtraDraft(basic.item), pricingType: 'per_unit', supplierCost: 100, quantity: 5, unitOfMeasure: 'MT', ...patch }).valid, false);
  }
  assert.equal(ui.supplierCostReviewState(basic, { outcome: 'correct' }, { ...ui.initialExtraDraft(basic.item), supplierCost: 0 }).valid, true);
});

test('cancellations and read-only fuel rows retain their separate review rules', () => {
  assert.deepEqual(ui.supplierCostReviewState(basic, { outcome: 'cancelled' }, { ...ui.initialExtraDraft(basic.item), cancelled: true }), { outcome: 'cancelled', requiresUpdate: false, valid: true });
  assert.equal(ui.supplierCostReviewState(basic, { outcome: 'correct' }, { ...ui.initialExtraDraft(basic.item), cancelled: true }).valid, false);
  const fuel = { ...basic, sourceType: 'line_item', readOnly: true };
  assert.deepEqual(ui.supplierCostReviewState(fuel, { outcome: 'correct' }), { outcome: 'correct', requiresUpdate: false, valid: true });
  assert.equal(ui.supplierCostReviewState(fuel, { outcome: 'changed' }).valid, false);
});

test('Hong Kong defaults and amended Port Clearance counts carry changed outcomes', () => {
  const statutory = { ...basic, item: { ...basic.item, productName: 'LIGHT DUES', hongKongVariableCharges: true } };
  const statutoryDraft = { ...ui.initialExtraDraft(statutory.item), supplierCost: 500, inputCurrency: 'HKD', statutorySupplierDefaultPending: true };
  assert.deepEqual(ui.supplierCostReviewState(statutory, { outcome: 'correct' }, statutoryDraft), { outcome: 'changed', requiresUpdate: true, valid: true });
  const port = { ...basic, item: { ...basic.item, productName: 'PORT CLEARANCE FEE', hongKongVariableCharges: true, quantity: 1 } };
  const draft = { ...ui.initialExtraDraft(port.item), statutorySupplierDefaultPending: false };
  assert.equal(ui.supplierCostReviewState(port, { outcome: 'correct' }, draft).requiresUpdate, false);
  assert.equal(ui.supplierCostReviewState(port, { outcome: 'changed' }, draft).requiresUpdate, true);
  assert.deepEqual(ui.supplierCostReviewState(port, { outcome: 'correct' }, { ...draft, quantity: 2 }), { outcome: 'changed', requiresUpdate: true, valid: true });
  assert.equal(ui.supplierCostReviewState(port, { outcome: 'correct' }, { ...draft, quantity: 1.5 }).valid, false);
});

test('accepting an automatic statutory default does not require adding a legacy description', () => {
  const row = { ...basic, item: { ...basic.item, productName: 'LIGHT DUES', description: '', hongKongVariableCharges: true } };
  const draft = { ...ui.initialExtraDraft(row.item), statutorySupplierDefaultPending: true };
  assert.deepEqual(ui.supplierCostReviewState(row, { outcome: 'correct' }, draft), { outcome: 'changed', requiresUpdate: true, valid: true });
});

test('existing charges with blank descriptions can approve edited costs on either review outcome', () => {
  const row = { ...basic, item: { ...basic.item, description: '' } };
  for (const outcome of ['changed', 'correct']) {
    const draft = { ...ui.initialExtraDraft(row.item), supplierCost: '1809.25' };
    assert.deepEqual(ui.supplierCostReviewState(row, { outcome }, draft), { outcome: 'changed', requiresUpdate: true, valid: true });
    assert.equal(draft.description, 'BASIC CALLING COST');
    assert.equal(ui.supplierCostReviewState(row, { outcome }, { ...draft, description: '' }).valid, false);
    for (const supplierCost of ['', 'invalid', -1]) {
      assert.equal(ui.supplierCostReviewState(row, { outcome }, { ...draft, supplierCost }).valid, false);
    }
    assert.equal(ui.supplierCostReviewState(row, { outcome }, { ...draft, pricingType: 'per_unit', quantity: 0 }).valid, false);
  }
});


test('description defaults use the product name and retain an existing custom description', () => {
  assert.equal(ui.initialExtraDraft({ ...basic.item, description: '' }).description, 'BASIC CALLING COST');
  assert.equal(ui.initialExtraDraft({ ...basic.item, description: 'Reviewed agency services' }).description, 'Reviewed agency services');
  assert.equal(ui.initialExtraDraft({ ...basic.item, description: '', productName: '' }).description, 'STEM Charge');
  const row = { ...basic, item: { ...basic.item, description: '' } };
  assert.equal(ui.supplierCostReviewState(row, { outcome: 'correct' }).requiresUpdate, false, 'a display default alone does not write Salesforce');
});
