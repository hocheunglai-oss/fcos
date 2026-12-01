const DIRECTIONS = ['Buy', 'Sell'];
const KINDS = ['Payment', 'Refund'];
const NATIVE_CURRENCIES = ['USD', 'HKD', 'EUR'];
export const CASH_DATE_BASIS = 'cash-date-v2';
export const CASH_COMPLETION_OBJECT = 'Trade_Cash_Valuation__c';
export const CASH_COMPLETION_RELATIONSHIP = 'CashValuations__r';
export const CASH_COMPLETION_FIELDS = [
  'Id', 'Cash_Event__c', 'Event_Key__c', 'Original_Fingerprint__c', 'Completion_Fingerprint__c',
  'Cash_USD_Amount__c', 'Rate_Id__c', 'Rate__c', 'Effective_From__c', 'Effective_To__c',
];
const SALESFORCE_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
const SALESFORCE_CHECKSUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345';
const MAX_SAFE_CENTS = BigInt(Number.MAX_SAFE_INTEGER);
const MAX_COMPLETION_CENTS = 99_999_999_999_999n;
const RATE_UNIT = 1_000_000n;
const FINGERPRINT = /^[a-f0-9]{64}$/;
const RATE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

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

function completionChild(row) {
  if (!Object.hasOwn(row, CASH_COMPLETION_RELATIONSHIP)) throw invalid('Cash valuation completion scope is missing.');
  const relationship = row[CASH_COMPLETION_RELATIONSHIP];
  if (relationship === null) return null;
  if (relationship?.done !== true || relationship.nextRecordsUrl != null
      || !Array.isArray(relationship.records) || relationship.records.length !== relationship.totalSize
      || relationship.records.length > 1) {
    throw invalid(`Cash event ${row.Id} does not have a complete, unique valuation relationship.`);
  }
  if (relationship.records.length === 0) return null;
  const [child] = relationship.records;
  if (!child || (child.attributes?.type && child.attributes.type !== CASH_COMPLETION_OBJECT)
      || CASH_COMPLETION_FIELDS.some(field => !Object.hasOwn(child, field))) {
    throw invalid(`Cash event ${row.Id} has incomplete valuation evidence.`);
  }
  return child;
}

function cashDateUsdCents(currency, native, rate) {
  const match = ['string', 'number'].includes(typeof rate) && /^(\d{1,3})(?:\.(\d{1,6}))?$/.exec(String(rate));
  if (!match || !['EUR','HKD'].includes(currency)) return null;
  const rateMicros = BigInt(match[1] + (match[2] || '').padEnd(6, '0'));
  if (rateMicros <= 0n || rateMicros > 100n * RATE_UNIT) return null;
  const numerator = currency === 'EUR' ? native * rateMicros : native * RATE_UNIT;
  const denominator = currency === 'EUR' ? RATE_UNIT : rateMicros;
  return (numerator * 2n + denominator) / (denominator * 2n);
}

export function matchesCashDateUsd({ id, nativeCurrency, nativeAmount, usdAmount, fxRate }) {
  const native = exactCents(nativeAmount, id, 'native');
  const usd = exactCents(usdAmount, id, 'USD valuation');
  return native > 0n && native <= MAX_COMPLETION_CENTS && usd <= MAX_COMPLETION_CENTS
    && usd === cashDateUsdCents(nativeCurrency, native, fxRate);
}

function completionEvidence(row, child, currency, native, capturedUsd) {
  if (!child) return null;
  const id = row.Id;
  const key = eventIdKey(id);
  if (row.FX_Valuation_Basis__c !== CASH_DATE_BASIS || row.Kind__c !== 'Payment' || capturedUsd !== null
      || row.FX_Rate__c != null || row.FX_Revision__c != null || row.Currency__c !== currency
      || !['EUR', 'HKD'].includes(currency) || native > MAX_COMPLETION_CENTS
      || child.Event_Key__c?.length !== 18 || eventIdKey(child.Event_Key__c) !== key
      || eventIdKey(child.Cash_Event__c) !== key || eventIdKey(child.Id) === key
      || ![child.Original_Fingerprint__c, child.Completion_Fingerprint__c]
        .every(value => typeof value === 'string' && FINGERPRINT.test(value))
      || typeof child.Rate_Id__c !== 'string' || !RATE_ID.test(child.Rate_Id__c)) {
    throw invalid(`Cash event ${id} has a contradictory valuation completion.`);
  }

  const from = tradeCashReportCalendarDay(child.Effective_From__c);
  const to = tradeCashReportCalendarDay(child.Effective_To__c);
  const paymentDate = tradeCashReportCalendarDay(row.Payment_Date__c);
  const rate = String(child.Rate__c);
  const expectedUsd = cashDateUsdCents(currency, native, child.Rate__c);
  if (expectedUsd === null || from === null || to === null || from > paymentDate || to < paymentDate) {
    throw invalid(`Cash event ${id} has no approved rate covering the actual payment date.`);
  }
  const usd = exactCents(child.Cash_USD_Amount__c, id, 'completion USD');
  if (usd > MAX_COMPLETION_CENTS || usd !== expectedUsd) {
    throw invalid(`Cash event ${id} has a valuation completion that disagrees with the original native amount.`);
  }
  return { usd, rate, rateId: child.Rate_Id__c };
}

function sourceEvidence(row, includeCompletions) {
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
  const capturedUsd = row.Cash_USD_Amount__c === null ? null : exactCents(row.Cash_USD_Amount__c, id, 'USD valuation');
  const child = includeCompletions ? completionChild(row) : null;
  const completed = completionEvidence(row, child, nativeCurrency, native, capturedUsd);
  const usd = completed?.usd ?? capturedUsd;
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
      fxRevision: completed?.rateId ?? row.FX_Revision__c ?? null,
      fxRate: completed?.rate ?? (row.FX_Rate__c == null ? null : String(row.FX_Rate__c)),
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
export function projectTradeCashValuationReport(events, {
  fromDate = null, toDate = null, direction = null,
} = {}, { includeCompletions = false } = {}) {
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
    results.push(sourceEvidence(row, includeCompletions));
  }

  results.sort(({ event: a }, { event: b }) => a.paymentDate.localeCompare(b.paymentDate)
    || a.direction.localeCompare(b.direction) || a.id.localeCompare(b.id));
  const daily = new Map();
  const sides = new Map();
  const totals = emptySummary({});
  for (const source of results) {
    const { paymentDate, direction: side } = source.event;
    const dayKey = `${paymentDate}|${side}`;
    if (!daily.has(dayKey)) daily.set(dayKey, emptySummary({ paymentDate, direction: side }));
    if (!sides.has(side)) sides.set(side, emptySummary({ direction: side }));
    addEvent(daily.get(dayKey), source);
    addEvent(sides.get(side), source);
    addEvent(totals, source);
  }
  return {
    filters: { fromDate, toDate, direction },
    events: results.map(({ event }) => event),
    daily: [...daily.values()].map(outputSummary),
    totals: outputSummary(totals),
    totalsByDirection: DIRECTIONS.filter(side => sides.has(side)).map(side => outputSummary(sides.get(side))),
  };
}
