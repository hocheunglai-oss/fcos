export const TRADE_INVOICE_VALUATION_BASIS = 'invoice-date-v2';

const DOCUMENTS = {
  buyer: {
    object: 'Invoice__c', amount: 'Amount__c', original: 'Original_Invoice__c', reissue: 'Reissue_Of_Invoice__c',
  },
  supplier: {
    object: 'Supplier_Invoice__c', amount: 'Invoice_Amount__c', original: 'Original_Supplier_Invoice__c', reissue: 'Reissue_Of_Supplier_Invoice__c',
  },
};
const SALESFORCE_ID = /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const NATIVE_CURRENCIES = ['USD', 'EUR', 'HKD'];
const MAX_SAFE_CENTS = BigInt(Number.MAX_SAFE_INTEGER);
const MAX_V2_CENTS = 99_999_999_999_999n;
const RATE_SCALE = 1_000_000n;

function invalid(message) {
  return Object.assign(new Error(message), { code: 'TRADE_INVOICE_VALUATION_INVALID' });
}

function present(value) {
  return value != null && value !== '';
}

function amountCents(value, field) {
  const match = ['string', 'number'].includes(typeof value)
    && /^(-?)(\d{1,16})(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) throw invalid(`The invoice's ${field} must be an exact two-decimal amount.`);
  const cents = BigInt(match[2] + (match[3] || '').padEnd(2, '0'));
  if (typeof value === 'number' && cents > MAX_SAFE_CENTS) {
    throw invalid(`The invoice's ${field} requires exact decimal text.`);
  }
  return match[1] ? -cents : cents;
}

function amountText(cents) {
  const absolute = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

function rateEvidence(row, v2) {
  const { Document_FX_Rate__c: rawRate, Document_FX_Revision__c: revision } = row;
  const rate = ['string', 'number'].includes(typeof rawRate) ? String(rawRate) : '';
  const match = /^(\d{1,3})(?:\.(\d{1,6}))?$/.exec(rate);
  const scaled = match ? BigInt(match[1] + (match[2] || '').padEnd(6, '0')) : 0n;
  if (scaled <= 0n || scaled > 100n * RATE_SCALE || typeof revision !== 'string'
      || !revision.trim() || revision.length > 80 || (v2 && !UUID.test(revision))) {
    throw invalid('The invoice is missing valid stored exchange rate and revision evidence.');
  }
  return { rate, rateId: revision, scaled };
}

function validDate(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

function roundedDivision(value, divisor) {
  const absolute = value < 0n ? -value : value;
  const result = (2n * absolute + divisor) / (2n * divisor);
  return value < 0n ? -result : result;
}

function expectedUsd(native, currency, scaledRate) {
  if (currency === 'EUR') return roundedDivision(native * scaledRate, RATE_SCALE);
  if (currency === 'HKD') return roundedDivision(native * RATE_SCALE, scaledRate);
  return native;
}

function isoCurrency(value) {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value);
}

function invoiceLineage(row, { original, reissue }) {
  const originalInvoiceId = row[original] ?? null;
  const reissueOfInvoiceId = row[reissue] ?? null;
  for (const related of [originalInvoiceId, reissueOfInvoiceId]) {
    if (related !== null && (typeof related !== 'string' || !SALESFORCE_ID.test(related)
        || related.slice(0, 15) === row.Id.slice(0, 15))) {
      throw invalid('The invoice has invalid original or reissue lineage.');
    }
  }
  if (originalInvoiceId && reissueOfInvoiceId) throw invalid('The invoice cannot be both a credit and a reissue.');
  return {
    originalInvoiceId, reissueOfInvoiceId,
    documentKind: originalInvoiceId ? 'credit' : reissueOfInvoiceId ? 'reissue' : 'invoice',
  };
}

function reportedAmounts({ native, usd, nativeCurrency, accounting, accountingCurrency, rate, rateId }) {
  return {
    nativeAmount: amountText(native), nativeCurrency,
    usdAmount: usd === null ? null : amountText(usd),
    accountingAmount: amountText(accounting), accountingCurrency,
    rate, rateId,
  };
}

function projectV2(row, common, accounting) {
  const nativeCurrency = row.FX_Native_Currency__c;
  const date = row.FX_Valuation_Date__c;
  const native = amountCents(row.Document_Native_Amount__c, 'native total');
  if (!NATIVE_CURRENCIES.includes(nativeCurrency) || !validDate(date) || common.invoiceDate !== date
      || (present(row.CurrencyIsoCode) && row.CurrencyIsoCode !== 'USD')) {
    throw invalid('The v2 invoice currency or stored valuation date does not match its posted evidence.');
  }
  if (native < -MAX_V2_CENTS || native > MAX_V2_CENTS || accounting < -MAX_V2_CENTS || accounting > MAX_V2_CENTS) {
    throw invalid('The v2 invoice amounts exceed the supported valuation precision.');
  }
  if ((common.documentKind === 'credit' && native >= 0n) || (common.documentKind !== 'credit' && native < 0n)
      || (common.documentKind === 'reissue' && native === 0n)) {
    throw invalid('The v2 invoice sign does not match its original or reissue lineage.');
  }
  let evidence = { rate: null, rateId: null, scaled: null };
  if (nativeCurrency === 'USD') {
    if (present(row.Document_FX_Rate__c) || present(row.Document_FX_Revision__c)) {
      throw invalid('A v2 USD invoice cannot include a foreign exchange rate.');
    }
  } else {
    evidence = rateEvidence(row, true);
  }
  if (expectedUsd(native, nativeCurrency, evidence.scaled) !== accounting) {
    throw invalid('The posted USD amount does not reconcile to the immutable v2 invoice snapshot.');
  }
  return {
    ...common, basis: TRADE_INVOICE_VALUATION_BASIS, valuationDate: date,
    ...reportedAmounts({ native, usd: accounting, nativeCurrency, accounting, accountingCurrency: 'USD', ...evidence }),
  };
}

/**
 * Projects one already-authorized Salesforce invoice and never looks up a replacement rate.
 * Amounts retain their posted sign and are exact two-decimal strings. A legacy posting in a
 * non-USD currency has a null USD amount unless an immutable legacy HKD document snapshot proves it.
 */
export function projectTradeInvoiceValuation(row, { side, legacyAccountingCurrency = null } = {}) {
  const document = Object.hasOwn(DOCUMENTS, side) && DOCUMENTS[side];
  if (!document || typeof row?.Id !== 'string' || !SALESFORCE_ID.test(row.Id)
      || (row.attributes?.type && row.attributes.type !== document.object)) {
    throw invalid('An exact buyer or supplier invoice identity is required.');
  }
  const accounting = amountCents(row[document.amount], 'posted total');
  const invoiceDate = row.Invoice_Date__c ?? null;
  if (invoiceDate !== null && !validDate(invoiceDate)) throw invalid('The source invoice date is malformed.');
  const common = { id: row.Id, side, invoiceDate, ...invoiceLineage(row, document) };
  if (row.FX_Valuation_Basis__c === TRADE_INVOICE_VALUATION_BASIS) return projectV2(row, common, accounting);
  if (['FX_Valuation_Basis__c', 'FX_Native_Currency__c', 'FX_Valuation_Date__c', 'Document_Native_Amount__c']
    .some(field => present(row[field]))) {
    throw invalid('The invoice has incomplete or unknown v2 valuation evidence.');
  }

  const legacy = { ...common, basis: 'legacy', valuationDate: null };
  const accountingCurrency = row.CurrencyIsoCode ?? legacyAccountingCurrency;
  if (row.Document_Currency__c === 'HKD') {
    if (accountingCurrency !== null && accountingCurrency !== 'USD') {
      throw invalid('The legacy HKD document has contradictory posting currency evidence.');
    }
    const native = amountCents(row.Document_HKD_Amount__c, 'native HKD total');
    const evidence = rateEvidence(row, false);
    if (expectedUsd(native, 'HKD', evidence.scaled) !== accounting) {
      throw invalid('The posted USD amount does not reconcile to the legacy HKD snapshot.');
    }
    return {
      ...legacy,
      ...reportedAmounts({ native, usd: accounting, nativeCurrency: 'HKD', accounting, accountingCurrency: 'USD', ...evidence }),
    };
  }

  if (['Document_HKD_Amount__c', 'Document_FX_Rate__c', 'Document_FX_Revision__c'].some(field => present(row[field]))) {
    throw invalid('The legacy invoice has incomplete or contradictory native HKD evidence.');
  }
  if (!isoCurrency(accountingCurrency)) throw invalid('The legacy invoice posting currency could not be verified.');
  return {
    ...legacy,
    ...reportedAmounts({
      native: accounting, usd: accountingCurrency === 'USD' ? accounting : null, nativeCurrency: accountingCurrency,
      accounting, accountingCurrency, rate: null, rateId: null,
    }),
  };
}
