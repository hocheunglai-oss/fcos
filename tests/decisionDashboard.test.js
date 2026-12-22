import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  dashboardChartYearDateWindows,
  dashboardCurrentYearDateWindows,
  dashboardStemStatusFields,
  dashboardFinancialBuckets,
  dashboardMonthlyComparison,
  dashboardMonthlyFinancialTrend,
  dashboardInvoiceFinancialBuckets,
  dashboardInvoiceSummary,
  dashboardMonthlyProductVolume,
  dashboardRowsInSelectedMonths,
  dashboardMonthlyInvoiceAmounts,
  dashboardMonthlyInvoiceFinancials,
  dashboardMonthlyInvoiceSelectFields,
  dashboardMonthlyYearOverYear,
  dashboardSupplierProductRows,
  dashboardCurrency,
  decodeDashboardCursor,
  decisionDashboardSummary,
  encodeDashboardCursor,
  normalizeDecisionDashboardFilters,
  priorEquivalentDateWindows,
  decisionDashboardSupplierAmount,
  yearOverYearDateWindows,
} from '../api/_decisionDashboard.js';

test('monthly invoice reporting requires fallback amounts and charge linkage in the readable schema', () => {
  const stem = new Set([
    'QLIK_STEM_Line_Item_Total_Price__c', 'QLIK_Costs_Total_Price__c',
    'QLIK_STEM_Line_Item_Total_Cost__c', 'QLIK_Buyer_Broker_Total_Commission__c',
    'QLIK_Supplier_Broker_Total_Commission__c', 'QLIK_Multiple_Broker_Total_Commission__c',
  ]);
  const extra = new Set(['STEM__c', 'Cancelled__c', 'Supplier_Invoice__c', 'Line_Total_Buy__c']);
  const expectedError = { status: 503, code: 'DASHBOARD_MONTHLY_FINANCIAL_SCHEMA', expose: false };

  assert.deepEqual(dashboardMonthlyInvoiceSelectFields(stem, extra), [...stem]);
  for (const field of stem) assert.throws(
    () => dashboardMonthlyInvoiceSelectFields(new Set([...stem].filter(value => value !== field)), extra), expectedError,
  );
  for (const field of extra) assert.throws(
    () => dashboardMonthlyInvoiceSelectFields(stem, new Set([...extra].filter(value => value !== field))), expectedError,
  );
});

test('STEM rows retain recorded dispute status without changing legacy flags or other status fields', () => {
  for (const status of ['Closed', 'Opened', 'Open - Trader Review', 'No Dispute', null]) {
    for (const flag of [false, true]) {
      const stem = { Status__c: 'Delivered', Type__c: 'Trading', Dispute__c: flag, Dispute_Status__c: status };
      assert.deepEqual(dashboardStemStatusFields(stem), {
        status: 'Delivered', type: 'Trading', dispute: flag || (status && status !== 'No Dispute'), disputeStatus: status,
      });
    }
  }
  assert.equal(dashboardStemStatusFields({ Invoice_Status__c: 'Cancelled' }).status, 'Cancelled');
  assert.equal(dashboardStemStatusFields({ Invoice_Status__c: 'Un-Invoiced' }).status, null);
  assert.equal(dashboardStemStatusFields({ Status__c: 'Canceled' }).status, 'Cancelled');
  assert.deepEqual(dashboardStemStatusFields({}), { status: null, type: null, dispute: undefined, disputeStatus: null });
});

test('Dashboard calendar-year analytics use the Hong Kong current year', () => {
  assert.deepEqual(dashboardCurrentYearDateWindows(new Date('2025-12-31T16:30:00.000Z')), [
    { startDate: '2026-01-01', endDate: '2026-12-31' },
  ]);
});

test('Dashboard monthly analytics follow the latest selected calendar year', () => {
  const now = new Date('2026-12-20T02:00:00Z');
  const december = [{ startDate: '2026-12-01', endDate: '2026-12-31' }];
  const january = [{ startDate: '2027-01-01', endDate: '2027-01-31' }];
  const chartYear = [{ startDate: '2027-01-01', endDate: '2027-12-31' }];
  assert.deepEqual(dashboardChartYearDateWindows(january, now), chartYear);
  assert.deepEqual(dashboardChartYearDateWindows([...january, ...december], now), chartYear);
  assert.deepEqual(yearOverYearDateWindows(chartYear), [{ startDate: '2026-01-01', endDate: '2026-12-31' }]);
  assert.deepEqual(dashboardChartYearDateWindows([], now), dashboardCurrentYearDateWindows(now));
});

test('keeps product suppliers aligned and shows only extra-cost-only suppliers', () => {
  const rows = dashboardSupplierProductRows({
    lineItems: [
      { sourceId: 'line-b', createdDate: '2026-08-02T00:00:00Z', supplierAccountId: 'supplier-a', supplierName: 'Supplier A', itemName: 'LSMGO', quantityLabel: '50 MT' },
      { sourceId: 'line-a', createdDate: '2026-08-01T00:00:00Z', supplierAccountId: 'supplier-a', supplierName: 'Supplier A', itemName: 'VLSFO', quantityLabel: '100 MT' },
      { sourceId: 'line-c', createdDate: '2026-08-03T00:00:00Z', supplierAccountId: 'supplier-b', supplierName: 'Same Supplier Name', itemName: 'HSFO', quantityLabel: '75 MT' },
      { sourceId: 'line-cancelled', supplierAccountId: 'supplier-c', itemName: 'Cancelled product', cancelled: true },
    ],
    extraCosts: [
      { sourceId: 'extra-hidden', supplierAccountId: 'supplier-a', supplierName: 'Supplier A', chargeProductName: 'Transport (Barge Included)' },
      { sourceId: 'extra-visible', createdDate: '2026-08-04T00:00:00Z', supplierAccountId: 'supplier-d', supplierName: 'Same Supplier Name', chargeProductName: 'Agency Fee' },
      { sourceId: 'extra-description', createdDate: '2026-08-05T00:00:00Z', description: 'Customs handling' },
      { sourceId: 'extra-cancelled', supplierAccountId: 'supplier-e', chargeProductName: 'Cancelled charge', cancelled: true },
    ],
  });

  assert.deepEqual(rows.map((row) => [row.sourceType, row.sourceId, row.supplierAccount?.id || null, row.itemName, row.quantityLabel]), [
    ['line_item', 'line-a', 'supplier-a', 'VLSFO', '100 MT'],
    ['line_item', 'line-b', 'supplier-a', 'LSMGO', '50 MT'],
    ['line_item', 'line-c', 'supplier-b', 'HSFO', '75 MT'],
    ['extra_cost', 'extra-visible', 'supplier-d', 'Agency Fee', null],
  ]);
});

test('falls back to the Salesforce extra-cost record number only after product and description', () => {
  assert.deepEqual(dashboardSupplierProductRows({
    extraCosts: [{ sourceId: 'extra-1', supplierAccountId: 'supplier-a', supplierName: 'Supplier A', recordName: 'E-24678' }],
  })[0], {
    sourceType: 'extra_cost',
    sourceId: 'extra-1',
    supplierAccount: { id: 'supplier-a', name: 'Supplier A' },
    itemName: 'E-24678',
    quantityLabel: null,
    unitOfMeasure: null,
  });
});

test('omits supplier-less extra costs from the summary while keeping line items visible', () => {
  assert.deepEqual(dashboardSupplierProductRows({
    lineItems: [{ sourceId: 'line-1', itemName: 'VLSFO' }],
    extraCosts: [
      { sourceId: 'transport', chargeProductName: 'Transport (Unknown)' },
      { sourceId: 'launch', chargeProductName: 'LAUNCH BOAT FEE' },
    ],
  }).map((row) => row.sourceId), ['line-1']);
});

test('supplier amount does not double count invoiced extra costs already in the Salesforce total', () => {
  const supplier = decisionDashboardSupplierAmount({
    invoicedSupplierAmount: 511_190.37,
    lineBuyAmount: 510_548.38,
    uninvoicedLineBuyAmount: 0,
    hasSupplierInvoice: true,
    uninvoicedExtraBuyAmount: 0,
    invoicedExtraBuyAmount: 641.99,
    qlikSupplierCost: 511_190.37,
  });
  assert.equal(supplier, 511_190.37);
  assert.ok(Math.abs(511_525.38 - supplier - 335.01) < 0.000001);
});

test('single-currency Salesforce records use the confirmed USD corporate currency', () => {
  assert.equal(dashboardCurrency(null), 'USD');
  assert.equal(dashboardCurrency('usd'), 'USD');
});

test('decision dashboard keeps financial totals in separate ISO currency buckets', () => {
  assert.deepEqual(dashboardFinancialBuckets([
    { currency: 'USD', buyer: 120, supplier: 80, costs: 5, brokerCommissions: 1, netPnl: 34 },
    { currency: 'EUR', buyer: 200, supplier: 150, costs: 10, brokerCommissions: 0, netPnl: 40 },
    { currency: 'USD', buyer: 20, supplier: 4, costs: 0, brokerCommissions: 0, netPnl: 16 },
  ]), [
    { currency: 'EUR', buyer: 200, supplier: 150, costs: 10, brokerCommissions: 0, netPnl: 40, stemCount: 1, grossMarginPct: 20 },
    { currency: 'USD', buyer: 140, supplier: 84, costs: 5, brokerCommissions: 1, netPnl: 50, stemCount: 2, grossMarginPct: 35.714285714285715 },
  ]);
});

test('financial totals are suppressed when a scope is incomplete', () => {
  const summary = decisionDashboardSummary([{ currency: 'USD', buyer: 10 }], { matchingCount: 2, processedCount: 1 });
  assert.equal(summary.complete, false);
  assert.equal(summary.financials, null);
});

test('filters use exact IDs and normalized country codes without text matching', () => {
  assert.deepEqual(normalizeDecisionDashboardFilters({
    accountIds: ['001000000000001', '001000000000001', ' 001000000000002 '],
    portIds: ['a0P000000000001'],
    countryCodes: ['hk', ' HK '],
    excludedCountryCodes: ['kr', ' KR '],
    supplierIds: ['001000000000003'],
    supplierNames: ['Supplier A'],
  }), {
    accountIds: ['001000000000001', '001000000000002'], portIds: ['a0P000000000001'], countryCodes: ['HK'], excludedCountryCodes: ['KR'], koreaDeskMode: 'all', supplierIds: ['001000000000003'], includeCancelled: true,
  });
});

test('Dashboard includes cancelled STEMs by default in each Korea Desk scope', () => {
  for (const koreaDeskMode of ['all', 'include', 'exclude']) {
    assert.equal(normalizeDecisionDashboardFilters({ koreaDeskMode }).includeCancelled, true);
  }
  assert.equal(normalizeDecisionDashboardFilters({ includeCancelled: false }).includeCancelled, false);
});

test('country exclusions reject malformed and overlapping values', () => {
  assert.throws(() => normalizeDecisionDashboardFilters({ excludedCountryCodes: ['KOREA\nINJECT'] }), /valid Salesforce country values/);
  assert.throws(() => normalizeDecisionDashboardFilters({ countryCodes: ['KOREA'], excludedCountryCodes: ['korea'] }), /cannot overlap/);
});

test('complete financial scopes remain publishable beyond the former 3,000-record boundary', () => {
  const rows = Array.from({ length: 3_501 }, () => ({ currency: 'USD', buyer: 10, supplier: 6, netPnl: 4 }));
  const summary = decisionDashboardSummary(rows, { matchingCount: rows.length, processedCount: rows.length });
  assert.equal(summary.complete, true);
  assert.equal(summary.processedCount, 3_501);
  assert.equal(summary.financials[0].stemCount, 3_501);
  assert.equal(summary.financials[0].buyer, 35_010);
});

test('cursor round trips only valid Salesforce identifiers', () => {
  const cursor = encodeDashboardCursor(
    { Id: 'a01123456789012AAA', CreatedDate: '2026-08-01T12:00:00.000+0000' },
    { field: 'createdDate', direction: 'desc' },
  );
  assert.deepEqual(decodeDashboardCursor(cursor), {
    field: 'createdDate',
    direction: 'desc',
    value: '2026-08-01T12:00:00.000+0000',
    id: 'a01123456789012AAA',
  });
  const deliveryCursor = encodeDashboardCursor(
    { Id: 'a01123456789012AAA', Delivery_Date__c: '2026-08-01' },
    { field: 'deliveryDate', direction: 'asc' },
  );
  assert.deepEqual(decodeDashboardCursor(deliveryCursor), {
    field: 'deliveryDate', direction: 'asc', value: '2026-08-01', id: 'a01123456789012AAA',
  });
  assert.equal(decodeDashboardCursor('not-a-cursor'), null);
});

test('prior trend period has the same inclusive duration as selected scope', () => {
  assert.deepEqual(priorEquivalentDateWindows([{ startDate: '2026-08-01', endDate: '2026-08-31' }]), [{ startDate: '2026-07-01', endDate: '2026-07-31' }]);
});

test('year-over-year windows retain calendar dates and safely clamp leap day', () => {
  assert.deepEqual(yearOverYearDateWindows([
    { startDate: '2024-02-29', endDate: '2024-03-31' },
    { startDate: '2026-08-01', endDate: '2026-08-31' },
  ]), [
    { startDate: '2023-02-28', endDate: '2023-03-31' },
    { startDate: '2025-08-01', endDate: '2025-08-31' },
  ]);
});

test('calculates monthly YoY difference against the same calendar month', () => {
  assert.deepEqual(dashboardMonthlyYearOverYear([
    { month: '2026-07', currency: 'USD', netPnl: 150 },
    { month: '2026-08', currency: 'USD', netPnl: 75 },
  ], [
    { month: '2025-07', currency: 'USD', netPnl: 100 },
    { month: '2025-08', currency: 'USD', netPnl: 0 },
  ]), [
    { month: '2026-07', priorMonth: '2025-07', comparisonBasis: 'same_calendar_month', currency: 'USD', currentValue: 150, priorValue: 100, difference: 50, differencePct: 50 },
    { month: '2026-08', priorMonth: '2025-08', comparisonBasis: 'same_calendar_month', currency: 'USD', currentValue: 75, priorValue: 0, difference: 75, differencePct: null },
  ]);
});

test('exposes the prior-year actual monthly margin for same-month chart alignment', () => {
  assert.deepEqual(dashboardMonthlyYearOverYear([
    { month: '2026-07', currency: 'USD', grossMarginPct: 12.5 },
    { month: '2026-08', currency: 'USD', grossMarginPct: 8 },
  ], [
    { month: '2025-07', currency: 'USD', grossMarginPct: 10 },
    { month: '2025-08', currency: 'USD', grossMarginPct: 5 },
  ], { valueField: 'grossMarginPct' }), [
    { month: '2026-07', priorMonth: '2025-07', comparisonBasis: 'same_calendar_month', currency: 'USD', currentValue: 12.5, priorValue: 10, difference: 2.5, differencePct: 25 },
    { month: '2026-08', priorMonth: '2025-08', comparisonBasis: 'same_calendar_month', currency: 'USD', currentValue: 8, priorValue: 5, difference: 3, differencePct: 60 },
  ]);
});

test('calculates each monthly gross margin from that month totals rather than a selected-period average', () => {
  assert.deepEqual(dashboardMonthlyFinancialTrend([
    { deliveryDate: '2026-07-10', currency: 'USD', buyer: 600, supplier: 530, brokerCommissions: 10, netPnl: 60 },
    { deliveryDate: '2026-07-20', currency: 'USD', buyer: 400, supplier: 350, brokerCommissions: 10, netPnl: 40 },
    { deliveryDate: '2026-08-10', currency: 'USD', buyer: 100, supplier: 40, brokerCommissions: 10, netPnl: 50 },
  ]), [
    { month: '2026-07', currency: 'USD', buyer: 1000, supplier: 880, brokerCommissions: 20, netPnl: 100, stemCount: 2, grossMarginPct: 10 },
    { month: '2026-08', currency: 'USD', buyer: 100, supplier: 40, brokerCommissions: 10, netPnl: 50, stemCount: 1, grossMarginPct: 50 },
  ]);
});

test('combines actual current and prior-year gross profit, margin, and MT volume by currency and month', () => {
  const rows = dashboardMonthlyComparison({
    currentFinancial: [
      { month: '2026-07', currency: 'USD', netPnl: 100, grossMarginPct: 10 },
      { month: '2026-08', currency: 'USD', netPnl: -20, grossMarginPct: -4 },
      { month: '2026-07', currency: 'EUR', netPnl: 30, grossMarginPct: 6 },
    ],
    priorFinancial: [
      { month: '2025-07', currency: 'USD', netPnl: 80, grossMarginPct: 8 },
      { month: '2025-07', currency: 'EUR', netPnl: 25, grossMarginPct: 5 },
    ],
    currentVolume: [
      { month: '2026-07', currency: 'USD', family: 'VLSFO', unitOfMeasure: 'MT', quantity: 100 },
      { month: '2026-07', currency: 'USD', family: 'LSMGO', unitOfMeasure: 'MT', quantity: 25 },
      { month: '2026-07', currency: 'USD', family: 'Other', unitOfMeasure: 'M3', quantity: 999 },
      { month: '2026-07', currency: 'EUR', family: 'HSFO', unitOfMeasure: 'MT', quantity: 50 },
    ],
    priorVolume: [
      { month: '2025-07', currency: 'USD', family: 'VLSFO', unitOfMeasure: 'MT', quantity: 90 },
      { month: '2025-07', currency: 'EUR', family: 'HSFO', unitOfMeasure: 'MT', quantity: 40 },
    ],
  });
  assert.deepEqual(rows[0], {
    month: '2026-07', priorMonth: '2025-07', currency: 'EUR', unitOfMeasure: 'MT',
    currentGrossProfit: 30, priorGrossProfit: 25, currentGrossMarginPct: 6, priorGrossMarginPct: 5,
    currentVolume: 50, priorVolume: 40,
    currentProductVolumes: [{ family: 'HSFO', quantity: 50, unitOfMeasure: 'MT' }],
    priorProductVolumes: [{ family: 'HSFO', quantity: 40, unitOfMeasure: 'MT' }],
    priorComplete: true, priorAvailable: true,
  });
  assert.equal(rows.find((row) => row.month === '2026-07' && row.currency === 'USD').currentVolume, 125);
  assert.equal(rows.find((row) => row.month === '2026-08').currentGrossProfit, -20);
  assert.equal(rows.find((row) => row.month === '2026-08').priorGrossProfit, null);
});

test('package quantities without tonnes make the monthly mass unavailable while profit and verified tonne details remain', () => {
  const [mixed, zero, noLines] = dashboardMonthlyComparison({
    currentFinancial: [
      { month: '2026-07', currency: 'USD', netPnl: 100 },
      { month: '2026-08', currency: 'USD', netPnl: 23 },
      { month: '2026-09', currency: 'USD', netPnl: 0 },
    ],
    priorFinancial: [{ month: '2025-07', currency: 'USD', netPnl: 50 }],
    currentVolume: [
      { month: '2026-07', currency: 'USD', family: 'VLSFO', unitOfMeasure: 'MT', quantity: 20 },
      { month: '2026-07', currency: 'USD', family: 'Other', unitOfMeasure: 'PAILS', quantity: 10 },
      { month: '2026-08', currency: 'USD', family: 'Other', unitOfMeasure: 'MT', quantity: 0 },
    ],
    priorVolume: [{ month: '2025-07', currency: 'USD', family: 'Other', unitOfMeasure: 'PAIL', quantity: null }],
  });
  assert.equal(mixed.currentVolume, null);
  assert.equal(mixed.priorVolume, null);
  assert.equal(mixed.currentPackageMassMissing, true);
  assert.equal(mixed.priorPackageMassMissing, true);
  assert.equal(mixed.currentGrossProfit, 100);
  assert.deepEqual(mixed.currentProductVolumes, [{ family: 'VLSFO', unitOfMeasure: 'MT', quantity: 20 }]);
  assert.equal(zero.currentVolume, 0);
  assert.equal(noLines.currentVolume, 0);
});

test('unit-separated year-over-year comparisons preserve unavailable and zero package quantities', () => {
  const [pail, tonnes] = dashboardMonthlyYearOverYear([
    { month: '2026-07', currency: 'USD', unitOfMeasure: 'PAIL', quantity: null },
    { month: '2026-07', currency: 'USD', unitOfMeasure: 'MT', quantity: 0 },
  ], [
    { month: '2025-07', currency: 'USD', unitOfMeasure: 'PAIL', quantity: 10 },
    { month: '2025-07', currency: 'USD', unitOfMeasure: 'MT', quantity: 20 },
  ], { valueField: 'quantity', dimensions: ['currency', 'unitOfMeasure'] });
  assert.equal(pail.currentValue, null);
  assert.equal(pail.difference, null);
  assert.equal(pail.differencePct, null);
  assert.equal(tonnes.currentValue, 0);
  assert.equal(tonnes.differencePct, -100);
});

test('calendar-year monthly comparison always returns January through December with honest gaps', () => {
  const rows = dashboardMonthlyComparison({
    calendarYear: '2026',
    currentFinancial: [{ month: '2026-08', currency: 'USD', netPnl: 50, grossMarginPct: 5 }],
    priorFinancial: [{ month: '2025-01', currency: 'USD', netPnl: 20, grossMarginPct: 2 }],
    currentVolume: [{ month: '2026-08', currency: 'USD', family: 'VLSFO', unitOfMeasure: 'MT', quantity: 100 }],
    priorVolume: [{ month: '2025-01', currency: 'USD', family: 'HSFO', unitOfMeasure: 'MT', quantity: 40 }],
  });

  assert.equal(rows.length, 12);
  assert.deepEqual(rows.map((row) => row.month), Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, '0')}`));
  assert.equal(rows[0].currentGrossProfit, null);
  assert.equal(rows[0].currentVolume, null);
  assert.equal(rows[0].priorGrossProfit, 20);
  assert.equal(rows[0].priorVolume, 40);
  assert.equal(rows[7].currentGrossProfit, 50);
  assert.equal(rows[7].currentVolume, 100);
  assert.equal(rows[7].priorGrossProfit, null);
});

test('incomplete prior-year scope leaves gaps without suppressing current monthly values', () => {
  assert.deepEqual(dashboardMonthlyComparison({
    currentFinancial: [{ month: '2026-08', currency: 'USD', netPnl: 50, grossMarginPct: 5 }],
    priorFinancial: [{ month: '2025-08', currency: 'USD', netPnl: 999, grossMarginPct: 99 }],
    currentVolume: [{ month: '2026-08', currency: 'USD', family: 'VLSFO', unitOfMeasure: 'MT', quantity: 100 }],
    priorVolume: [{ month: '2025-08', currency: 'USD', family: 'VLSFO', unitOfMeasure: 'MT', quantity: 999 }],
    priorComplete: false,
  })[0], {
    month: '2026-08', priorMonth: '2025-08', currency: 'USD', unitOfMeasure: 'MT',
    currentGrossProfit: 50, priorGrossProfit: null, currentGrossMarginPct: 5, priorGrossMarginPct: null,
    currentVolume: 100, priorVolume: null,
    currentProductVolumes: [{ family: 'VLSFO', quantity: 100, unitOfMeasure: 'MT' }],
    priorProductVolumes: [], priorComplete: false, priorAvailable: false,
  });
});

test('new dashboard handlers are authenticated, live-only, and supplier matching checks both child objects', async () => {
  const [api, policies, analytics, rankings] = await Promise.all([
    readFile(new URL('../api/functions/[name].js', import.meta.url), 'utf8'),
    readFile(new URL('../api/_handlerPolicyRegistry.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/dashboard/DashboardAnalytics.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/lib/dashboardAccountRankings.js', import.meta.url), 'utf8'),
  ]);
  for (const handler of ['dashboardSummary', 'dashboardStemList', 'dashboardAnalytics']) {
    assert.equal(api.includes(`${handler}: ['dashboard']`), true);
    assert.match(api, new RegExp(`${handler},`));
    assert.match(policies, new RegExp(`${handler}: readPolicy\\(\\{\\"cache\\":\\"server\\"`));
  }
  assert.match(api, /FROM STEM_Line_Item__c WHERE Cancelled__c = false/);
  assert.match(api, /FROM STEM_Extra_Cost__c WHERE Cancelled__c = false/);
  assert.match(api, /optionType === 'groups'/);
  assert.match(api, /label: `COUNTRY - \$\{countryCode\}`/);
  assert.match(api, /accountIds: \[\.\.\.buyerIds\]\.sort\(\)/);
  const loader = api.slice(api.indexOf('async function loadDecisionDashboardScope'), api.indexOf('async function salesforceDashboardFilteredUncached'));
  assert.doesNotMatch(loader, /LIMIT 3000/);
  assert.match(loader, /limit: pageOnly \? pageSize \+ 1 : null/);
  assert.match(loader, /SELECT COUNT\(Id\) total FROM stem__c/);
  assert.match(loader, /!filters\.includeCancelled && stemFields\.has\('Invoice_Status__c'\)/);
  assert.match(loader, /Invoice_Status__c = null OR Invoice_Status__c != 'Cancelled'/);
  assert.match(loader, /decisionDashboardBuyerBrokerCommissionField\(buyerBrokerDescribe\.fields/);
  assert.match(loader, /buyerBrokerCommissionField\s*\?\s*decisionDashboardRowsForStemIds/);
  assert.doesNotMatch(api, /pricingFinancialQuantity/);
  assert.match(loader, /productVolumes/);
  assert.match(loader, /productQuantities/);
  assert.match(loader, /monthlyVolume/);
  assert.doesNotMatch(loader, /monthlyCounterparties|dashboardMonthlyCounterpartySeries/);
  assert.match(loader, /monthlyVolumeYearOverYear/);
  assert.match(loader, /monthlyComparison/);
  assert.match(loader, /dashboardChartYearDateWindows\(body\.dateWindows\)/);
  assert.match(loader, /calendarYear: chartYear/);
  assert.match(loader, /decisionDashboardInternalAccountIdentity/);
  assert.match(loader, /normalizedGroupIdentity/);
  assert.match(loader, /Group_Name__c/);
  assert.match(api, /excludedAccountIds: internalAccountIds/);
  assert.match(rankings, /excludedAccountIds\.has\(entity\.id\)/);
  assert.doesNotMatch(loader, /\['STEM__c', 'Commission_Lumpsum__c'\]/);
  assert.doesNotMatch(analytics, /Monthly gross profit by|MonthlyCounterpartyChart|monthlyCounterparties/);
  assert.match(analytics, /MonthlyPerformanceChart/);
  assert.match(analytics, /The chart uses actual delivery dates/);
  assert.match(analytics, /TopAccounts/);
});


test('invoice-first monthly profit uses signed invoice sums and falls back per amount', () => {
  const row = { Id: 'STEM', QLIK_STEM_Line_Item_Total_Price__c: 999, QLIK_Costs_Total_Price__c: 9,
    QLIK_STEM_Line_Item_Total_Cost__c: 40, QLIK_Costs_Total_Cost__c: 8,
    QLIK_Buyer_Broker_Total_Commission__c: 7, QLIK_Supplier_Broker_Total_Commission__c: 3 };
  const amounts = dashboardMonthlyInvoiceAmounts({
    buyerInvoices: [
      { STEM__c: row.Id, Amount__c: 120 }, { STEM__c: row.Id, Amount__c: -20 },
      { STEM__c: row.Id, Amount__c: 50, Proforma__c: true },
      { STEM__c: row.Id, Amount__c: 50, Deprecated__c: true },
    ],
    supplierInvoices: [{ STEM__c: row.Id, Invoice_Amount__c: 300, Proforma__c: true }, { STEM__c: row.Id, Invoice_Amount__c: null }],
    commissionInvoices: [{ STEM__c: row.Id, Invoice_Amount__c: 5 }, { STEM__c: row.Id, Invoice_Amount__c: -5 }],
    extraCosts: [{ STEM__c: row.Id, Line_Total_Buy__c: 8 }],
  });
  assert.deepEqual(dashboardMonthlyInvoiceFinancials(row, amounts), { buyer: 100, supplier: 48, brokerCommissions: 0, netPnl: 52 });
  const fallback = dashboardMonthlyInvoiceAmounts({ buyerInvoices: [], supplierInvoices: [], commissionInvoices: [],
    extraCosts: [{ STEM__c: row.Id, Line_Total_Buy__c: 8 }] });
  assert.deepEqual(dashboardMonthlyInvoiceFinancials(row, fallback), { buyer: 1008, supplier: 48, brokerCommissions: 10, netPnl: 950 });
});

test('monthly P&L includes every active extra cost once regardless of its supplier invoice link', () => {
  const amounts = dashboardMonthlyInvoiceAmounts({
    buyerInvoices: [{ STEM__c: 'main', Amount__c: 140 }],
    supplierInvoices: [
      { Id: 'invoice', STEM__c: 'main', Invoice_Amount__c: 100 },
      { Id: 'credit', STEM__c: 'main', Invoice_Amount__c: -10 },
      { Id: 'draft', STEM__c: 'main', Invoice_Amount__c: 50, Proforma__c: true },
      { Id: 'missing-amount', STEM__c: 'main', Invoice_Amount__c: null },
      { Id: 'other-invoice', STEM__c: 'other', Invoice_Amount__c: 80 },
      { Id: 'zero-invoice', STEM__c: 'zero', Invoice_Amount__c: 0 },
    ],
    commissionInvoices: [],
    extraCosts: [
      { STEM__c: 'main', Supplier_Invoice__c: 'invoice', Line_Total_Buy__c: 37 },
      { STEM__c: 'main', Supplier_Invoice__c: 'credit', Line_Total_Buy__c: -10 },
      { STEM__c: 'main', Line_Total_Buy__c: 15 },
      { STEM__c: 'main', Line_Total_Buy__c: -5 },
      { STEM__c: 'main', Supplier_Invoice__c: 'draft', Line_Total_Buy__c: 2 },
      { STEM__c: 'main', Supplier_Invoice__c: 'missing-amount', Line_Total_Buy__c: 3 },
      { STEM__c: 'main', Supplier_Invoice__c: 'other-invoice', Line_Total_Buy__c: 7 },
      { STEM__c: 'main', Supplier_Invoice__c: 'unknown', Line_Total_Buy__c: 4 },
      { STEM__c: 'main', Cancelled__c: true, Line_Total_Buy__c: 40 },
      { STEM__c: 'main', Line_Total_Buy__c: null },
      { STEM__c: 'zero', Supplier_Invoice__c: 'zero-invoice', Line_Total_Buy__c: 300 },
      { STEM__c: 'zero', Line_Total_Buy__c: 6 },
    ],
  });
  assert.deepEqual(dashboardMonthlyInvoiceFinancials({ Id: 'main' }, amounts),
    { buyer: 140, supplier: 116, brokerCommissions: 0, netPnl: 24 });
  assert.equal(dashboardMonthlyInvoiceFinancials({ Id: 'other' }, amounts).supplier, 80);
  assert.equal(dashboardMonthlyInvoiceFinancials({ Id: 'zero', QLIK_STEM_Line_Item_Total_Cost__c: 70 }, amounts).supplier, 6);
});

test('monthly GP retains the cost of active fuel lines a final supplier invoice does not cover', () => {
  const amounts = dashboardMonthlyInvoiceAmounts({
    buyerInvoices: [], commissionInvoices: [],
    supplierInvoices: [
      { Id: 'final', STEM__c: 'partial', Invoice_Amount__c: 33036.95 },
      { Id: 'draft', STEM__c: 'partial', Invoice_Amount__c: 12345, Proforma__c: true },
      { Id: 'historical', STEM__c: 'unlinked', Invoice_Amount__c: 500 },
    ],
    extraCosts: [{ STEM__c: 'partial', Line_Total_Buy__c: 1500 }],
    lineItems: [
      { STEM__c: 'partial', Supplier_Invoice__c: 'final', buyAmount: 31755 },
      { STEM__c: 'partial', Supplier_Invoice__c: 'draft', buyAmount: 253350 },
      { STEM__c: 'partial', buyAmount: 12345, Cancelled__c: true },
      { STEM__c: 'unlinked', buyAmount: 450 },
      { STEM__c: 'forecast', buyAmount: 700 },
    ],
  });
  const finance = dashboardMonthlyInvoiceFinancials({ Id: 'partial' }, amounts,
    { buyer: 291150, supplier: 285105, brokerCommissions: 0 });
  assert.equal(finance.supplier.toFixed(2), '287886.95');
  assert.equal(finance.netPnl.toFixed(2), '3263.05');
  assert.equal(dashboardMonthlyInvoiceFinancials({ Id: 'unlinked' }, amounts).supplier, 500);
  assert.equal(dashboardMonthlyInvoiceFinancials({ Id: 'forecast' }, amounts, { supplier: 700 }).supplier, 700);
});

test('the monthly invoice-based trend rounds each component after aggregation', () => {
  const trend = dashboardMonthlyFinancialTrend([
    { deliveryDate: '2026-07-01', currency: 'USD', buyer: 10.004, supplier: 2.004, brokerCommissions: 0.008, netPnl: 7.992 },
    { deliveryDate: '2026-07-31', currency: 'USD', buyer: 10.004, supplier: 2.004, brokerCommissions: 0.008, netPnl: 7.992 },
    { deliveryDate: '2026-07-31', currency: 'HKD', buyer: 70, supplier: 50, brokerCommissions: 0, netPnl: 20 },
  ], { invoiceBasis: true });
  assert.deepEqual(trend.map(({ currency, buyer, supplier, brokerCommissions, netPnl }) =>
    [currency, buyer, supplier, brokerCommissions, netPnl]), [['HKD',70,50,0,20],['USD',20.01,4.01,0.02,15.98]]);
});


test('invoice-first tile reconciles actual and expected December for each currency with selected dates', () => {
  const rows = [
    { deliveryDate: '2026-11-15', deliveryDateSource: 'delivery', currency: 'USD', buyer: 300, supplier: 250, brokerCommissions: 0, netPnl: 50 },
    { deliveryDate: '2026-12-03', deliveryDateSource: 'delivery', currency: 'USD', buyer: 200.004, supplier: 125.004, brokerCommissions: 10.008, netPnl: 64.992 },
    { deliveryDate: '2026-12-14', deliveryDateSource: 'expected', currency: 'USD', buyer: 100.004, supplier: 70.004, brokerCommissions: 0.008, netPnl: 29.992 },
    { deliveryDate: '2026-12-18', deliveryDateSource: 'expected', currency: 'USD', buyer: 80, supplier: 100, brokerCommissions: 0, netPnl: -20 },
    { deliveryDate: '2026-12-21', deliveryDateSource: 'expected', currency: 'EUR', buyer: 60, supplier: 70, brokerCommissions: 0, netPnl: -10 },
    { deliveryDate: '2026-12-28', deliveryDateSource: 'delivery', currency: 'USD', buyer: 500, supplier: 100, brokerCommissions: 0, netPnl: 400 },
  ];
  const windows = [{ startDate: '2026-12-01', endDate: '2026-12-21' }];
  const selected = rows.filter(row => row.deliveryDate >= windows[0].startDate && row.deliveryDate <= windows[0].endDate);
  const chartRows = dashboardRowsInSelectedMonths(rows, windows);
  assert.equal(chartRows.some(row => row.deliveryDate === '2026-11-15'), true);
  assert.equal(chartRows.some(row => row.deliveryDate === '2026-12-28'), false);
  const trend = dashboardMonthlyFinancialTrend(chartRows, { invoiceBasis: true });
  const tile = dashboardInvoiceFinancialBuckets(selected);
  const chart = dashboardMonthlyComparison({ currentFinancial: trend, calendarYear: '2026' });
  for (const total of tile) {
    const december = chart.find(row => row.month === '2026-12' && row.currency === total.currency);
    assert.equal(december.currentGrossProfit, total.netPnl);
    assert.equal(Math.round((december.currentActualGrossProfit + december.currentExpectedGrossProfit) * 100), Math.round(total.netPnl * 100));
  }
  const usd = chart.find(row => row.month === '2026-12' && row.currency === 'USD');
  assert.equal(usd.currentGrossProfit, 74.98);
  assert.equal(usd.currentGrossMarginPct, 74.98 / 380.01 * 100);
  const eur = chart.find(row => row.month === '2026-12' && row.currency === 'EUR');
  assert.equal(eur.currentActualGrossProfit, 0);
  assert.equal(eur.currentExpectedGrossProfit, -10);
});

test('undelivered fallback uses calculated fixed charges while issued amounts including zero take precedence', () => {
  const stem = { Id: 's', QLIK_STEM_Line_Item_Total_Price__c: 10, QLIK_STEM_Line_Item_Total_Cost__c: 2 };
  const fallback = { buyer: 120000, supplier: 114000, brokerCommissions: 0 };
  const amounts = dashboardMonthlyInvoiceAmounts({
    buyerInvoices: [], supplierInvoices: [], commissionInvoices: [],
    extraCosts: [{ STEM__c: 's', Line_Total_Buy__c: 5000 }],
  });
  assert.deepEqual(dashboardMonthlyInvoiceFinancials(stem, amounts, fallback),
    { buyer: 120000, supplier: 119000, brokerCommissions: 0, netPnl: 1000 });
  const invoiced = dashboardMonthlyInvoiceAmounts({
    buyerInvoices: [{ STEM__c: 's', Amount__c: 0 }],
    supplierInvoices: [{ Id: 'i', STEM__c: 's', Invoice_Amount__c: 0 }],
    commissionInvoices: [{ STEM__c: 's', Invoice_Amount__c: 0 }],
    extraCosts: [{ STEM__c: 's', Supplier_Invoice__c: 'i', Line_Total_Buy__c: 5000 }],
  });
  assert.deepEqual(dashboardMonthlyInvoiceFinancials(stem, invoiced, fallback),
    { buyer: 0, supplier: 0, brokerCommissions: 0, netPnl: 0 });
});

test('new invoice totals avoid older server caches and suppress incomplete chart scopes', async () => {
  const api = await readFile(new URL('../api/functions/[name].js', import.meta.url), 'utf8');
  assert.match(api, /decision-dashboard-v10-summary/);
  assert.match(api, /decision-dashboard-v12-analytics-selected-year/);
  assert.match(api, /const chartRows = calendarYear\.completeness\.complete\s*\? dashboardRowsInSelectedMonths\(calendarYear\.rows, body\.dateWindows\)\s*:\s*\[\]/);
  assert.match(api, /\.\.\.dashboardInvoiceSummary\(scope\)/);
  assert.match(api, /const currentSummary = dashboardInvoiceSummary\(current\)/);
  const row = { deliveryDate: '2026-12-10', currency: 'USD', buyer: 105, supplier: 35, brokerCommissions: 5, netPnl: 65 };
  const completeness = { matchingCount: 1, processedCount: 1 };
  const tile = dashboardInvoiceSummary({ rows: [row], completeness });
  const analytics = dashboardInvoiceSummary({ rows: [{ ...row, buyer: 75, _invoiceFinancials: row }], completeness });
  assert.deepEqual(tile.financials, analytics.financials);
  assert.equal(tile.financials[0].netPnl, 65);
  assert.equal(dashboardInvoiceSummary({ rows: [row], completeness: { ...completeness, matchingCount: 2 } }).financials, null);
});

test('monthly product volume preserves family, unit and currency for chart and comparison', () => {
  const grains = [
    { deliveryDate: '2026-12-05', currency: 'USD', productVolumes: [
      { family: 'MGO', quantity: 1.125 }, { family: 'VLSFO', quantity: 2 },
      { family: 'MGO', unitOfMeasure: 'L', quantity: 6 },
    ] },
    { deliveryDate: '2026-12-20', currency: 'USD', productVolumes: [{ family: 'MGO', quantity: 2.25 }] },
    { deliveryDate: '2026-12-21', currency: 'EUR', productVolumes: [{ family: 'MGO', quantity: 4 }] },
  ];
  const byFamily = dashboardMonthlyProductVolume(grains);
  assert.deepEqual(byFamily.map(({ month, currency, family, unitOfMeasure, quantity }) => [month, currency, family, unitOfMeasure, quantity]), [
    ['2026-12', 'USD', 'MGO', 'MT', 3.375], ['2026-12', 'USD', 'VLSFO', 'MT', 2],
    ['2026-12', 'USD', 'MGO', 'L', 6], ['2026-12', 'EUR', 'MGO', 'MT', 4],
  ]);
  assert.deepEqual(dashboardMonthlyProductVolume(grains, { byFamily: false }), [
    { month: '2026-12', currency: 'USD', unitOfMeasure: 'MT', quantity: 5.375 },
    { month: '2026-12', currency: 'USD', unitOfMeasure: 'L', quantity: 6 },
    { month: '2026-12', currency: 'EUR', unitOfMeasure: 'MT', quantity: 4 },
  ]);
});
