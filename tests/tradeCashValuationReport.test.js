import assert from 'node:assert/strict';
import test from 'node:test';
import { projectTradeCashValuationReport } from '../api/_tradeCashValuationReport.js';

const id = number => `a00${String(number).padStart(12, '0')}`;
const payment = (number, changes = {}) => ({
  Id: id(number), Direction__c: 'Sell', Kind__c: 'Payment', Currency__c: 'HKD',
  Cash_HKD_Amount__c: '780.01', Cash_USD_Amount__c: '100.00', FX_Rate__c: '7.800000',
  FX_Revision__c: 'stored-legacy-revision', Payment_Date__c: '2026-11-30', ...changes,
});
const v2 = (number, changes = {}) => payment(number, {
  Currency__c: 'USD', FX_Valuation_Basis__c: 'cash-date-v2', FX_Native_Currency__c: 'EUR',
  Cash_Native_Amount__c: '150.25', Cash_HKD_Amount__c: null, Cash_USD_Amount__c: null,
  FX_Rate__c: null, FX_Revision__c: null, ...changes,
});

test('uses the actual inclusive payment date and retains each partial cash event independently', () => {
  const rows = [
    payment(1, { Payment_Date__c: '2026-11-29', CreatedDate: '2026-11-30T00:00:00Z' }),
    payment(2, { Payment_Date__c: '2026-11-30', CreatedDate: '2026-12-12T00:00:00Z' }),
    payment(3, { Payment_Date__c: '2026-12-01', Cash_HKD_Amount__c: '390.00', Cash_USD_Amount__c: '50.00' }),
    payment(4, { Payment_Date__c: '2026-12-01', Cash_HKD_Amount__c: '78.00', Cash_USD_Amount__c: '10.00' }),
    payment(5, { Payment_Date__c: '2026-12-02', Direction__c: 'Buy' }),
  ];
  const result = projectTradeCashValuationReport(rows, { fromDate: '2026-11-30', toDate: '2026-12-01' });
  assert.deepEqual(result.events.map(event => event.id), [id(2), id(3), id(4)]);
  assert.deepEqual(result.daily.map(({ paymentDate, direction, eventCount, usdCashFlow }) =>
    [paymentDate, direction, eventCount, usdCashFlow]), [
    ['2026-11-30', 'Sell', 1, '100.00'], ['2026-12-01', 'Sell', 2, '60.00'],
  ]);
  assert.equal(result.totalsByDirection[0].usdCashFlow, '160.00');
  assert.equal(result.events[0].fxRevision, 'stored-legacy-revision');
  assert.equal(result.events[0].fxRate, '7.800000');
  assert.deepEqual(projectTradeCashValuationReport(rows, { direction: 'Buy' }).events.map(event => event.id), [id(5)]);
});

test('retains currency-specific originals and signs refunds opposite to their trade direction', () => {
  const result = projectTradeCashValuationReport([
    payment(1, { Direction__c: 'Buy' }),
    payment(2, { Direction__c: 'Buy', Kind__c: 'Refund', Cash_HKD_Amount__c: '39.00', Cash_USD_Amount__c: '5.00' }),
    v2(3, { Cash_USD_Amount__c: '165.01' }),
    v2(4, { Kind__c: 'Refund', Cash_Native_Amount__c: '5.00', Cash_USD_Amount__c: '5.46' }),
    payment(5, { Currency__c: 'USD', Cash_HKD_Amount__c: null, Cash_USD_Amount__c: '1.00' }),
  ]);
  const [buy, sell] = result.totalsByDirection;
  assert.equal(buy.usdCashFlow, '-95.00');
  assert.deepEqual(buy.originalByCurrency, { HKD: { eventCount: 2, grossOriginalAmount: '819.01', cashFlow: '-741.01' } });
  assert.equal(sell.usdCashFlow, '160.55');
  assert.deepEqual(sell.originalByCurrency, {
    EUR: { eventCount: 2, grossOriginalAmount: '155.25', cashFlow: '145.25' },
    USD: { eventCount: 1, grossOriginalAmount: '1.00', cashFlow: '1.00' },
  });
  assert.deepEqual(result.events.map(event => [event.id, event.nativeCashFlow, event.usdCashFlow]), [
    [id(1), '-780.01', '-100.00'], [id(2), '39.00', '5.00'],
    [id(3), '150.25', '165.01'], [id(4), '-5.00', '-5.46'], [id(5), '1.00', '1.00'],
  ]);
});

test('pending valuations never become known zeroes or complete USD totals', () => {
  const result = projectTradeCashValuationReport([
    v2(1, { Cash_Native_Amount__c: '1.00' }),
    v2(2, { Kind__c: 'Refund', Cash_Native_Amount__c: '2.50', FX_Rate__c: '1.125' }),
    payment(3, { Cash_HKD_Amount__c: '0.01', Cash_USD_Amount__c: '0.00' }),
    v2(4, { Direction__c: 'Buy', FX_Native_Currency__c: 'HKD', Cash_Native_Amount__c: '2.00' }),
  ]);
  const [buy, sell] = result.totalsByDirection;
  assert.equal(buy.usdComplete, false);
  assert.equal(buy.usdCashFlow, null);
  assert.equal(buy.valuedUsdCashFlow, null);
  assert.equal(sell.usdComplete, false);
  assert.equal(sell.usdCashFlow, null);
  assert.equal(sell.valuedUsdCashFlow, '0.00');
  assert.deepEqual(sell.pendingOriginalByCurrency, { EUR: { eventCount: 2, grossOriginalAmount: '3.50', cashFlow: '-1.50' } });
  assert.deepEqual(buy.pendingOriginalByCurrency, { HKD: { eventCount: 1, grossOriginalAmount: '2.00', cashFlow: '-2.00' } });
  assert.deepEqual(result.events.map(event => [event.id, event.valuationStatus, event.usdAmount]), [
    [id(4), 'pending', null], [id(1), 'pending', null], [id(2), 'pending', null], [id(3), 'valued', '0.00'],
  ]);
  assert.throws(() => projectTradeCashValuationReport([payment(6, { Cash_USD_Amount__c: null })]),
    /no stored USD valuation evidence/);
  assert.throws(() => projectTradeCashValuationReport([v2(6, { Cash_USD_Amount__c: undefined })]),
    /no stored USD valuation evidence/);
});

test('uses exact stored cents for report totals without consulting rate or bank values', () => {
  const result = projectTradeCashValuationReport([
    v2(1, { Cash_Native_Amount__c: '9999999999999999.99', Cash_USD_Amount__c: '9999999999999999.99', FX_Rate__c: '1.2' }),
    v2(2, { Cash_Native_Amount__c: '0.02', Cash_USD_Amount__c: '0.02', Bank_Native_Amount__c: 400, Bank_Currency__c: 'EUR' }),
  ]);
  assert.equal(result.totalsByDirection[0].usdCashFlow, '10000000000000000.01');
  assert.equal(result.totalsByDirection[0].originalByCurrency.EUR.grossOriginalAmount, '10000000000000000.01');
  assert.throws(() => projectTradeCashValuationReport([v2(3, { Cash_USD_Amount__c: '2.019' })]), { code: 'TRADE_CASH_REPORT_INVALID' });
  assert.throws(() => projectTradeCashValuationReport([v2(3, { Cash_USD_Amount__c: 1e14 })]), { code: 'TRADE_CASH_REPORT_INVALID' });
});

test('rejects duplicate Salesforce identities, allocation rows and malformed dates', () => {
  const longId = id(1) + 'AAA';
  assert.throws(() => projectTradeCashValuationReport([payment(1), payment(1, { Id: longId })]), /Duplicate cash event/);
  assert.throws(() => projectTradeCashValuationReport([payment(1, { Id: longId }), payment(1, { Id: longId.toUpperCase() })]),
    /Duplicate cash event/);
  assert.throws(() => projectTradeCashValuationReport([payment(1, { Kind__c: 'Applied' })]), /immutable bank events/);
  assert.throws(() => projectTradeCashValuationReport([payment(1, { attributes: { type: 'Trade_Cash_Allocation__c' } })]), /immutable bank events/);
  assert.throws(() => projectTradeCashValuationReport([payment(1, { Payment_Date__c: '2026-02-29' })]), { code: 'TRADE_CASH_REPORT_INVALID' });
  assert.throws(() => projectTradeCashValuationReport([payment(1)], { fromDate: '2026-12-01', toDate: '2026-11-30' }),
    { code: 'TRADE_CASH_REPORT_INVALID' });
  assert.throws(() => projectTradeCashValuationReport([v2(1, { FX_Valuation_Basis__c: 'unknown' })]), /unknown valuation basis/);
});
