import test from 'node:test';
import { runWithDeploymentRequestSafety } from '../api/_deploymentReadOnly.js';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import assert from 'node:assert/strict';
import { calculateStemFinance, createDashboardFinanceLoader, financeDate, financeToday, summarizeDashboardFinance, validateFinanceSnapshot } from '../api/_dashboardFinance.js';
import { createFinanceSettingsHandlers, validateAnnualInterestRate, validateBankChargesUsd } from '../api/_dashboardFinanceSettings.js';

const settings = { annualInterestRatePct: 5, bankChargesUsd: { UBS: 10, DBS: 15 }, revision: 1 };
const buyer = '001000000000001'; const supplier = '001000000000002';
const stemId = 'a01000000000001'; const invoiceId = 'a02000000000001';
const stem = { id: stemId, currency: 'USD', netPnl: 10000, buyer: 110000, buyerAccountId: buyer, receivableBalance: 110000, deliveryDate: '2026-01-01' };
let sequence = 0;
const payment = (type, amount, date, patch = {}) => ({ id: `payment${++sequence}`, type, amount, date, stemId, currency: 'USD', accountId: type === 'Payable' ? supplier : buyer, ...patch });
const run = (payments, extra = {}, asOfDate = '2026-01-21', annualInterestRatePct = 5) => ({ ...calculateStemFinance({ stem, payments, supplierAccountIds: [supplier], ...extra }, { annualInterestRatePct, asOfDate }), bankCharge: 0 });

test('finance uses actual changing cash balances: agreed 219.18 example and settled cutoff', () => {
  const result = run([payment('Payable', 100000, '2026-01-01'), payment('Receivable', 40000, '2026-01-11'), payment('Receivable', 70000, '2026-01-21')], {
    stem: { ...stem, receivableBalance: 0 }, finalBuyerInvoiceIssued: true,
  }, '2026-06-01');
  assert.equal(result.financeCost, 219.18); assert.equal(result.ebit, 9780.82);
  assert.equal(result.status, 'settled'); assert.equal(result.throughDate, '2026-01-21');
});

test('finance retains advance receipts, offsets same-day events and never credits negative funding', () => {
  assert.equal(run([payment('Receivable', 110000, '2026-01-01'), payment('Payable', 100000, '2026-01-11')]).financeCost, 0);
  assert.equal(run([payment('Payable', 100000, '2026-01-01'), payment('Receivable', 110000, '2026-01-01')]).financeCost, 0);
  assert.equal(run([payment('Receivable', 50000, '2026-01-01'), payment('Payable', 100000, '2026-01-11')]).financeCost, 68.49);
});

test('finance accrues unpaid balances to the as-of date with Actual/365, including leap days', () => {
  const result = run([payment('Payable', 100000, '2026-01-01')], {}, '2026-01-31');
  assert.equal(result.financeCost, 410.96); assert.equal(result.accruing, true);
  assert.equal(run([payment('Payable', 36500, '2028-02-28')], { stem: { ...stem, deliveryDate: '2028-02-28' } }, '2028-03-01').financeCost, 10);
  assert.equal(run([payment('Payable', 100000, '2026-01-01')], {}, '2026-01-31', 0).financeCost, 0);
  assert.equal(run([payment('Payable', 100000, '2026-01-01')], {}, '2026-01-31', 10).financeCost, 821.92);
});

test('signed actual refunds change funding; remittances, noncash discounts and charges do not', () => {
  const payable = payment('Payable', 100000, '2026-01-01', { supplierInvoiceId: invoiceId });
  const result = run([payable, { ...payable }, payment('Payable', -50000, '2026-01-11', { supplierInvoiceId: invoiceId }),
    payment('Payable', 1000, '2026-01-12', { supplierInvoiceId: invoiceId, volumeDiscountId: 'discount1' }),
    payment('Payable_Remittance', 1000000, '2026-01-01'), payment('Receivable_Remittance', 1000000, '2026-01-01'),
    payment('Bank_Charge', 20, '2026-01-01'), payment('Write_Off', 10, '2026-01-01'), payment('Commission', 50, '2026-01-01')], {
    supplierInvoices: [{ id: invoiceId, stemId, supplierId: supplier, amount: 51000, balance: 0, currency: 'USD' }],
  });
  assert.equal(result.financeCost, 205.48); assert.equal(result.complete, true);
  const refund = run([payment('Payable', 100000, '2026-01-01'), payment('Receivable', 100000, '2026-01-01'), payment('Receivable', -50000, '2026-01-11')]);
  assert.equal(refund.financeCost, 68.49);
});

test('closed loss-making STEM stops at actual final receipt and does not finance the loss forever', () => {
  const result = run([payment('Payable', 100000, '2026-01-01'), payment('Receivable', 80000, '2026-01-11'), payment('Payable', 1000, '2026-02-01')], {
    stem: { ...stem, buyer: 80000, netPnl: -21000, receivableBalance: 0 }, finalBuyerInvoiceIssued: true,
  }, '2026-12-31');
  assert.equal(result.financeCost, 136.99); assert.equal(result.ebit, -21136.99); assert.equal(result.accruing, false);
});

test('signed reversals remain cash, while ambiguous reversed originals are unavailable', () => {
  const result = run([payment('Payable', 100000, '2026-01-01'), payment('Payable', -100000, '2026-01-11', { status: 'Reversed' })]);
  assert.equal(result.financeCost, 136.99); assert.equal(result.fundedBalance, 0);
  assert.equal(run([payment('Payable', 100000, '2026-01-01', { status: 'Reversed' })]).complete, false);
});

test('discount boolean, commission linkage and remittance provenance exclude noncash allocations', () => {
  const result = run([payment('Payable', 100000, '2026-01-01', { supplierInvoiceId: invoiceId }),
    payment('Payable', 1000, '2026-01-01', { supplierInvoiceId: invoiceId, isVolumeDiscount: true }),
    payment('Payable', 10000, '2026-01-01', { commissionInvoiceId: 'commission' }),
    payment('Payable', 100000, '2026-01-01', { isRemittance: true })], {
    supplierInvoices: [{ id: invoiceId, stemId, supplierId: supplier, amount: 101000, balance: 0, currency: 'USD' }],
  });
  assert.equal(result.complete, true); assert.equal(result.financeCost, 273.97);
});

test('a real prepayment keeps its original date and cash identity after invoice linking', () => {
  const prepayment = payment('Payable', 100000, '2026-01-01');
  const before = run([prepayment]);
  const linked = { ...prepayment, supplierInvoiceId: invoiceId };
  const after = run([linked, { ...linked }], {
    supplierInvoices: [{ id: invoiceId, stemId, supplierId: supplier, amount: 100000, balance: 0, currency: 'USD' }],
  });
  assert.equal(before.financeCost, 273.97); assert.equal(after.financeCost, before.financeCost);
  assert.equal(run([{ ...linked, isDeposit: true }]).complete, false);
  const synthetic = run([{ ...linked, isDeposit: true }], {
    supplierInvoices: [{ id: invoiceId, stemId, supplierId: supplier, amount: 100000, balance: 0, currency: 'USD' }],
  });
  assert.equal(synthetic.complete, false); assert.match(synthetic.issues.join(' '), /original cash funding/);
});

test('unresolved settlement and pre-cutover cash evidence cannot produce a complete EBIT', () => {
  const payments = [payment('Payable', 100000, '2026-01-01'), payment('Receivable', 110000, '2026-01-11')];
  assert.equal(run(payments, { stem: { ...stem, receivableBalance: 0 } }).complete, false);
  assert.equal(run([payment('Payable', 100000, '2025-12-31')]).complete, false);
  const refundAfterFinalReceipt = run([...payments, payment('Receivable', -1000, '2026-01-12'), payment('Write_Off', 1000, '2026-01-12')], {
    stem: { ...stem, receivableBalance: 0 }, finalBuyerInvoiceIssued: true,
  });
  assert.equal(refundAfterFinalReceipt.complete, false);
});

test('actual 2026 deliveries include pre-cutover supplier cash through final buyer settlement', () => {
  for (const [paid, paidDate, received, charge, delivered, expectedCost] of [
    [66780, '2025-12-24', 67282, 18, '2026-01-01', 365.92],
    [37040, '2025-12-29', 37307, 25, '2026-01-02', 177.59],
  ]) {
    const result = run([
      payment('Payable', paid, paidDate, { supplierInvoiceId: invoiceId }),
      payment('Receivable', received, '2026-02-02'),
      payment('Bank_Charge', charge, '2026-02-02'),
    ], {
      stem: { ...stem, buyer: received + charge, receivableBalance: 0, deliveryDate: delivered, deliveryDateSource: 'delivery', createdDate: '2025-12-23T08:00:00Z' },
      finalBuyerInvoiceIssued: true,
      supplierInvoices: [{ id: invoiceId, stemId, supplierId: supplier, amount: paid, balance: 0, currency: 'USD' }],
    }, '2026-09-21');
    assert.equal(result.complete, true); assert.equal(result.financeCost, expectedCost);
    assert.equal(result.ebit, stem.netPnl - expectedCost);
    assert.equal(result.status, 'settled'); assert.equal(result.throughDate, '2026-02-02');
  }
});

test('2026 delivery exception retains advance receipts, refunds and the full pre-cutover funding period', () => {
  const delivered = { stem: { ...stem, deliveryDateSource: 'delivery' } };
  const result = run([
    payment('Receivable', 50000, '2025-12-01'),
    payment('Payable', 100000, '2025-12-11'),
    payment('Payable', -20000, '2025-12-21'),
  ], delivered, '2026-01-01');
  assert.equal(result.complete, true); assert.equal(result.financeCost, 113.70);
  assert.equal(result.accruing, true);
  assert.equal(run([payment('Receivable', 110000, '2025-12-01'), payment('Payable', 100000, '2025-12-11')], delivered).financeCost, 0);
});

test('pre-cutover cash exception requires actual 2026 delivery and never bypasses other evidence checks', () => {
  const paid = payment('Payable', 100000, '2025-12-31');
  for (const patch of [
    { deliveryDateSource: 'expected' }, { deliveryDateSource: null },
    { deliveryDate: null, createdDate: '2026-01-01T00:00:00Z' },
    { deliveryDate: '2025-12-31', deliveryDateSource: 'delivery' },
    { deliveryDate: '2027-01-01', deliveryDateSource: 'delivery' },
    { deliveryDate: '2026-02-30', deliveryDateSource: 'delivery' },
  ]) assert.equal(run([paid], { stem: { ...stem, ...patch } }).complete, false);
  const delivered = { ...stem, deliveryDateSource: 'delivery' };
  for (const result of [
    run([paid], { stem: delivered, sourceComplete: false }),
    run([{ ...paid, currency: 'EUR' }], { stem: delivered }),
    run([{ ...paid, isDeposit: true }], { stem: delivered }),
    run([paid], { stem: { ...delivered, receivableBalance: 0 } }),
    run([paid], { stem: delivered, supplierInvoices: [{ id: invoiceId, stemId, supplierId: supplier, amount: 100000, balance: 0, currency: 'USD' }] }),
  ]) { assert.equal(result.complete, false); assert.equal(result.financeCost, null); }
});

test('bank charges reconcile final settlement but never become buyer cash receipts', () => {
  const result = run([payment('Payable', 100000, '2026-01-01'), payment('Receivable', 109980, '2026-01-11'), payment('Bank_Charge', 20, '2026-01-11'), payment('Receivable', 0, '2026-01-12')], {
    stem: { ...stem, receivableBalance: 0 }, finalBuyerInvoiceIssued: true,
  });
  assert.equal(result.financeCost, 136.99); assert.equal(result.buyerCashReceived, 109980); assert.equal(result.status, 'settled');
});

test('multiple supplier payments and invoice links are reconciled without counting duplicated allocations', () => {
  const first = payment('Payable', 60000, '2026-01-01', { supplierInvoiceId: invoiceId });
  const second = payment('Payable', 40000, '2026-01-11', { supplierInvoiceId: 'a02000000000002', accountId: '001000000000003' });
  const result = run([first, second, { ...first }], { supplierInvoices: [
    { id: invoiceId, stemId, supplierId: supplier, amount: 60000, balance: 0, currency: 'USD' },
    { id: 'a02000000000002', stemId, supplierId: '001000000000003', amount: 40000, balance: 0, currency: 'USD' },
  ] });
  assert.equal(result.financeCost, 219.18);
  const conflict = run([first, { ...first, amount: 100 }]); assert.equal(conflict.complete, false);
});

test('missing, conflicting, cross-currency or legacy evidence withholds amounts rather than assuming zero', () => {
  const paid = payment('Payable', 100000, '2026-01-01');
  for (const result of [
    run([paid], { stem: { ...stem, deliveryDate: '2025-12-31' } }),
    run([paid], { sourceComplete: false }),
    run([{ ...paid, date: null }]), run([{ ...paid, date: '2026-02-30' }]), run([{ ...paid, date: '2027-01-01' }]),
    run([{ ...paid, currency: 'EUR' }]), run([{ ...paid, accountId: 'unknown' }]),
    run([{ ...paid, stemId: 'other' }]), run([{ ...paid, supplierInvoiceId: 'missing' }]),
    run([paid], { stem: { ...stem, netPnl: null } }),
    run([payment('Receivable', 100000, '2026-01-01')], { stem: { ...stem, receivableBalance: 0 }, finalBuyerInvoiceIssued: true }),
    run([paid], { stem: { ...stem, buyer: 100000, receivableBalance: 0 }, finalBuyerInvoiceIssued: true }),
    run([paid], { supplierInvoices: [{ id: invoiceId, stemId, supplierId: supplier, amount: 100000, balance: 0, currency: 'USD' }] }),
  ]) { assert.equal(result.complete, false); assert.equal(result.ebit, null); assert.equal(result.financeCost, null); assert.ok(result.issues.length); }
});

test('unpaid invoices without any actual supplier cash have zero finance cost; a cent owed remains open', () => {
  assert.equal(run([], { supplierInvoices: [{ id: invoiceId, stemId, supplierId: supplier, amount: 100000, balance: 100000, currency: 'USD' }] }).financeCost, 0);
  const result = run([payment('Payable', 100000, '2026-01-01'), payment('Receivable', 79999.99, '2026-01-11')], {
    stem: { ...stem, buyer: 80000, netPnl: -20000, receivableBalance: 0.01 }, finalBuyerInvoiceIssued: true,
  });
  assert.equal(result.accruing, true);
});

test('currency completeness is independent and aggregate cannot expose a covered subtotal as full EBIT', () => {
  const valid = run([payment('Payable', 100000, '2026-01-01')]);
  const summary = summarizeDashboardFinance([{ ...stem, finance: valid }, { ...stem, finance: { complete: false } }, { currency: 'EUR', netPnl: 100, finance: { ...valid, financeCost: 10, ebit: 90 } }], settings, '2026-01-21');
  assert.equal(summary.complete, false);
  assert.equal(summary.byCurrency.find((row) => row.currency === 'USD').ebit, null);
  assert.equal(summary.byCurrency.find((row) => row.currency === 'USD').missingEvidenceCount, 1);
  assert.equal(summary.byCurrency.find((row) => row.currency === 'EUR').ebit, 90);
  assert.equal(summarizeDashboardFinance([{ ...stem, finance: valid }], settings, '2026-01-21', { complete: false }).byCurrency[0].ebit, null);
});

test('partial EBIT exposes only verified STEM profit and financing, with excluded gross profit separately', () => {
  const valid = run([payment('Payable', 100000, '2026-01-01')]);
  const [result] = summarizeDashboardFinance([
    { ...stem, finance: valid },
    { ...stem, netPnl: -500, finance: { complete: false } },
    { ...stem, netPnl: 0, finance: { complete: true, bankCharge: 0, financeCost: 0, ebit: 0 } },
  ], settings, '2026-01-21').byCurrency;
  assert.equal(result.complete, false);
  assert.equal(result.ebit, null); assert.equal(result.financeCost, null);
  assert.equal(result.stemCount, 3); assert.equal(result.verifiedStemCount, 2); assert.equal(result.missingEvidenceCount, 1);
  assert.equal(result.verifiedGrossProfit, 10000); assert.equal(result.verifiedFinanceCost, valid.financeCost);
  assert.equal(result.verifiedEbit, valid.ebit); assert.equal(result.excludedGrossProfit, -500);
});

test('all missing evidence never produces a zero verified EBIT and incomplete scopes expose no subtotal', () => {
  const [missing] = summarizeDashboardFinance([{ ...stem, finance: { complete: false } }], settings, '2026-01-21').byCurrency;
  assert.equal(missing.verifiedStemCount, 0); assert.equal(missing.excludedGrossProfit, 10000);
  for (const field of ['verifiedGrossProfit', 'verifiedFinanceCost', 'verifiedEbit']) assert.equal(missing[field], null);
  const [partialScope] = summarizeDashboardFinance([{ ...stem, finance: run([]) }], settings, '2026-01-21', { complete: false }).byCurrency;
  for (const field of ['ebit', 'financeCost', 'verifiedGrossProfit', 'verifiedFinanceCost', 'verifiedEbit', 'excludedGrossProfit']) assert.equal(partialScope[field], null);
});

test('verified finance remains separated by currency and rejects unsafe aggregate precision or missing GP', () => {
  const row = { ...stem, netPnl: -20, finance: { complete: true, bankCharge: 0, financeCost: 10, ebit: -30 } };
  const summary = summarizeDashboardFinance([row, { ...row, currency: 'EUR', netPnl: 100, finance: { complete: true, bankCharge: 0, financeCost: 10, ebit: 90 } }], settings, '2026-01-21');
  assert.deepEqual(summary.byCurrency.map(({ currency, verifiedEbit }) => [currency, verifiedEbit]), [['EUR', 90], ['USD', -30]]);
  const huge = { ...row, netPnl: 50000000000000, finance: { complete: true, bankCharge: 0, financeCost: 0, ebit: 50000000000000 } };
  const [unsafe] = summarizeDashboardFinance([huge, huge], settings, '2026-01-21').byCurrency;
  assert.equal(unsafe.complete, false); assert.equal(unsafe.verifiedEbit, null); assert.equal(unsafe.verifiedGrossProfit, null);
  const [missing] = summarizeDashboardFinance([{ ...row, netPnl: null }], settings, '2026-01-21').byCurrency;
  assert.equal(missing.verifiedStemCount, 0); assert.equal(missing.excludedGrossProfit, null);
});

test('Hong Kong calendar and rate revision lock a multi-page finance export', () => {
  assert.equal(financeToday(new Date('2026-01-01T16:01:00Z')), '2026-01-02');
  assert.equal(financeDate('2026-02-30'), null);
  validateFinanceSnapshot({ revision: 1, asOfDate: '2026-01-01' }, settings, '2026-01-01');
  for (const snapshot of [{ revision: 2, asOfDate: '2026-01-01' }, { revision: 1, asOfDate: '2026-01-02' }, {}]) {
    assert.throws(() => validateFinanceSnapshot(snapshot, settings, '2026-01-01'), { code: 'DASHBOARD_FINANCE_SNAPSHOT_CHANGED', status: 409 });
  }
});

function loaderFixture({ broken = false, directStem = true, paymentDate = '2026-01-01' } = {}) {
  const schemas = {
    Payment__c: ['Id', 'STEM__c', 'Account__c', 'RecordTypeId', 'Amount__c', 'Date__c', 'Supplier_Invoice__c', 'Volume_Discount__c', 'Is_Volume_Discount__c', 'Is_Deposit__c', 'Commission_Invoice__c', 'Remittance__c', 'Bank__c'],
    Supplier_Invoice__c: ['Id', 'STEM__c', 'Supplier__c', 'Invoice_Amount__c', 'Payable_Balance__c'],
    STEM__c: ['Id', 'Account__c', 'QLIK_Receivable_Balance__c'],
    Invoice__c: ['Id', 'Name', 'STEM__c', 'Proforma__c', 'Deprecated__c'],
    STEM_Line_Item__c: ['Id', 'STEM__c', 'Original_Supplier__c', 'Supplier_Invoice__c', 'Cancelled__c'],
    STEM_Extra_Cost__c: ['Id', 'STEM__c', 'Supplier__c', 'Supplier_Invoice__c', 'Cancelled__c'],
  };
  const queries = [];
  const loader = createDashboardFinanceLoader({
    describeObject: async (name) => ({ fields: schemas[name].map((field) => ({ name: field })) }),
    queryAll: async (query) => {
      queries.push(query); if (broken) throw new Error('source down');
      const object = query.match(/ FROM (\w+) /)[1];
      if (object === 'STEM__c') return [{ Id: stemId, Account__c: buyer, QLIK_Receivable_Balance__c: 110000 }];
      if (object === 'Supplier_Invoice__c') return [{ Id: invoiceId, STEM__c: stemId, Supplier__c: supplier, Invoice_Amount__c: 100000, Payable_Balance__c: 0 }];
      if (object === 'Payment__c') {
        if (!directStem && query.includes('WHERE STEM__c')) return [];
        return [{ Id: 'a03000000000001', STEM__c: directStem ? stemId : null, Account__c: supplier, Supplier_Invoice__c: invoiceId, Amount__c: 100000, Date__c: paymentDate, Bank__c: 'UBS', RecordType: { DeveloperName: 'Payable' } }];
      }
      return [];
    },
  });
  return { loader, queries };
}

test('special-discount finance uses dated receipts, reconciled credits and documented cash refunds', async () => {
  const originalId = 'a0I000000000001';
  const creditId = 'a0I000000000002';
  const buyerPayment = (id, amount, date, extra = {}) => ({
    Id: id, STEM__c: stemId, Account__c: buyer, Amount__c: amount, Date__c: date,
    RecordType: { DeveloperName: 'Receivable' }, ...extra,
  });
  const debit = buyerPayment('a03000000000003', -15000, '2026-08-23', { Bank__c: 'DBS' });
  const verifiedDebit = { ...debit, Buyer_Invoice__c: creditId, Payment_Currency__c: 'USD', Bank_Currency__c: 'USD',
    Bank_Native_Amount__c: 15000, Bank_FX_Evidence__c: 'Reviewed statement',
    Payment_Operation_Id__c: 'Reviewed operation', Payment_Request_Fingerprint__c: 'Request fingerprint' };
  const makeLoader = ({ supplierAmount, supplierDate, gross, discount, creditDate, buyerPayments, receivable = 0, supplierBank = 'UBS' }) => {
    const evidence = {
      STEM__c: [{ Id: stemId, Account__c: buyer, QLIK_Receivable_Balance__c: receivable }],
      Supplier_Invoice__c: [{ Id: invoiceId, STEM__c: stemId, Supplier__c: supplier, Invoice_Amount__c: supplierAmount, Payable_Balance__c: 0 }],
      Invoice__c: [
        { Id: originalId, STEM__c: stemId, Name: 'TEST-INV-1', Amount__c: gross },
        { Id: creditId, STEM__c: stemId, Name: 'TEST-CN-1', Amount__c: -discount, Invoice_Date__c: creditDate },
      ],
      STEM_Extra_Cost__c: [{ Id: 'a04000000000001', STEM__c: stemId, Product2Id__r: { Name: 'SPECIAL DISCOUNT' },
        Buyer_Invoice__c: creditId, Cancelled__c: false }],
      Payment__c: [{ Id: 'a03000000000001', STEM__c: stemId, Account__c: supplier, Supplier_Invoice__c: invoiceId,
        Amount__c: supplierAmount, Date__c: supplierDate, Bank__c: supplierBank, RecordType: { DeveloperName: 'Payable' } }],
      STEM_Line_Item__c: [],
    };
    return createDashboardFinanceLoader({
      describeObject: async (name) => ({
        fields: [...new Set([...evidence[name].flatMap(Object.keys), ...({
          Payment__c: ['RecordTypeId', 'Is_Volume_Discount__c', 'Is_Deposit__c', 'Commission_Invoice__c', 'Remittance__c'],
          Invoice__c: ['Proforma__c', 'Deprecated__c'],
          STEM_Extra_Cost__c: ['Supplier_Invoice__c', 'Supplier__c', 'Product2Id__c'],
          STEM_Line_Item__c: ['Id', 'STEM__c', 'Supplier_Invoice__c', 'Original_Supplier__c', 'Cancelled__c'],
        }[name] || []), ...(name === 'Payment__c' ? buyerPayments.flatMap(Object.keys) : [])])].map((name) => ({ name })),
      }),
      queryAll: async (soql) => {
        const object = soql.match(/ FROM (\w+) /)[1];
        if (object === 'STEM_Extra_Cost__c') assert.match(soql, /Buyer_Invoice__c.*Product2Id__r.Name/);
        if (object !== 'Payment__c' || soql.includes('WHERE Supplier_Invoice__c')) return evidence[object];
        return [...evidence.Payment__c, ...buyerPayments];
      },
    });
  };

  const refundCase = { supplierAmount: 1000000, supplierDate: '2026-08-20', gross: 1050000, discount: 15000, creditDate: '2026-08-01' };
  const buyerReceipt = buyerPayment('a03000000000002', 1050000, '2026-08-22');
  const caseStem = { ...stem, buyer: 1035000, netPnl: 35000 };
  const caseSettings = { ...settings, bankChargesUsd: { ...settings.bankChargesUsd, UBS: 12 } };
  for (const unresolvedDebit of [debit, { ...verifiedDebit, Cash_Event__c: 'Original cash event' }, { ...verifiedDebit, Bank_Native_Amount__c: 14999 }]) {
    const [unclassified] = await makeLoader({ ...refundCase, buyerPayments: [buyerReceipt, unresolvedDebit] })([caseStem], caseSettings, '2026-11-25');
    assert.equal(unclassified.finance.status, 'settled');
    assert.equal(unclassified.finance.financeCost, 273.97);
    assert.equal(unclassified.finance.ebit, 34714.03);
    assert.equal(unclassified.finance.buyerCashReceived, null);
    assert.equal(unclassified.finance.throughDate, null);
    assert.deepEqual(unclassified.finance.discountSettlement, { method: 'unclassified', minimumFinanceCost: 273.97, maximumFinanceCost: 273.97 });
  }

  for (const override of [{ supplierAmount: 1040000 }, { receivable: 1 }, { supplierBank: 'unverified' }]) {
    const [incomplete] = await makeLoader({ ...refundCase, buyerPayments: [buyerReceipt, debit], ...override })([caseStem], caseSettings, '2026-11-25');
    assert.equal(incomplete.finance.status, 'unavailable');
    assert.equal(incomplete.finance.financeCost, null);
    assert.equal(incomplete.finance.ebit, null);
  }
  const [refunded] = await makeLoader({ ...refundCase, buyerPayments: [buyerReceipt, verifiedDebit] })([caseStem], caseSettings, '2026-11-25');
  assert.equal(refunded.finance.financeCost, 273.97);
  assert.equal(refunded.finance.buyerCashReceived, 1035000);
  assert.equal(refunded.finance.throughDate, '2026-08-23');
  assert.equal(refunded.finance.ebit, 34714.03);

  const [credited] = await makeLoader({
    supplierAmount: 100000, supplierDate: '2026-01-01', gross: 110000, discount: 20000, creditDate: '2026-01-26',
    buyerPayments: [buyerPayment('a03000000000004', 60000, '2026-01-11'), buyerPayment('a03000000000005', 30000, '2026-01-21')],
  })([{ ...stem, buyer: 90000, netPnl: -10000 }], settings, '2026-02-01');
  assert.equal(credited.finance.financeCost, 198.63);
  assert.equal(credited.finance.buyerCashReceived, 90000);
  assert.equal(credited.finance.throughDate, '2026-01-26');
});

test('cancelled STEMs with reconciled cash costs retain their actual financing and loss', () => {
  const result = run([
    payment('Payable', 100000, '2026-01-01'), payment('Receivable', 90000, '2026-01-11'),
  ], {
    stem: { ...stem, status: 'Cancelled', buyer: 90000, netPnl: -10000, receivableBalance: 0 },
    finalBuyerInvoiceIssued: true,
  });
  assert.equal(result.financeCost, 136.99);
  assert.equal(result.ebit, -10136.99);
});

test('finance loader follows supplier invoice links, deduplicates reads and does not clip payment history to delivery scope', async () => {
  for (const directStem of [true, false]) {
    const { loader, queries } = loaderFixture({ directStem });
    const [row] = await loader([stem], settings, '2026-01-31');
    assert.equal(row.finance.financeCost, 410.96); assert.equal(row.netPnl, 10000);
    assert.ok(queries.some((query) => query.includes('FROM Payment__c WHERE Supplier_Invoice__c IN')));
    assert.ok(queries.every((query) => !/Date__c\s*[<>]|LIMIT|INSERT|UPDATE|DELETE/.test(query)));
  }
});

test('finance source failures retain the STEM and withhold its finance result', async () => {
  const { loader } = loaderFixture({ broken: true });
  const [row] = await loader([stem], settings, '2026-01-31');
  assert.equal(row.id, stem.id); assert.equal(row.netPnl, stem.netPnl); assert.equal(row.finance.complete, false);
});

test('finance enrichment preserves actual-delivery provenance for pre-2026 cash, including invoice-only links', async () => {
  for (const directStem of [true, false]) {
    const { loader } = loaderFixture({ directStem, paymentDate: '2025-12-22' });
    const [actual, expected] = await loader([
      { ...stem, deliveryDateSource: 'delivery' }, { ...stem, deliveryDateSource: 'expected' },
    ], settings, '2026-01-01');
    assert.equal(actual.finance.complete, true); assert.equal(actual.finance.financeCost, 136.99);
    assert.equal(expected.finance.complete, false); assert.match(expected.finance.issues.join(' '), /before 1 Jan 2026/);
  }
});

test('financing rate validation rejects blanks, coerced booleans, out-of-range and excess precision', () => {
  for (const rate of [0, 5, '5.00', '100.00', 12.34]) assert.equal(validateAnnualInterestRate(rate), Number(rate));
  for (const rate of ['', ' ', null, true, {}, -1, 100.01, '5.001', '1e1', NaN, Infinity]) assert.throws(() => validateAnnualInterestRate(rate));
});

test('finance settings enforces permissions before reads/writes, actor ownership, stale revisions and invalidation', async () => {
  const calls = []; const row = { annual_interest_rate_pct: 5, bank_charges_usd: { UBS: 10, DBS: 15 }, revision: 1, updated_at: '2026-01-01' };
  const client = {
    from: () => { calls.push('read'); return { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: row }; } }; },
    rpc: async (name, args) => { calls.push({ name, args }); return args.p_expected_revision === row.revision ? { data: [{ ...row, annual_interest_rate_pct: args.p_annual_interest_rate_pct, revision: 2 }] } : { error: { code: '40001' } }; },
  };
  const profile = { id: 'actor' }; let manage = false; let dashboard = false;
  const handlers = createFinanceSettingsHandlers({ requireActiveUser: async () => ({ client, profile }), userHasCapability: async () => manage,
    userHasAnyModuleAccess: async () => dashboard, expireCache: async (tags) => calls.push({ tags }) });
  await assert.rejects(handlers.financeSettingsGet(), { status: 403 }); assert.equal(calls.length, 0);
  dashboard = true; assert.equal((await handlers.financeSettingsGet()).settings.annualInterestRatePct, 5);
  await assert.rejects(handlers.financeSettingsSave({ annualInterestRatePct: 7, expectedRevision: 1 }), { status: 403 });
  manage = true;
  await assert.rejects(handlers.financeSettingsSave({ annualInterestRatePct: 7, expectedRevision: 9 }), { code: 'FINANCE_SETTINGS_REVISION_CONFLICT', status: 409 });
  const saved = await handlers.financeSettingsSave({ annualInterestRatePct: 7, expectedRevision: 1, actorId: 'spoofed' });
  assert.equal(saved.settings.annualInterestRatePct, 7);
  assert.equal(calls.find((call) => call.args?.p_expected_revision === 1).args.p_actor_user_id, 'actor');
  assert.ok(calls.some((call) => call.tags?.includes('salesforce:dashboard')));
});

test('Finance settings exposes FX ranges only to managers outside read-only deployments with the rollout enabled', async (t) => {
  const previousFlag = process.env.FCOS_ENABLE_TRADE_FX_RANGES;
  t.after(() => {
    if (previousFlag === undefined) delete process.env.FCOS_ENABLE_TRADE_FX_RANGES;
    else process.env.FCOS_ENABLE_TRADE_FX_RANGES = previousFlag;
  });
  const liveHost = new URL(FCOS_CONNECTION_POLICY.attestation.endpoint).hostname;
  const row = { annual_interest_rate_pct: 5, bank_charges_usd: settings.bankChargesUsd, revision: 1 };
  let reads = 0;
  const client = {
    from(table) {
      assert.equal(table, 'company_finance_settings');
      reads += 1;
      return { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: row }; } };
    },
  };
  let canManage = true;
  const { financeSettingsGet } = createFinanceSettingsHandlers({
    requireActiveUser: async () => ({ client, profile: { id: 'actor' } }),
    userHasCapability: async (_client, _profile, capability) => {
      assert.equal(capability, 'financial_report_settings_manage');
      return canManage;
    },
    userHasAnyModuleAccess: async () => true,
  });
  const read = (host = liveHost, env = {}) => runWithDeploymentRequestSafety(
    { headers: { host } }, () => financeSettingsGet(), { VERCEL_ENV: 'production', ...env },
  );

  delete process.env.FCOS_ENABLE_TRADE_FX_RANGES;
  assert.equal((await read()).tradeFxRangesAvailable, false);
  process.env.FCOS_ENABLE_TRADE_FX_RANGES = 'true';
  assert.equal((await read()).tradeFxRangesAvailable, true);
  assert.equal((await read('staged.vercel.app')).tradeFxRangesAvailable, false);
  assert.equal((await read(liveHost, { FCOS_ENABLE_READ_ONLY_CI: 'true' })).tradeFxRangesAvailable, false);
  canManage = false;
  const dashboardViewer = await read();
  assert.equal(dashboardViewer.tradeFxRangesAvailable, false);
  assert.equal(dashboardViewer.permissions.canManageSettings, false);
  assert.equal(dashboardViewer.settings.annualInterestRatePct, 5);
  assert.equal(reads, 5);
});

test('bank fee settings reject missing banks, nonnumeric values, excess precision and invalid amounts', () => {
  assert.deepEqual(validateBankChargesUsd({ UBS: '10.00', DBS: 15 }), { UBS: 10, DBS: 15 });
  assert.deepEqual(validateBankChargesUsd({ UBS: 0, DBS: 1000000 }), { UBS: 0, DBS: 1000000 });
  for (const value of [null, [], {}, { UBS: 10 }, { UBS: 10, DBS: 15, OTHER: 5 },
    ...[null, true, '', '1e1', -1, 1.001, 1000000.01, NaN, Infinity].map((UBS) => ({ UBS, DBS: 15 }))]) {
    assert.throws(() => validateBankChargesUsd(value));
  }
});

test('finance snapshot rejects fee drift or interest drift at an unchanged revision', () => {
  for (const patch of [{ bankChargesUsd: { UBS: 11, DBS: 15 } }, { bankChargesUsd: {} }, { annualInterestRatePct: 6 }]) {
    assert.throws(() => validateFinanceSnapshot({ revision: 1, asOfDate: '2026-01-01', ...patch }, settings, '2026-01-01'), { status: 409 });
  }
});
