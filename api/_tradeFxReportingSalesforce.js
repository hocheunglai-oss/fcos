import { createHash } from 'node:crypto';
import { parseDocument } from 'htmlparser2';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { getApiVersion, requestSalesforceJwtToken } from './_salesforce.js';
import { salesforceUserInfoEnvelope } from './_salesforceCurrency.js';

const nativeOrg = fcosSalesforceEnvironment('production');
const loginUrl = 'https://login.salesforce.com';
const tokenLifetimeMs = 10 * 60_000;
const requestTimeoutMs = 12_000;
export const STAFF_PAYMENT_REPORT_PATH = '/services/apexrest/fcos/trade-fx/staff-payment-report';
const describes = new Set([
  '/sobjects/Trade_Cash_Event__c/describe/',
  '/sobjects/Trade_Cash_Valuation__c/describe/',
]);
const unavailable = () => Object.assign(new Error('The Salesforce reporting connection is unavailable.'),
  { status:503, code:'TRADE_CASH_REPORT_SALESFORCE_SCOPE' });

export const dedicatedTradeFxReporterEnabled = (env = process.env) => env.FCOS_TRADE_FX_DEDICATED_REPORTER === 'true';

function requiredChild(container, localName) {
  const matches = container.children.filter(child => child.type === 'tag' && child.name.split(':').at(-1) === localName);
  if (matches.length !== 1) throw new Error('Native identity response is ambiguous.');
  return matches[0];
}

function textField(element, name) {
  const { children } = requiredChild(element,name);
  if (children.length !== 1 || children[0].type !== 'text') throw new Error('Native identity response is incomplete.');
  return children[0].data.trim();
}

export function parseSalesforceReportingActorHash(xml) {
  if (typeof xml !== 'string' || xml.length > 100000 || /<!DOCTYPE|<!ENTITY/iu.test(xml)) {
    throw new Error('Native identity response is invalid.');
  }
  const envelope = requiredChild(parseDocument(xml,{ xmlMode:true, decodeEntities:true }),'Envelope');
  const result = requiredChild(requiredChild(requiredChild(envelope,'Body'),'getUserInfoResponse'),'result');
  const orgId = textField(result,'organizationId');
  const actor = textField(result,'userId');
  if (![nativeOrg.orgId,nativeOrg.orgId.slice(0,15)].includes(orgId) || !/^005[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/u.test(actor)) {
    throw new Error('Native identity is outside release scope.');
  }
  return createHash('sha256').update(actor.slice(0,15)).digest('hex');
}

function staffPaymentReportPath(path) {
  return typeof path === 'string' && path.startsWith(STAFF_PAYMENT_REPORT_PATH)
    && /^\?fromDate=\d{4}-\d{2}-\d{2}&toDate=\d{4}-\d{2}-\d{2}(?:&direction=(?:Buy|Sell))?$/u.test(path.slice(STAFF_PAYMENT_REPORT_PATH.length));
}

function requestPath(path) {
  return typeof path === 'string' && (staffPaymentReportPath(path) || describes.has(path) || /^\/query\/[A-Za-z0-9-]+$/u.test(path)
    || /^\/query\/\?q=[^&#\s]+$/u.test(path));
}

function readConfig(env) {
  const clientId=env.FCOS_TRADE_FX_REPORTER_CLIENT_ID;
  const username=env.FCOS_TRADE_FX_REPORTER_USERNAME;
  const privateKey=env.FCOS_TRADE_FX_REPORTER_PRIVATE_KEY;
  const actorHash=env.FCOS_TRADE_FX_REPORTER_ACTOR_HASH;
  if (!dedicatedTradeFxReporterEnabled(env) || !/^[A-Za-z0-9._-]+$/u.test(clientId || '')
    || typeof username !== 'string' || !/^[^\s@]+@[^\s@]+$/u.test(username)
    || username.toLowerCase() === nativeOrg.username.toLowerCase()
    || typeof privateKey !== 'string' || !privateKey.trim() || !/^[a-f0-9]{64}$/u.test(actorHash || '')) throw unavailable();
  return { clientId, username, privateKey, actorHash };
}

/** This client has an independent JWT session and exposes only report reads. */
export function createTradeFxReportingClient({ env = process.env, fetchImpl = fetch, apiVersion = getApiVersion, now = Date.now } = {}) {
  let cached, refreshing;
  async function authenticate() {
    try {
      const config=readConfig(env);
      const version=apiVersion();
      if (!/^v[1-9][0-9]\.0$/u.test(version)) throw unavailable();
      const session=await requestSalesforceJwtToken({ ...config, loginUrl, fetchImpl, signal:AbortSignal.timeout(requestTimeoutMs) });
      if (typeof session?.access_token !== 'string' || !session.access_token || session.instance_url !== nativeOrg.instanceUrl) {
        throw unavailable();
      }
      const identity=await fetchImpl(new URL('/services/Soap/u/'+version.slice(1),nativeOrg.instanceUrl),{
        method:'POST',redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(requestTimeoutMs),
        headers:{'content-type':'text/xml; charset=UTF-8',SOAPAction:'getUserInfo'},body:salesforceUserInfoEnvelope(session.access_token),
      });
      if (identity.status!==200 || parseSalesforceReportingActorHash(await identity.text())!==config.actorHash) throw unavailable();
      return { token:session.access_token, actorHash:config.actorHash, version, expiresAt:now()+tokenLifetimeMs };
    } catch {
      // The provider response can include credential diagnostics. Leave it out of application responses and logs.
      throw unavailable();
    }
  }
  async function getSession() {
    if (!dedicatedTradeFxReporterEnabled(env)) throw unavailable();
    if (cached && now()<cached.expiresAt) return cached;
    if (!refreshing) {
      refreshing=authenticate().then(session=>{ cached=session;return session; }).finally(()=>{ refreshing=undefined; });
    }
    return refreshing;
  }
  return {
    async actorHash() { return (await getSession()).actorHash; },
    async request(path, { method = 'GET', signal } = {}) {
      if (method !== 'GET' || !requestPath(path)) throw unavailable();
      for (let attempt=0;attempt<2;attempt++) {
        signal?.throwIfAborted();
        const session=await getSession();
        const timeout=AbortSignal.timeout(requestTimeoutMs);
        let response;
        try {
          response=await fetchImpl(new URL(staffPaymentReportPath(path) ? path : '/services/data/'+session.version+path,nativeOrg.instanceUrl),{
            method:'GET',redirect:'error',credentials:'omit',cache:'no-store',
            headers:{authorization:'Bearer '+session.token},signal:signal?AbortSignal.any([signal,timeout]):timeout,
          });
          if (response.status===200) return await response.json();
        } catch {
          throw unavailable();
        }
        if (response.status!==401 || attempt!==0) throw unavailable();
        if (cached===session) cached=undefined;
      }
      throw unavailable();
    },
  };
}

export const tradeFxReportingClient = createTradeFxReportingClient();
