import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { verifyTradeFxApplicationCashWitness } from '../api/_tradeFxReleaseReadiness.js';
import { fcosSalesforceEnvironment, FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { COMPANY_FX_RANGE_ROUTES } from '../api/_companyFxRangeAdmin.js';
import { TRADE_FX_FUNCTION_MODULES } from '../api/_tradeFxFunctionRoutes.js';
import dispatcher from '../api/functions/[name].js';
import { registeredHandlerBehavior } from '../api/_handlerPolicyRegistry.js';
import {
  loadTradeCashValuationReport, TRADE_CASH_REPORT_MAX_EVENTS, TRADE_CASH_VALUATION_REPORT_HANDLER,
} from '../api/_tradeCashValuationReportService.js';

const ENV = { FCOS_ENABLE_TRADE_FX_RANGES: 'true' };
const COMPLETE_SCOPE = { ...ENV, FCOS_ENABLE_TRADE_CASH_COMPLETION_READ: 'true' };
const INPUT = { fromDate: '2026-11-01', toDate: '2026-11-30' };
const SCOPE = { profile: { active: true }, interoffice: false, env: ENV, apiVersion: 'v67.0' };
const CURSOR = '/services/data/v67.0/query/0r8a00000000000AAA-2000';
const DESCRIBE = '/sobjects/Trade_Cash_Event__c/describe/';
const CHILD_DESCRIBE = '/sobjects/Trade_Cash_Valuation__c/describe/';
const relation = { relationshipName: 'CashValuations__r', childSObject: 'Trade_Cash_Valuation__c', field: 'Cash_Event__c',
  deprecatedAndHidden: false, cascadeDelete: true };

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
  childRelationships: [relation],
  fields: Object.keys(row(1)).map(name => ({
    name, type: name === 'Payment_Date__c' ? 'date' : 'string', filterable: true, sortable: true,
  })),
});

const childSchema = () => ({
  name: 'Trade_Cash_Valuation__c',
  queryable: true,
  fields: [
    { name: 'Cash_Event__c', type: 'reference', referenceTo: ['Trade_Cash_Event__c'], nillable: false, relationshipOrder: 0 },
    { name: 'Event_Key__c', type: 'string', length: 18, unique: true },
    { name: 'Cash_USD_Amount__c', type: 'double', scale: 2 },
    { name: 'Rate__c', type: 'double', scale: 6 },
    { name: 'Effective_From__c', type: 'date' },
    { name: 'Effective_To__c', type: 'date' },
    ...['Id', 'Original_Fingerprint__c', 'Completion_Fingerprint__c', 'Rate_Id__c'].map(name => ({ name })),
  ],
});
const pending = (number, changes = {}) => row(number, {
  Currency__c: 'EUR', FX_Valuation_Basis__c: 'cash-date-v2', FX_Native_Currency__c: 'EUR',
  Cash_Native_Amount__c: '1.50', Cash_USD_Amount__c: null, ...changes,
});

test('routes authenticated cash reads to the dedicated reporter only when enabled', async () => {
  const calls = [];
  const reportingClient = { async request(path) {
    calls.push(path);
    if (path === DESCRIBE) return schema();
    return { totalSize: 0, done: true, records: [] };
  } };
  const env = { ...COMPLETE_SCOPE, FCOS_ENABLE_TRADE_CASH_COMPLETION_READ: 'false', FCOS_TRADE_FX_DEDICATED_REPORTER: 'true' };
  await loadTradeCashValuationReport(INPUT, { ...SCOPE, env, reportingClient });
  assert.equal(calls.length, 2);
  assert.equal(calls[0], DESCRIBE);
  assert.match(calls[1], /^\/query\/\?q=/u);
  await assert.rejects(loadTradeCashValuationReport(INPUT, { ...SCOPE, interoffice: true, env, reportingClient }),
    /standard Cashflow Bank access/u);
  assert.equal(calls.length, 2);
});

test('reads a fixed describe and bounded actual-payment-date query across validated pages', async () => {
  const calls = [];
  const request = async (path, options) => {
    calls.push(path);
    assert.equal(options.readOnly, true);
    assert.ok(options.signal instanceof AbortSignal);
    if (path === DESCRIBE) return schema();
    if (path === CHILD_DESCRIBE) return childSchema();
    if (path.startsWith('/query/?q=')) {
      const soql = decodeURIComponent(path.slice('/query/?q='.length));
      assert.match(soql, /FROM Trade_Cash_Event__c WHERE Payment_Date__c >= 2026-11-01 AND Payment_Date__c <= 2026-11-30/);
      assert.match(soql, /AND Direction__c = 'Sell' ORDER BY Payment_Date__c ASC, Id ASC LIMIT 5001$/);
      assert.doesNotMatch(soql, /CreatedDate|FROM Trade_Cash_Allocation__c/);
      assert.match(soql, /FROM CashValuations__r LIMIT 2\) FROM Trade_Cash_Event__c/);
      return { totalSize: 2, done: false, nextRecordsUrl: CURSOR, records: [row(1, { CashValuations__r: null })] };
    }
    assert.equal(path, CURSOR.replace('/services/data/v67.0', ''));
    return {
      totalSize: 2, done: true,
      records: [pending(2, { CashValuations__r: null })],
    };
  };
  const report = await loadTradeCashValuationReport({ ...INPUT, direction: 'Sell' }, { ...SCOPE, env: COMPLETE_SCOPE, request });
  assert.equal(calls.length, 4);
  assert.equal(report.totalsByDirection[0].usdCashFlow, null);
  assert.equal(report.totalsByDirection[0].valuedUsdCashFlow, '1.00');
  assert.deepEqual(report.totalsByDirection[0].pendingOriginalByCurrency, {
    EUR: { eventCount: 1, grossOriginalAmount: '1.50', cashFlow: '1.50' },
  });
});

test('the endpoint matches the existing Cashflow Bank permission and blocks scoped or staged provider access', async () => {
  const matches = registeredHandlerBehavior(TRADE_CASH_VALUATION_REPORT_HANDLER);
  assert.deepEqual(matches, registeredHandlerBehavior('cashflowBankOverview'));
  assert.deepEqual(TRADE_FX_FUNCTION_MODULES.tradeCashValuationReport, ['cashflow_forecast']);
  for (const name of COMPANY_FX_RANGE_ROUTES) {
    assert.deepEqual(TRADE_FX_FUNCTION_MODULES[name], ['dashboard', 'buyer_invoices', 'incoming_payments']);
  }
  await assert.rejects(loadTradeCashValuationReport(INPUT, { ...SCOPE, interoffice: true, request: assert.fail }),
    { status: 403, code: 'TRADE_CASH_REPORT_SCOPE_DENIED' });
  await assert.rejects(loadTradeCashValuationReport(INPUT, { ...SCOPE, profile: null, request: assert.fail }),
    { status: 403, code: 'TRADE_CASH_REPORT_SCOPE_DENIED' });
  for (const env of [{}, { ...ENV, VERCEL_ENV: 'preview' }]) {
    await assert.rejects(loadTradeCashValuationReport(INPUT, { ...SCOPE, env, request: assert.fail }),
      { status: 404, code: 'TRADE_CASH_REPORT_UNAVAILABLE' });
  }
});

test('the dispatcher applies the FX rollout and method gates before authentication or the request body', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected provider request'));
  const keys = ['FCOS_ENABLE_TRADE_FX_RANGES', 'FCOS_ENABLE_READ_ONLY_CI', 'VERCEL', 'VERCEL_ENV'];
  const actualEnvironment = keys.map(key => [key, process.env[key]]);
  const canonicalHost = new URL(FCOS_CONNECTION_POLICY.attestation.endpoint).hostname;
  const routes = [...COMPANY_FX_RANGE_ROUTES, TRADE_CASH_VALUATION_REPORT_HANDLER];

  async function invoke(name, method, enabled, host = canonicalHost) {
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'production';
    delete process.env.FCOS_ENABLE_READ_ONLY_CI;
    process.env.FCOS_ENABLE_TRADE_FX_RANGES = enabled ? 'true' : 'false';
    const headers = new Map();
    let bodyReads = 0;
    const res = {
      setHeader(key, value) { headers.set(key.toLowerCase(), value); },
      end(data) { this.body = JSON.parse(data); },
    };
    await dispatcher({
      method, url: '/api/functions/' + name, headers: { host },
      get body() { bodyReads += 1; return {}; },
    }, res);
    assert.equal(bodyReads, 0);
    return { status: res.statusCode, body: res.body, allow: headers.get('allow') };
  }

  try {
    for (const name of routes) {
      const cash = name === TRADE_CASH_VALUATION_REPORT_HANDLER;
      const allow = name === 'companyFxRangeSuggestions' ? 'GET, POST' : 'POST';
      assert.deepEqual(await invoke(name, 'DELETE', false), {
        status: 404, allow: undefined, body: cash
          ? { error: 'The trade cash valuation report is unavailable.', code: 'TRADE_CASH_REPORT_UNAVAILABLE' }
          : { error: 'Company FX rate ranges are unavailable.', code: 'COMPANY_FX_RANGES_DISABLED' },
      });
      assert.deepEqual(await invoke(name, 'DELETE', true), { status: 405, allow, body: { error: 'Method not allowed.' } });
      assert.equal((await invoke(name, 'POST', true)).status, 401);
    }
    assert.equal((await invoke('companyFxRangeSuggestions', 'GET', true)).status, 401);
    for (const name of ['companyFxRangeSuggestions', 'companyFxRangePreview', 'companyFxRangeApprove', 'companyFxRangeThresholdSave']) {
      const denied = await invoke(name, 'POST', true, 'fcos-fx-stage.vercel.app');
      assert.equal(denied.status, 403);
      assert.equal(denied.body.code, 'FCOS_DEPLOYMENT_READ_ONLY');
    }
    assert.equal(network.mock.callCount(), 0);
  } finally {
    for (const [key, value] of actualEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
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

test('unverified completion scope keeps legacy reads unchanged and refuses pending originals', async () => {
  const calls = [];
  const request = async path => {
    calls.push(path);
    if (path === DESCRIBE) return schema();
    assert.doesNotMatch(decodeURIComponent(path), /CashValuations__r/);
    return { totalSize: 1, done: true, records: [pending(1)] };
  };
  await assert.rejects(loadTradeCashValuationReport(INPUT, { ...SCOPE, request }),
    { status: 503, code: 'TRADE_CASH_REPORT_COMPLETION_SCOPE_UNAVAILABLE' });
  assert.equal(calls.length, 2);
});

test('rejects missing relationship, queryability, and completion shape before returning totals', async () => {
  const errors = [
    path => path === DESCRIBE ? { ...schema(), childRelationships: [] } : assert.fail('no child request expected'),
    path => path === DESCRIBE ? schema() : { ...childSchema(), queryable: false },
    path => path === DESCRIBE ? schema() : Promise.reject(new Error('insufficient object access')),
  ];
  for (const request of errors) {
    await assert.rejects(loadTradeCashValuationReport(INPUT, { ...SCOPE, env: COMPLETE_SCOPE, request }),
      { status: 503, code: 'TRADE_CASH_REPORT_COMPLETION_SCOPE_UNAVAILABLE' });
  }
  await assert.rejects(loadTradeCashValuationReport(INPUT, {
    ...SCOPE, env: COMPLETE_SCOPE, request: async path => {
      if (path === DESCRIBE) return schema();
      if (path === CHILD_DESCRIBE) return childSchema();
      return { totalSize: 1, done: true, records: [pending(1)] };
    },
  }), { status: 503, code: 'TRADE_CASH_REPORT_INCOMPLETE' });
});

test('completion reads stop before the cash query if inheritance is unavailable', async () => {
  for (const [parentRelationship, childField, expectedCalls] of [
    [{ ...relation, cascadeDelete: false }, {}, [DESCRIBE]],
    [relation, { relationshipOrder: null }, [DESCRIBE, CHILD_DESCRIBE]],
    [relation, { nillable: true }, [DESCRIBE, CHILD_DESCRIBE]],
  ]) {
    const calls = [];
    await assert.rejects(loadTradeCashValuationReport(INPUT, {
      ...SCOPE, env: COMPLETE_SCOPE, request: async path => {
        calls.push(path);
        if (path === DESCRIBE) return { ...schema(), childRelationships: [parentRelationship] };
        if (path === CHILD_DESCRIBE) {
          const child = childSchema();
          return { ...child, fields: child.fields.map(field =>
            field.name === 'Cash_Event__c' ? { ...field, ...childField } : field) };
        }
        assert.fail('Cash rows must stay unread until inheritance is verified');
      },
    }), { status: 503, code: 'TRADE_CASH_REPORT_COMPLETION_SCOPE_UNAVAILABLE' });
    assert.deepEqual(calls, expectedCalls);
  }
});

test('reuses one bounded query for legacy, pending and completed originals without another provider call', async () => {
  const calls = [];
  const original = pending(2);
  const completion = {
    Id: 'a01' + '0'.repeat(11) + '1AAA', Cash_Event__c: original.Id + 'AAA', Event_Key__c: original.Id + 'AAA',
    Original_Fingerprint__c: 'a'.repeat(64), Completion_Fingerprint__c: 'b'.repeat(64),
    Effective_From__c: '2026-11-30', Effective_To__c: '2026-11-30',
    Rate_Id__c: '12345678-abcd-4321-9876-123456789abc', Rate__c: 1.25, Cash_USD_Amount__c: 1.88,
  };
  const request = async path => {
    calls.push(path);
    if (path === DESCRIBE) return schema();
    if (path === CHILD_DESCRIBE) return childSchema();
    return { totalSize: 3, done: true, records: [
      row(1, { CashValuations__r: null }),
      { ...original, CashValuations__r: { done: true, totalSize: 1, records: [completion] } },
      pending(3, { CashValuations__r: null }),
    ] };
  };
  const report = await loadTradeCashValuationReport(INPUT, { ...SCOPE, env: COMPLETE_SCOPE, request });
  assert.equal(calls.length, 3);
  assert.equal(report.events[1].usdAmount, '1.88');
  assert.equal(report.events[1].nativeAmount, '1.50');
  assert.equal(report.events[2].usdAmount, null);
  assert.equal(report.totalsByDirection[0].valuedUsdCashFlow, '2.88');
  assert.equal(report.totalsByDirection[0].usdCashFlow, null);
});


function signedCashWitness() {
  const org=fcosSalesforceEnvironment('production'), actor='005000000000001AAA';
  const actorHash=createHash('sha256').update(actor.slice(0,15)).digest('hex');
  const eventId='a00000000000001AAA', childId='a01000000000001AAA', payDate='2026-11-30';
  const rateId='00000000-0000-4000-8000-000000000001';
  const child={Id:childId,Cash_Event__c:eventId,Event_Key__c:eventId,Original_Fingerprint__c:'a'.repeat(64),
    Completion_Fingerprint__c:'b'.repeat(64),Cash_USD_Amount__c:'1.88',Rate__c:'1.25',Rate_Id__c:rateId,
    Effective_From__c:payDate,Effective_To__c:payDate};
  const native={Id:eventId,OwnerId:'005000000000002AAA',CashValuations__r:{done:true,totalSize:1,records:[child]}};
  const reportRow=pending(1,{Id:eventId,CashValuations__r:native.CashValuations__r});
  const witnessDigest=createHash('sha256').update(JSON.stringify([eventId,childId,payDate,'Sell','EUR','1.50','1.88',rateId])).digest('hex');
  const payload={version:3,purpose:'reporting-witness',buildId:'test-build',deploymentId:'dpl_Test1',
    actorHash,cashEventId:eventId,paymentDate:payDate,direction:'Sell',witnessDigest};
  const calls=[];
  const options={env:{...COMPLETE_SCOPE,VERCEL_DEPLOYMENT_ID:payload.deploymentId},
    accessToken:async()=> 'fixture private session',instanceUrl:()=>org.instanceUrl,apiVersion:()=> 'v67.0',
    buildIdentity:()=>({buildId:payload.buildId,commit:'a'.repeat(40)}),
    async fetchImpl(url,opts) {
      assert.equal(url.origin,org.instanceUrl);
      calls.push(url.pathname);
      if (url.pathname.includes('/Soap/')) return {status:200,text:async()=>
        `<Envelope><Body><getUserInfoResponse><result><organizationId>${org.orgId}</organizationId><userId>${actor}</userId></result></getUserInfoResponse></Body></Envelope>`};
      assert.equal(opts.method,'GET');
      assert.equal(opts.headers.Authorization,'Bearer fixture private session');
      const q=url.searchParams.get('q');
      let response;
      if (url.pathname.endsWith(DESCRIBE)) response=schema();
      else if (url.pathname.endsWith(CHILD_DESCRIBE)) response=childSchema();
      else if (q.includes('WHERE Id =')) {
        assert.ok(q.endsWith(eventId+"' LIMIT 2"));
        response={done:true,totalSize:1,records:[native]};
      } else {
        assert.match(q,/Payment_Date__c >= 2026-11-30 AND Payment_Date__c <= 2026-11-30/);
        response={done:true,totalSize:1,records:[reportRow]};
      }
      return {status:200,json:async()=>response};
    },
  };
  return {payload,options,calls,native,child,actor,reportRow};
}

test('signed release witness checks a genuine cross-owner event in the same application report',async()=>{
  const x=signedCashWitness();
  const result=await verifyTradeFxApplicationCashWitness(x.payload,x.options);
  assert.equal(result.cashReportVerified,true);
  assert.equal(result.witnessDigest,x.payload.witnessDigest);
  assert.equal(result.businessWrites,0);
  assert.equal(x.calls.length,5);
  assert.doesNotMatch(JSON.stringify(result),/fixture private session|a00000000000001AAA|1\.88|2026-11-30/u);
});

function valuedAtEntry(currency, nativeAmount, usdAmount, rate) {
  const x=signedCashWitness();
  const { cashEventId,paymentDate,direction }=x.payload;
  const rateId=x.child.Rate_Id__c;
  const snapshot={Cash_USD_Amount__c:usdAmount,FX_Rate__c:rate,FX_Revision__c:rateId,CashValuations__r:null};
  Object.assign(x.native,snapshot);
  Object.assign(x.reportRow,snapshot,{ Currency__c:currency,FX_Native_Currency__c:currency,Cash_Native_Amount__c:nativeAmount });
  x.payload.witnessDigest=createHash('sha256').update(JSON.stringify([cashEventId,null,paymentDate,direction,currency,nativeAmount,usdAmount,rateId])).digest('hex');
  const pair=currency==='EUR' ? 'EUR/USD' : 'USD/HKD';
  const approved={ id:rateId,pair,rate,effectiveFrom:paymentDate,effectiveTo:paymentDate };
  x.options.loadApprovedRateForDate=async input=>{
    assert.deepEqual(input,{pair,date:paymentDate});
    return approved;
  };
  return { ...x,approved };
}

test('EUR multiplication and HKD division verify entry USD against the approved payment-date rate',async()=>{
  for (const values of [['EUR','1.50','1.88','1.25'],['HKD','780.00','100.00','7.8']]) {
    const x=valuedAtEntry(...values);
    const result=await verifyTradeFxApplicationCashWitness(x.payload,x.options);
    assert.equal(result.cashReportVerified,true);
    assert.equal(result.witnessDigest,x.payload.witnessDigest);
    assert.equal(x.calls.length,5);
  }
});

test('entry USD proof rejects wrong arithmetic, different approval and out-of-range approval',async()=>{
  const wrongAmount=valuedAtEntry('EUR','1.50','1.87','1.25');
  await assert.rejects(verifyTradeFxApplicationCashWitness(wrongAmount.payload,wrongAmount.options),/entry valuation/u);
  for (const change of [{rate:'1.26'},{id:'unmatched'},{effectiveFrom:'2026-12-01'}]) {
    const x=valuedAtEntry('EUR','1.50','1.88','1.25');
    Object.assign(x.approved,change);
    await assert.rejects(verifyTradeFxApplicationCashWitness(x.payload,x.options),/not approved/u);
  }
});

for (const [label,change] of [
  ['event owned by the report principal',x=>{x.native.OwnerId=x.actor;}],
  ['valuation child of another payment',x=>{x.child.Cash_Event__c='a00000000000002AAA';}],
  ['payment missing from the app report',x=>{x.reportRow.Id='a00000000000002AAA';}],
  ['no valuation in the app report',x=>{x.reportRow.CashValuations__r={done:true,totalSize:0,records:[]};}],
  ['different USD evidence commitment',x=>{x.payload.witnessDigest='f'.repeat(64);}],
]) test('signed witness rejects '+label,async()=>{
  const x=signedCashWitness();
  change(x);
  await assert.rejects(verifyTradeFxApplicationCashWitness(x.payload,x.options));
});

const STAFF_SCOPE = { ...COMPLETE_SCOPE, FCOS_TRADE_FX_DEDICATED_REPORTER: 'true', FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ: 'true' };
const staffRow = (number, changes = {}) => ({
  Id: 'a99' + String(number).padStart(12, '0'),
  RecordType: { DeveloperName: 'Receivable' },
  Date__c: '2026-11-29', Cash_Event__c: null, Remittance__c: null, Staff_Cash_Recorded__c: true,
  FX_Valuation_Basis__c: 'cash-date-v2', FX_Native_Currency__c: 'EUR', Payment_Native_Amount__c: '100.00',
  Payment_Date_USD__c: null, Payment_FX_Rate__c: null, Payment_FX_Revision__c: null,
  Payment_FX_Effective_From__c: null, Payment_FX_Effective_To__c: null,
  ...changes,
});

function staffReportReader(staffRows, calls, existing = [row(1, { CashValuations__r: null })]) {
  return async (path, options) => {
    calls.push(path);
    assert.equal(options.readOnly, true);
    if (path === DESCRIBE) return schema();
    if (path === CHILD_DESCRIBE) return childSchema();
    if (path.startsWith('/query/?q=')) return { totalSize: existing.length, done: true, records: existing };
    assert.match(path, /^\/services\/apexrest\/fcos\/trade-fx\/staff-payment-report\?fromDate=2026-11-01&toDate=2026-11-30(?:&direction=Sell)?$/u);
    return Array.isArray(staffRows) ? { ok: true, version: 1, records: staffRows } : staffRows;
  };
}

test('projects new Payment receipts and remittance refunds with legacy cash and original currency preserved', async () => {
  const calls = [];
  const approved = staffRow(2, {
    RecordType: { DeveloperName: 'Payable_Remittance' }, FX_Native_Currency__c: 'HKD', Payment_Native_Amount__c: '-780.00',
    Payment_Date_USD__c: '-100.00', Payment_FX_Rate__c: '7.800000', Payment_FX_Revision__c: '11111111-1111-4111-8111-111111111111',
    Payment_FX_Effective_From__c: '2026-11-27', Payment_FX_Effective_To__c: '2026-12-03',
  });
  const usd = staffRow(3, {
    FX_Native_Currency__c: 'USD', Payment_Native_Amount__c: '4.50', Payment_Date_USD__c: '4.50',
  });
  const result = await loadTradeCashValuationReport(INPUT, {
    ...SCOPE, env: STAFF_SCOPE, request: staffReportReader([staffRow(1), approved, usd], calls),
  });
  assert.equal(calls.length, 4);
  assert.deepEqual(result.events.map(event => [event.kind, event.nativeCurrency, event.nativeCashFlow, event.usdCashFlow]), [
    ['Refund', 'HKD', '780.00', '100.00'],
    ['Payment', 'EUR', '100.00', null],
    ['Payment', 'USD', '4.50', '4.50'],
    ['Payment', 'USD', '1.00', '1.00'],
  ]);
  assert.equal(result.totals.valuedUsdCashFlow, '105.50');
  assert.equal(result.totals.usdCashFlow, null);
});

test('fails closed for remittance allocations, native-ledger links, missing fields, and invalid payment FX range', async () => {
  const rows = [
    staffRow(1, { Remittance__c: 'a99000000000000' }),
    staffRow(1, { Cash_Event__c: 'a00000000000000' }),
    staffRow(1, { Security_Field__c: 'not expected' }),
    staffRow(1, { Staff_Cash_Recorded__c: false }),
    staffRow(1, { Date__c: '2026-12-01' }),
    staffRow(1, {
      Payment_Date_USD__c: '125.00', Payment_FX_Rate__c: '1.25',
      Payment_FX_Revision__c: '11111111-1111-4111-8111-111111111111',
      Payment_FX_Effective_From__c: '2026-11-15', Payment_FX_Effective_To__c: '2026-11-27',
    }),
  ];
  for (const row of rows) {
    await assert.rejects(loadTradeCashValuationReport(INPUT, {
      ...SCOPE, env: STAFF_SCOPE, request: staffReportReader([row], []),
    }), { code: 'TRADE_CASH_REPORT_INCOMPLETE' });
  }
  await assert.rejects(loadTradeCashValuationReport(INPUT, {
    ...SCOPE, env: STAFF_SCOPE, request: staffReportReader({ ok: false, limit: true }, []),
  }), { code: 'TRADE_CASH_REPORT_LIMIT' });
  await assert.rejects(loadTradeCashValuationReport(INPUT, {
    ...SCOPE, env: { ...STAFF_SCOPE, FCOS_TRADE_FX_DEDICATED_REPORTER: 'false' }, request: staffReportReader([], []),
  }), { code: 'TRADE_CASH_REPORT_SALESFORCE_SCOPE' });
});
