import { createHash } from 'node:crypto';
import { parseDocument } from 'htmlparser2';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { publicReleaseIdentity } from './release-identity.js';
import { marketCronDeploymentId } from './_marketCronIngress.js';
import { getAccessToken, getInstanceUrl, getApiVersion } from './_salesforce.js';
import { salesforceUserInfoEnvelope } from './_salesforceCurrency.js';
import { readTradeCashValuationProjection, tradeCashReadinessPath } from './_tradeCashValuationReportService.js';
import { matchesCashDateUsd } from './_tradeCashValuationReport.js';

const nativeOrg = fcosSalesforceEnvironment('production');
const nativeOrigin = new URL(nativeOrg.instanceUrl).origin;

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

function runtimeActorHash(xml) {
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

async function verifyApplicationSession(payload, {
  env = process.env, fetchImpl = fetch, accessToken = getAccessToken, instanceUrl = getInstanceUrl,
  apiVersion = getApiVersion, buildIdentity = publicReleaseIdentity,
} = {}) {
  const deploymentId = marketCronDeploymentId(env);
  const { buildId, commit } = buildIdentity();
  if (!deploymentId || !buildId || !commit || payload.deploymentId !== deploymentId || payload.buildId !== buildId
      || env.FCOS_ENABLE_TRADE_FX_RANGES !== 'true' || env.FCOS_ENABLE_TRADE_CASH_COMPLETION_READ !== 'true') {
    throw new Error('Reporting release identity is outside scope.');
  }
  const token = await accessToken();
  const version = apiVersion();
  if (!token || instanceUrl().replace(/\/$/u,'') !== nativeOrigin || !/^v[1-9][0-9]\.0$/u.test(version)) {
    throw new Error('Reporting Salesforce connection is outside scope.');
  }
  async function read(path, { signal, ...options }) {
    const response = await fetchImpl(new URL(path,nativeOrigin), {
      ...options, redirect:'error', credentials:'omit', cache:'no-store', signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
    });
    if (response.status !== 200) throw new Error('Native verification read was refused.');
    return response;
  }
  const identity = await read('/services/Soap/u/'+version.slice(1),{
    method:'POST', headers:{ 'content-type':'text/xml; charset=UTF-8', SOAPAction:'getUserInfo' }, body:salesforceUserInfoEnvelope(token),
  });
  if (runtimeActorHash(await identity.text()) !== payload.actorHash) throw new Error('Reporting Salesforce actor changed.');
  async function query(path, { signal } = {}) {
    // Relative, bounded paths only. The report reader validates continuation cursors.
    if (typeof path !== 'string' || !/^\/(?:query(?:\/|\?)|sobjects\/)/u.test(path)) {
      throw new Error('Native reporting read is outside scope.');
    }
    const response = await read('/services/data/'+version+path,{ method:'GET', headers:{ Authorization:'Bearer '+token }, signal });
    return response.json();
  }
  return { identity:{ deploymentId,buildId,commit,orgId:nativeOrg.orgId,actorHash:payload.actorHash },
    query,version };
}

/** Internal signed release probe. Uses one exact application session and returns no record fields. */
export async function verifyTradeFxApplicationRuntime(payload, options) {
  const {identity, query}=await verifyApplicationSession(payload,options);
  const result=await query(tradeCashReadinessPath());
  if (result.done !== true || result.totalSize !== 0 || !Array.isArray(result.records) || result.records.length !== 0
      || result.nextRecordsUrl) throw new Error('Exact empty reporting projection could not be verified.');
  return { ...identity,completeEmptyProjection:true,businessWrites:0 };
}

export async function verifyTradeFxApplicationCashWitness(payload, options = {}) {
  const {identity,query,version}=await verifyApplicationSession(payload,options);
  const {cashEventId,paymentDate,direction,witnessDigest}=payload;
  if (!/^[a-zA-Z0-9]{18}$/u.test(cashEventId) || !['Buy','Sell'].includes(direction)
    || !/^\d{4}-\d{2}-\d{2}$/u.test(paymentDate)
    || new Date(paymentDate+'T00:00:00Z').toISOString().slice(0,10)!==paymentDate) {
    throw new Error('Cash reporting witness scope is invalid.');
  }
  const soql='SELECT Id, OwnerId, Cash_USD_Amount__c, FX_Revision__c, FX_Rate__c, (SELECT Id, Cash_Event__c FROM CashValuations__r LIMIT 2)'
    +" FROM Trade_Cash_Event__c WHERE Id = '"+cashEventId+"' LIMIT 2";
  const native=await query('/query/?q='+encodeURIComponent(soql));
  const record=native.records?.[0], valuations=record?.CashValuations__r, child=valuations?.records?.[0];
  const completeRelationship = valuations === null || valuations?.done === true && !valuations.nextRecordsUrl
    && Array.isArray(valuations.records) && valuations.records.length === valuations.totalSize && valuations.totalSize <= 1;
  if (native.done !== true || native.totalSize !== 1 || native.records.length !== 1 || native.nextRecordsUrl
    || record?.Id !== cashEventId || !/^005[a-zA-Z0-9]{15}$/u.test(record.OwnerId)
    || createHash('sha256').update(record.OwnerId.slice(0,15)).digest('hex') === identity.actorHash
    || !completeRelationship || valuations?.totalSize === 1 && (!child
      || !/^[a-zA-Z0-9]{18}$/u.test(child.Id) || child.Cash_Event__c !== cashEventId)) {
    throw new Error('Cross-owner cash valuation witness is outside scope.');
  }
  const scope={fromDate:paymentDate,toDate:paymentDate,direction};
  const report=await readTradeCashValuationProjection(scope,{request:query,env:options.env ?? process.env,apiVersion:version});
  const matches=report.events.filter(event=>event.id===cashEventId);
  const event=matches[0];
  if (matches.length!==1 || event.basis!=='cash-date-v2' || event.kind!=='Payment' || event.valuationStatus!=='valued') {
    throw new Error('Cashflow report has no exact completed payment witness.');
  }
  const actualDigest=createHash('sha256').update(JSON.stringify([
    event.id,child?.Id ?? null,event.paymentDate,event.direction,event.nativeCurrency,event.nativeAmount,event.usdAmount,event.fxRevision,
  ])).digest('hex');
  if (actualDigest!==witnessDigest) throw new Error('Cashflow witness changed.');
  if (!child) {
    if (record.Cash_USD_Amount__c == null || Number(record.Cash_USD_Amount__c) !== Number(event.usdAmount)
      || record.FX_Revision__c !== event.fxRevision || record.FX_Rate__c == null || Number(record.FX_Rate__c) !== Number(event.fxRate)
      || !matchesCashDateUsd(event) || typeof options.loadApprovedRateForDate !== 'function') {
      throw new Error('Cashflow entry valuation evidence is invalid.');
    }
    const pair = event.nativeCurrency === 'EUR' ? 'EUR/USD' : 'USD/HKD';
    const approved = await options.loadApprovedRateForDate({ pair,date:paymentDate });
    if (approved?.pair !== pair || approved.id !== event.fxRevision
      || approved.effectiveFrom > paymentDate || approved.effectiveTo < paymentDate
      || !approved.effectiveFrom || !approved.effectiveTo || !approved.rate
      || Number(approved.rate) !== Number(event.fxRate)) {
      throw new Error('Cashflow entry rate is not approved for the payment date.');
    }
  }
  return { ...identity,witnessDigest,cashReportVerified:true,businessWrites:0 };
}
