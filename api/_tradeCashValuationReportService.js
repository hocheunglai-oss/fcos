import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { isDeploymentReadOnly } from './_deploymentReadOnly.js';
import { getAccessToken, getApiVersion, getInstanceUrl, sfRequest } from './_salesforce.js';
import { dedicatedTradeFxReporterEnabled, tradeFxReportingClient } from './_tradeFxReportingSalesforce.js';
import {
  CASH_COMPLETION_FIELDS, CASH_COMPLETION_OBJECT, CASH_COMPLETION_RELATIONSHIP, CASH_DATE_BASIS,
  projectTradeCashValuationReport, tradeCashReportCalendarDay,
} from './_tradeCashValuationReport.js';

export const TRADE_CASH_VALUATION_REPORT_HANDLER = 'tradeCashValuationReport';
export const TRADE_CASH_REPORT_MAX_DAYS = 365;
export const TRADE_CASH_REPORT_MAX_EVENTS = 5000;
const DAY_MS = 86_400_000;
const MAX_QUERY_PAGES = 26;
const OBJECT = 'Trade_Cash_Event__c';
const FIELDS = [
  'Id', 'Payment_Date__c', 'Direction__c', 'Kind__c', 'Currency__c', 'Cash_HKD_Amount__c', 'Cash_USD_Amount__c',
  'FX_Valuation_Basis__c', 'FX_Native_Currency__c', 'Cash_Native_Amount__c', 'FX_Rate__c', 'FX_Revision__c',
];
const QUERY_CURSOR = /^\/services\/data\/(v\d+\.\d+)(\/query\/[a-zA-Z0-9-]+)$/;

function reportError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function incomplete() {
  return reportError(503, 'TRADE_CASH_REPORT_INCOMPLETE', 'Salesforce did not return complete trade cash evidence.');
}

function tooLarge() {
  return reportError(422, 'TRADE_CASH_REPORT_LIMIT', 'This period exceeds the trade cash report limit. Select a shorter date range.');
}

export function tradeCashValuationReportEnabled(env = process.env) {
  return env.FCOS_ENABLE_TRADE_FX_RANGES === 'true';
}

function reportScope(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some(field => !['fromDate', 'toDate', 'direction'].includes(field))) {
    throw reportError(400, 'TRADE_CASH_REPORT_BAD_SCOPE', 'Supply only the payment date range and an optional trade direction.');
  }
  const { fromDate, toDate, direction = null } = input;
  const from = tradeCashReportCalendarDay(fromDate);
  const to = tradeCashReportCalendarDay(toDate);
  if (from === null || to === null || from > to || to - from >= TRADE_CASH_REPORT_MAX_DAYS * DAY_MS
      || (direction !== null && !['Buy', 'Sell'].includes(direction))) {
    throw reportError(400, 'TRADE_CASH_REPORT_BAD_SCOPE', 'Choose an inclusive Hong Kong payment date range of at most 365 days and an optional Buy or Sell direction.');
  }
  return { fromDate, toDate, direction };
}

async function requestPinnedProduction(path, options) {
  // Resolve existing application credentials before checking the effective target. The report
  // uses the same read client and pinned Production host as other FCOS Salesforce reads.
  const expected = fcosSalesforceEnvironment('production').instanceUrl;
  if (getInstanceUrl().replace(/\/$/, '') !== expected) {
    throw reportError(503, 'TRADE_CASH_REPORT_SALESFORCE_SCOPE', 'The Salesforce report connection is unavailable.');
  }
  await getAccessToken();
  if (getInstanceUrl().replace(/\/$/, '') !== expected) {
    throw reportError(503, 'TRADE_CASH_REPORT_SALESFORCE_SCOPE', 'The Salesforce report connection is unavailable.');
  }
  return sfRequest(path, options);
}

function verifySchema(schema) {
  const fields = new Map((Array.isArray(schema?.fields) ? schema.fields : []).map(field => [field.name, field]));
  const date = fields.get('Payment_Date__c');
  if (schema?.name !== OBJECT || schema.queryable !== true || FIELDS.some(field => !fields.has(field))
      || date?.type !== 'date' || date.filterable !== true || date.sortable !== true
      || fields.get('Direction__c')?.filterable !== true) {
    throw reportError(503, 'TRADE_CASH_REPORT_SCHEMA_UNAVAILABLE', 'The deployed Salesforce trade cash valuation schema could not be verified.');
  }
}

function completionScopeUnavailable() {
  return reportError(503, 'TRADE_CASH_REPORT_COMPLETION_SCOPE_UNAVAILABLE',
    'The deployed cash valuation completion schema and read scope could not be verified.');
}

function verifyCompletionRelationship(eventSchema) {
  const matching = Array.isArray(eventSchema.childRelationships)
    && eventSchema.childRelationships.filter(item => item.relationshipName === CASH_COMPLETION_RELATIONSHIP);
  if (!matching || matching.length !== 1 || matching[0].childSObject !== CASH_COMPLETION_OBJECT
      || matching[0].field !== 'Cash_Event__c' || matching[0].deprecatedAndHidden !== false
      || matching[0].cascadeDelete !== true) {
    throw completionScopeUnavailable();
  }
}

async function verifyCompletionSchema(request, options) {
  let schema;
  try {
    schema = await request(`/sobjects/${CASH_COMPLETION_OBJECT}/describe/`, options);
  } catch (failure) {
    if (failure?.code === 'TRADE_CASH_REPORT_SALESFORCE_SCOPE') throw failure;
    throw completionScopeUnavailable();
  }
  const fields = new Map((Array.isArray(schema?.fields) ? schema.fields : []).map(field => [field.name, field]));
  const cashEvent = fields.get('Cash_Event__c');
  const amount = fields.get('Cash_USD_Amount__c');
  const rate = fields.get('Rate__c');
  if (schema?.name !== CASH_COMPLETION_OBJECT || schema.queryable !== true
      || CASH_COMPLETION_FIELDS.some(field => !fields.has(field))
      || cashEvent?.type !== 'reference' || cashEvent.referenceTo?.length !== 1 || cashEvent.referenceTo[0] !== OBJECT
      || cashEvent.nillable !== false || cashEvent.relationshipOrder !== 0
      || fields.get('Event_Key__c')?.unique !== true || fields.get('Event_Key__c')?.length !== 18
      || fields.get('Effective_From__c')?.type !== 'date' || fields.get('Effective_To__c')?.type !== 'date'
      || amount?.type !== 'double' || amount.scale !== 2 || rate?.type !== 'double' || rate.scale !== 6) {
    throw completionScopeUnavailable();
  }
}

function isCompleteEventRow(row, { fromDate, toDate, direction }) {
  return row != null && FIELDS.every(field => Object.hasOwn(row, field))
    && row.Payment_Date__c >= fromDate && row.Payment_Date__c <= toDate
    && (direction === null || row.Direction__c === direction);
}

function cashEventSelect(includeCompletions) {
  const fields = [...FIELDS];
  if (includeCompletions) {
    fields.push(`(SELECT ${CASH_COMPLETION_FIELDS.join(', ')} FROM ${CASH_COMPLETION_RELATIONSHIP} LIMIT 2)`);
  }
  return `SELECT ${fields.join(', ')} FROM ${OBJECT}`;
}

export function tradeCashReadinessPath() {
  const query = cashEventSelect(true) + ' WHERE Id = null LIMIT 1';
  return '/query/?q=' + encodeURIComponent(query);
}

async function readCashEvents(scope, request, options, apiVersion, includeCompletions) {
  const { fromDate, toDate, direction } = scope;
  const soql = [
    cashEventSelect(includeCompletions),
    `WHERE Payment_Date__c >= ${fromDate} AND Payment_Date__c <= ${toDate}`,
    direction === null ? '' : `AND Direction__c = '${direction}'`,
    `ORDER BY Payment_Date__c ASC, Id ASC LIMIT ${TRADE_CASH_REPORT_MAX_EVENTS + 1}`,
  ].filter(Boolean).join(' ');
  let response = await request(`/query/?q=${encodeURIComponent(soql)}`, options);
  const total = response?.totalSize;
  if (!Number.isSafeInteger(total) || total < 0) throw incomplete();
  if (total > TRADE_CASH_REPORT_MAX_EVENTS) throw tooLarge();
  const records = [];
  const cursors = new Set();
  for (;;) {
    if (!Array.isArray(response?.records) || typeof response.done !== 'boolean'
        || (response.totalSize != null && response.totalSize !== total)
        || response.records.some(row => !isCompleteEventRow(row, scope))) throw incomplete();
    records.push(...response.records);
    if (records.length > total) throw incomplete();
    if (response.done) {
      if (response.nextRecordsUrl || records.length !== total) throw incomplete();
      return records;
    }
    const cursor = typeof response.nextRecordsUrl === 'string' && QUERY_CURSOR.exec(response.nextRecordsUrl);
    if (!cursor || cursor[1] !== apiVersion || cursors.has(cursor[2]) || !response.records.length || records.length >= total) {
      throw incomplete();
    }
    if (cursors.size >= MAX_QUERY_PAGES - 1) throw tooLarge();
    cursors.add(cursor[2]);
    response = await request(cursor[2], options);
  }
}

/** The shared handler grants the existing Cashflow Bank module and reconciliation capability. */
export async function loadTradeCashValuationReport(input, {
  profile, interoffice, request, env = process.env, apiVersion = getApiVersion(), reportingClient = tradeFxReportingClient,
} = {}) {
  if (!tradeCashValuationReportEnabled(env) || isDeploymentReadOnly(env)) {
    throw reportError(404, 'TRADE_CASH_REPORT_UNAVAILABLE', 'The trade cash valuation report is unavailable.');
  }
  if (profile?.active !== true || interoffice !== false) {
    throw reportError(403, 'TRADE_CASH_REPORT_SCOPE_DENIED', 'This cash report requires standard Cashflow Bank access.');
  }
  const read = request ?? (dedicatedTradeFxReporterEnabled(env) ? reportingClient.request : requestPinnedProduction);
  return readTradeCashValuationProjection(input,{ request:read, env, apiVersion });
}

// Internal callers must already have verified their own authentication boundary.
export async function readTradeCashValuationProjection(input, { request, env, apiVersion }) {
  const scope = reportScope(input);
  try {
    const options = { readOnly: true, signal: AbortSignal.timeout(20_000) };
    const schema = await request(`/sobjects/${OBJECT}/describe/`, options);
    verifySchema(schema);
    // Require the reviewed master-detail relationship so visibility tracks the cash event.
    // The pinned report principal's effective access must also be verified before activation.
    const includeCompletions = env.FCOS_ENABLE_TRADE_CASH_COMPLETION_READ === 'true';
    if (includeCompletions) {
      verifyCompletionRelationship(schema);
      await verifyCompletionSchema(request, options);
    }
    const records = await readCashEvents(scope, request, options, apiVersion, includeCompletions);
    if (!includeCompletions && records.some(row => row.FX_Valuation_Basis__c === CASH_DATE_BASIS
        && row.Cash_USD_Amount__c === null)) throw completionScopeUnavailable();
    return projectTradeCashValuationReport(records, scope, { includeCompletions });
  } catch (failure) {
    if (['TRADE_CASH_REPORT_SCHEMA_UNAVAILABLE', 'TRADE_CASH_REPORT_COMPLETION_SCOPE_UNAVAILABLE', 'TRADE_CASH_REPORT_SALESFORCE_SCOPE', 'TRADE_CASH_REPORT_INCOMPLETE', 'TRADE_CASH_REPORT_LIMIT'].includes(failure?.code)) {
      throw failure;
    }
    throw incomplete();
  }
}
