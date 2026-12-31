function finiteAmount(value) {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function text(value) {
  return String(value || '').trim();
}

/** Prefer explicit credit-note flags when available; retain legacy CN names. */
export function isBuyerCreditNote(invoice) {
  return Boolean(invoice)
    && (invoice.Is_Credit_Note__c === true
      || invoice.Credit_Note__c === true
      || invoice.CreditNote__c === true
      || /(?:^|-)CN(?:-|$)/i.test(text(invoice.Name)));
}

export function isFinalBuyerInvoice(invoice) {
  return Boolean(invoice)
    && invoice.Proforma__c !== true
    && invoice.Deprecated__c !== true
    && !isBuyerCreditNote(invoice);
}

export function resolveBuyerFinancialAmount({
  salesforceAmount,
  calculatedAmount,
  finalInvoiceIssued,
} = {}) {
  const issuedAmount = finiteAmount(salesforceAmount);
  const expectedAmount = finiteAmount(calculatedAmount);
  if (finalInvoiceIssued === true) {
    return {
      amount: issuedAmount,
      source: 'issued_invoice',
      calculatedAmount: expectedAmount,
    };
  }
  if (expectedAmount != null && expectedAmount > 0) {
    return {
      amount: expectedAmount,
      source: 'calculated_unissued',
      calculatedAmount: expectedAmount,
    };
  }
  return {
    amount: issuedAmount,
    source: issuedAmount == null ? 'unavailable' : 'salesforce_unissued_fallback',
    calculatedAmount: expectedAmount,
  };
}

// Match the native receivable panel's evidence of issuance. A linked credit
// note changes the amount but never starts the issued-invoice basis.
export function isIssuedBuyerInvoice(invoice) {
  return isFinalBuyerInvoice(invoice) && !invoice.Original_Invoice__c
    && Boolean(text(invoice.File__c)) && finiteAmount(invoice.Amount__c) != null;
}

function receivableEvidenceError() {
  return Object.assign(new Error('Buyer invoice evidence does not reconcile to Salesforce. Refresh and retry.'), {
    status: 503,
    code: 'BUYER_RECEIVABLE_EVIDENCE_INCOMPLETE',
  });
}

const amountInCents = value => Math.round(finiteAmount(value) * 100);
const isSalesforceId = value => /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/.test(value || '');
const idKey = value => String(value || '').slice(0, 15);

export function projectBuyerReceivables(stems, invoices) {
  const byStem = new Map(stems.map(stem => [idKey(stem.Id), []]));
  const seen = new Set();
  for (const invoice of invoices) {
    const group = byStem.get(idKey(invoice.STEM__c));
    const key = idKey(invoice.Id);
    if (!group || !isSalesforceId(invoice.Id) || seen.has(key)) throw receivableEvidenceError();
    seen.add(key);
    if (invoice.Deprecated__c === true) continue;
    if (typeof invoice.Proforma__c !== 'boolean' || invoice.Deprecated__c !== false
      || !Object.hasOwn(invoice, 'Amount__c')
      || (!invoice.Proforma__c && (!Object.hasOwn(invoice, 'File__c')
        || !Object.hasOwn(invoice, 'Original_Invoice__c')))) throw receivableEvidenceError();
    if (invoice.Amount__c == null) continue;
    if (finiteAmount(invoice.Amount__c) == null) throw receivableEvidenceError();
    group.push(invoice);
  }
  return stems.map(stem => {
    const group = byStem.get(idKey(stem.Id));
    const issued = group.filter(isIssuedBuyerInvoice);
    const proformas = group.filter(invoice => invoice.Proforma__c);
    const credits = group.filter(invoice => !invoice.Proforma__c
      && (invoice.Original_Invoice__c || isBuyerCreditNote(invoice)));
    const invoiceBasis = issued.length ? issued : proformas;
    if (!invoiceBasis.length) return { ...stem, _Buyer_Invoice_Issued: false };
    const expected = [...invoiceBasis, ...credits].reduce((sum, invoice) => sum + amountInCents(invoice.Amount__c), 0);
    const raw = finiteAmount(stem.Total_Invoice_Amount__c);
    const groupAmount = group.reduce((sum, invoice) => sum + amountInCents(invoice.Amount__c), 0);
    if (Math.round((raw ?? 0) * 100) !== groupAmount) throw receivableEvidenceError();
    const balance = finiteAmount(stem.Receivable_Balance__c);
    return {
      ...stem,
      _Buyer_Invoice_Issued: issued.length > 0,
      Total_Invoice_Amount__c: expected / 100,
      ...(balance != null && { Receivable_Balance__c: (Math.round(balance * 100) + expected - groupAmount) / 100 }),
    };
  });
}

// Query only the STEMs already admitted by the caller's record access filter.
// No SOQL LIMIT is used. The provider must return the complete paginated result.
export async function readBuyerInvoiceEvidence(stems, queryBatches) {
  const ids = [...new Map(stems.map(stem => [idKey(stem.Id), stem.Id])).values()];
  if (!ids.length) return [];
  if (!ids.every(isSalesforceId)) throw receivableEvidenceError();
  const batches = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const group = ids.slice(offset, offset + 100);
    batches.push({
      soql: `SELECT Id, Name, STEM__c, Amount__c, Proforma__c, Deprecated__c, Original_Invoice__c, File__c FROM Invoice__c WHERE STEM__c IN (${group.map(id => `'${id}'`).join(', ')}) AND Deprecated__c = false`,
      clean: true, limit: 5000, softFail: false,
    });
  }
  const results = await queryBatches(batches);
  if (results.length !== batches.length || results.some(result => result?.error || !Array.isArray(result?.records)
    || result.totalSize !== result.records.length || result.records.length > 5000)) throw receivableEvidenceError();
  return results.flatMap(result => result.records);
}

export async function readBuyerReceivables(stems, queryBatches) {
  return projectBuyerReceivables(stems, await readBuyerInvoiceEvidence(stems, queryBatches));
}
