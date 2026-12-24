import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { createServer } from 'vite';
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
const basic = {
  sourceId: extraId, sourceType: 'extra_cost', readOnly: false,
  item: { productName: 'BASIC CALLING COST', description: 'STEM Charge', fixedCost: 1771, fixedPrice: 2150, hongKongVariableCharges: false },
};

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
