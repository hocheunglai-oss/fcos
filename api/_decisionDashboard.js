// Pure contracts for the decision dashboard.  Financial values are deliberately
// keyed by ISO currency: callers must never collapse these buckets without an
// explicit, audited FX policy.

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

export function dashboardStemCancelled(stem) {
  return stem.Invoice_Status__c === 'Cancelled' || /cancel/i.test(String(stem.Status__c || stem.Status || ''));
}

export function dashboardStemStatusFields(stem) {
  return {
    status: dashboardStemCancelled(stem) ? 'Cancelled' : stem.Status__c || null,
    type: stem.Type__c || null,
    dispute: stem.Dispute__c === true || (stem.Dispute_Status__c && stem.Dispute_Status__c !== 'No Dispute'),
    disputeStatus: stem.Dispute_Status__c || null,
  };
}

export function addReportedDashboardQuantity(total, quantity) {
  if (total === null || quantity === null) return null;
  return finite(total) + finite(quantity);
}

export function dashboardVolumeWarnings(missingUomCount, rows) {
  const warnings = [];
  if (missingUomCount) {
    const lines = missingUomCount === 1 ? 'line has' : 'lines have';
    warnings.push(`${missingUomCount} financial ${lines} no Salesforce UOM. Native quantities were used without inferred conversion.`);
  }
  if (rows.some((row) => row.volumeMt === null)) {
    warnings.push('Tonnage is unavailable for one or more package quantities. Package quantities are shown separately.');
  }
  return warnings;
}

import { normalizeKoreaDeskMode } from './_koreaDeskScope.js';

export const SALESFORCE_CORPORATE_CURRENCY = 'USD';

export function isDecisionDashboardSalesforceId(value) {
  return /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/.test(String(value || ''));
}

export function dashboardCurrency(value) {
  const currency = String(value || '').trim().toUpperCase();
  return currency || SALESFORCE_CORPORATE_CURRENCY;
}

export function dashboardDirectoryFinancialFilters(filters) {
  return {
    portIds: Array.isArray(filters?.portIds) ? filters.portIds : [],
    countryCodes: Array.isArray(filters?.countryCodes) ? filters.countryCodes : [],
    excludedCountryCodes: Array.isArray(filters?.excludedCountryCodes) ? filters.excludedCountryCodes : [],
    koreaDeskMode: filters?.koreaDeskMode || 'all',
  };
}

export function normalizeDecisionDashboardFilters(input = {}) {
  const ids = (value) => {
    const output = [...new Set((Array.isArray(value) ? value : []).map((item) => String(item || '').trim()).filter(Boolean))].sort();
    if (output.some((item) => !isDecisionDashboardSalesforceId(item))) throw new Error('Dashboard ID filters must contain valid Salesforce IDs.');
    return output;
  };
  const text = (value) => [...new Set((Array.isArray(value) ? value : []).map((item) => String(item || '').trim()).filter(Boolean))].sort();
  const countries = (value, label) => {
    const output = [...new Set(text(value).map((item) => item.toUpperCase()))].sort();
    if (output.length > 200 || output.some((item) => item.length > 100 || /[\u0000-\u001f\u007f]/.test(item))) {
      throw new Error(`Dashboard ${label} must contain valid Salesforce country values.`);
    }
    return output;
  };
  const countryCodes = countries(input.countryCodes || input.countries, 'country filters');
  const excludedCountryCodes = countries(input.excludedCountryCodes || input.excludedCountries, 'country exclusions');
  if (countryCodes.some((country) => excludedCountryCodes.includes(country))) {
    throw new Error('Dashboard country filters and exclusions cannot overlap.');
  }
  return {
    accountIds: ids(input.accountIds || input.accounts),
    portIds: ids(input.portIds || input.ports),
    countryCodes,
    excludedCountryCodes,
    koreaDeskMode: normalizeKoreaDeskMode(input.koreaDeskMode),
    supplierIds: ids(input.supplierIds || input.suppliers),
    includeCancelled: input.includeCancelled !== false,
  };
}

function dashboardChildRowOrder(left, right) {
  return String(left?.createdDate || '').localeCompare(String(right?.createdDate || ''))
    || String(left?.sourceId || '').localeCompare(String(right?.sourceId || ''));
}

export function dashboardSupplierProductRows({ lineItems = [], extraCosts = [] } = {}) {
  const activeLines = (Array.isArray(lineItems) ? lineItems : [])
    .filter((item) => item?.cancelled !== true)
    .map((item) => ({
      sourceType: 'line_item',
      sourceId: item?.sourceId || null,
      createdDate: item?.createdDate || null,
      supplierAccount: item?.supplierAccountId
        ? { id: item.supplierAccountId, name: String(item?.supplierName || '').trim() || null }
        : null,
      itemName: String(item?.itemName || '').trim() || 'Product unavailable',
      quantityLabel: String(item?.quantityLabel || '').trim() || null,
      unitOfMeasure: String(item?.unitOfMeasure || '').trim() || null,
    }))
    .sort(dashboardChildRowOrder);
  const productSupplierIds = new Set(activeLines.map((item) => item.supplierAccount?.id).filter(Boolean));
  const visibleExtraCosts = (Array.isArray(extraCosts) ? extraCosts : [])
    .filter((item) => item?.cancelled !== true)
    .filter((item) => item?.supplierAccountId && !productSupplierIds.has(item.supplierAccountId))
    .map((item) => ({
      sourceType: 'extra_cost',
      sourceId: item?.sourceId || null,
      createdDate: item?.createdDate || null,
      supplierAccount: item?.supplierAccountId
        ? { id: item.supplierAccountId, name: String(item?.supplierName || '').trim() || null }
        : null,
      itemName: String(item?.chargeProductName || item?.description || item?.recordName || '').trim() || 'Extra cost unavailable',
      quantityLabel: null,
      unitOfMeasure: null,
    }))
    .sort(dashboardChildRowOrder);
  return [...activeLines, ...visibleExtraCosts].map(({ createdDate, ...item }) => item);
}

export function decisionDashboardSupplierAmount({
  invoicedSupplierAmount = 0,
  lineBuyAmount = 0,
  uninvoicedLineBuyAmount = 0,
  hasSupplierInvoice = false,
  uninvoicedExtraBuyAmount = 0,
  invoicedExtraBuyAmount = 0,
  sellOnlyUninvoicedExtraSellAmount = 0,
  qlikSupplierCost = null,
} = {}) {
  const uninvoicedExtra = finite(uninvoicedExtraBuyAmount);
  const supplierBase = finite(invoicedSupplierAmount)
    + (hasSupplierInvoice ? finite(uninvoicedLineBuyAmount) : finite(lineBuyAmount));
  const rawSupplier = supplierBase + uninvoicedExtra;
  const unmatchedSellOnlyExtra = hasSupplierInvoice
    ? Math.max(0, finite(sellOnlyUninvoicedExtraSellAmount) - finite(invoicedExtraBuyAmount))
    : 0;
  const qlik = qlikSupplierCost == null ? null : finite(qlikSupplierCost);
  const supplierOverstatement = qlik == null ? 0 : rawSupplier - qlik;
  return unmatchedSellOnlyExtra > 0
    && supplierOverstatement > 0
    && supplierOverstatement <= unmatchedSellOnlyExtra + 0.05
    ? qlik
    : rawSupplier;
}

export const DASHBOARD_MONTHLY_CALCULATED_FIELDS = Object.freeze({
  buyer: ['QLIK_STEM_Line_Item_Total_Price__c', 'QLIK_Costs_Total_Price__c'],
  supplier: ['QLIK_STEM_Line_Item_Total_Cost__c'],
  brokerCommissions: ['QLIK_Buyer_Broker_Total_Commission__c', 'QLIK_Supplier_Broker_Total_Commission__c', 'QLIK_Multiple_Broker_Total_Commission__c'],
});

export function dashboardMonthlyInvoiceSelectFields(stemFields, extraFields) {
  const calculatedFields = Object.values(DASHBOARD_MONTHLY_CALCULATED_FIELDS).flat();
  const requiredExtraFields = ['STEM__c', 'Cancelled__c', 'Supplier_Invoice__c', 'Line_Total_Buy__c'];
  if (calculatedFields.some(field => !stemFields.has(field)) || requiredExtraFields.some(field => !extraFields.has(field))) {
    throw Object.assign(new Error('Monthly Dashboard calculations could not be verified in Salesforce.'), {
      status: 503, code: 'DASHBOARD_MONTHLY_FINANCIAL_SCHEMA', expose: false,
    });
  }
  return calculatedFields;
}

function hasDashboardAmount(amount) {
  return amount != null && amount !== '' && Number.isFinite(Number(amount));
}

function dashboardInvoiceAmounts(rows, field, include = () => true) {
  const amounts = new Map();
  for (const row of rows) {
    const amount = row[field];
    if (!row.STEM__c || !include(row) || !hasDashboardAmount(amount)) continue;
    amounts.set(row.STEM__c, (amounts.get(row.STEM__c) ?? 0) + Number(amount));
  }
  return amounts;
}

export function dashboardMonthlyInvoiceAmounts({ buyerInvoices, supplierInvoices, commissionInvoices, extraCosts, lineItems = [] }) {
  const eligibleSupplierInvoices = supplierInvoices.filter(row =>
    row.STEM__c && row.Proforma__c !== true && hasDashboardAmount(row.Invoice_Amount__c));
  const invoicedStemById = new Map(eligibleSupplierInvoices.filter(row => row.Id).map(row => [row.Id, row.STEM__c]));
  // A link covers the charge only when the linked document contributes to this STEM's invoice total.
  const uncoveredExtraCosts = dashboardInvoiceAmounts(extraCosts, 'Line_Total_Buy__c', row =>
    row.Cancelled__c !== true && invoicedStemById.get(row.Supplier_Invoice__c) !== row.STEM__c);
  const activeLines = lineItems.filter(row => row.Cancelled__c !== true);
  const covered = row => Boolean(row.STEM__c) && invoicedStemById.get(row.Supplier_Invoice__c) === row.STEM__c;
  const stemsWithCoveredLines = new Set(activeLines.filter(covered).map(row => row.STEM__c));
  // A final invoice linked to one fuel line does not replace the cost of other lines.
  const uncoveredLineCosts = dashboardInvoiceAmounts(activeLines, 'buyAmount', row =>
    stemsWithCoveredLines.has(row.STEM__c) && !covered(row));
  return {
    buyer: dashboardInvoiceAmounts(buyerInvoices, 'Amount__c', row => row.Proforma__c !== true && row.Deprecated__c !== true),
    supplier: dashboardInvoiceAmounts(eligibleSupplierInvoices, 'Invoice_Amount__c'),
    brokerCommissions: dashboardInvoiceAmounts(commissionInvoices, 'Invoice_Amount__c'),
    uncoveredExtraCosts,
    uncoveredLineCosts,
  };
}

export function dashboardMonthlyInvoiceFinancials(stem, amounts, expectedFallback = null) {
  const choose = field => amounts[field].get(stem.Id)
    ?? (expectedFallback?.[field] != null
      ? expectedFallback[field]
      : DASHBOARD_MONTHLY_CALCULATED_FIELDS[field].reduce((sum, key) => sum + finite(stem[key]), 0));
  const buyer = choose('buyer');
  const supplier = choose('supplier') + (amounts.uncoveredLineCosts.get(stem.Id) ?? 0)
    + (amounts.uncoveredExtraCosts.get(stem.Id) ?? 0);
  const brokerCommissions = choose('brokerCommissions');
  return { buyer, supplier, brokerCommissions, netPnl: buyer - supplier - brokerCommissions };
}

function dashboardCents(amount) {
  return Math.sign(amount) * Math.round(Math.abs(amount) * 100 + 1e-7) / 100;
}

export function dashboardMonthlyFinancialTrend(rows = [], { invoiceBasis = false } = {}) {
  const byMonth = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const month = String(row?.deliveryDate || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const currency = dashboardCurrency(row?.currency);
    const key = `${month}\u001f${currency}`;
    const current = byMonth.get(key) || {
      month,
      currency,
      buyer: 0,
      supplier: 0,
      brokerCommissions: 0,
      netPnl: 0,
      stemCount: 0,
      ...(invoiceBasis ? { actualNetPnl: 0, expectedNetPnl: 0 } : {}),
    };
    for (const field of ['buyer', 'supplier', 'brokerCommissions', 'netPnl']) current[field] += finite(row?.[field]);
    if (invoiceBasis) {
      const key = row.deliveryDateSource === 'expected' ? 'expectedNetPnl' : 'actualNetPnl';
      current[key] += finite(row.netPnl);
    }
    current.stemCount += 1;
    byMonth.set(key, current);
  }
  return [...byMonth.values()].map((row) => {
    if (invoiceBasis) {
      for (const field of Object.keys(DASHBOARD_MONTHLY_CALCULATED_FIELDS)) row[field] = dashboardCents(row[field]);
      row.netPnl = dashboardCents(row.buyer - row.supplier - row.brokerCommissions);
      // Preserve the existing aggregate rounding. Assign the rounding difference
      // to a present side so the displayed portions equal the total exactly.
      const roundedActual = dashboardCents(row.actualNetPnl);
      const roundedExpected = dashboardCents(row.expectedNetPnl);
      if (row.expectedNetPnl !== 0) {
        row.actualNetPnl = roundedActual;
        row.expectedNetPnl = dashboardCents(row.netPnl - roundedActual);
      } else {
        row.expectedNetPnl = roundedExpected;
        row.actualNetPnl = dashboardCents(row.netPnl - roundedExpected);
      }
    }
    return {
      ...row,
      // Margin is derived from this calendar month's aggregate profit and
      // turnover. It is never an average of STEM margins or of the selected period.
      grossMarginPct: row.buyer === 0 ? null : (row.netPnl / row.buyer) * 100,
    };
  }).sort((left, right) => left.month.localeCompare(right.month) || left.currency.localeCompare(right.currency));
}

export function dashboardInvoiceFinancialBuckets(rows = []) {
  const totals = new Map();
  for (const row of dashboardMonthlyFinancialTrend(rows, { invoiceBasis: true })) {
    const current = totals.get(row.currency) || {
      currency: row.currency, buyer: 0, supplier: 0, costs: 0,
      brokerCommissions: 0, netPnl: 0, stemCount: 0,
    };
    for (const field of ['buyer', 'supplier', 'brokerCommissions', 'netPnl']) {
      current[field] = dashboardCents(current[field] + row[field]);
    }
    current.stemCount += row.stemCount;
    totals.set(row.currency, current);
  }
  for (const row of rows) {
    const total = totals.get(dashboardCurrency(row.currency || row.CurrencyIsoCode));
    if (total) total.costs += finite(row.costs);
  }
  return [...totals.values()].map(row => ({
    ...row, grossMarginPct: row.buyer === 0 ? null : row.netPnl / row.buyer * 100,
  })).sort((left, right) => left.currency.localeCompare(right.currency));
}

export function dashboardInvoiceSummary({ rows, completeness }) {
  const financialRows = rows.map(row => row._invoiceFinancials ? { ...row, ...row._invoiceFinancials } : row)
    .filter(row => row.buyer != null);
  const summary = decisionDashboardSummary(financialRows, completeness);
  return { ...summary, financials: summary.complete ? dashboardInvoiceFinancialBuckets(financialRows) : null };
}

export function dashboardMonthlyProductVolume(rows, { byFamily = true } = {}) {
  const totals = new Map();
  for (const row of rows) {
    const month = String(row.deliveryDate || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const currency = dashboardCurrency(row.currency);
    for (const product of row.productVolumes || []) {
      const unitOfMeasure = product.unitOfMeasure || 'MT';
      const dimensions = byFamily ? { family: product.family, unitOfMeasure } : { unitOfMeasure };
      const key = byFamily
        ? `${month}\u001f${currency}\u001f${product.family}\u001f${unitOfMeasure}`
        : `${month}\u001f${currency}\u001f${unitOfMeasure}`;
      const total = totals.get(key) || { month, currency, ...dimensions, quantity: 0 };
      total.quantity = addReportedDashboardQuantity(total.quantity, product.quantity);
      totals.set(key, total);
    }
  }
  return [...totals.values()];
}

// Keep the calendar-year context while applying a selected partial period to
// the months that selection intersects.
export function dashboardRowsInSelectedMonths(rows, windows) {
  const ranges = (Array.isArray(windows) ? windows : []).map(window => ({
    start: window?.startDate || window?.start,
    end: window?.endDate || window?.end,
  })).filter(window => /^\d{4}-\d{2}-\d{2}$/.test(window.start || '')
    && /^\d{4}-\d{2}-\d{2}$/.test(window.end || '') && window.start <= window.end);
  if (!ranges.length) return rows;
  return rows.filter(row => {
    const date = String(row.deliveryDate || '').slice(0, 10);
    const month = date.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) return false;
    const selectedMonth = ranges.some(range => range.start.slice(0, 7) <= month && range.end.slice(0, 7) >= month);
    return !selectedMonth || ranges.some(range => range.start <= date && date <= range.end);
  });
}

export function priorEquivalentDateWindows(dateWindows = []) {
  const windows = (Array.isArray(dateWindows) ? dateWindows : [])
    .map((window) => ({ startDate: window?.startDate || window?.start, endDate: window?.endDate || window?.end }))
    .filter((window) => /^\d{4}-\d{2}-\d{2}$/.test(window.startDate) && /^\d{4}-\d{2}-\d{2}$/.test(window.endDate))
    .sort((left, right) => left.startDate.localeCompare(right.startDate));
  if (!windows.length) return [];
  const start = new Date(`${windows[0].startDate}T00:00:00Z`);
  const end = new Date(`${windows[windows.length - 1].endDate}T00:00:00Z`);
  const durationDays = Math.round((end - start) / 86400000) + 1;
  const previousEnd = new Date(start);
  previousEnd.setUTCDate(previousEnd.getUTCDate() - 1);
  const previousStart = new Date(previousEnd);
  previousStart.setUTCDate(previousStart.getUTCDate() - durationDays + 1);
  const iso = (value) => value.toISOString().slice(0, 10);
  return [{ startDate: iso(previousStart), endDate: iso(previousEnd) }];
}

function shiftIsoDateYear(value, offset) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const year = Number(match[1]) + Number(offset || 0);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

export function yearOverYearDateWindows(dateWindows = []) {
  return (Array.isArray(dateWindows) ? dateWindows : []).flatMap((window) => {
    const startDate = shiftIsoDateYear(window?.startDate || window?.start, -1);
    const endDate = shiftIsoDateYear(window?.endDate || window?.end, -1);
    return startDate && endDate ? [{ startDate, endDate }] : [];
  });
}

export function dashboardCurrentYearDateWindows(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Hong_Kong',
    year: 'numeric',
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  if (!Number.isInteger(year) || year < 2000 || year > 9999) return [];
  return [{ startDate: `${year}-01-01`, endDate: `${year}-12-31` }];
}

export function dashboardChartYearDateWindows(dateWindows, now = new Date()) {
  const years = (Array.isArray(dateWindows) ? dateWindows : []).flatMap((window) => {
    const start = window?.startDate || window?.start;
    const end = window?.endDate || window?.end;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) return [];
    const year = Number(end.slice(0, 4));
    return year >= 2000 ? [year] : [];
  });
  const year = Math.max(...years);
  return Number.isFinite(year)
    ? [{ startDate: `${year}-01-01`, endDate: `${year}-12-31` }]
    : dashboardCurrentYearDateWindows(now);
}

function shiftMonthYear(value, offset) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(value || ''));
  return match ? `${Number(match[1]) + Number(offset || 0)}-${match[2]}` : null;
}

export function dashboardMonthlyComparison({
  currentFinancial = [],
  priorFinancial = [],
  currentVolume = [],
  priorVolume = [],
  priorComplete = true,
  calendarYear = null,
} = {}) {
  const financialKey = (row, month = row?.month) => `${month}\u001f${dashboardCurrency(row?.currency)}`;
  const currentFinancialByMonth = new Map((currentFinancial || []).flatMap((row) => /^\d{4}-\d{2}$/.test(String(row?.month || '')) ? [[financialKey(row), row]] : []));
  const priorFinancialByCurrentMonth = new Map((priorFinancial || []).flatMap((row) => {
    const month = shiftMonthYear(row?.month, 1);
    return month ? [[financialKey(row, month), row]] : [];
  }));
  const volumeFor = (rows, month, currency) => {
    const byFamily = new Map();
    let found = false;
    let packageMassMissing = false;
    for (const row of rows || []) {
      if (row?.month !== month || dashboardCurrency(row?.currency) !== currency) continue;
      const unit = String(row.unitOfMeasure || 'MT').toUpperCase();
      if (unit === 'PAIL' || unit === 'PAILS') packageMassMissing = true;
      if (unit !== 'MT') continue;
      found = true;
      const family = String(row?.family || 'Other').trim() || 'Other';
      byFamily.set(family, addReportedDashboardQuantity(byFamily.get(family), row?.quantity));
    }
    const productVolumes = [...byFamily.entries()]
      .map(([family, quantity]) => ({ family, quantity, unitOfMeasure: 'MT' }))
      .sort((left, right) => left.family.localeCompare(right.family));
    return { found, packageMassMissing, total: productVolumes.reduce((sum, row) => addReportedDashboardQuantity(sum, row.quantity), 0), productVolumes };
  };
  const normalizedCalendarYear = /^\d{4}$/.test(String(calendarYear || '')) ? String(calendarYear) : null;
  const currencies = [...new Set([
    ...(currentFinancial || []).map((row) => dashboardCurrency(row?.currency)),
    ...(priorFinancial || []).map((row) => dashboardCurrency(row?.currency)),
    ...(currentVolume || []).map((row) => dashboardCurrency(row?.currency)),
    ...(priorVolume || []).map((row) => dashboardCurrency(row?.currency)),
  ].filter(Boolean))].sort();
  const candidates = normalizedCalendarYear
    ? currencies.flatMap((currency) => Array.from({ length: 12 }, (_, index) => ({ month: `${normalizedCalendarYear}-${String(index + 1).padStart(2, '0')}`, currency })))
    : currentFinancial || [];
  return candidates.flatMap((candidate) => {
    const month = String(candidate?.month || '');
    if (!/^\d{4}-\d{2}$/.test(month)) return [];
    const currency = dashboardCurrency(candidate.currency);
    const current = normalizedCalendarYear ? currentFinancialByMonth.get(financialKey(candidate)) || null : candidate;
    const priorMonth = shiftMonthYear(month, -1);
    const prior = priorComplete ? priorFinancialByCurrentMonth.get(financialKey(candidate)) || null : null;
    const currentVolumes = volumeFor(currentVolume, month, currency);
    const priorVolumes = priorComplete ? volumeFor(priorVolume, priorMonth, currency) : { found: false, total: 0, productVolumes: [] };
    return [{
      month,
      priorMonth,
      currency,
      unitOfMeasure: 'MT',
      currentGrossProfit: current ? finite(current.netPnl) : null,
      ...(current && Object.hasOwn(current, 'actualNetPnl')
        ? { currentActualGrossProfit: current.actualNetPnl, currentExpectedGrossProfit: current.expectedNetPnl }
        : normalizedCalendarYear ? { currentActualGrossProfit: null, currentExpectedGrossProfit: null } : {}),
      priorGrossProfit: prior ? finite(prior.netPnl) : null,
      currentGrossMarginPct: current?.grossMarginPct == null ? null : finite(current.grossMarginPct),
      priorGrossMarginPct: prior?.grossMarginPct == null ? null : finite(prior.grossMarginPct),
      currentVolume: current && !currentVolumes.packageMassMissing ? currentVolumes.total : null,
      priorVolume: priorVolumes.found && !priorVolumes.packageMassMissing ? priorVolumes.total : null,
      ...(currentVolumes.packageMassMissing ? { currentPackageMassMissing: true } : {}),
      ...(priorVolumes.packageMassMissing ? { priorPackageMassMissing: true } : {}),
      currentProductVolumes: currentVolumes.productVolumes,
      priorProductVolumes: priorVolumes.productVolumes,
      ...(normalizedCalendarYear ? { currentAvailable: Boolean(current) } : {}),
      priorComplete,
      priorAvailable: Boolean(prior),
    }];
  }).sort((left, right) => left.month.localeCompare(right.month) || left.currency.localeCompare(right.currency));
}

export function dashboardMonthlyYearOverYear(currentRows = [], priorYearRows = [], {
  valueField = 'netPnl',
  dimensions = ['currency'],
} = {}) {
  const dimensionNames = (Array.isArray(dimensions) ? dimensions : []).map(String);
  const key = (row, month = row?.month) => [month, ...dimensionNames.map((field) => String(row?.[field] ?? ''))].join('\u001f');
  const priorByCurrentMonth = new Map();
  for (const row of priorYearRows || []) {
    const alignedMonth = shiftMonthYear(row?.month, 1);
    const value = row?.[valueField] === null && valueField === 'quantity' ? null : Number(row?.[valueField]);
    if (!alignedMonth || (value !== null && !Number.isFinite(value))) continue;
    const alignedKey = key(row, alignedMonth);
    const current = priorByCurrentMonth.get(alignedKey) || { value: 0, priorMonth: row.month };
    current.value = addReportedDashboardQuantity(current.value, value);
    priorByCurrentMonth.set(alignedKey, current);
  }
  return (currentRows || []).flatMap((row) => {
    const currentValue = row?.[valueField] === null && valueField === 'quantity' ? null : Number(row?.[valueField]);
    if (!/^\d{4}-\d{2}$/.test(String(row?.month || '')) || (currentValue !== null && !Number.isFinite(currentValue))) return [];
    const priorKey = key(row);
    const hasPrior = priorByCurrentMonth.has(priorKey);
    const prior = hasPrior ? priorByCurrentMonth.get(priorKey) : null;
    const priorValue = prior?.value ?? null;
    const difference = hasPrior && currentValue !== null && priorValue !== null ? currentValue - priorValue : null;
    return [{
      month: row.month,
      priorMonth: prior?.priorMonth || shiftMonthYear(row.month, -1),
      comparisonBasis: 'same_calendar_month',
      ...Object.fromEntries(dimensionNames.map((field) => [field, row?.[field] ?? null])),
      currentValue,
      priorValue,
      difference,
      differencePct: difference !== null && priorValue !== 0 ? (difference / Math.abs(priorValue)) * 100 : null,
    }];
  });
}

const DASHBOARD_CURSOR_FIELDS = new Set(['createdDate', 'deliveryDate', 'name']);

export function encodeDashboardCursor(record, sort = {}) {
  const field = DASHBOARD_CURSOR_FIELDS.has(sort.field) ? sort.field : 'createdDate';
  const direction = String(sort.direction || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc';
  const value = field === 'name'
    ? record.Name
    : field === 'deliveryDate'
      ? record.Delivery_Date__c || null
      : record.CreatedDate;
  return Buffer.from(JSON.stringify({ version: 1, field, direction, value, id: record.Id })).toString('base64url');
}

export function decodeDashboardCursor(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(value), 'base64url').toString('utf8'));
    if (!isDecisionDashboardSalesforceId(parsed.id)) return null;
    // Compatibility with cursors issued by the first decision-dashboard build.
    if (parsed.createdDate && /^\d{4}-\d{2}-\d{2}T/.test(String(parsed.createdDate))) {
      return { field: 'createdDate', direction: 'desc', value: parsed.createdDate, id: parsed.id };
    }
    const field = DASHBOARD_CURSOR_FIELDS.has(parsed.field) ? parsed.field : null;
    const direction = parsed.direction === 'asc' || parsed.direction === 'desc' ? parsed.direction : null;
    const validValue = field === 'createdDate'
      ? /^\d{4}-\d{2}-\d{2}T/.test(String(parsed.value || ''))
      : field === 'deliveryDate'
        ? parsed.value == null || /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.value))
        : typeof parsed.value === 'string' && parsed.value.length <= 255;
    return field && direction && validValue ? { field, direction, value: parsed.value, id: parsed.id } : null;
  } catch {
    return null;
  }
}

export function dashboardFinancialBuckets(rows = []) {
  const buckets = new Map();
  for (const row of rows) {
    const currency = dashboardCurrency(row.currency || row.CurrencyIsoCode);
    const current = buckets.get(currency) || { currency, buyer: 0, supplier: 0, costs: 0, brokerCommissions: 0, netPnl: 0, stemCount: 0 };
    current.buyer += finite(row.buyer);
    current.supplier += finite(row.supplier);
    current.costs += finite(row.costs);
    current.brokerCommissions += finite(row.brokerCommissions);
    current.netPnl += finite(row.netPnl);
    current.stemCount += 1;
    buckets.set(currency, current);
  }
  return [...buckets.values()]
    .map((row) => ({ ...row, grossMarginPct: row.buyer === 0 ? null : (row.netPnl / row.buyer) * 100 }))
    .sort((left, right) => left.currency.localeCompare(right.currency));
}

export function decisionDashboardCompleteness({ matchingCount = 0, processedCount = 0, failed = false } = {}) {
  const matching = Math.max(0, finite(matchingCount));
  const processed = Math.max(0, finite(processedCount));
  return { matchingCount: matching, processedCount: processed, complete: !failed && matching === processed };
}

export function decisionDashboardSummary(rows = [], completeness = {}) {
  const scope = decisionDashboardCompleteness({ ...completeness, processedCount: completeness.processedCount ?? rows.length });
  return {
    ...scope,
    financials: scope.complete ? dashboardFinancialBuckets(rows) : null,
  };
}

export function dashboardDisputeCondition(fields) {
  if (fields.has('Dispute_Status__c')) return "Dispute_Status__c != 'No Dispute' AND Dispute_Status__c != null";
  if (fields.has('Dispute__c')) return 'Dispute__c = true';
  throw Object.assign(new Error('The Disputed only filter is unavailable because Salesforce dispute fields are missing.'), {
    status: 503, code: 'DASHBOARD_DISPUTE_FILTER_UNAVAILABLE', expose: true,
  });
}
