import { createSign } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { parseSalesforceCurrencyEvidence, salesforceUserInfoEnvelope } from './_salesforceCurrency.js';
import { salesforceReadRetryDelay } from './_salesforceReadRetry.js';
import { isDeploymentReadOnly, requireDeploymentMutationAllowed } from './_deploymentReadOnly.js';
import { requireExternalActionGate } from './_externalActionGates.js';
import {
  markRuntimeCacheUnsafe,
  parseSforceLimitInfo,
  recordSalesforceCall,
  recordSalesforceLimit,
  salesforceLimitFromBody,
  telemetryResponseHeaders,
} from './_requestTelemetry.js';
import { expireRuntimeCacheTags } from './_runtimeCache.js';

const DEFAULT_INSTANCE_URL = 'https://fratellicosulich.my.salesforce.com';
const DEFAULT_API_VERSION = 'v67.0';

let cachedToken = null;
let cachedTokenExpiresAt = 0;
let cachedInstanceUrl = null;
let tokenRefreshPromise = null;

export function sendJson(res, data, status = 200) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  for (const [name, value] of Object.entries(telemetryResponseHeaders())) {
    res.setHeader(name, value);
  }
  res.end(JSON.stringify(data));
}

export function getInstanceUrl() {
  return process.env.SALESFORCE_INSTANCE_URL || cachedInstanceUrl || DEFAULT_INSTANCE_URL;
}

export function getApiVersion() {
  return process.env.SALESFORCE_API_VERSION || DEFAULT_API_VERSION;
}

export function salesforceServiceUrl(path, instanceUrl = getInstanceUrl(), apiVersion = getApiVersion()) {
  const normalizedPath = String(path || '');
  return normalizedPath.startsWith('/apexrest/')
    ? `${instanceUrl}/services${normalizedPath}`
    : `${instanceUrl}/services/data/${apiVersion}${normalizedPath}`;
}

async function refreshAccessToken() {
  requireDeploymentMutationAllowed(true);
  const clientId = process.env.SALESFORCE_CLIENT_ID;
  const clientSecret = process.env.SALESFORCE_CLIENT_SECRET;
  const refreshToken = process.env.SALESFORCE_REFRESH_TOKEN;
  const loginUrl = process.env.SALESFORCE_LOGIN_URL || 'https://login.salesforce.com';

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  });

  const res = await fetch(`${loginUrl}/services/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || 'Salesforce token refresh failed');

  cacheSalesforceToken(data);
  return cachedToken;
}

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function normalizePrivateKey(value) {
  return String(value || '').replace(/\\n/g, '\n').trim();
}

function jwtBearerConfig() {
  const clientId = process.env.SALESFORCE_JWT_CLIENT_ID || process.env.SALESFORCE_CLIENT_ID;
  const username = process.env.SALESFORCE_JWT_USERNAME || process.env.SALESFORCE_USERNAME;
  const privateKey = process.env.SALESFORCE_JWT_PRIVATE_KEY;
  return { clientId, username, privateKey };
}

function hasNonBlankEnv(name) {
  return Boolean(String(process.env[name] || '').trim());
}

function hasJwtBearerConfig() {
  const { clientId, username, privateKey } = jwtBearerConfig();
  return Boolean(clientId && username && privateKey);
}

function hasAnyJwtBearerEnv() {
  return ['SALESFORCE_JWT_CLIENT_ID', 'SALESFORCE_JWT_USERNAME', 'SALESFORCE_JWT_PRIVATE_KEY', 'SALESFORCE_USERNAME']
    .some(hasNonBlankEnv);
}

function refreshTokenConfig() {
  return {
    clientId: process.env.SALESFORCE_CLIENT_ID,
    clientSecret: process.env.SALESFORCE_CLIENT_SECRET,
    refreshToken: process.env.SALESFORCE_REFRESH_TOKEN,
  };
}

function hasRefreshTokenConfig() {
  const { clientId, clientSecret, refreshToken } = refreshTokenConfig();
  return Boolean(clientId && clientSecret && refreshToken);
}

function hasAnyRefreshTokenEnv() {
  return ['SALESFORCE_CLIENT_ID', 'SALESFORCE_CLIENT_SECRET', 'SALESFORCE_REFRESH_TOKEN'].some(hasNonBlankEnv);
}

function missingOrBlankDurableAuthVars() {
  if (hasAnyJwtBearerEnv() && !hasJwtBearerConfig()) {
    return ['SALESFORCE_JWT_CLIENT_ID', 'SALESFORCE_JWT_USERNAME', 'SALESFORCE_JWT_PRIVATE_KEY']
      .filter((name) => !process.env[name] && !(name === 'SALESFORCE_JWT_CLIENT_ID' && process.env.SALESFORCE_CLIENT_ID));
  }
  if (hasAnyRefreshTokenEnv() && !hasRefreshTokenConfig()) {
    return ['SALESFORCE_CLIENT_ID', 'SALESFORCE_CLIENT_SECRET', 'SALESFORCE_REFRESH_TOKEN']
      .filter((name) => !process.env[name]);
  }
  return [];
}

function cacheSalesforceToken(data = {}) {
  cachedToken = data.access_token;
  cachedInstanceUrl = data.instance_url || cachedInstanceUrl;
  const issuedAt = Number(data.issued_at);
  const baseTime = Number.isFinite(issuedAt) && issuedAt > 0 ? issuedAt : Date.now();
  cachedTokenExpiresAt = baseTime + 50 * 60 * 1000;
}

function createJwtBearerAssertion({ clientId, username, privateKey, loginUrl }) {
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: clientId,
    sub: username,
    aud: loginUrl,
    exp: Math.floor(Date.now() / 1000) + 180,
  };
  const unsigned = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(normalizePrivateKey(privateKey));
  return `${unsigned}.${base64Url(signature)}`;
}

export async function requestSalesforceJwtToken({ clientId, username, privateKey, loginUrl, fetchImpl = fetch, signal }) {
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: createJwtBearerAssertion({ clientId, username, privateKey, loginUrl }),
  });

  const res = await fetchImpl(`${loginUrl}/services/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    redirect: 'error',
    ...(signal ? { signal } : {}),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || 'Salesforce JWT bearer token request failed');
  return data;
}

async function jwtBearerAccessToken() {
  const data = await requestSalesforceJwtToken({
    ...jwtBearerConfig(), loginUrl: process.env.SALESFORCE_LOGIN_URL || 'https://login.salesforce.com',
  });
  cacheSalesforceToken(data);
  return cachedToken;
}

export function salesforceAuthMode() {
  if (hasJwtBearerConfig()) return 'jwt';
  if (isDeploymentReadOnly() && process.env.SALESFORCE_ACCESS_TOKEN) return 'access_token';
  if (hasRefreshTokenConfig()) return 'refresh_token';
  if (process.env.SALESFORCE_ACCESS_TOKEN) return 'access_token';
  if (hasAnyJwtBearerEnv() || hasAnyRefreshTokenEnv()) return 'misconfigured';
  return 'missing';
}

export function salesforceConfiguredAuthModes() {
  return [
    ...(hasJwtBearerConfig() ? ['jwt'] : []),
    ...(hasRefreshTokenConfig() ? ['refresh_token'] : []),
    ...(hasNonBlankEnv('SALESFORCE_ACCESS_TOKEN') ? ['access_token'] : []),
  ];
}

export async function getAccessToken({ forceRefresh = false } = {}) {
  if (hasJwtBearerConfig()) {
    if (!forceRefresh && cachedToken && Date.now() < cachedTokenExpiresAt) return cachedToken;
    return sharedTokenRefresh(jwtBearerAccessToken);
  }

  if (isDeploymentReadOnly() && hasRefreshTokenConfig()) {
    // Keep rotating grants blocked; staged reads may use an existing static credential.
    requireDeploymentMutationAllowed(forceRefresh || !process.env.SALESFORCE_ACCESS_TOKEN);
    return process.env.SALESFORCE_ACCESS_TOKEN;
  }

  if (hasRefreshTokenConfig()) {
    if (!forceRefresh && cachedToken && Date.now() < cachedTokenExpiresAt) return cachedToken;
    return sharedTokenRefresh(refreshAccessToken);
  }

  if (process.env.SALESFORCE_ACCESS_TOKEN) return process.env.SALESFORCE_ACCESS_TOKEN;

  const missingDurableVars = missingOrBlankDurableAuthVars();
  if (missingDurableVars.length > 0) {
    throw new Error(`Salesforce OAuth env vars are missing or blank: ${missingDurableVars.join(', ')}. Fix these in Vercel instead of using SALESFORCE_ACCESS_TOKEN.`);
  }

  throw new Error('Missing Salesforce env vars. Configure Salesforce JWT bearer env vars or set SALESFORCE_CLIENT_ID, SALESFORCE_CLIENT_SECRET, and SALESFORCE_REFRESH_TOKEN in Vercel.');
}

async function sharedTokenRefresh(loader) {
  if (tokenRefreshPromise) return tokenRefreshPromise;
  const pending = Promise.resolve().then(loader);
  tokenRefreshPromise = pending;
  try {
    return await pending;
  } finally {
    if (tokenRefreshPromise === pending) tokenRefreshPromise = null;
  }
}

export function cleanRecord(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(cleanRecord);
  const { attributes, ...rest } = obj;
  return Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, cleanRecord(value)]));
}

async function expireSalesforceWriteCaches() {
  await expireRuntimeCacheTags([
    'salesforce:stem',
    'salesforce:account',
    'salesforce:dashboard',
    'salesforce:buyer-invoices',
    'salesforce:disputes',
    'salesforce:documents',
    'salesforce:reference',
  ]);
}

export async function sfRequest(path, {
  method = 'GET',
  body,
  headers = {},
  retryOnExpiredSession = true,
  readOnly = false,
  telemetry = {},
  signal,
} = {}) {
  const normalizedMethod = String(method || 'GET').toUpperCase();
  if (!['GET', 'HEAD'].includes(normalizedMethod) && !readOnly) requireExternalActionGate('salesforce_write');
  let readAttempt = 0;
  let canRefreshSession = retryOnExpiredSession;
  for (;;) {
    signal?.throwIfAborted();
    const startedAt = Date.now();
    const accessToken = await getAccessToken();
    const url = salesforceServiceUrl(path);
    let res;
    let data = {};
    let limit = null;
    try {
      res = await fetch(url, {
        method: normalizedMethod,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal,
      });
      limit = parseSforceLimitInfo(res.headers.get('sforce-limit-info'));
      if (res.status !== 204) data = await res.json().catch(() => ({}));
    } finally {
      const responseRows = telemetry.composite === true
        ? (data?.compositeResponse || []).reduce(
            (sum, response) => sum + (Array.isArray(response?.body?.records) ? response.body.records.length : 0),
            0,
          )
        : (Array.isArray(data?.records) ? data.records.length : 0);
      recordSalesforceCall({
        durationMs: Date.now() - startedAt,
        rows: responseRows,
        logicalQueries: telemetry.logicalQueries ?? (/^\/query\/\?q=/i.test(path) ? 1 : 0),
        composite: telemetry.composite === true,
        limit,
      });
    }

    if (res.status === 204) {
      if (!['GET', 'HEAD'].includes(normalizedMethod) && !readOnly) await expireSalesforceWriteCaches();
      return null;
    }
    const errorCode = data.errorCode || data[0]?.errorCode;
    if (canRefreshSession && errorCode === 'INVALID_SESSION_ID') {
      cachedToken = null;
      cachedTokenExpiresAt = 0;
      canRefreshSession = false;
      continue;
    }
    const retryDelay = salesforceReadRetryDelay({
      method: normalizedMethod, status: res.status, attempt: readAttempt,
      retryAfter: res.headers.get('retry-after'),
    });
    if (retryDelay !== null) {
      readAttempt += 1;
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
      continue;
    }
    if (!res.ok || data.errorCode || (Array.isArray(data) && data[0]?.errorCode)) {
      const error = new Error(data.message || data[0]?.message || `Salesforce request failed (HTTP ${res.status}). Please retry shortly.`);
      error.status = res.status;
      error.code = errorCode || `SALESFORCE_HTTP_${res.status}`;
      throw error;
    }
    if (path === '/limits') recordSalesforceLimit(salesforceLimitFromBody(data));
    if (!['GET', 'HEAD'].includes(normalizedMethod) && !readOnly) await expireSalesforceWriteCaches();
    return data;
  }
}

export async function sfDownload(path, { retryOnExpiredSession = true } = {}) {
  const startedAt = Date.now();
  const accessToken = await getAccessToken();
  const url = `${getInstanceUrl()}/services/data/${getApiVersion()}${path}`;
  let limit = null;
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    limit = parseSforceLimitInfo(res.headers.get('sforce-limit-info'));

    if (retryOnExpiredSession && res.status === 401) {
      cachedToken = null;
      cachedTokenExpiresAt = 0;
      return sfDownload(path, { retryOnExpiredSession: false });
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || data[0]?.message || `GET ${path} failed`);
    }

    return {
      contentType: res.headers.get('content-type') || 'application/octet-stream',
      buffer: Buffer.from(await res.arrayBuffer()),
    };
  } finally {
    recordSalesforceCall({
      durationMs: Date.now() - startedAt,
      limit,
    });
  }
}

// SOAP getUserInfo is read-only and supplies currency evidence in single-currency orgs
// where REST describes have no CurrencyIsoCode field.
export async function sfUserCurrencyInfo() {
  const expectedInstance = fcosSalesforceEnvironment('production').instanceUrl;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const accessToken = await getAccessToken({ forceRefresh: attempt > 0 });
    if (getInstanceUrl().replace(/\/$/, '') !== expectedInstance) {
      throw Object.assign(new Error('Salesforce currency lookup requires the configured Production organization.'), { code: 'SALESFORCE_ORG_MISMATCH' });
    }
    const startedAt = Date.now();
    let limit = null;
    try {
      const response = await fetch(`${expectedInstance}/services/Soap/u/${getApiVersion().replace(/^v/, '')}`, {
        method: 'POST',
        headers: { 'content-type': 'text/xml; charset=UTF-8', SOAPAction: 'getUserInfo' },
        body: salesforceUserInfoEnvelope(accessToken),
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      });
      limit = parseSforceLimitInfo(response.headers.get('sforce-limit-info'));
      const xml = await response.text();
      if (attempt === 0 && /INVALID_SESSION_ID/.test(xml)) continue;
      if (!response.ok) throw Object.assign(new Error('Salesforce company currency lookup failed.'), { code: 'SALESFORCE_CURRENCY_LOOKUP_FAILED', status: response.status });
      return parseSalesforceCurrencyEvidence(xml);
    } finally {
      recordSalesforceCall({ durationMs: Date.now() - startedAt, limit });
    }
  }
}

export async function sfQuery(soql, { clean = false, limit = 2000, softFail = false } = {}) {
  try {
    let data = await sfRequest(`/query/?q=${encodeURIComponent(soql)}`);
    let records = data.records || [];
    const totalSize = data.totalSize ?? records.length;

    while (data.nextRecordsUrl && records.length < limit) {
      data = await sfRequest(data.nextRecordsUrl.replace(`/services/data/${getApiVersion()}`, ''));
      records = records.concat(data.records || []);
    }

    return { records: clean ? records.map(cleanRecord) : records, totalSize };
  } catch (error) {
    if (softFail) return { records: [], totalSize: 0, error: error.message };
    throw error;
  }
}

export async function sfQueryAll(soql, { clean = false, limit = 2000, softFail = false } = {}) {
  try {
    let data = await sfRequest(`/queryAll/?q=${encodeURIComponent(soql)}`, { readOnly: true });
    let records = data.records || [];
    const totalSize = data.totalSize ?? records.length;

    while (data.nextRecordsUrl && records.length < limit) {
      data = await sfRequest(data.nextRecordsUrl.replace(`/services/data/${getApiVersion()}`, ''), { readOnly: true });
      records = records.concat(data.records || []);
    }

    return { records: clean ? records.map(cleanRecord) : records, totalSize };
  } catch (error) {
    if (softFail) return { records: [], totalSize: 0, error: error.message };
    throw error;
  }
}

function compositeQueryUrl(soql) {
  return `/services/data/${getApiVersion()}/query/?q=${encodeURIComponent(soql)}`;
}

function compositeNextUrl(path) {
  if (!path) return null;
  return String(path).startsWith('/services/data/')
    ? String(path)
    : `/services/data/${getApiVersion()}${String(path).startsWith('/') ? '' : '/'}${path}`;
}

function compositeQueryError(response, fallback = 'Salesforce Composite query failed') {
  const body = response?.body;
  const message = body?.message || body?.[0]?.message || fallback;
  const error = new Error(message);
  error.status = response?.httpStatusCode || 502;
  error.code = body?.errorCode || body?.[0]?.errorCode || null;
  return error;
}

async function compositeRead(subrequests, { signal } = {}) {
  const data = await sfRequest('/composite', {
    method: 'POST',
    readOnly: true,
    signal,
    body: {
      allOrNone: false,
      compositeRequest: subrequests,
    },
    telemetry: {
      composite: true,
      logicalQueries: subrequests.filter((request) => /\/query\/\?q=/i.test(request.url)).length,
    },
  });
  return data?.compositeResponse || [];
}

export async function sfCompositeQueries(queries = [], { signal } = {}) {
  const normalized = queries.map((query, index) => ({
    soql: typeof query === 'string' ? query : query.soql,
    clean: typeof query === 'object' && query.clean === true,
    limit: Math.max(0, Number(typeof query === 'object' ? query.limit : 2000) || 2000),
    softFail: typeof query === 'object' && query.softFail === true,
    referenceId: `query${index}`,
  }));
  const results = normalized.map(() => ({ records: [], totalSize: 0 }));

  for (let start = 0; start < normalized.length; start += 5) {
    const group = normalized.slice(start, start + 5);
    let responses;
    try {
      responses = await compositeRead(group.map((query) => ({
        method: 'GET',
        url: compositeQueryUrl(query.soql),
        referenceId: query.referenceId,
      })), { signal });
    } catch (error) {
      const strict = group.find((query) => !query.softFail);
      if (strict) throw error;
      markRuntimeCacheUnsafe('salesforce_composite_partial_failure');
      for (let offset = 0; offset < group.length; offset += 1) {
        results[start + offset] = { records: [], totalSize: 0, error: error.message };
      }
      continue;
    }

    const pending = [];
    for (let offset = 0; offset < group.length; offset += 1) {
      const query = group[offset];
      const response = responses.find((item) => item.referenceId === query.referenceId) || responses[offset];
      if (!response || response.httpStatusCode < 200 || response.httpStatusCode >= 300) {
        const error = compositeQueryError(response);
        if (!query.softFail) throw error;
        markRuntimeCacheUnsafe('salesforce_composite_partial_failure');
        results[start + offset] = { records: [], totalSize: 0, error: error.message };
        continue;
      }
      const body = response.body || {};
      const records = Array.isArray(body.records) ? body.records.slice(0, query.limit) : [];
      results[start + offset] = {
        records,
        totalSize: body.totalSize ?? records.length,
      };
      if (body.nextRecordsUrl && records.length < query.limit) {
        pending.push({
          resultIndex: start + offset,
          query,
          nextRecordsUrl: body.nextRecordsUrl,
        });
      }
    }

    while (pending.length) {
      const pageGroup = pending.splice(0, 5);
      let pageResponses;
      try {
        pageResponses = await compositeRead(pageGroup.map((page, offset) => ({
          method: 'GET',
          url: compositeNextUrl(page.nextRecordsUrl),
          referenceId: `page${page.resultIndex}_${offset}`,
        })), { signal });
      } catch (error) {
        const strict = pageGroup.find((page) => !page.query.softFail);
        if (strict) throw error;
        markRuntimeCacheUnsafe('salesforce_composite_partial_failure');
        for (const page of pageGroup) results[page.resultIndex].error = error.message;
        continue;
      }
      for (let offset = 0; offset < pageGroup.length; offset += 1) {
        const page = pageGroup[offset];
        const response = pageResponses[offset];
        if (!response || response.httpStatusCode < 200 || response.httpStatusCode >= 300) {
          const error = compositeQueryError(response);
          if (!page.query.softFail) throw error;
          markRuntimeCacheUnsafe('salesforce_composite_partial_failure');
          results[page.resultIndex].error = error.message;
          continue;
        }
        const body = response.body || {};
        const result = results[page.resultIndex];
        const remaining = Math.max(0, page.query.limit - result.records.length);
        result.records.push(...(Array.isArray(body.records) ? body.records.slice(0, remaining) : []));
        if (body.nextRecordsUrl && result.records.length < page.query.limit) {
          pending.push({ ...page, nextRecordsUrl: body.nextRecordsUrl });
        }
      }
    }
  }

  return results.map((result, index) => ({
    ...result,
    records: normalized[index].clean ? result.records.map(cleanRecord) : result.records,
  }));
}

export function chunkIds(ids, size = 200) {
  const chunks = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  return chunks;
}
