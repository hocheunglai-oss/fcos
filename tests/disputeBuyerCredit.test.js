import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { prepareDisputeBuyerCredit, reconcileDisputeBuyerCredit, submitDisputeBuyerCredit } from '../api/_disputeBuyerCredit.js';

const CASE_ID = '11111111-2222-4333-8444-555555555555';
const ACTION_ID = '66666666-7777-4888-9999-aaaaaaaaaaaa';
const STEM_ID = 'a0H000000000001AAA';
const BUYER_ID = '001000000000001AAA';
const INVOICE_ID = 'a0K000000000001AAA';
const PRODUCT_ID = '01t000000000001AAA';
const TYPE_ID = '012000000000001AAA';
const CHARGE_ID = 'a0Z000000000001AAA';
const OTHER_ID = '001000000000002AAA';

function fixture() {
  const caseRow = { id: CASE_ID, stem_id: STEM_ID, approval_status: 'Approved', workflow_status: 'Approved - Pending Accounting' };
  const action = { id: ACTION_ID, partyAccountId: BUYER_ID, amount: 123.45, currencyIsoCode: 'USD', partySide: 'buyer', actionType: 'issue_buyer_credit_note' };
  const stem = { Id: STEM_ID, Account__c: BUYER_ID };
  const invoice = { Id: INVOICE_ID, Name: 'TEST-INV-1', STEM__c: STEM_ID, STEM__r: { Account__c: BUYER_ID }, Amount__c: 1000,
    Proforma__c: false, Deprecated__c: false, Original_Invoice__c: null, File__c: '/file/test', Document_Currency__c: 'USD',
    FX_Native_Currency__c: null, FX_Valuation_Basis__c: null };
  const products = [{ Id: PRODUCT_ID, Name: 'DISPUTE SETTLEMENT', IsActive: true }];
  const types = [{ Id: TYPE_ID, DeveloperName: 'STEM_Charge', SobjectType: 'STEM_Extra_Cost__c', IsActive: true }];
  const invoices = [invoice];
  const charges = [];
  const queries = [];
  const creates = [];
  const query = async soql => {
    queries.push(soql);
    if (soql.includes(' FROM Invoice__c ')) {
      const id = soql.match(/WHERE Id = '([^']+)'/);
      return structuredClone(id ? invoices.filter(row => row.Id === id[1]) : invoices);
    }
    if (soql.includes(' FROM Product2 ')) return structuredClone(products);
    if (soql.includes(' FROM RecordType ')) return structuredClone(types);
    if (soql.includes(' FROM STEM_Extra_Cost__c ')) return structuredClone(charges);
    throw new Error('Unexpected object read');
  };
  const create = async (object, fields) => {
    creates.push({ object, fields });
    assert.equal(object, 'STEM_Extra_Cost__c');
    charges.push({ Id: CHARGE_ID, ...fields, Line_Total__c: fields.Lumpsum_Price__c, Line_Total_Buy__c: 0,
      Sell_Currency__c: null, Sell_FX_Side__c: null });
    return { id: CHARGE_ID };
  };
  return { caseRow, action, stem, invoice, products, types, invoices, charges, queries, creates, query, create };
}

const hasCode = code => error => error.code === code;

async function preparedWithNativeCharge(f) {
  const { plan } = await prepareDisputeBuyerCredit(f);
  await f.create('STEM_Extra_Cost__c', plan.fields);
  f.creates.length = 0;
  return plan;
}

test('creates the approved negative USD charge once and verifies its native formula without invoice or payment writes', async () => {
  const f = fixture();
  f.invoices.push({ ...f.invoice, Id: 'a0K000000000002AAA', Name: 'TEST-INV-P1', Proforma__c: true });
  const prepared = await prepareDisputeBuyerCredit(f);
  assert.equal(prepared.found, null);
  const expectedKey = createHash('sha256').update(`${CASE_ID}:${BUYER_ID.slice(0, 15)}`).digest('hex');
  assert.equal(prepared.plan.creditKey, expectedKey);
  assert.equal(prepared.plan.amount, 123.45);
  assert.equal(prepared.plan.invoiceId, INVOICE_ID);
  assert.equal(prepared.plan.fields.Lumpsum_Price__c, -123.45);
  const result = await submitDisputeBuyerCredit({ ...f, plan: prepared.plan, claimed: true });
  assert.deepEqual(result.found, { status: 'matched', creditKey: expectedKey, chargeId: CHARGE_ID, amount: 123.45, currency: 'USD' });
  assert.equal(f.creates.length, 1);
  await submitDisputeBuyerCredit({ ...f, plan: prepared.plan, claimed: true });
  assert.equal(f.creates.length, 1);
  assert.equal(f.creates[0].fields.Supplier__c, null);
  assert.equal(f.creates[0].fields.Buyer_Invoice__c, null);
  assert.ok(f.queries.every(soql => !soql.includes('Payment__c')));
  assert.ok(f.queries.filter(soql => soql.includes('STEM_Extra_Cost__c')).every(soql => !soql.includes('Description__c LIKE')));
});

test('keeps the native marker stable when action identity or amount is revised', async () => {
  const f = fixture();
  const a = await prepareDisputeBuyerCredit(f);
  f.action.id = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
  f.action.amount = 150;
  const b = await prepareDisputeBuyerCredit(f);
  assert.equal(a.plan.creditKey, b.plan.creditKey);
  assert.equal(a.plan.marker, b.plan.marker);
});

for (const [label, change, code] of [
  ['unapproved case', f => { f.caseRow.approval_status = 'Draft'; }, 'DISPUTE_BUYER_CREDIT_NOT_APPROVED'],
  ['supplier action', f => { f.action.partySide = 'supplier'; }, 'DISPUTE_BUYER_CREDIT_NOT_APPROVED'],
  ['wrong buyer', f => { f.action.partyAccountId = OTHER_ID; }, 'DISPUTE_BUYER_CREDIT_SCOPE_INVALID'],
  ['non-USD action', f => { f.action.currencyIsoCode = 'HKD'; }, 'DISPUTE_BUYER_CREDIT_CURRENCY_UNSUPPORTED'],
  ['zero amount', f => { f.action.amount = 0; }, 'DISPUTE_BUYER_CREDIT_AMOUNT_INVALID'],
  ['negative amount', f => { f.action.amount = -10; }, 'DISPUTE_BUYER_CREDIT_AMOUNT_INVALID'],
  ['fractional-cent amount', f => { f.action.amount = 0.001; }, 'DISPUTE_BUYER_CREDIT_AMOUNT_INVALID'],
  ['non-finite amount', f => { f.action.amount = Infinity; }, 'DISPUTE_BUYER_CREDIT_AMOUNT_INVALID'],
  ['credit above invoice', f => { f.action.amount = 1001; }, 'DISPUTE_BUYER_CREDIT_EXCEEDS_INVOICE'],
  ['no issued PDF', f => { f.invoice.File__c = ''; }, 'DISPUTE_BUYER_CREDIT_INVOICE_UNRESOLVED'],
  ['only a proforma', f => { f.invoice.Proforma__c = true; }, 'DISPUTE_BUYER_CREDIT_INVOICE_UNRESOLVED'],
  ['deprecated final', f => { f.invoice.Deprecated__c = true; }, 'DISPUTE_BUYER_CREDIT_INVOICE_UNRESOLVED'],
  ['a credit note', f => { f.invoice.Name = 'TEST-CN-1'; }, 'DISPUTE_BUYER_CREDIT_INVOICE_UNRESOLVED'],
  ['another buyer on invoice', f => { f.invoice.STEM__r.Account__c = OTHER_ID; }, 'DISPUTE_BUYER_CREDIT_INVOICE_UNRESOLVED'],
  ['missing currency evidence', f => { f.invoice.Document_Currency__c = null; }, 'DISPUTE_BUYER_CREDIT_INVOICE_UNRESOLVED'],
  ['non-USD native currency', f => { f.invoice.FX_Native_Currency__c = 'EUR'; }, 'DISPUTE_BUYER_CREDIT_INVOICE_UNRESOLVED'],
  ['unknown valuation basis', f => { f.invoice.FX_Valuation_Basis__c = 'unexpected'; }, 'DISPUTE_BUYER_CREDIT_INVOICE_UNRESOLVED'],
  ['two issued finals', f => { f.invoices.push({ ...f.invoice, Id: 'a0K000000000002AAA' }); }, 'DISPUTE_BUYER_CREDIT_INVOICE_UNRESOLVED'],
  ['missing active product', f => { f.products.length = 0; }, 'DISPUTE_BUYER_CREDIT_PRODUCT_UNRESOLVED'],
  ['ambiguous product', f => { f.products.push({ ...f.products[0] }); }, 'DISPUTE_BUYER_CREDIT_PRODUCT_UNRESOLVED'],
  ['missing STEM Charge type', f => { f.types.length = 0; }, 'DISPUTE_BUYER_CREDIT_RECORD_TYPE_UNRESOLVED'],
]) {
  test(`refuses ${label} before any financial write`, async () => {
    const f = fixture(); change(f);
    await assert.rejects(prepareDisputeBuyerCredit(f), hasCode(code));
    assert.equal(f.creates.length, 0);
  });
}

test('accepts explicit invoice-date-v2 USD evidence and ignores proformas, credits and deprecated documents', async () => {
  const f = fixture();
  Object.assign(f.invoice, { Document_Currency__c: null, FX_Native_Currency__c: 'USD', FX_Valuation_Basis__c: 'invoice-date-v2' });
  f.invoices.push({ ...f.invoice, Id: 'a0K000000000002AAA', Original_Invoice__c: INVOICE_ID, Amount__c: -20 },
    { ...f.invoice, Id: 'a0K000000000003AAA', Deprecated__c: true });
  assert.equal((await prepareDisputeBuyerCredit(f)).plan.invoiceId, INVOICE_ID);
});

test('requires the exclusive durable create claim', async () => {
  const f = fixture(); const { plan } = await prepareDisputeBuyerCredit(f);
  await assert.rejects(submitDisputeBuyerCredit({ ...f, plan }), hasCode('DISPUTE_BUYER_CREDIT_CLAIM_REQUIRED'));
  assert.equal(f.creates.length, 0);
});

test('reconciles an accepted create whose response timed out without resubmitting', async () => {
  const f = fixture(); const { plan } = await prepareDisputeBuyerCredit(f);
  const create = async (...args) => { await f.create(...args); throw new Error('response timeout'); };
  const result = await submitDisputeBuyerCredit({ ...f, plan, create, claimed: true });
  assert.equal(result.found.chargeId, CHARGE_ID);
  assert.equal(result.reconciledAfterUncertainCreate, true);
  assert.equal(f.creates.length, 1);
});

test('an unknown create with no visible record stays unresolved and never automatically retries', async () => {
  const f = fixture(); const { plan } = await prepareDisputeBuyerCredit(f);
  let calls = 0;
  const create = async () => { calls += 1; throw new Error('response timeout'); };
  await assert.rejects(submitDisputeBuyerCredit({ ...f, plan, create, claimed: true }), hasCode('DISPUTE_BUYER_CREDIT_CREATE_UNCERTAIN'));
  assert.equal(await reconcileDisputeBuyerCredit({ plan, query: f.query }), null);
  assert.equal(calls, 1);
});

test('preserves an issued charge and routes a later amount amendment to Finance', async () => {
  const f = fixture(); const plan = await preparedWithNativeCharge(f);
  f.charges[0].Buyer_Invoice__c = 'a0K000000000004AAA';
  f.invoices.push({ ...f.invoice, Id: f.charges[0].Buyer_Invoice__c, Name: 'TEST-CN-1', Original_Invoice__c: INVOICE_ID, Amount__c: -123.45 });
  const original = await submitDisputeBuyerCredit({ ...f, plan, claimed: true });
  assert.equal(original.found.status, 'issued');
  f.action.amount = 150;
  const amendment = await prepareDisputeBuyerCredit(f);
  assert.equal(amendment.found.status, 'finance_review');
  assert.equal(amendment.found.amount, 123.45);
  assert.equal(f.creates.length, 0);
});

for (const [label, alter, code] of [
  ['duplicate marker', f => f.charges.push({ ...f.charges[0], Id: 'a0Z000000000002AAA' }), 'DISPUTE_BUYER_CREDIT_DUPLICATE'],
  ['supplier side changed', f => { f.charges[0].Lumpsum_Cost__c = 20; }, 'DISPUTE_BUYER_CREDIT_NATIVE_MISMATCH'],
  ['negative formula changed', f => { f.charges[0].Line_Total__c = -120; }, 'DISPUTE_BUYER_CREDIT_NATIVE_MISMATCH'],
  ['cancelled charge', f => { f.charges[0].Cancelled__c = true; }, 'DISPUTE_BUYER_CREDIT_NATIVE_MISMATCH'],
  ['non-USD charge', f => { f.charges[0].Sell_Currency__c = 'HKD'; }, 'DISPUTE_BUYER_CREDIT_NATIVE_MISMATCH'],
]) {
  test(`refuses ${label} during native reconciliation`, async () => {
    const f = fixture(); const plan = await preparedWithNativeCharge(f); alter(f);
    await assert.rejects(reconcileDisputeBuyerCredit({ plan, query: f.query }), hasCode(code));
    assert.equal(f.creates.length, 0);
  });
}

test('refuses edited plan fields and changed invoice before the single create', async () => {
  const f = fixture(); const { plan } = await prepareDisputeBuyerCredit(f);
  plan.fields.Supplier__c = OTHER_ID;
  await assert.rejects(submitDisputeBuyerCredit({ ...f, plan, claimed: true }), hasCode('DISPUTE_BUYER_CREDIT_PLAN_CHANGED'));
  plan.fields.Supplier__c = null;
  f.invoice.Deprecated__c = true;
  await assert.rejects(submitDisputeBuyerCredit({ ...f, plan, claimed: true }), hasCode('DISPUTE_BUYER_CREDIT_INVOICE_CHANGED'));
  assert.equal(f.creates.length, 0);
});

for (const [label, amend] of [
  ['linked draft', invoice => { invoice.File__c = ''; }],
  ['grouped credit', invoice => { invoice.Amount__c = -150; }],
  ['different original invoice', invoice => { invoice.Original_Invoice__c = 'a0K000000000009AAA'; }],
  ['deprecated credit', invoice => { invoice.Deprecated__c = true; }],
]) {
  test(`routes a ${label} to Finance without asserting issue or writing again`, async () => {
    const f = fixture(); const plan = await preparedWithNativeCharge(f);
    const invoice = { ...f.invoice, Id: 'a0K000000000004AAA', Name: 'TEST-CN-1', Original_Invoice__c: INVOICE_ID, Amount__c: -123.45 };
    amend(invoice); f.invoices.push(invoice); f.charges[0].Buyer_Invoice__c = invoice.Id;
    const result = await submitDisputeBuyerCredit({ ...f, plan, claimed: true });
    assert.equal(result.found.status, 'finance_review');
    assert.equal(result.found.issuedInvoiceId, undefined);
    assert.equal(f.creates.length, 0);
  });
}

test('accepts the same immutable plan after database JSON key ordering changes', async () => {
  const f = fixture(); const { plan } = await prepareDisputeBuyerCredit(f);
  plan.fields = Object.fromEntries(Object.entries(plan.fields).sort(([a], [b]) => a.localeCompare(b)));
  assert.equal((await submitDisputeBuyerCredit({ ...f, plan, claimed: true })).found.chargeId, CHARGE_ID);
});

test('refuses an additional issued non-USD invoice that appeared after preparation', async () => {
  const f = fixture(); const { plan } = await prepareDisputeBuyerCredit(f);
  f.invoices.push({ ...f.invoice, Id: 'a0K000000000005AAA', Document_Currency__c: 'HKD' });
  await assert.rejects(submitDisputeBuyerCredit({ ...f, plan, claimed: true }), hasCode('DISPUTE_BUYER_CREDIT_INVOICE_CHANGED'));
  assert.equal(f.creates.length, 0);
});

test('refuses incomplete native charge readback', async () => {
  const f = fixture(); const plan = await preparedWithNativeCharge(f);
  delete f.charges[0].Sell_Currency__c;
  await assert.rejects(reconcileDisputeBuyerCredit({ plan, query: f.query }), hasCode('DISPUTE_BUYER_CREDIT_NATIVE_MISMATCH'));
});

test('an acknowledged create followed by a failed read remains uncertain without another create', async () => {
  const f = fixture(); const { plan } = await prepareDisputeBuyerCredit(f);
  let created = false;
  const create = async (...args) => { const result = await f.create(...args); created = true; return result; };
  const query = async soql => {
    if (created && soql.includes(' FROM STEM_Extra_Cost__c ')) throw new Error('provider unavailable');
    return f.query(soql);
  };
  await assert.rejects(submitDisputeBuyerCredit({ plan, query, create, claimed: true }), hasCode('DISPUTE_BUYER_CREDIT_CREATE_UNCERTAIN'));
  assert.equal(f.creates.length, 1);
  assert.equal((await reconcileDisputeBuyerCredit({ plan, query: f.query })).chargeId, CHARGE_ID);
});
