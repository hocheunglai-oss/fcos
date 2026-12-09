import { isFinalBuyerInvoice, resolveBuyerFinancialAmount } from './_buyerFinancialAmount.js';
import { dashboardLineItemVolume, dashboardMetricTonQuantity } from './_dashboardVolume.js';
import { financialQuantityValue } from './_financialQuantity.js';
import { chunkIds } from './_salesforce.js';

const SALESFORCE_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const REPORT_QUERIES = {
  products: {
    object: 'STEM_Line_Item__c',
    fields: `Id, STEM__c, Supplier_Invoice__c, Total_Price__c, Total_Cost__c, Quantity__c,
      Quantity_Delivered_Per_BDN__c, Quantity_Max__c, Quantity_in_MT__c, Is_Quantity_Range__c,
      Unit_of_Measure__c, Product__r.Name, Product__r.Family, Product__r.QuantityUnitOfMeasure,
      Price_Per_Unit__c, Cost_Per_Unit__c, Unit_Sell_At__c, Unit_Buy_At__c, Unit_Cost__c,
      Offer_Line_Item__r.UnitPrice, Offer_Line_Item__r.Supplier_Unit_Price__c,
      Buyers_Brokers_Commission_Per_Unit__c, Suppliers_Brokers_Commission_Per_Unit__c,
      Buyers_Brokers_Commission_Lumpsum__c, Suppliers_Brokers_Commission_Lumpsum__c, Commission_Cost__c`,
    condition: 'Cancelled__c = false',
  },
  extras: {
    object: 'STEM_Extra_Cost__c',
    fields: `Id, STEM__c, Supplier_Invoice__c, Quantity__c, Quantity_Delivered_Per_BDN__c,
      Quantity_Range_Max__c, Is_Quantity_Range__c, Unit_Price__c, Unit_Cost__c, Line_Total__c,
      Line_Total_Buy__c, Fixed__c, Lumpsum_Cost__c, Lumpsum_Price__c, Minimum_Buy_At__c,
      Minimum_Sell_At__c`,
    condition: 'Cancelled__c = false',
  },
  buyerInvoices: {
    object: 'Invoice__c',
    fields: 'Id, STEM__c, Name, Proforma__c, Deprecated__c, Amount__c',
    condition: 'Proforma__c = false AND Deprecated__c = false',
  },
  supplierBills: {
    object: 'Supplier_Invoice__c',
    fields: 'Id, STEM__c, Invoice_Amount__c',
    condition: 'Proforma__c = false',
  },
  additionalBrokers: {
    object: 'STEM_Line_Item_Buyer_Broker__c',
    fields: 'Id, STEM_Line_Item__c, STEM_Line_Item__r.STEM__c, Commission__c, Commission_Lumpsum__c',
    stemField: 'STEM_Line_Item__r.STEM__c',
    condition: 'STEM_Line_Item__r.Cancelled__c = false',
  },
};

function reportError(message, code = 'MONTHLY_OFFICE_REPORT_DATA_INCOMPLETE') {
  return Object.assign(new Error(message), { status: 503, code, expose: true });
}

function idKey(value) {
  return typeof value === 'string' && SALESFORCE_ID.test(value) ? value.slice(0, 15) : null;
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function amount(value) {
  if (value == null || value === '') return null;
  if (Number.isFinite(value)) return value;
  throw reportError('A Salesforce report amount is invalid.');
}

function usd(value) {
  const result = amount(value);
  if (result != null) return result;
  throw reportError('A USD amount required for the monthly office report is unavailable.', 'MONTHLY_OFFICE_REPORT_USD_UNAVAILABLE');
}

function sum(rows, valueFor) {
  return rows.reduce((total, row) => total + valueFor(row), 0);
}

function productFamily(line) {
  const family = text(line.Product__r?.Family).toUpperCase();
  const name = text(line.Product__r?.Name).toUpperCase();
  const product = `${family} ${name}`;
  if (/MGO|DIESEL|\bDMA\b|\bDMB\b/.test(product)) return 'LSMGO';
  if (product.includes('VLSFO')) return 'VLSFO';
  if (product.includes('HSFO')) return 'HSFO';
  if (/RMG|RME|RMK/.test(product)) {
    return /3\.?5|380CST|180CST|500CST/.test(product) && !/0\.5|0\.1|0\.05/.test(product) ? 'HSFO' : 'VLSFO';
  }
  return family || name;
}

function productMetricTons(line, actual) {
  const volume = dashboardLineItemVolume(line, actual, {
    lineItemUomField: 'Unit_of_Measure__c',
    productUomField: 'QuantityUnitOfMeasure',
    productFamily: productFamily(line),
    fallbackQuantity: financialQuantityValue(line, actual),
  });
  return dashboardMetricTonQuantity(volume) ?? amount(line.Quantity_in_MT__c) ?? 0;
}

function productAmount(line, actual, side) {
  const buy = side === 'buy';
  const booked = buy ? line.Total_Cost__c : line.Total_Price__c;
  if (actual) return usd(booked);
  const unitPrice = buy
    ? line.Cost_Per_Unit__c ?? line.Unit_Buy_At__c ?? line.Unit_Cost__c ?? line.Offer_Line_Item__r?.Supplier_Unit_Price__c
    : line.Price_Per_Unit__c ?? line.Unit_Sell_At__c ?? line.Offer_Line_Item__r?.UnitPrice;
  return unitPrice == null ? usd(booked) : usd(unitPrice) * financialQuantityValue(line);
}

function extraAmount(charge, actual, side) {
  const buy = side === 'buy';
  const booked = amount(buy ? charge.Line_Total_Buy__c : charge.Line_Total__c);
  const fixed = amount(buy ? charge.Lumpsum_Cost__c : charge.Lumpsum_Price__c);
  if (charge.Fixed__c || fixed != null) return usd(booked ?? fixed);
  const useBooked = actual || charge.Quantity_Delivered_Per_BDN__c != null || !charge.Is_Quantity_Range__c;
  if (useBooked && booked != null) return booked;
  if (actual) return usd(booked);

  const unit = amount(buy ? charge.Unit_Cost__c : charge.Unit_Price__c);
  const estimate = unit == null ? usd(booked) : unit * financialQuantityValue(charge, false, 'Quantity_Range_Max__c');
  if (useBooked) return estimate;
  // Salesforce can explicitly zero a range charge. Preserve it before applying the minimum to the midpoint estimate.
  if (booked === 0 && estimate !== 0) return 0;
  const minimum = amount(buy ? charge.Minimum_Buy_At__c : charge.Minimum_Sell_At__c);
  return minimum == null ? estimate : Math.max(minimum, estimate);
}

function productCommission(line, brokers, actual) {
  const quantity = financialQuantityValue(line, actual);
  const buyerRate = amount(line.Buyers_Brokers_Commission_Per_Unit__c);
  const supplierRate = amount(line.Suppliers_Brokers_Commission_Per_Unit__c) ?? 0;
  const lumpSum = (amount(line.Buyers_Brokers_Commission_Lumpsum__c) ?? 0)
    + (amount(line.Suppliers_Brokers_Commission_Lumpsum__c) ?? 0);
  const perUnitBase = buyerRate != null || supplierRate !== 0
    ? (buyerRate ?? 0) * quantity + supplierRate * quantity
    : amount(line.Commission_Cost__c) ?? 0;
  const base = actual && lumpSum !== 0 ? lumpSum : perUnitBase;
  const additional = sum(brokers ?? [], (broker) => {
    const perUnit = (amount(broker.Commission__c) ?? 0) * quantity;
    return actual ? amount(broker.Commission_Lumpsum__c) ?? perUnit : perUnit;
  });
  return base + additional;
}

async function loadScopedRows(queryAll, stemIds, query) {
  const { object, fields, stemField = 'STEM__c', condition } = query;
  const inList = stemIds.map((id) => `'${id}'`).join(',');
  const result = await queryAll(`SELECT ${fields} FROM ${object} WHERE ${stemField} IN (${inList}) AND ${condition}`);
  if (!Array.isArray(result?.records) || result.done !== true || result.totalSize !== result.records.length) {
    throw reportError('Salesforce returned incomplete monthly office report results.');
  }

  const scope = new Set(stemIds.map(idKey));
  const seenIds = new Set();
  for (const row of result.records) {
    const stemId = idKey(row?.STEM__c ?? row?.STEM_Line_Item__r?.STEM__c);
    const rowId = idKey(row?.Id);
    if (!scope.has(stemId) || !rowId || seenIds.has(rowId)) {
      throw reportError('Salesforce returned inconsistent monthly office report results.');
    }
    seenIds.add(rowId);
  }
  return result.records;
}

function calculateStemRow(stem, year, products, extras, buyerInvoices, supplierBills, brokersByLine) {
  const buyerRollup = amount(stem.Total_Invoice_Amount__c) ?? 0;
  const supplierRollup = amount(stem.Total_Invoiced_Amount_From_Suppliers__c);
  if (!products.length && !extras.length && !buyerInvoices.length && !supplierBills.length && !buyerRollup && !supplierRollup) {
    return null;
  }

  const actual = Boolean(stem.Delivery_Date__c);
  const date = stem.Delivery_Date__c ?? stem.Expected_Delivery_Date__c;
  const country = (text(stem.Port__r?.Country__c) || text(stem.Port_Country__c)).toUpperCase();
  const reference = text(stem.KeyStem__c) || text(stem.Name);
  if (!reference || !DATE_ONLY.test(date) || !date.startsWith(`${year}-`) || date !== stem.Delivery_Date_Or_Expected__c
    || typeof stem.Korea_Desk_Member__c !== 'boolean' || !country) {
    throw reportError('A monthly office report STEM is missing confirmed delivery or office information.');
  }
  // Salesforce's legacy records leave Sell Currency blank and use its corporate USD fields.
  const sellCurrency = text(stem.Sell_Currency__c).toUpperCase();
  if (sellCurrency && sellCurrency !== 'USD') {
    throw reportError('A USD amount required for the monthly office report is unavailable.', 'MONTHLY_OFFICE_REPORT_USD_UNAVAILABLE');
  }

  // These are the native accounting amounts. The document's presentation currency can differ from USD.
  const finalInvoiceIssued = buyerInvoices.some(isFinalBuyerInvoice);
  const salesforceAmount = buyerInvoices.length ? sum(buyerInvoices, (invoice) => usd(invoice.Amount__c)) : null;
  const estimatedBuyer = finalInvoiceIssued ? null : sum(products, (line) => productAmount(line, actual, 'sell'))
    + sum(extras, (charge) => extraAmount(charge, actual, 'sell'));
  const buyerValue = resolveBuyerFinancialAmount({ salesforceAmount, calculatedAmount: estimatedBuyer, finalInvoiceIssued });
  const costOnly = !products.length && extras.length && estimatedBuyer === 0 && buyerRollup === 0;
  const revenue = usd(buyerValue.amount ?? (costOnly ? 0 : null));

  const billedSupplier = sum(supplierBills, (bill) => usd(bill.Invoice_Amount__c));
  if (supplierRollup != null && Math.abs(billedSupplier - supplierRollup) > 0.01) {
    throw reportError('Issued supplier bills do not reconcile to the native Salesforce STEM total.');
  }
  const issuedBillIds = new Set(supplierBills.map((bill) => idKey(bill.Id)));
  const isUnbilled = (row) => !issuedBillIds.has(idKey(row.Supplier_Invoice__c));
  const unbilledSupplier = sum(products.filter(isUnbilled), (line) => productAmount(line, actual, 'buy'))
    + sum(extras.filter(isUnbilled), (charge) => extraAmount(charge, actual, 'buy'));
  const quantity = sum(products, (line) => productMetricTons(line, actual));
  const commission = sum(products, (line) => productCommission(line, brokersByLine.get(idKey(line.Id)), actual));

  return {
    reference, date, dateBasis: actual ? 'Actual' : 'Expected', country, port: text(stem.Port__r?.Name),
    koreaDesk: stem.Korea_Desk_Member__c, quantity, revenue, billedSupplier, unbilledSupplier, commission,
    profit: usd(revenue - billedSupplier - unbilledSupplier - commission),
  };
}

export async function loadMonthlyOfficeReport({ year, asOfDate, stems, queryAll }) {
  const stemsById = new Map(stems.map((stem) => [idKey(stem.Id), stem]));
  if (stemsById.has(null) || stemsById.size !== stems.length) {
    throw reportError('Salesforce returned inconsistent monthly office report STEMs.');
  }

  const rows = [];
  for (const ids of chunkIds(stems.map((stem) => stem.Id))) {
    const [products, extras, buyerInvoices, supplierBills, additionalBrokers] = await Promise.all(
      Object.values(REPORT_QUERIES).map((query) => loadScopedRows(queryAll, ids, query)),
    );
    const [productsByStem, extrasByStem, invoicesByStem, billsByStem] = [products, extras, buyerInvoices, supplierBills]
      .map((records) => Map.groupBy(records, (row) => idKey(row.STEM__c)));
    const productsById = new Map(products.map((line) => [idKey(line.Id), idKey(line.STEM__c)]));
    for (const broker of additionalBrokers) {
      if (productsById.get(idKey(broker.STEM_Line_Item__c)) !== idKey(broker.STEM_Line_Item__r.STEM__c)) {
        throw reportError('Salesforce returned an inconsistent broker commission for the monthly office report.');
      }
    }
    const brokersByLine = Map.groupBy(additionalBrokers, (broker) => idKey(broker.STEM_Line_Item__c));
    for (const id of ids.map(idKey)) {
      const row = calculateStemRow(stemsById.get(id), year, productsByStem.get(id) ?? [], extrasByStem.get(id) ?? [],
        invoicesByStem.get(id) ?? [], billsByStem.get(id) ?? [], brokersByLine);
      if (row) rows.push(row);
    }
  }

  if (new Set(rows.map((row) => row.reference)).size !== rows.length) {
    throw reportError('Salesforce returned duplicate monthly office report references.');
  }
  rows.sort((left, right) => left.date.localeCompare(right.date) || left.reference.localeCompare(right.reference));
  return { year, asOfDate, rows };
}
