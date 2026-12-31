import { createHash } from 'node:crypto';
import { isBuyerCreditNote } from './_buyerFinancialAmount.js';

const SALESFORCE_ID = /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVOICE_FIELDS = 'Id,Name,STEM__c,STEM__r.Account__c,Amount__c,Proforma__c,Deprecated__c,Original_Invoice__c,File__c,Document_Currency__c,FX_Native_Currency__c,FX_Valuation_Basis__c';
const CHARGE_FIELDS = 'Id,STEM__c,STEM_Line_Item__c,Product2Id__c,RecordTypeId,Description__c,Fixed__c,Unit_of_Measure__c,Quantity__c,Quantity_Delivered_Per_BDN__c,Lumpsum_Price__c,Unit_Price__c,Line_Total__c,Lumpsum_Cost__c,Unit_Cost__c,Line_Total_Buy__c,Supplier__c,Supplier_Invoice__c,Buyer_Invoice__c,Cancelled__c,Sell_Currency__c,Sell_FX_Side__c';
const key = value => String(value || '').slice(0, 15);
const text = value => String(value ?? '').trim();
const sameId = (left, right) => SALESFORCE_ID.test(left || '') && SALESFORCE_ID.test(right || '') && key(left) === key(right);

function failure(code, message, status = 409) {
  return Object.assign(new Error(message), { code, status });
}

function requireFact(value, code, message) {
  if (!value) throw failure(code, message);
}

function cents(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || text(value) === '') return null;
  const number = Number(value);
  const result = Math.round(number * 100);
  return Number.isFinite(number) && Number.isSafeInteger(result) && Math.abs(number * 100 - result) < 0.00001 ? result : null;
}

function positiveAmount(value) {
  const result = cents(value);
  requireFact(result !== null && result > 0, 'DISPUTE_BUYER_CREDIT_AMOUNT_INVALID', 'The approved buyer credit must be a positive amount with two decimal places.');
  return result / 100;
}

async function rows(query, soql) {
  const result = await query(soql);
  requireFact(Array.isArray(result) && result.length <= 5000
    && result.every(row => row !== null && typeof row === 'object' && !Array.isArray(row)), 'DISPUTE_BUYER_CREDIT_READ_INCOMPLETE', 'Complete Salesforce evidence is required before creating the buyer credit charge.');
  return result;
}

function usdInvoice(invoice) {
  const names = ['Document_Currency__c', 'FX_Native_Currency__c', 'FX_Valuation_Basis__c'];
  if (names.some(name => !Object.hasOwn(invoice, name))) return false;
  const document = text(invoice.Document_Currency__c);
  const native = text(invoice.FX_Native_Currency__c);
  const basis = text(invoice.FX_Valuation_Basis__c);
  if ((document && document !== 'USD') || (native && native !== 'USD')) return false;
  if (basis) return basis === 'invoice-date-v2' && native === 'USD';
  return document === 'USD' && !native;
}

function eligibleInvoice(invoice, plan) {
  const complete = ['Id', 'Name', 'STEM__c', 'Amount__c', 'Proforma__c', 'Deprecated__c', 'Original_Invoice__c', 'File__c']
    .every(name => Object.hasOwn(invoice, name));
  return complete && SALESFORCE_ID.test(invoice?.Id || '') && sameId(invoice.STEM__c, plan.stemId)
    && sameId(invoice.STEM__r?.Account__c, plan.buyerAccountId)
    && invoice.Proforma__c === false && invoice.Deprecated__c === false
    && !invoice.Original_Invoice__c && !isBuyerCreditNote(invoice)
    && Boolean(text(invoice.File__c)) && cents(invoice.Amount__c) > 0 && usdInvoice(invoice);
}

function creditIdentity(caseId, buyerAccountId) {
  const creditKey = createHash('sha256').update(`${caseId.toLowerCase()}:${key(buyerAccountId)}`).digest('hex');
  return { creditKey, marker: `[FCOS-DISPUTE-BUYER:${creditKey}]` };
}

function nativeFields(plan) {
  return {
    STEM__c: plan.stemId, STEM_Line_Item__c: null, Product2Id__c: plan.productId, RecordTypeId: plan.recordTypeId,
    Description__c: `${plan.marker} Approved buyer dispute credit`, Fixed__c: true, Unit_of_Measure__c: '1.',
    Quantity__c: 0, Quantity_Delivered_Per_BDN__c: 0, Lumpsum_Price__c: -plan.amount, Unit_Price__c: 0,
    Lumpsum_Cost__c: 0, Unit_Cost__c: 0, Supplier__c: null, Supplier_Invoice__c: null, Buyer_Invoice__c: null, Cancelled__c: false,
  };
}

function assertPlan(plan) {
  requireFact(UUID.test(plan?.caseId || '') && UUID.test(plan?.actionId || '')
    && ['stemId', 'buyerAccountId', 'invoiceId', 'productId', 'recordTypeId'].every(name => SALESFORCE_ID.test(plan?.[name] || '')),
  'DISPUTE_BUYER_CREDIT_SCOPE_INVALID', 'The exact approved dispute, buyer and invoice are required.');
  requireFact(plan.currency === 'USD' && plan.amount === positiveAmount(plan.amount), 'DISPUTE_BUYER_CREDIT_CURRENCY_UNSUPPORTED', 'The buyer credit requires verified USD invoice evidence.');
  const expected = creditIdentity(plan.caseId, plan.buyerAccountId);
  requireFact(expected.creditKey === plan.creditKey && expected.marker === plan.marker,
    'DISPUTE_BUYER_CREDIT_SCOPE_INVALID', 'The buyer credit identity changed. Refresh the approved settlement.');
  const expectedFields = nativeFields(plan);
  requireFact(Object.keys(plan.fields || {}).length === Object.keys(expectedFields).length
    && Object.entries(expectedFields).every(([name, value]) => plan.fields[name] === value),
    'DISPUTE_BUYER_CREDIT_PLAN_CHANGED', 'The exact buyer credit charge fields changed. Refresh the approved settlement.');
}

export async function prepareDisputeBuyerCredit({ caseRow, action, stem, query, expectedChargeId = null }) {
  const buyerAccountId = action?.partyAccountId;
  const caseId = caseRow?.id;
  const actionId = action?.id;
  const stemId = stem?.Id;
  requireFact(UUID.test(caseId || '') && UUID.test(actionId || '') && sameId(caseRow?.stem_id, stemId)
    && sameId(stem?.Account__c, buyerAccountId),
  'DISPUTE_BUYER_CREDIT_SCOPE_INVALID', 'The exact approved dispute action and buyer Account must match the STEM.');
  requireFact(caseRow.approval_status === 'Approved' && text(caseRow.workflow_status) && caseRow.workflow_status !== 'Closed'
    && action.actionType === 'issue_buyer_credit_note' && action.partySide === 'buyer',
  'DISPUTE_BUYER_CREDIT_NOT_APPROVED', 'Only an approved, open buyer credit settlement can create this charge.');
  requireFact(action.currencyIsoCode === 'USD', 'DISPUTE_BUYER_CREDIT_CURRENCY_UNSUPPORTED', 'The approved buyer settlement must retain its verified USD currency.');
  const plan = { caseId, actionId, stemId, buyerAccountId, amount: positiveAmount(action.amount), currency: 'USD', ...creditIdentity(caseId, buyerAccountId) };
  const [invoices, products, types] = await Promise.all([
    rows(query, `SELECT ${INVOICE_FIELDS} FROM Invoice__c WHERE STEM__c = '${stemId}'`),
    rows(query, "SELECT Id,Name,IsActive FROM Product2 WHERE Name = 'DISPUTE SETTLEMENT' AND IsActive = true"),
    rows(query, "SELECT Id,DeveloperName,SobjectType,IsActive FROM RecordType WHERE SobjectType = 'STEM_Extra_Cost__c' AND DeveloperName = 'STEM_Charge' AND IsActive = true"),
  ]);
  const issued = invoices.filter(invoice => eligibleInvoice(invoice, plan));
  const allFinals = invoices.filter(invoice => invoice.Proforma__c === false && invoice.Deprecated__c === false
    && !invoice.Original_Invoice__c && !isBuyerCreditNote(invoice) && text(invoice.File__c));
  requireFact(issued.length === 1 && allFinals.length === 1, 'DISPUTE_BUYER_CREDIT_INVOICE_UNRESOLVED', 'Exactly one issued USD buyer invoice must match this approved buyer settlement.');
  requireFact(products.length === 1 && SALESFORCE_ID.test(products[0].Id) && products[0].Name === 'DISPUTE SETTLEMENT' && products[0].IsActive === true,
    'DISPUTE_BUYER_CREDIT_PRODUCT_UNRESOLVED', 'The active DISPUTE SETTLEMENT product is unavailable or ambiguous.');
  requireFact(types.length === 1 && SALESFORCE_ID.test(types[0].Id) && types[0].DeveloperName === 'STEM_Charge'
    && types[0].SobjectType === 'STEM_Extra_Cost__c' && types[0].IsActive === true,
  'DISPUTE_BUYER_CREDIT_RECORD_TYPE_UNRESOLVED', 'The STEM Charge record type is unavailable or ambiguous.');
  requireFact(cents(plan.amount) <= cents(issued[0].Amount__c), 'DISPUTE_BUYER_CREDIT_EXCEEDS_INVOICE', 'The buyer credit exceeds the issued invoice amount.');
  Object.assign(plan, { invoiceId: issued[0].Id, productId: products[0].Id, recordTypeId: types[0].Id });
  plan.fields = nativeFields(plan);
  return { plan, found: await reconcileDisputeBuyerCredit({ plan, query, expectedChargeId }) };
}

export async function reconcileDisputeBuyerCredit({ plan, query, expectedChargeId = null }) {
  assertPlan(plan);
  requireFact(!expectedChargeId || SALESFORCE_ID.test(expectedChargeId), 'DISPUTE_BUYER_CREDIT_SCOPE_INVALID', 'The saved Salesforce charge identity is invalid.');
  const charges = await rows(query, `SELECT ${CHARGE_FIELDS} FROM STEM_Extra_Cost__c WHERE STEM__c = '${plan.stemId}'${expectedChargeId ? ` OR Id = '${expectedChargeId}'` : ''}`);
  const candidates = charges.filter(row => text(row.Description__c).includes(plan.marker) || sameId(row.Id, expectedChargeId));
  if (!candidates.length) return null;
  requireFact(candidates.length === 1, 'DISPUTE_BUYER_CREDIT_DUPLICATE', 'Multiple Salesforce charges claim this buyer settlement. Finance must reconcile them.');
  const charge = candidates[0];
  requireFact(CHARGE_FIELDS.split(',').every(name => Object.hasOwn(charge, name))
    && SALESFORCE_ID.test(charge.Id) && text(charge.Description__c).includes(plan.marker)
    && sameId(charge.STEM__c, plan.stemId) && !charge.STEM_Line_Item__c
    && sameId(charge.Product2Id__c, plan.productId) && sameId(charge.RecordTypeId, plan.recordTypeId)
    && charge.Fixed__c === true && charge.Unit_of_Measure__c === '1.' && charge.Cancelled__c === false
    && !charge.Supplier__c && !charge.Supplier_Invoice__c && !charge.Sell_FX_Side__c
    && (!charge.Sell_Currency__c || charge.Sell_Currency__c === 'USD')
    && ['Quantity__c', 'Quantity_Delivered_Per_BDN__c', 'Unit_Price__c', 'Lumpsum_Cost__c', 'Unit_Cost__c', 'Line_Total_Buy__c']
      .every(name => Object.hasOwn(charge, name) && (charge[name] == null || cents(charge[name]) === 0)),
  'DISPUTE_BUYER_CREDIT_NATIVE_MISMATCH', 'The saved Salesforce charge differs from the approved buyer settlement scope. Finance must review it.');
  const matches = cents(charge.Lumpsum_Price__c) === -cents(plan.amount) && cents(charge.Line_Total__c) === -cents(plan.amount);
  if (charge.Buyer_Invoice__c) {
    requireFact(SALESFORCE_ID.test(charge.Buyer_Invoice__c), 'DISPUTE_BUYER_CREDIT_NATIVE_MISMATCH', 'The linked buyer credit document identity is invalid.');
    const documents = await rows(query, `SELECT ${INVOICE_FIELDS} FROM Invoice__c WHERE Id = '${charge.Buyer_Invoice__c}'`);
    const invoice = documents.length === 1 ? documents[0] : null;
    const exactIssued = invoice && sameId(invoice.Id, charge.Buyer_Invoice__c) && sameId(invoice.STEM__c, plan.stemId)
      && sameId(invoice.STEM__r?.Account__c, plan.buyerAccountId) && invoice.Proforma__c === false && invoice.Deprecated__c === false
      && Boolean(text(invoice.File__c)) && (invoice.Original_Invoice__c || isBuyerCreditNote(invoice))
      && (!invoice.Original_Invoice__c || sameId(invoice.Original_Invoice__c, plan.invoiceId))
      && cents(invoice.Amount__c) !== null && cents(invoice.Amount__c) < 0
      && cents(invoice.Amount__c) === cents(charge.Line_Total__c) && usdInvoice(invoice);
    return {
      status: exactIssued && matches ? 'issued' : 'finance_review', creditKey: plan.creditKey, chargeId: charge.Id,
      linkedInvoiceId: charge.Buyer_Invoice__c, ...(exactIssued ? { issuedInvoiceId: invoice.Id } : {}),
      amount: cents(charge.Line_Total__c) == null ? null : -cents(charge.Line_Total__c) / 100, currency: 'USD',
    };
  }
  requireFact(matches, 'DISPUTE_BUYER_CREDIT_NATIVE_MISMATCH', 'The saved Salesforce charge amount differs from the approved buyer settlement.');
  return { status: 'matched', creditKey: plan.creditKey, chargeId: charge.Id, amount: plan.amount, currency: 'USD' };
}

export async function submitDisputeBuyerCredit({ plan, create, query, claimed = false }) {
  assertPlan(plan);
  requireFact(claimed === true, 'DISPUTE_BUYER_CREDIT_CLAIM_REQUIRED', 'An exclusive durable Salesforce creation claim is required.');
  const before = await reconcileDisputeBuyerCredit({ plan, query });
  if (before) return { plan, found: before };
  const invoices = await rows(query, `SELECT ${INVOICE_FIELDS} FROM Invoice__c WHERE STEM__c = '${plan.stemId}'`);
  const eligible = invoices.filter(invoice => eligibleInvoice(invoice, plan));
  const allFinals = invoices.filter(invoice => invoice.Proforma__c === false && invoice.Deprecated__c === false
    && !invoice.Original_Invoice__c && !isBuyerCreditNote(invoice) && text(invoice.File__c));
  requireFact(eligible.length === 1 && allFinals.length === 1 && sameId(eligible[0].Id, plan.invoiceId)
    && cents(plan.amount) <= cents(eligible[0].Amount__c), 'DISPUTE_BUYER_CREDIT_INVOICE_CHANGED', 'The issued buyer invoice changed before creating the charge.');
  let response;
  try {
    response = await create('STEM_Extra_Cost__c', { ...plan.fields });
  } catch {
    // The durable caller retains the create claim. An unknown submission only permits native readback.
    try {
      const found = await reconcileDisputeBuyerCredit({ plan, query });
      if (found) return { plan, found, reconciledAfterUncertainCreate: true };
    } catch { /* Keep the original claim unresolved until an exact read succeeds. */ }
    throw failure('DISPUTE_BUYER_CREDIT_CREATE_UNCERTAIN', 'Salesforce may have received this buyer credit charge. Reconcile the original operation before any further create.', 503);
  }
  requireFact(SALESFORCE_ID.test(response?.id || ''), 'DISPUTE_BUYER_CREDIT_CREATE_UNCERTAIN', 'Salesforce did not return a confirmed buyer credit charge identity. Reconcile the original operation.');
  try {
    const found = await reconcileDisputeBuyerCredit({ plan, query, expectedChargeId: response.id });
    requireFact(found && sameId(found.chargeId, response.id), 'DISPUTE_BUYER_CREDIT_CREATE_UNCERTAIN', 'The created buyer credit charge requires native readback before completion.');
    return { plan, found };
  } catch {
    throw failure('DISPUTE_BUYER_CREDIT_CREATE_UNCERTAIN', 'The created buyer credit charge requires native readback before completion.', 503);
  }
}
