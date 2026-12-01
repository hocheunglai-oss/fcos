import { createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { loadCompanyFxRateRangeForDate } from './_companyFxRangeAdmin.js';
import { loadCompanyFxRateForDate, loadCurrentCompanyFxRate } from './_companyFxRates.js';
import { currentDeploymentRequestSafety, deploymentRequestSafety } from './_deploymentReadOnly.js';
import { deploymentSafeSupabaseFetch } from './_deploymentReadOnlyFetch.js';
import { serverSupabaseConfig } from './_supabaseConfig.js';
import { verifyTradeFxApplicationRuntime, verifyTradeFxApplicationCashWitness } from './_tradeFxReleaseReadiness.js';

const MAX_BODY_BYTES = 2 * 1024;
const MAX_REQUEST_AGE_MS = 5 * 60 * 1000;
const PURPOSES = new Set(['preview', 'confirmation', 'payment']);
const EVENT_ID = /^[A-Za-z0-9._:-]{1,160}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const RATE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const VALUATION_FIELDS = ['version', 'purpose', 'pair', 'valuationDate'];
const READINESS_FIELDS = ['version', 'purpose', 'deploymentId', 'buildId', 'actorHash'];
const WITNESS_FIELDS = [...READINESS_FIELDS,'cashEventId','paymentDate','direction','witnessDigest'];
const SIGNATURE_HEADERS = new Set(['x-salesforce-org-id', 'x-salesforce-event-id', 'x-salesforce-timestamp', 'x-salesforce-signature']);

function companyFxRequestError(message, status = 400, code = 'SALESFORCE_COMPANY_FX_REJECTED', expose = status < 500) {
  return Object.assign(new Error(message), { status, statusCode: status, code, expose });
}

function nonBlank(value) {
  return String(value || '').trim();
}

function headerValue(headers, name) {
  if (!headers) return '';
  const expected = name.toLowerCase();
  const entries = Object.entries(headers).filter(([key]) => key.toLowerCase() === expected);
  return entries.length === 1 && typeof entries[0][1] === 'string' ? nonBlank(entries[0][1]) : '';
}

function validIsoDate(value) {
  const source = nonBlank(value);
  if (!ISO_DATE.test(source)) return false;
  const timestamp = new Date(`${source}T00:00:00.000+08:00`);
  return Number.isFinite(timestamp.getTime())
    && timestamp.toLocaleDateString('en-CA', { timeZone: 'Asia/Hong_Kong' }) === source;
}

function normalizedSignature(value) {
  const match = nonBlank(value).match(/^sha256=([a-f0-9]{64})$/i);
  return match ? match[1].toLowerCase() : '';
}

function timingSafeHexEqual(actual, expected) {
  if (!/^[a-f0-9]{64}$/.test(actual) || !/^[a-f0-9]{64}$/.test(expected)) return false;
  return timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}

function currentNow(now) {
  const value = typeof now === 'function' ? now() : now;
  if (!Number.isFinite(Number(value))) throw new Error('A finite clock is required.');
  return Number(value);
}

export function configuredSalesforceCompanyFxEnvironment(env = process.env) {
  const key = nonBlank(env.SALESFORCE_COMPANY_FX_ENVIRONMENT).toLowerCase();
  if (!['devee', 'qat', 'production'].includes(key)) {
    throw companyFxRequestError('SALESFORCE_COMPANY_FX_ENVIRONMENT must be configured as devee, qat, or production.', 500, 'SALESFORCE_COMPANY_FX_ENVIRONMENT_INVALID', false);
  }
  return fcosSalesforceEnvironment(key);
}

export function salesforceCompanyFxSignature({ secret, timestamp, requestId, rawBody }) {
  return createHmac('sha256', secret)
    .update(`${timestamp}.${requestId}.`)
    .update(rawBody)
    .digest('hex');
}

export function verifySalesforceCompanyFxRequest({ headers, rawBody, env = process.env, now = Date.now }) {
  const certificate = nonBlank(env.SALESFORCE_COMPANY_FX_SIGNING_PUBLIC_KEY);
  const secret = nonBlank(env.SALESFORCE_COMPANY_FX_SIGNING_SECRET);
  if (!certificate && !secret) {
    throw companyFxRequestError('Company FX signing is not configured.', 500, 'SALESFORCE_COMPANY_FX_SECRET_MISSING', false);
  }
  const environment = configuredSalesforceCompanyFxEnvironment(env);
  const orgId = headerValue(headers, 'x-salesforce-org-id');
  const requestId = headerValue(headers, 'x-salesforce-event-id');
  const timestamp = headerValue(headers, 'x-salesforce-timestamp');
  const signature = headerValue(headers, 'x-salesforce-signature');
  const timestampMs = Date.parse(timestamp);

  if (orgId !== environment.orgId) {
    throw companyFxRequestError('Salesforce org ID is not allowed.', 403, 'SALESFORCE_COMPANY_FX_ORG_MISMATCH');
  }
  if (!EVENT_ID.test(requestId)) {
    throw companyFxRequestError('Salesforce event ID is missing or invalid.', 401, 'SALESFORCE_COMPANY_FX_EVENT_ID_INVALID');
  }
  if (!Number.isFinite(timestampMs) || Math.abs(currentNow(now) - timestampMs) > MAX_REQUEST_AGE_MS) {
    throw companyFxRequestError('Salesforce request timestamp is missing or stale.', 401, 'SALESFORCE_COMPANY_FX_STALE_TIMESTAMP');
  }
  let authenticated;
  if (certificate) {
    let key;
    try {
      if (!/^-----BEGIN (?:PUBLIC KEY|CERTIFICATE)-----\r?\n/.test(certificate)) throw new Error('Public material required');
      key = createPublicKey(certificate);
      if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048) throw new Error('RSA key required');
    } catch {
      throw companyFxRequestError('Company FX signing public key is invalid.', 500, 'SALESFORCE_COMPANY_FX_PUBLIC_KEY_INVALID', false);
    }
    const match = /^rsa-sha256=([A-Za-z0-9+/]+={0,2})$/.exec(signature);
    const signed = match ? Buffer.from(match[1], 'base64') : Buffer.alloc(0);
    const payload = Buffer.concat([Buffer.from(`${timestamp}.${requestId}.`), Buffer.from(rawBody)]);
    authenticated = signed.length === Math.ceil(key.asymmetricKeyDetails.modulusLength / 8)
      && signed.toString('base64') === match[1] && verify('RSA-SHA256', payload, key, signed);
  } else {
    const expected = salesforceCompanyFxSignature({ secret, timestamp, requestId, rawBody });
    authenticated = timingSafeHexEqual(normalizedSignature(signature), expected);
  }
  if (!authenticated) {
    throw companyFxRequestError('Salesforce request signature is invalid.', 401, 'SALESFORCE_COMPANY_FX_INVALID_SIGNATURE');
  }
  return { environment, orgId, requestId, timestamp };
}

export async function readSalesforceCompanyFxRawBody(req) {
  const contentLength = Number(headerValue(req?.headers, 'content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    throw companyFxRequestError('Salesforce company FX request is too large.', 413, 'SALESFORCE_COMPANY_FX_REQUEST_TOO_LARGE');
  }
  // Reading Vercel's lazy req.body accessor can consume the signed byte stream.
  const suppliedBody = req && Object.getOwnPropertyDescriptor(req, 'body')?.value;
  if (typeof suppliedBody === 'string' || Buffer.isBuffer(suppliedBody)) {
    const rawBody = Buffer.isBuffer(suppliedBody) ? suppliedBody : Buffer.from(suppliedBody, 'utf8');
    if (rawBody.length > MAX_BODY_BYTES) {
      throw companyFxRequestError('Salesforce company FX request is too large.', 413, 'SALESFORCE_COMPANY_FX_REQUEST_TOO_LARGE');
    }
    return rawBody;
  }
  if (suppliedBody && typeof suppliedBody === 'object') {
    throw companyFxRequestError('Salesforce company FX requests require an unparsed raw JSON body.', 400, 'SALESFORCE_COMPANY_FX_RAW_BODY_REQUIRED');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_BODY_BYTES) {
      throw companyFxRequestError('Salesforce company FX request is too large.', 413, 'SALESFORCE_COMPANY_FX_REQUEST_TOO_LARGE');
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, bytes);
}

function validValuationDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function signedKeyCount(text) {
  // JSON.parse retains only the final occurrence of a repeated key. Exact signed valuation
  // requests accept four scalar fields and reject duplicate keys even when their values agree.
  const tokens = text.match(/"(?:[^"\\]|\\[\s\S])*"|:/g) || [];
  return tokens.filter((token, index) => token.startsWith('"') && tokens[index + 1] === ':').length;
}

function parseValuationPayload(body, keys, text) {
  if (keys.length !== VALUATION_FIELDS.length || signedKeyCount(text) !== VALUATION_FIELDS.length
      || keys.some(key => !VALUATION_FIELDS.includes(key))
      || body.purpose !== 'valuation' || !['EUR/USD', 'USD/HKD'].includes(body.pair)
      || !validValuationDate(body.valuationDate)) {
    throw companyFxRequestError('Provide an exact version 2 valuation pair and Hong Kong calendar date.', 400, 'SALESFORCE_COMPANY_FX_VALUATION_INVALID');
  }
  return { version: 2, purpose: body.purpose, pair: body.pair, valuationDate: body.valuationDate };
}

export function parseSalesforceCompanyFxPayload(rawBody, { allowValuation = false, allowReadiness = false } = {}) {
  let body;
  let text;
  try {
    text = Buffer.isBuffer(rawBody) ? new TextDecoder('utf-8', { fatal: true }).decode(rawBody) : rawBody;
    body = JSON.parse(text);
  } catch {
    throw companyFxRequestError('Salesforce company FX request must contain valid JSON.', 400, 'SALESFORCE_COMPANY_FX_INVALID_JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw companyFxRequestError('Salesforce company FX request must be a JSON object.', 400, 'SALESFORCE_COMPANY_FX_INVALID_PAYLOAD');
  }
  const keys = Object.keys(body);
  if (body.version === 3) {
    if (!allowReadiness) throw companyFxRequestError('Company FX release probe is unavailable.', 404, 'SALESFORCE_COMPANY_FX_RELEASE_PROBE_UNAVAILABLE');
    const witness=body.purpose==='reporting-witness';
    const fields=witness ? WITNESS_FIELDS : READINESS_FIELDS;
    if ((!witness && body.purpose !== 'reporting-readiness') || keys.length !== fields.length
      || signedKeyCount(text) !== fields.length || keys.some(key => !fields.includes(key))
      || typeof body.deploymentId !== 'string' || !/^dpl_[A-Za-z0-9]{1,100}$/u.test(body.deploymentId)
      || typeof body.buildId !== 'string' || !/^[a-zA-Z0-9._:-]{1,160}$/u.test(body.buildId)
      || typeof body.actorHash !== 'string' || !/^[a-f0-9]{64}$/u.test(body.actorHash)
      || witness && (typeof body.cashEventId !== 'string' || !/^[a-zA-Z0-9]{18}$/u.test(body.cashEventId)
        || !validValuationDate(body.paymentDate) || !['Buy','Sell'].includes(body.direction)
        || typeof body.witnessDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(body.witnessDigest))) {
      throw companyFxRequestError('Company FX release probe scope is invalid.', 400, 'SALESFORCE_COMPANY_FX_RELEASE_PROBE_INVALID');
    }
    return body;
  }
  if (body.version === 2) {
    if (!allowValuation) {
      throw companyFxRequestError('Company FX valuation is unavailable.', 404, 'SALESFORCE_COMPANY_FX_VALUATION_UNAVAILABLE');
    }
    return parseValuationPayload(body, keys, text);
  }
  if (keys.some((key) => !['purpose', 'paymentDate', 'reviewedRateId'].includes(key))) {
    throw companyFxRequestError('Salesforce company FX request contains an unexpected field.', 400, 'SALESFORCE_COMPANY_FX_UNEXPECTED_FIELD');
  }
  const purpose = nonBlank(body.purpose);
  if (!PURPOSES.has(purpose)) {
    throw companyFxRequestError('Salesforce company FX request purpose is invalid.', 400, 'SALESFORCE_COMPANY_FX_PURPOSE_INVALID');
  }
  const paymentDate = body.paymentDate == null ? '' : nonBlank(body.paymentDate);
  const reviewedRateId = body.reviewedRateId == null ? '' : nonBlank(body.reviewedRateId);
  if (purpose === 'preview' && (paymentDate || reviewedRateId)) {
    throw companyFxRequestError('Preview requests cannot include payment or review fields.', 400, 'SALESFORCE_COMPANY_FX_PURPOSE_FIELDS_INVALID');
  }
  if (purpose === 'confirmation') {
    if (!reviewedRateId || paymentDate) {
      throw companyFxRequestError('Confirmation requests require reviewedRateId and cannot include paymentDate.', 400, 'SALESFORCE_COMPANY_FX_PURPOSE_FIELDS_INVALID');
    }
  }
  if (purpose === 'payment') {
    if (!paymentDate || reviewedRateId || !validIsoDate(paymentDate)) {
      throw companyFxRequestError('Payment requests require a valid paymentDate and cannot include reviewedRateId.', 400, 'SALESFORCE_COMPANY_FX_PURPOSE_FIELDS_INVALID');
    }
  }
  return { purpose, paymentDate: paymentDate || null, reviewedRateId: reviewedRateId || null };
}

function serializeValuationRate(row, { pair, valuationDate }) {
  if (row === null) return null;
  const rate = typeof row?.rate === 'string' ? /^(0|[1-9]\d{0,2})(?:\.(\d{1,6}))?$/.exec(row.rate) : null;
  if (!row || row.pair !== pair || typeof row.id !== 'string' || !RATE_ID.test(row.id) || !rate
      || Number(row.rate) <= 0 || Number(row.rate) > 100
      || !validValuationDate(row.effectiveFrom) || !validValuationDate(row.effectiveTo)
      || row.effectiveFrom > valuationDate || row.effectiveTo < valuationDate) {
    throw companyFxRequestError('The approved company FX range could not be verified.', 503, 'SALESFORCE_COMPANY_FX_VALUATION_RATE_INVALID', false);
  }
  const fraction = (rate[2] || '').replace(/0+$/, '');
  return {
    rateId: row.id.toLowerCase(), rate: fraction ? `${rate[1]}.${fraction}` : rate[1],
    effectiveFrom: row.effectiveFrom, effectiveTo: row.effectiveTo,
  };
}

function serviceClient(env) {
  const configuration = serverSupabaseConfig(env);
  if (!configuration.configured) {
    throw companyFxRequestError('Server-side FX storage is not configured.', 500, 'SALESFORCE_COMPANY_FX_STORAGE_NOT_CONFIGURED', false);
  }
  return createClient(configuration.url, configuration.key, {
    global: { fetch: deploymentSafeSupabaseFetch },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function sendJson(res, payload, status = 200) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.end(JSON.stringify(payload));
}

function publicError(error, requestId) {
  const status = Number(error?.status || error?.statusCode || 500);
  return {
    ok: false,
    error: status < 500 || error?.expose === true
      ? String(error?.message || 'Salesforce company FX request was rejected.')
      : 'Salesforce company FX request could not be completed. Use the request reference when reporting the problem.',
    code: String(error?.code || 'SALESFORCE_COMPANY_FX_INTERNAL_ERROR').toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 100),
    requestId: requestId || null,
  };
}

export async function handleSalesforceCompanyFx(req, res, {
  client = null,
  env = process.env,
  now = Date.now,
  loadCurrentRate = loadCurrentCompanyFxRate,
  loadRateForDate = loadCompanyFxRateForDate,
  loadApprovedRateForDate = loadCompanyFxRateRangeForDate,
  verifyRuntime = verifyTradeFxApplicationRuntime,
  verifyWitness = verifyTradeFxApplicationCashWitness,
} = {}) {
  let requestId = null;
  try {
    const scope = currentDeploymentRequestSafety() || deploymentRequestSafety(req, env);
    if (env.FCOS_ENABLE_SALESFORCE_COMPANY_FX !== 'true' || !scope.canonical || scope.readOnly) {
      return sendJson(res, { ok: false, error: 'Company FX callback is unavailable.', code: 'SALESFORCE_COMPANY_FX_UNAVAILABLE' }, 404);
    }
    const eventId = headerValue(req?.headers, 'x-salesforce-event-id');
    requestId = EVENT_ID.test(eventId) ? eventId : null;
    if (req?.method !== 'POST') {
      return sendJson(res, { ok: false, error: 'Method not allowed.', code: 'SALESFORCE_COMPANY_FX_METHOD_NOT_ALLOWED', requestId: requestId || null }, 405);
    }
    const seen = new Set();
    for (let index = 0; index < (req.rawHeaders || []).length; index += 2) {
      const name = req.rawHeaders[index].toLowerCase();
      if (!SIGNATURE_HEADERS.has(name)) continue;
      if (seen.has(name)) throw companyFxRequestError('Duplicate Salesforce signature headers.', 401, 'SALESFORCE_COMPANY_FX_DUPLICATE_HEADER');
      seen.add(name);
    }
    const rawBody = await readSalesforceCompanyFxRawBody(req);
    const verified = verifySalesforceCompanyFxRequest({ headers: req.headers, rawBody, env, now });
    const allowReadiness = env.FCOS_ENABLE_TRADE_FX_RUNTIME_PROOF === 'true' && verified.environment.key === 'production'
      && Boolean(nonBlank(env.SALESFORCE_COMPANY_FX_SIGNING_PUBLIC_KEY))
      && /^[a-f0-9]{32}$/u.test(verified.requestId)
      && Math.abs(currentNow(now) - Date.parse(verified.timestamp)) <= 60_000;
    const payload = parseSalesforceCompanyFxPayload(rawBody, {
      allowValuation: env.FCOS_ENABLE_TRADE_FX_RANGES === 'true', allowReadiness,
    });
    if (payload.version === 3) {
      const verify = payload.purpose==='reporting-witness' ? verifyWitness : verifyRuntime;
      const proof = await verify(payload,{ env,
        ...(payload.purpose==='reporting-witness' ? {
          loadApprovedRateForDate: scope => loadApprovedRateForDate(client || serviceClient(env), scope),
        } : {}),
      });
      res.setHeader('cache-control','no-store');
      return sendJson(res,{ ok:true, version:3, purpose:payload.purpose, requestId:verified.requestId, ...proof });
    }
    const storage = client || serviceClient(env);
    if (payload.version === 2) {
      const { pair, valuationDate } = payload;
      const approved = await loadApprovedRateForDate(storage, { pair, date: valuationDate });
      return sendJson(res, {
        ok: true, version: 2, purpose: 'valuation', environment: verified.environment.key,
        orgId: verified.orgId, requestId: verified.requestId, pair, valuationDate,
        rate: serializeValuationRate(approved, payload),
      });
    }
    const rate = payload.purpose === 'payment'
      ? await loadRateForDate(storage, payload.paymentDate)
      : await loadCurrentRate(storage);
    if (payload.purpose === 'confirmation' && rate.rateId !== payload.reviewedRateId) {
      throw companyFxRequestError('The reviewed company FX rate changed. Preview the current rate before confirming.', 409, 'SALESFORCE_COMPANY_FX_RATE_CHANGED');
    }
    return sendJson(res, {
      ok: true,
      purpose: payload.purpose,
      environment: verified.environment.key,
      rate,
      requestId: verified.requestId,
    });
  } catch (error) {
    const status = Number(error?.status || error?.statusCode || 500);
    return sendJson(res, publicError(error, requestId), status >= 400 && status < 600 ? status : 500);
  }
}

export const salesforceCompanyFxInternals = {
  MAX_BODY_BYTES,
  MAX_REQUEST_AGE_MS,
  companyFxRequestError,
  parseSalesforceCompanyFxPayload,
  timingSafeHexEqual,
  validIsoDate,
};
