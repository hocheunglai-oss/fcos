import { createHash } from 'node:crypto';
import { parseDocument } from 'htmlparser2';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { publicReleaseIdentity } from './release-identity.js';
import { marketCronDeploymentId } from './_marketCronIngress.js';
import { getAccessToken, getInstanceUrl, getApiVersion } from './_salesforce.js';
import { salesforceUserInfoEnvelope } from './_salesforceCurrency.js';
import { tradeCashReadinessPath } from './_tradeCashValuationReportService.js';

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

/** Internal signed release probe. Uses one exact application session, returns no record fields. */
export async function verifyTradeFxApplicationRuntime(payload, {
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
  async function read(path, options) {
    const response = await fetchImpl(new URL(path,nativeOrigin), {
      ...options, redirect:'error', credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(12_000),
    });
    if (response.status !== 200) throw new Error('Native verification read was refused.');
    return response;
  }
  const identity = await read('/services/Soap/u/'+version.slice(1),{
    method:'POST', headers:{ 'content-type':'text/xml; charset=UTF-8', SOAPAction:'getUserInfo' }, body:salesforceUserInfoEnvelope(token),
  });
  if (runtimeActorHash(await identity.text()) !== payload.actorHash) throw new Error('Reporting Salesforce actor changed.');
  const query = await read('/services/data/'+version+tradeCashReadinessPath(),{
    method:'GET', headers:{ Authorization:'Bearer '+token },
  });
  const result = await query.json();
  if (result.done !== true || result.totalSize !== 0 || !Array.isArray(result.records) || result.records.length !== 0
      || result.nextRecordsUrl) throw new Error('Exact empty reporting projection could not be verified.');
  return { deploymentId, buildId, commit, orgId:nativeOrg.orgId, actorHash:payload.actorHash,
    completeEmptyProjection:true, businessWrites:0 };
}
