import assert from 'node:assert/strict';
import test from 'node:test';
import { loadMonthlyOfficeReport } from '../api/_monthlyOfficeReport.js';

const year = 2026;
const asOfDate = '2026-12-09';
const sfId = (prefix, number) => `${prefix}${String(number).padStart(12, '0')}`;
const stemId = (number) => sfId('a00', number);
const productId = (number) => sfId('a01', number);
const billId = (number) => sfId('a04', number);
const filters = {
  STEM_Line_Item__c: 'Cancelled__c = false',
  STEM_Extra_Cost__c: 'Cancelled__c = false',
  Invoice__c: 'Proforma__c = false AND Deprecated__c = false',
  Supplier_Invoice__c: 'Proforma__c = false',
  STEM_Line_Item_Buyer_Broker__c: 'STEM_Line_Item__r.Cancelled__c = false',
};

function stem(number, delivery, country, native = {}) {
  return {
    Id: stemId(number), Name: `STEM ${number}`, KeyStem__c: `TEST-${number}`,
    Delivery_Date__c: delivery, Expected_Delivery_Date__c: '2026-12-23',
    Delivery_Date_Or_Expected__c: delivery ?? '2026-12-23',
    Port__r: { Name: 'Example Port', Country__c: country }, Port_Country__c: country,
    Korea_Desk_Member__c: false, Sell_Currency__c: null,
    Total_Invoice_Amount__c: 0, Total_Invoiced_Amount_From_Suppliers__c: 0,
    ...native,
  };
}

function product(number, stemNumber, native) {
  return { Id: productId(number), STEM__c: stemId(stemNumber), Cancelled__c: false, ...native };
}

function extra(number, stemNumber, native) {
  return { Id: sfId('a02', number), STEM__c: stemId(stemNumber), Cancelled__c: false, ...native };
}

function invoice(number, stemNumber, total, native = {}) {
  return {
    Id: sfId('a03', number), STEM__c: stemId(stemNumber), Name: `INV-${number}`, Amount__c: total,
    Proforma__c: false, Deprecated__c: false, ...native,
  };
}

function bill(number, stemNumber, total, native = {}) {
  return {
    Id: billId(number), STEM__c: stemId(stemNumber), Invoice_Amount__c: total, Proforma__c: false, ...native,
  };
}

function broker(number, stemNumber, productNumber, native = {}) {
  return {
    Id: sfId('a05', number), STEM_Line_Item__c: productId(productNumber),
    STEM_Line_Item__r: { STEM__c: stemId(stemNumber), Cancelled__c: false },
    ...native,
  };
}

function fixtureQuery(sources, observe = () => {}) {
  return async (soql) => {
    const match = soql.match(/^SELECT ([\s\S]+) FROM (\w+) WHERE ([\w.]+) IN \(([^)]+)\) AND (.+)$/);
    assert.ok(match);
    const [, fields, object, scopeField, ids, predicate] = match;
    const scope = new Set(ids.split(',').map((id) => id.slice(1, -1)));
    assert.equal(predicate, filters[object]);
    assert.equal(scopeField, object === 'STEM_Line_Item_Buyer_Broker__c' ? 'STEM_Line_Item__r.STEM__c' : 'STEM__c');
    assert.doesNotMatch(soql, /\bQLIK_|\bLIMIT\b/);
    const records = (sources[object] ?? []).filter((row) => scope.has(row.STEM__c ?? row.STEM_Line_Item__r?.STEM__c)
      && !row.Cancelled__c && !row.STEM_Line_Item__r?.Cancelled__c && !row.Proforma__c && !row.Deprecated__c);
    observe({ fields, object, scope });
    return { records, done: true, totalSize: records.length };
  };
}

test('reports issued and estimated USD profit, native quantity, and charge-only costs within the supplied STEM scope', async () => {
  const stems = [
    stem(2, null, 'CHINA', { Korea_Desk_Member__c: true, Sell_Currency__c: 'USD' }),
    stem(1, '2026-02-10', 'KOREA', { Total_Invoice_Amount__c: 1080, Total_Invoiced_Amount_From_Suppliers__c: 780 }),
    stem(4, null, null),
    stem(3, '2026-01-08', 'HONG KONG', { Port__r: { Name: 'Example Port', Country__c: null } }),
  ];
  const products = [
    product(1, 1, {
      Quantity__c: 25, Quantity_Delivered_Per_BDN__c: 10, Unit_of_Measure__c: 'MT',
      Total_Price__c: 999, Total_Cost__c: 750, Supplier_Invoice__c: `${billId(1)}AAA`,
      Buyers_Brokers_Commission_Per_Unit__c: 6, Buyers_Brokers_Commission_Lumpsum__c: 7,
      Suppliers_Brokers_Commission_Lumpsum__c: 3,
    }),
    product(2, 2, {
      Quantity__c: 10, Quantity_Max__c: 30, Is_Quantity_Range__c: true,
      Product__r: { Name: 'VLSFO', QuantityUnitOfMeasure: 'KL' }, Total_Price__c: 600, Total_Cost__c: 500,
      Price_Per_Unit__c: 60, Cost_Per_Unit__c: 50, Buyers_Brokers_Commission_Lumpsum__c: 99,
      Buyers_Brokers_Commission_Per_Unit__c: 1, Suppliers_Brokers_Commission_Per_Unit__c: 0.25,
    }),
    product(3, 1, { Cancelled__c: true, Total_Price__c: 9000, Total_Cost__c: 7000 }),
    product(4, 5, { Total_Price__c: 1234, Total_Cost__c: 4321 }),
  ];
  const extraCosts = [
    extra(1, 1, { Fixed__c: true, Line_Total__c: 0, Line_Total_Buy__c: 30, Supplier_Invoice__c: billId(1) }),
    extra(2, 1, { Fixed__c: true, Line_Total__c: 0, Lumpsum_Cost__c: 11, Supplier_Invoice__c: billId(2) }),
    extra(3, 2, {
      Is_Quantity_Range__c: true, Quantity__c: 1, Quantity_Range_Max__c: 3, Unit_Price__c: 7, Unit_Cost__c: 5,
      Line_Total__c: 7, Line_Total_Buy__c: 5, Minimum_Sell_At__c: 15, Minimum_Buy_At__c: 12,
    }),
    extra(4, 2, {
      Is_Quantity_Range__c: true, Quantity__c: 1, Quantity_Range_Max__c: 3, Unit_Price__c: 7, Unit_Cost__c: 5,
      Line_Total__c: 0, Line_Total_Buy__c: 0, Minimum_Sell_At__c: 15, Minimum_Buy_At__c: 12,
    }),
    extra(5, 3, { Fixed__c: true, Line_Total__c: 0, Line_Total_Buy__c: 12 }),
    extra(6, 3, { Cancelled__c: true, Fixed__c: true, Line_Total__c: 0, Line_Total_Buy__c: 100 }),
  ];
  const buyerInvoices = [
    invoice(1, 1, 1100), invoice(2, 1, -20, { Name: 'INV-1-CN-1' }),
    invoice(3, 1, 50, { Deprecated__c: true }), invoice(4, 1, 30, { Proforma__c: true }),
    invoice(5, 2, -20, { Name: 'INV-5-CN-1' }),
  ];
  const supplierBills = [bill(1, 1, 780), bill(2, 1, 11, { Proforma__c: true })];
  const brokerRows = [
    broker(1, 1, 1, { Commission_Lumpsum__c: 2, Commission__c: 10 }),
    broker(2, 2, 2, { Commission_Lumpsum__c: 100, Commission__c: 0.5 }),
    broker(3, 1, 3, { Commission_Lumpsum__c: 1000, STEM_Line_Item__r: { STEM__c: stemId(1), Cancelled__c: true } }),
  ];
  const calls = [];
  const queryAll = fixtureQuery({
    STEM_Line_Item__c: products, STEM_Extra_Cost__c: extraCosts, Invoice__c: buyerInvoices,
    Supplier_Invoice__c: supplierBills, STEM_Line_Item_Buyer_Broker__c: brokerRows,
  }, (call) => calls.push(call));
  const actual = await loadMonthlyOfficeReport({ year, asOfDate, stems, queryAll });
  assert.equal(actual.year, year);
  assert.equal(actual.asOfDate, asOfDate);
  assert.equal(calls.length, 5);
  for (const call of calls) assert.deepEqual(call.scope, new Set(stems.map((record) => record.Id)));
  assert.deepEqual(actual.rows, [
    {
      reference: 'TEST-3', date: '2026-01-08', dateBasis: 'Actual', country: 'HONG KONG',
      port: 'Example Port', koreaDesk: false, quantity: 0, revenue: 0, billedSupplier: 0,
      unbilledSupplier: 12, commission: 0, profit: -12,
    },
    {
      reference: 'TEST-1', date: '2026-02-10', dateBasis: 'Actual', country: 'KOREA',
      port: 'Example Port', koreaDesk: false, quantity: 10, revenue: 1080, billedSupplier: 780,
      unbilledSupplier: 11, commission: 12, profit: 277,
    },
    {
      reference: 'TEST-2', date: '2026-12-23', dateBasis: 'Expected', country: 'CHINA',
      port: 'Example Port', koreaDesk: true, quantity: 19.6, revenue: 1215, billedSupplier: 0,
      unbilledSupplier: 1012, commission: 35, profit: 168,
    },
  ]);
});

test('rejects partial pages, duplicate and out-of-scope records, and malformed scoped IDs', async () => {
  const stems = [stem(1, '2026-02-10', 'KOREA')];
  const line = product(1, 1, {});
  const cases = [
    { records: [line], done: false, totalSize: 1 },
    { records: [line], done: true, totalSize: 2 },
    { records: [line, line], done: true, totalSize: 2 },
    { records: [product(2, 2, {})], done: true, totalSize: 1 },
  ];
  for (const response of cases) {
    const queryAll = async () => response;
    await assert.rejects(loadMonthlyOfficeReport({ year, asOfDate, stems, queryAll }), {
      code: 'MONTHLY_OFFICE_REPORT_DATA_INCOMPLETE',
    });
  }
  await assert.rejects(loadMonthlyOfficeReport({
    year, asOfDate, stems: [{ ...stems[0], Id: "' OR Name != ''" }],
    queryAll: () => assert.fail('invalid STEM identifiers must be rejected before any provider request'),
  }), { code: 'MONTHLY_OFFICE_REPORT_DATA_INCOMPLETE' });
});

test('fails closed on missing country, missing USD, or unreconciled supplier bills', async () => {
  const sources = { Invoice__c: [invoice(1, 1, 100)] };
  const report = (stems, fixtures) => loadMonthlyOfficeReport({ year, asOfDate, stems, queryAll: fixtureQuery(fixtures) });
  await assert.rejects(report([stem(1, '2026-02-10', null)], sources), { code: 'MONTHLY_OFFICE_REPORT_DATA_INCOMPLETE' });
  await assert.rejects(report([stem(1, '2026-02-10', 'KOREA', { Sell_Currency__c: 'HKD' })], sources), {
    code: 'MONTHLY_OFFICE_REPORT_USD_UNAVAILABLE',
  });
  await assert.rejects(report([stem(1, '2026-02-10', 'KOREA')], { Invoice__c: [invoice(1, 1, null)] }), {
    code: 'MONTHLY_OFFICE_REPORT_USD_UNAVAILABLE',
  });
  await assert.rejects(report([stem(1, '2026-02-10', 'KOREA', { Total_Invoiced_Amount_From_Suppliers__c: 80 })], sources), {
    code: 'MONTHLY_OFFICE_REPORT_DATA_INCOMPLETE',
  });
});

test('bounds simultaneous provider requests across an annual scope', async () => {
  const stems = Array.from({ length: 401 }, (_, index) => stem(index, null, null));
  const calls = [];
  const fixture = fixtureQuery({}, (call) => calls.push(call));
  let active = 0;
  let peak = 0;
  const queryAll = async (soql) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setImmediate(resolve));
    active -= 1;
    return fixture(soql);
  };
  assert.deepEqual(await loadMonthlyOfficeReport({ year, asOfDate, stems, queryAll }), { year, asOfDate, rows: [] });
  assert.equal(calls.length, 15);
  assert.equal(peak, 5);
  const productRequests = calls.filter(({ object }) => object === 'STEM_Line_Item__c');
  assert.deepEqual(productRequests.map(({ scope }) => scope.size), [200, 200, 1]);
  assert.deepEqual(new Set(productRequests.flatMap(({ scope }) => [...scope])), new Set(stems.map(({ Id }) => Id)));
});
