import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { readBuyerReceivables, resolveBuyerFinancialAmount } from '../api/_buyerFinancialAmount.js';
import {
  financialQuantityLabel,
  financialQuantityValue,
  nativeFinancialQuantity,
} from '../api/_financialQuantity.js';

test('financial quantity uses native ordered and delivered values without MT fallback', () => {
  const line = {
    Quantity__c: 330_800,
    Quantity_Delivered_Per_BDN__c: 330_000,
    Quantity_in_MT__c: 280.5,
    Unit_of_Measure__c: 'L',
  };
  assert.equal(financialQuantityValue(line, false), 330_800);
  assert.equal(financialQuantityValue(line, true), 330_000);
  assert.equal(nativeFinancialQuantity(line, { stemHasDelivery: true }).unitOfMeasure, 'L');
});

test('financial quantity uses native range midpoint and never density conversion', () => {
  const line = {
    Quantity__c: 1_000,
    Quantity_Max__c: 1_200,
    Quantity_in_MT__c: 980,
    Is_Quantity_Range__c: true,
    UOM__c: 'KL',
  };
  const result = nativeFinancialQuantity(line);
  assert.equal(result.quantity, 1_100);
  assert.equal(result.minimum, 1_000);
  assert.equal(result.maximum, 1_200);
  assert.equal(result.unitOfMeasure, 'KL');
});

test('undelivered pricing remains on the ordered range until the parent STEM has a delivery date', () => {
  const line = {
    Quantity__c: 50,
    Quantity_Max__c: 100,
    Quantity_Delivered_Per_BDN__c: 98,
    Is_Quantity_Range__c: true,
  };
  assert.equal(financialQuantityValue(line, false), 75);
  assert.equal(financialQuantityValue(line, true), 98);
});

test('missing UOM warns but does not infer a converted quantity', () => {
  const result = nativeFinancialQuantity({ Quantity__c: 12, Quantity_in_MT__c: 999 });
  assert.equal(result.quantity, 12);
  assert.match(result.warning, /no unit conversion was inferred/i);
});

test('dispute queue retrieves the Salesforce line UOM used by its quantity labels', async () => {
  const server = await readFile(new URL('../api/functions/[name].js', import.meta.url), 'utf8');
  const disputeHandler = server.slice(server.indexOf('async function salesforceDisputeStems('));
  const select = disputeHandler.match(/SELECT Id, STEM__c, Product__r\.Name,[\s\S]*?FROM STEM_Line_Item__c/)?.[0];
  assert.ok(select, 'the dispute queue fuel-line query must be found');
  // Project only fields actually requested by the queue, as Salesforce does.
  // A fixture containing an unrequested UOM would conceal this regression.
  const selectedFields = new Set(select.match(/\b[A-Za-z_]+__c\b/g));
  const cases = [
    { unit: 'MT', delivered: true, expected: '25.3 MT' },
    { unit: 'CBM', delivered: true, expected: '25.3 CBM' },
    { unit: 'L', delivered: true, expected: '25.3 L' },
    { unit: 'MT', delivered: false, expected: '15-30 MT' },
    { unit: null, delivered: true, expected: '25.3 UOM not set' },
  ];
  for (const { unit, delivered, expected } of cases) {
    const source = {
      Unit_of_Measure__c: unit,
      Quantity__c: 15,
      Quantity_Max__c: 30,
      Is_Quantity_Range__c: true,
      Quantity_Delivered_Per_BDN__c: 25.3,
      Quantity_in_MT__c: 999,
    };
    const projected = Object.fromEntries(Object.entries(source).filter(([field]) => selectedFields.has(field)));
    assert.equal(financialQuantityLabel(projected, delivered), expected);
  }
});

test('Broker Commissions keeps native Salesforce UOM in quantities and per-unit labels', async () => {
  const [server, table] = await Promise.all([
    readFile(new URL('../api/functions/[name].js', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/brokers/BrokerRegisterTable.jsx', import.meta.url), 'utf8'),
  ]);
  assert.match(server, /const nativeQuantity = nativeFinancialQuantity\(item/);
  assert.match(server, /quantityUnit,\s*\n\s*deliveryDate/);
  assert.match(server, /`\$\{money\(item\.value\)\} \/ \$\{item\.unit\}`/);
  assert.doesNotMatch(table, /\$\{fmtMoney\(number\)\} \/ MT/);
  assert.match(table, /UOM not set/);
});


test('STEM P&L uses fixed extra-cost totals before delivery and keeps ordered pricing for unit charges', async () => {
  const server = await readFile(new URL('../api/functions/[name].js', import.meta.url), 'utf8');
  const section = (start, end) => server.slice(server.indexOf(start), server.indexOf(end, server.indexOf(start)));
  const id = 'a0H000000000001AAA';
  let delivery = null;
  let charges = [
    { Fixed__c: true, Unit_Price__c: 0, Unit_Cost__c: 0, Line_Total__c: 2500, Line_Total_Buy__c: 0, Quantity__c: 1 },
    { Fixed__c: true, Unit_Price__c: 0, Unit_Cost__c: 0, Line_Total__c: 0, Line_Total_Buy__c: 5000, Quantity__c: 1 },
  ];
  const report = vm.runInNewContext([
    section('function numericValue(', 'function dashboardProductFamily('),
    section('function lineSellAmount(', 'function formatStemName('),
    section('async function stemPnlFull(', 'async function salesforceBuyerInvoicesSnapshot('),
    'stemPnlFull',
  ].join('\n'), {
    financialQuantity: financialQuantityValue,
    readBuyerReceivables,
    sfCompositeQueries: async batches => batches.map(({ soql, softFail }) => {
      assert.match(soql, /FROM Invoice__c/);
      assert.equal(softFail, false);
      return { records: [], totalSize: 0 };
    }),
    resolveBuyerFinancialAmount,
    salesforceObjectFields: async () => ({ fields: [] }),
    buildDashboardDateScopeWhere: () => '',
    interofficeStemAccessCondition: async () => '',
    combineWhereConditions: () => '',
    chunkIds: ids => [ids],
    queryRows: async soql => {
      if (/FROM stem__c\b/u.test(soql)) {
        return [{ Id: id, Delivery_Date__c: delivery, Total_Invoice_Amount__c: 0, Total_Invoiced_Amount_From_Suppliers__c: 0 }];
      }
      if (/FROM STEM_Line_Item__c\b/u.test(soql)) {
        return [{ STEM__c: id, Quantity__c: 100, Unit_Sell_At__c: 1175, Unit_Buy_At__c: 1140, Total_Price__c: 117500, Total_Cost__c: 114000 }];
      }
      if (/FROM STEM_Extra_Cost__c\b/u.test(soql)) {
        // Project the selected fields so omitting Fixed__c reproduces the production bug.
        const selected = new Set(soql.match(/SELECT([\s\S]*?)FROM/u)[1].match(/\b\w+__c\b/gu));
        return charges.map(charge => Object.fromEntries(
          Object.entries({ STEM__c: id, ...charge }).filter(([field]) => selected.has(field)),
        ));
      }
      return [];
    },
  });
  const check = async (buyer, supplier, profit) => {
    const { rows, totals } = await report({ dateWindows: [] });
    assert.equal(rows[0].Net_Profit, profit);
    assert.equal(rows[0].Buyer_Invoice, buyer);
    assert.equal(rows[0].Supplier_Invoice, supplier);
    assert.equal(totals.Net_Profit, profit);
  };
  await check(120000, 119000, 1000);
  delivery = '2026-12-11';
  await check(120000, 119000, 1000);

  delivery = null;
  charges = [{
    Fixed__c: false, Unit_Price__c: 8, Unit_Cost__c: 10, Quantity__c: 100, Quantity_Range_Max__c: 120,
    Is_Quantity_Range__c: true, Quantity_Delivered_Per_BDN__c: 50, Line_Total__c: 400, Line_Total_Buy__c: 500,
  }];
  await check(118380, 115100, 3280);
});
