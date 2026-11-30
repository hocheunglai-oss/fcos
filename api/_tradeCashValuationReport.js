const DIRECTIONS = ['Buy', 'Sell'];
const KINDS = ['Payment', 'Refund'];
const NATIVE_CURRENCIES = ['USD', 'HKD', 'EUR'];
const CASH_DATE_BASIS = 'cash-date-v2';
const SALESFORCE_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
const SALESFORCE_CHECKSUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345';
const MAX_SAFE_CENTS = BigInt(Number.MAX_SAFE_INTEGER);

function invalid(message) {
  return Object.assign(new Error(message), { code: 'TRADE_CASH_REPORT_INVALID' });
}

export function tradeCashReportCalendarDay(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+day) && day.toISOString().slice(0, 10) === value ? +day : null;
}

function eventIdKey(id) {
  if (typeof id !== 'string' || !SALESFORCE_ID.test(id)) throw invalid('A Salesforce cash event ID is required.');
  if (id.length === 18) return id.toUpperCase();
  let suffix = '';
  for (let group = 0; group < 3; group += 1) {
    let mask = 0;
    for (let offset = 0; offset < 5; offset += 1) {
      if (/[A-Z]/.test(id[group * 5 + offset])) mask |= 1 << offset;
    }
    suffix += SALESFORCE_CHECKSUM[mask];
  }
  return (id + suffix).toUpperCase();
}

function exactCents(value, id, field) {
  const match = ['string', 'number'].includes(typeof value) && /^(\d{1,16})(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) throw invalid(`Cash event ${id} has an invalid ${field} amount.`);
  const cents = BigInt(match[1] + (match[2] || '').padEnd(2, '0'));
  if (typeof value === 'number' && cents > MAX_SAFE_CENTS) {
    throw invalid(`Cash event ${id} needs exact decimal text for its ${field} amount.`);
  }
  return cents;
}

function decimalAmount(cents) {
  const magnitude = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${magnitude / 100n}.${String(magnitude % 100n).padStart(2, '0')}`;
}

function sourceEvidence(row) {
  const id = row.Id;
  const storedBasis = row.FX_Valuation_Basis__c;
  if (storedBasis != null && storedBasis !== '' && storedBasis !== CASH_DATE_BASIS) {
    throw invalid(`Cash event ${id} uses an unknown valuation basis.`);
  }
  const cashDateBasis = storedBasis === CASH_DATE_BASIS;
  const nativeCurrency = cashDateBasis ? row.FX_Native_Currency__c : row.Currency__c;
  const supported = cashDateBasis ? NATIVE_CURRENCIES : ['USD', 'HKD'];
  if (!supported.includes(nativeCurrency)) throw invalid(`Cash event ${id} has an unsupported native currency.`);
  if (row.Cash_USD_Amount__c === undefined || (!cashDateBasis && row.Cash_USD_Amount__c === null)) {
    throw invalid(`Cash event ${id} has no stored USD valuation evidence.`);
  }
  const rawNative = cashDateBasis ? row.Cash_Native_Amount__c
    : (nativeCurrency === 'HKD' ? row.Cash_HKD_Amount__c : row.Cash_USD_Amount__c);
  const native = exactCents(rawNative, id, 'native');
  if (native <= 0n) throw invalid(`Cash event ${id} requires a positive original amount.`);
  const usd = row.Cash_USD_Amount__c === null ? null : exactCents(row.Cash_USD_Amount__c, id, 'USD valuation');
  const inflow = (row.Direction__c === 'Buy') === (row.Kind__c === 'Refund');
  const sign = inflow ? 1n : -1n;
  return {
    native, usd, sign,
    event: {
      id, paymentDate: row.Payment_Date__c, direction: row.Direction__c, kind: row.Kind__c,
      basis: cashDateBasis ? CASH_DATE_BASIS : 'legacy',
      nativeCurrency, nativeAmount: decimalAmount(native), nativeCashFlow: decimalAmount(native * sign),
      valuationStatus: usd === null ? 'pending' : 'valued',
      usdAmount: usd === null ? null : decimalAmount(usd),
      usdCashFlow: usd === null ? null : decimalAmount(usd * sign),
      fxRevision: row.FX_Revision__c ?? null,
      fxRate: row.FX_Rate__c == null ? null : String(row.FX_Rate__c),
    },
  };
}

function emptySummary(identity) {
  return {
    ...identity, eventCount: 0, valuedCount: 0, pendingCount: 0,
    valuedUsd: 0n, originals: new Map(), pendingOriginals: new Map(),
  };
}

function recordOriginal(buckets, currency, native, sign) {
  const current = buckets.get(currency) || { eventCount: 0, amount: 0n, cashFlow: 0n };
  current.eventCount += 1;
  current.amount += native;
  current.cashFlow += native * sign;
  buckets.set(currency, current);
}

function addEvent(summary, { event, native, usd, sign }) {
  summary.eventCount += 1;
  recordOriginal(summary.originals, event.nativeCurrency, native, sign);
  if (usd === null) {
    summary.pendingCount += 1;
    recordOriginal(summary.pendingOriginals, event.nativeCurrency, native, sign);
  } else {
    summary.valuedCount += 1;
    summary.valuedUsd += usd * sign;
  }
}

function formatOriginals(buckets) {
  return Object.fromEntries([...buckets.keys()].sort().map(currency => {
    const { eventCount, amount, cashFlow } = buckets.get(currency);
    return [currency, { eventCount, grossOriginalAmount: decimalAmount(amount), cashFlow: decimalAmount(cashFlow) }];
  }));
}

function outputSummary({ valuedUsd, originals, pendingOriginals, ...summary }) {
  const usdComplete = summary.pendingCount === 0;
  return {
    ...summary, usdComplete,
    usdCashFlow: usdComplete ? decimalAmount(valuedUsd) : null,
    valuedUsdCashFlow: summary.valuedCount ? decimalAmount(valuedUsd) : null,
    originalByCurrency: formatOriginals(originals),
    pendingOriginalByCurrency: formatOriginals(pendingOriginals),
  };
}

/**
 * Cash event date filters and grouping use the inclusive Salesforce Payment_Date__c.
 * Each event appears once. Buy and Sell are separate, and refunds reverse the cash sign.
 * Amounts are exact two-decimal strings. Complete USD totals are null while any valuation is
 * pending. The valued subtotal and original/pending native currency buckets remain available.
 */
export function projectTradeCashValuationReport(events, { fromDate = null, toDate = null, direction = null } = {}) {
  if (!Array.isArray(events)
      || (fromDate !== null && tradeCashReportCalendarDay(fromDate) === null)
      || (toDate !== null && tradeCashReportCalendarDay(toDate) === null)
      || (fromDate && toDate && fromDate > toDate)
      || (direction !== null && !DIRECTIONS.includes(direction))) {
    throw invalid('The cash report requires bank events and valid inclusive payment date filters.');
  }
  const identities = new Set();
  const results = [];
  for (const row of events) {
    if (!row || (row.attributes?.type && row.attributes.type !== 'Trade_Cash_Event__c')
        || tradeCashReportCalendarDay(row.Payment_Date__c) === null
        || !DIRECTIONS.includes(row.Direction__c) || !KINDS.includes(row.Kind__c)) {
      throw invalid('The cash report requires immutable bank events with payment dates, directions, and event kinds.');
    }
    const key = eventIdKey(row.Id);
    if (identities.has(key)) throw invalid(`Duplicate cash event ${row.Id}.`);
    identities.add(key);
    if ((fromDate && row.Payment_Date__c < fromDate) || (toDate && row.Payment_Date__c > toDate)
        || (direction && direction !== row.Direction__c)) continue;
    results.push(sourceEvidence(row));
  }

  results.sort(({ event: a }, { event: b }) => a.paymentDate.localeCompare(b.paymentDate)
    || a.direction.localeCompare(b.direction) || a.id.localeCompare(b.id));
  const daily = new Map();
  const sides = new Map();
  for (const source of results) {
    const { paymentDate, direction: side } = source.event;
    const dayKey = `${paymentDate}|${side}`;
    if (!daily.has(dayKey)) daily.set(dayKey, emptySummary({ paymentDate, direction: side }));
    if (!sides.has(side)) sides.set(side, emptySummary({ direction: side }));
    addEvent(daily.get(dayKey), source);
    addEvent(sides.get(side), source);
  }
  return {
    filters: { fromDate, toDate, direction },
    events: results.map(({ event }) => event),
    daily: [...daily.values()].map(outputSummary),
    totalsByDirection: DIRECTIONS.filter(side => sides.has(side)).map(side => outputSummary(sides.get(side))),
  };
}
