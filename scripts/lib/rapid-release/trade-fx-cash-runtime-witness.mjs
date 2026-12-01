import assert from 'node:assert/strict';
import { parseDocument } from 'htmlparser2';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';

const org = fcosSalesforceEnvironment('production');
const orgOrigin = new URL(org.instanceUrl).origin;
const salesforceId = /^[a-zA-Z0-9]{18}$/u;
const cutoffDate = /^(?!0000)\d{4}-\d{2}-\d{2}$/u;
const apiVersionPattern = /^v[1-9][0-9]\.0$/u;

function child(node, name) {
  const matches = node.children.filter(entry => entry.type === 'tag' && entry.name.split(':').at(-1) === name);
  assert.equal(matches.length, 1);
  return matches[0];
}

function readText(node, name) {
  const field = child(node,name);
  assert.equal(field.children.length,1);
  assert.equal(field.children[0].type,'text');
  return field.children[0].data.trim();
}

function verifyRuntimeActor(xml, actorId) {
  assert.ok(typeof xml === 'string' && xml.length <= 100_000 && !/<!DOCTYPE|<!ENTITY/iu.test(xml));
  const envelope = child(parseDocument(xml, { xmlMode:true, decodeEntities:true }), 'Envelope');
  const result = child(child(child(envelope,'Body'),'getUserInfoResponse'),'result');
  const orgId = readText(result,'organizationId');
  const actual = readText(result,'userId');
  assert.ok([org.orgId,org.orgId.slice(0,15)].includes(orgId));
  assert.ok([actorId,actorId.slice(0,15)].includes(actual));
}

function escapeXml(value) {
  return value.replace(/[<>&"']/gu, char => ({ '<':'&lt;', '>':'&gt;', '&':'&amp;', '"':'&quot;', "'":'&apos;' })[char]);
}

async function readOnlyRuntimeQuery(session, runtimeActorId, fetchImpl) {
  const { instanceUrl, accessToken, apiVersion } = session;
  assert.equal(instanceUrl.replace(/\/$/u,''),orgOrigin);
  assert.match(apiVersion,apiVersionPattern);
  assert.match(runtimeActorId,/^005[a-zA-Z0-9]{15}$/u);
  assert.ok(typeof accessToken === 'string' && accessToken.length > 0 && accessToken.length <= 4096);
  const request = async (path, options) => {
    const response = await fetchImpl(new URL(path,orgOrigin),{
      ...options, redirect:'error', credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(12_000),
    });
    assert.equal(response.status,200);
    return response;
  };
  const soap = await request('/services/Soap/u/'+apiVersion.slice(1),{
    method:'POST',
    headers:{ 'content-type':'text/xml; charset=UTF-8', SOAPAction:'getUserInfo' },
    body:'<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:u="urn:partner.soap.sforce.com">'
      +'<s:Header><u:SessionHeader><u:sessionId>'+escapeXml(accessToken)+'</u:sessionId></u:SessionHeader></s:Header>'
      +'<s:Body><u:getUserInfo/></s:Body></s:Envelope>',
  });
  verifyRuntimeActor(await soap.text(),runtimeActorId);
  return async query => {
    const response = await request('/services/data/'+apiVersion+'/query/?q='+encodeURIComponent(query),{
      method:'GET', headers:{ Authorization:'Bearer '+accessToken },
    });
    return response.json();
  };
}

// Mirrors the exact report projection in 8fc63119. The deliberately empty
// predicate tests selectability without retrieving a live payment.
const readinessQuery = [
  'SELECT Id, Payment_Date__c, Direction__c, Kind__c, Currency__c, Cash_HKD_Amount__c, Cash_USD_Amount__c,',
  'FX_Valuation_Basis__c, FX_Native_Currency__c, Cash_Native_Amount__c, FX_Rate__c, FX_Revision__c,',
  '(SELECT Id, Cash_Event__c, Event_Key__c, Original_Fingerprint__c, Completion_Fingerprint__c,',
  'Cash_USD_Amount__c, Rate_Id__c, Rate__c, Effective_From__c, Effective_To__c FROM CashValuations__r LIMIT 2)',
  'FROM Trade_Cash_Event__c WHERE Id = null LIMIT 1',
].join(' ');

export async function collectTradeFxCashQueryReadiness({ session, runtimeActorId, fetchImpl = fetch }) {
  try {
    const queryRuntime = await readOnlyRuntimeQuery(session,runtimeActorId,fetchImpl);
    const result = await queryRuntime(readinessQuery);
    assert.ok(result.done === true && result.totalSize === 0 && !result.nextRecordsUrl);
    assert.deepEqual(result.records,[]);
    return { orgId:org.orgId, actorId:runtimeActorId, completeEmptyProjection:true, businessWrites:0 };
  } catch {
    throw new Error('TRADE_FX_CASH_QUERY_READINESS_UNVERIFIED');
  }
}

/** The protected caller supplies one live application session and a reviewed event by exact ID. */
export async function collectTradeFxCashRuntimeWitness({ session, expected, fetchImpl = fetch }) {
  try {
    const { event, runtimeActorId } = expected;
    for (const id of [event.id,event.ownerId,event.childId,runtimeActorId]) assert.match(id,salesforceId);
    assert.ok(runtimeActorId.startsWith('005') && event.ownerId.startsWith('005') && runtimeActorId !== event.ownerId);
    assert.match(event.paymentDate,cutoffDate);
    assert.equal(new Date(event.paymentDate+'T00:00:00Z').toISOString().slice(0,10),event.paymentDate);
    assert.ok(['Buy','Sell'].includes(event.direction));
    const queryRuntime = await readOnlyRuntimeQuery(session,runtimeActorId,fetchImpl);
    const query = 'SELECT Id, OwnerId, Payment_Date__c, Direction__c, (SELECT Id, Cash_Event__c FROM CashValuations__r LIMIT 2)'
      + " FROM Trade_Cash_Event__c WHERE Id = '"+event.id+"' LIMIT 2";
    const data = await queryRuntime(query);
    assert.ok(data.done === true && data.totalSize === 1 && data.records?.length === 1 && !data.nextRecordsUrl);
    const [record] = data.records;
    assert.deepEqual([record.Id,record.OwnerId,record.Payment_Date__c,record.Direction__c],
      [event.id,event.ownerId,event.paymentDate,event.direction]);
    const valuations = record.CashValuations__r;
    assert.ok(valuations?.done === true && valuations.totalSize === 1 && valuations.records?.length === 1 && !valuations.nextRecordsUrl);
    assert.deepEqual([valuations.records[0].Id,valuations.records[0].Cash_Event__c],[event.childId,event.id]);
    return {
      orgId:org.orgId, actorId:runtimeActorId, done:true, hasRequiredReadGrant:true, businessWrites:0,
      scope:{ fromDate:event.paymentDate, toDate:event.paymentDate, direction:event.direction },
      rows:[{ id:record.Id, ownerId:record.OwnerId, paymentDate:record.Payment_Date__c, direction:record.Direction__c,
        valuations:[{ id:valuations.records[0].Id, parentId:valuations.records[0].Cash_Event__c }] }],
    };
  } catch {
    throw new Error('TRADE_FX_CASH_RUNTIME_WITNESS_UNVERIFIED');
  }
}
