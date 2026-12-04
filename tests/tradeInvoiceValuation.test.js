import assert from 'node:assert/strict';
import test from 'node:test';
import { projectTradeInvoiceValuation, TRADE_INVOICE_VALUATION_BASIS } from '../api/_tradeInvoiceValuation.js';

const BUYER = { side: 'buyer' };
const SUPPLIER = { side: 'supplier' };
const INVOICE_ID = 'a00000000000001';
const ORIGINAL_ID = 'a00000000000002';
const REVISION = '4f22fd84-b522-4c80-9d45-33a948c60bde';
const DATE = '2026-11-30';
const buyer = (changes = {}) => ({
  Id: INVOICE_ID, attributes: { type: 'Invoice__c' },
  Invoice_Date__c: DATE, Amount__c: '11.06', CurrencyIsoCode: 'USD', ...changes,
});
const supplier = (changes = {}) => ({
  Id: INVOICE_ID, attributes: { type: 'Supplier_Invoice__c' },
  Invoice_Date__c: DATE, Invoice_Amount__c: '5.01', CurrencyIsoCode: 'USD', ...changes,
});
const v2 = (currency, amount, rate, changes = {}) => ({
  FX_Valuation_Basis__c: TRADE_INVOICE_VALUATION_BASIS, FX_Native_Currency__c: currency,
  FX_Valuation_Date__c: DATE, Document_Native_Amount__c: amount,
  Document_FX_Rate__c: rate, Document_FX_Revision__c: rate == null ? null : REVISION,
  ...changes,
});

test('buyer EUR and supplier HKD retain the exact stored USD and reconcile using the stored rate direction', () => {
  const euro = projectTradeInvoiceValuation(buyer({ ...v2('EUR', '10.05', '1.100000'), Document_Currency__c: 'USD' }), BUYER);
  assert.deepEqual(euro, {
    id: INVOICE_ID, side: 'buyer', invoiceDate: DATE, originalInvoiceId: null, reissueOfInvoiceId: null,
    documentKind: 'invoice', basis: 'invoice-date-v2', valuationDate: DATE,
    nativeAmount: '10.05', nativeCurrency: 'EUR', usdAmount: '11.06',
    accountingAmount: '11.06', accountingCurrency: 'USD', rate: '1.100000', rateId: REVISION,
  });
  const hkd = projectTradeInvoiceValuation(supplier(v2('HKD', 10.01, 2)), SUPPLIER);
  assert.equal(hkd.nativeAmount, '10.01');
  assert.equal(hkd.nativeCurrency, 'HKD');
  assert.equal(hkd.usdAmount, '5.01');
  assert.equal(hkd.rate, '2');
});

test('authoritative credits keep negative amounts and reissues keep their distinct positive evidence', () => {
  const credit = projectTradeInvoiceValuation(buyer({
    ...v2('EUR', '-10.05', '1.1'), Amount__c: '-11.06', Original_Invoice__c: ORIGINAL_ID,
  }), BUYER);
  assert.equal(credit.documentKind, 'credit');
  assert.equal(credit.originalInvoiceId, ORIGINAL_ID);
  assert.equal(credit.nativeAmount, '-10.05');
  assert.equal(credit.usdAmount, '-11.06');
  const refundSizedCredit = projectTradeInvoiceValuation(supplier({
    ...v2('HKD', '-0.01', '100'), Invoice_Amount__c: '0.00', Original_Supplier_Invoice__c: ORIGINAL_ID,
  }), SUPPLIER);
  assert.equal(refundSizedCredit.usdAmount, '0.00');

  const reissue = projectTradeInvoiceValuation(supplier({
    ...v2('USD', 50, null), Invoice_Amount__c: 50, Reissue_Of_Supplier_Invoice__c: ORIGINAL_ID,
  }), SUPPLIER);
  assert.equal(reissue.documentKind, 'reissue');
  assert.equal(reissue.reissueOfInvoiceId, ORIGINAL_ID);
  assert.equal(reissue.rate, null);
  assert.equal(reissue.usdAmount, '50.00');
});

test('legacy accounting currency and exact stored amount remain authoritative', () => {
  const ordinary = projectTradeInvoiceValuation(buyer({
    CurrencyIsoCode: 'GBP', Document_Currency__c: 'USD', Amount__c: '-9999999999999999.99',
    Original_Invoice__c: ORIGINAL_ID, Invoice_Date__c: null,
  }), BUYER);
  assert.equal(ordinary.documentKind, 'credit');
  assert.equal(ordinary.basis, 'legacy');
  assert.equal(ordinary.accountingCurrency, 'GBP');
  assert.equal(ordinary.nativeAmount, '-9999999999999999.99');
  assert.equal(ordinary.accountingAmount, ordinary.nativeAmount);
  assert.equal(ordinary.usdAmount, null);
  assert.equal(ordinary.invoiceDate, null);
  const singleCurrency = projectTradeInvoiceValuation(supplier({ CurrencyIsoCode: null }), {
    ...SUPPLIER, legacyAccountingCurrency: 'USD',
  });
  assert.equal(singleCurrency.usdAmount, '5.01');
  assert.throws(() => projectTradeInvoiceValuation(supplier({ CurrencyIsoCode: null, Document_Currency__c: 'USD' }), SUPPLIER),
    /legacy invoice posting currency could not be verified/);
});

test('legacy USD invoices with converted charges retain ordinary USD reporting', () => {
  const chargeProof = 'a'.repeat(64);
  const extraEvidence = {
    Document_Currency__c: 'USD',
    Legacy_USD_Charge_Proof__c: chargeProof,
    Document_FX_Fingerprint__c: chargeProof,
    Document_FX_Confirmed_At__c: DATE + 'T04:00:00Z',
    Document_FX_Side__c: null,
  };
  for (const [row, side] of [
    [buyer({ ...extraEvidence, Amount__c: '125.00' }), BUYER],
    [supplier({ ...extraEvidence, Invoice_Amount__c: '125.00' }), SUPPLIER],
  ]) {
    const report = projectTradeInvoiceValuation(row, side);
    assert.equal(report.basis, 'legacy');
    assert.equal(report.nativeCurrency, 'USD');
    assert.equal(report.usdAmount, '125.00');
    assert.equal(report.rate, null);
  }
});

test('preserves managed legacy HKD document and USD accounting snapshots', () => {
  const row = supplier({
    Document_Currency__c: 'HKD', Document_HKD_Amount__c: '80.40', Invoice_Amount__c: 10.05,
    Document_FX_Rate__c: '8.000000', Document_FX_Revision__c: 'legacy-fx-revision',
  });
  const projection = projectTradeInvoiceValuation(row, SUPPLIER);
  assert.equal(projection.nativeCurrency, 'HKD');
  assert.equal(projection.nativeAmount, '80.40');
  assert.equal(projection.accountingCurrency, 'USD');
  assert.equal(projection.usdAmount, '10.05');
  assert.equal(projection.rateId, 'legacy-fx-revision');
  assert.throws(() => projectTradeInvoiceValuation({ ...row, CurrencyIsoCode: 'HKD' }, SUPPLIER),
    /contradictory posting currency/);
  assert.throws(() => projectTradeInvoiceValuation({ ...row, Invoice_Amount__c: '10.04' }, SUPPLIER),
    /does not reconcile to the legacy HKD snapshot/);
  assert.throws(() => projectTradeInvoiceValuation({ ...row, Document_Currency__c: 'USD' }, SUPPLIER),
    /contradictory native HKD evidence/);
});

test('fails closed on incomplete and malformed v2 snapshots without substituting historical defaults', () => {
  const invalid = [
    buyer({ ...v2('CNY', '10.05', '1.1') }),
    buyer({ ...v2('EUR', '10.05', '1.1'), Amount__c: '11.05' }),
    buyer({ ...v2('EUR', '10.05', '1.1'), FX_Valuation_Date__c: '2026-11-29' }),
    buyer({ ...v2('EUR', '10.05', '1.1'), Invoice_Date__c: '2026-11-31' }),
    buyer({ ...v2('EUR', '10.05', '1.1'), Invoice_Date__c: null }),
    buyer({ ...v2('EUR', '10.05', '1.1'), CurrencyIsoCode: 'EUR' }),
    buyer({ ...v2('EUR', '10.05', null) }),
    buyer({ ...v2('EUR', '10.05', '1.1000001') }),
    buyer({ ...v2('EUR', '10.05', '0') }),
    buyer({ ...v2('EUR', '10.05', '100.000001') }),
    buyer({ ...v2('EUR', '10.05', '1.1'), Document_FX_Revision__c: 'legacy-fx-revision' }),
    buyer({ ...v2('EUR', '10.05', '1.1'), Document_Native_Amount__c: null }),
    buyer({ ...v2('EUR', '10.05', '1.1'), FX_Valuation_Basis__c: null }),
    buyer({ ...v2('EUR', '10.05', '1.1'), FX_Valuation_Basis__c: 'invoice-date-v3' }),
    buyer({ ...v2('USD', '11.06', '1') }),
    buyer({ ...v2('USD', '11.06', null), Amount__c: '11.069' }),
    buyer({ ...v2('USD', '1000000000000.00', null), Amount__c: '1000000000000.00' }),
    buyer({ ...v2('EUR', '10.05', '1.1'), Original_Invoice__c: ORIGINAL_ID }),
    buyer({ ...v2('EUR', '-10.05', '1.1'), Amount__c: '-11.06' }),
    buyer({ ...v2('EUR', '-10.05', '1.1'), Original_Invoice__c: ORIGINAL_ID, Reissue_Of_Invoice__c: 'a00000000000003' }),
    buyer({ ...v2('EUR', '-10.05', '1.1'), Original_Invoice__c: INVOICE_ID + 'AAA' }),
  ];
  for (const row of invalid) {
    assert.throws(() => projectTradeInvoiceValuation(row, BUYER), { code: 'TRADE_INVOICE_VALUATION_INVALID' });
  }
  assert.throws(() => projectTradeInvoiceValuation(buyer(v2('EUR', '10.05', '1.1')), SUPPLIER),
    { code: 'TRADE_INVOICE_VALUATION_INVALID' });
});
