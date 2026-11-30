import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { registeredHandlerBehavior } from '../api/_handlerPolicyRegistry.js';
import {
  loadTradeCashValuationReport, TRADE_CASH_REPORT_MAX_EVENTS, TRADE_CASH_VALUATION_REPORT_HANDLER,
} from '../api/_tradeCashValuationReportService.js';

const ENV = { FCOS_ENABLE_TRADE_FX_RANGES: 'true' };
const INPUT = { fromDate: '2026-11-01', toDate: '2026-11-30' };
const SCOPE = { profile: { active: true }, interoffice: false, env: ENV, apiVersion: 'v67.0' };
const CURSOR = '/services/data/v67.0/query/0r8a00000000000AAA-2000';
const DESCRIBE = '/sobjects/Trade_Cash_Event__c/describe/';

const row = (number, changes = {}) => ({
  Id: `a00${String(number).padStart(12, '0')}`,
  Payment_Date__c: '2026-11-30', Direction__c: 'Sell', Kind__c: 'Payment', Currency__c: 'USD',
  Cash_HKD_Amount__c: null, Cash_USD_Amount__c: '1.00',
  FX_Valuation_Basis__c: null, FX_Native_Currency__c: null, Cash_Native_Amount__c: null,
  FX_Rate__c: null, FX_Revision__c: null,
  ...changes,
});

const schema = () => ({
  name: 'Trade_Cash_Event__c',
  queryable: true,
  fields: Object.keys(row(1)).map(name => ({
    name, type: name === 'Payment_Date__c' ? 'date' : 'string', filterable: true, sortable: true,
  })),
});

test('reads a fixed describe and bounded actual-payment-date query across validated pages', async () => {
  const calls = [];
  const request = async (path, options) => {
    calls.push(path);
    assert.equal(options.readOnly, true);
    assert.ok(options.signal instanceof AbortSignal);
    if (path === DESCRIBE) return schema();
    if (path.startsWith('/query/?q=')) {
      const soql = decodeURIComponent(path.slice('/query/?q='.length));
      assert.match(soql, /FROM Trade_Cash_Event__c WHERE Payment_Date__c >= 2026-11-01 AND Payment_Date__c <= 2026-11-30/);
      assert.match(soql, /AND Direction__c = 'Sell' ORDER BY Payment_Date__c ASC, Id ASC LIMIT 5001$/);
      assert.doesNotMatch(soql, /CreatedDate|FROM Trade_Cash_Allocation__c/);
      return { totalSize: 2, done: false, nextRecordsUrl: CURSOR, records: [row(1)] };
    }
    assert.equal(path, CURSOR.replace('/services/data/v67.0', ''));
    return {
      totalSize: 2, done: true,
      records: [row(2, {
        FX_Valuation_Basis__c: 'cash-date-v2', FX_Native_Currency__c: 'EUR',
        Cash_Native_Amount__c: '1.50', Cash_USD_Amount__c: null,
      })],
    };
  };
  const report = await loadTradeCashValuationReport({ ...INPUT, direction: 'Sell' }, { ...SCOPE, request });
  assert.equal(calls.length, 3);
  assert.equal(report.totalsByDirection[0].usdCashFlow, null);
  assert.equal(report.totalsByDirection[0].valuedUsdCashFlow, '1.00');
  assert.deepEqual(report.totalsByDirection[0].pendingOriginalByCurrency, {
    EUR: { eventCount: 1, grossOriginalAmount: '1.50', cashFlow: '1.50' },
  });
});

test('the endpoint matches the existing Cashflow Bank permission and blocks scoped or staged provider access', async () => {
  const matches = registeredHandlerBehavior(TRADE_CASH_VALUATION_REPORT_HANDLER);
  assert.deepEqual(matches, registeredHandlerBehavior('cashflowBankOverview'));
  const source = await readFile(new URL('../api/functions/[name].js', import.meta.url), 'utf8');
  assert.match(source, /tradeCashValuationReport: \['cashflow_forecast'\]/);
  assert.match(source, /loadTradeCashValuationReport\(body, \{\s*profile: context.profile, interoffice: isInterofficeAccess\(context\)/);
  await assert.rejects(loadTradeCashValuationReport(INPUT, { ...SCOPE, interoffice: true, request: assert.fail }),
    { status: 403, code: 'TRADE_CASH_REPORT_SCOPE_DENIED' });
  await assert.rejects(loadTradeCashValuationReport(INPUT, { ...SCOPE, profile: null, request: assert.fail }),
    { status: 403, code: 'TRADE_CASH_REPORT_SCOPE_DENIED' });
  for (const env of [{}, { ...ENV, VERCEL_ENV: 'preview' }]) {
    await assert.rejects(loadTradeCashValuationReport(INPUT, { ...SCOPE, env, request: assert.fail }),
      { status: 404, code: 'TRADE_CASH_REPORT_UNAVAILABLE' });
  }
});

test('validates date windows, direction and injected fields before Salesforce', async () => {
  for (const bad of [
    { toDate: INPUT.toDate }, { ...INPUT, fromDate: '2026-02-29' }, { ...INPUT, fromDate: '2026-12-01' },
    { fromDate: '2026-01-01', toDate: '2027-01-01' },
    { ...INPUT, direction: "Sell' OR Id != null" }, { ...INPUT, where: 'Id != null' }, { ...INPUT, limit: 100000 },
  ]) {
    await assert.rejects(loadTradeCashValuationReport(bad, { ...SCOPE, request: assert.fail }),
      { status: 400, code: 'TRADE_CASH_REPORT_BAD_SCOPE' });
  }
  const empty = await loadTradeCashValuationReport({ fromDate: '2026-01-01', toDate: '2026-12-31' }, {
    ...SCOPE, request: async path => path === DESCRIBE ? schema() : { done: true, totalSize: 0, records: [] },
  });
  assert.deepEqual(empty.daily, []);
});

test('checks schema and declines incomplete, mismatched or duplicate sources before reporting totals', async () => {
  const missing = schema();
  missing.fields = missing.fields.filter(field => field.name !== 'FX_Valuation_Basis__c');
  await assert.rejects(loadTradeCashValuationReport(INPUT, {
    ...SCOPE, request: async path => { assert.equal(path, DESCRIBE); return missing; },
  }), { status: 503, code: 'TRADE_CASH_REPORT_SCHEMA_UNAVAILABLE' });

  for (const partial of [
    { totalSize: 2, done: true, records: [row(1)] },
    { totalSize: 3, done: false, nextRecordsUrl: 'https://incorrect.test/query/1', records: [row(1)] },
    { totalSize: 3, done: false, nextRecordsUrl: CURSOR.replace('v67.0', 'v66.0'), records: [row(1)] },
    { totalSize: 1, records: [row(1)] },
    { totalSize: 2, done: true, records: [row(1), row(1)] },
    { totalSize: 1, done: true, records: [row(1, { Payment_Date__c: '2026-12-01' })] },
    { totalSize: 1, done: true, records: [row(1, { Cash_USD_Amount__c: null })] },
  ]) {
    await assert.rejects(loadTradeCashValuationReport(INPUT, {
      ...SCOPE, request: async path => path === DESCRIBE ? schema() : partial,
    }), { status: 503, code: 'TRADE_CASH_REPORT_INCOMPLETE' });
  }

  await assert.rejects(loadTradeCashValuationReport(INPUT, {
    ...SCOPE, request: async path => {
      if (path === DESCRIBE) return schema();
      return { totalSize: 3, done: false, nextRecordsUrl: CURSOR, records: [row(path.startsWith('/query/?') ? 1 : 2)] };
    },
  }), { status: 503, code: 'TRADE_CASH_REPORT_INCOMPLETE' });
});

test('reports the actual row cap and never loads cursor pages from an over-limit period', async () => {
  const paths = [];
  await assert.rejects(loadTradeCashValuationReport(INPUT, {
    ...SCOPE, request: async path => {
      paths.push(path);
      if (path === DESCRIBE) return schema();
      return { totalSize: TRADE_CASH_REPORT_MAX_EVENTS + 1, done: false, nextRecordsUrl: CURSOR, records: [row(1)] };
    },
  }), { status: 422, code: 'TRADE_CASH_REPORT_LIMIT' });
  assert.equal(paths.length, 2);
});
