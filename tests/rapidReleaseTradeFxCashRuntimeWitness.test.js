import test from 'node:test';
import assert from 'node:assert/strict';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { collectTradeFxCashQueryReadiness, collectTradeFxCashRuntimeWitness } from '../scripts/lib/rapid-release/trade-fx-cash-runtime-witness.mjs';
import { fixture } from './helpers/tradeFxCanonicalActivation.js';

const org = fcosSalesforceEnvironment('production');
function transport() {
  const { expected } = fixture();
  const { event, runtimeActorId } = expected;
  const session = { instanceUrl:org.instanceUrl, accessToken:'synthetic&token', apiVersion:'v64.0' };
  const native = { done:true,totalSize:1,records:[{
    Id:event.id,OwnerId:event.ownerId,Payment_Date__c:event.paymentDate,Direction__c:event.direction,
    CashValuations__r:{done:true,totalSize:1,records:[{Id:event.childId,Cash_Event__c:event.id}]},
  }] };
  const calls = [];
  let actor = runtimeActorId;
  let orgId = org.orgId;
  let injectDoctype = false;
  const fetchImpl = async (url, options) => {
    calls.push(url.pathname);
    assert.equal(url.origin,new URL(org.instanceUrl).origin);
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    if (url.pathname.endsWith('/64.0')) {
      assert.equal(options.method,'POST');
      assert.equal(options.headers.SOAPAction,'getUserInfo');
      assert.match(options.body,/synthetic&amp;token/);
      return { status:200,text:async()=> (injectDoctype ? '<!DOCTYPE sample>' : '') + `<p:Envelope><p:Body>
        <getUserInfoResponse><result><userId>${actor}</userId><organizationId>${orgId}</organizationId></result>
        </getUserInfoResponse></p:Body></p:Envelope>` };
    }
    assert.equal(options.method,'GET');
    assert.equal(options.headers.Authorization,'Bearer '+session.accessToken);
    const query=url.searchParams.get('q');
    if (query.endsWith('WHERE Id = null LIMIT 1')) {
      assert.match(query,/Cash_Native_Amount__c/);
      assert.match(query,/Effective_To__c FROM CashValuations__r LIMIT 2/);
      return { status:200,json:async()=>native.readiness };
    }
    assert.match(query,new RegExp("WHERE Id = '"+event.id+"' LIMIT 2$"));
    return { status:200,json:async()=>native };
  };
  return { expected,session,native,calls,args:{ session,expected,fetchImpl },
    setActor:value=>{actor=value;},setOrgId:value=>{orgId=value;},injectDoctype:()=>{injectDoctype=true;} };
}

test('reads one exact cash event and valuation with the same verified runtime session',async()=>{
  const { args,calls }=transport();
  const evidence=await collectTradeFxCashRuntimeWitness(args);
  assert.deepEqual(evidence,fixture().report);
  assert.deepEqual(calls,['/services/Soap/u/64.0','/services/data/v64.0/query/']);
  assert.doesNotMatch(JSON.stringify(evidence),/synthetic/);
});

const reject=/TRADE_FX_CASH_RUNTIME_WITNESS_UNVERIFIED/;
for (const [label,change] of [
  ['foreign Salesforce server',x=>{ x.session.instanceUrl='https://example.invalid'; }],
  ['invalid query witness',x=>{ x.expected.event.id="malformed'id"; }],
  ['same-owner payment',x=>{ x.expected.event.ownerId=x.expected.runtimeActorId; }],
]) test('rejects '+label+' before the session is sent',async()=>{
  const x=transport();change(x);
  await assert.rejects(collectTradeFxCashRuntimeWitness(x.args),reject);
  assert.deepEqual(x.calls,[]);
});

for (const [label,change] of [
  ['operator substituted for runtime user',x=>x.setActor('005000000000003AAA')],
  ['sandbox org',x=>x.setOrgId(fcosSalesforceEnvironment('devee').orgId)],
  ['untrusted SOAP doctype',x=>x.injectDoctype()],
]) test('rejects '+label+' before querying the cash record',async()=>{
  const x=transport();change(x);
  await assert.rejects(collectTradeFxCashRuntimeWitness(x.args),reject);
  assert.equal(x.calls.length,1);
});

for (const [label,change] of [
  ['unavailable valuation child',x=>{x.native.records[0].CashValuations__r=null;}],
  ['partial query response',x=>{x.native.done=false;}],
  ['valuation linked to different parent',x=>{x.native.records[0].CashValuations__r.records[0].Cash_Event__c='a00000000000003AAA';}],
]) test('rejects '+label,async()=>{
  const x=transport();change(x);
  await assert.rejects(collectTradeFxCashRuntimeWitness(x.args),reject);
  assert.equal(x.calls.length,2);
});

test('proves report field access with an empty native query and no financial record read',async()=>{
  const x=transport();
  x.native.readiness={done:true,totalSize:0,records:[]};
  const evidence=await collectTradeFxCashQueryReadiness({...x.args,runtimeActorId:x.expected.runtimeActorId});
  assert.deepEqual(evidence,{orgId:org.orgId,actorId:x.expected.runtimeActorId,completeEmptyProjection:true,businessWrites:0});
  assert.equal(x.calls.length,2);
  for (const readiness of [
    {done:false,totalSize:0,records:[]},
    {done:true,totalSize:1,records:[{Id:'unexpected'}]},
    {done:true,totalSize:0,records:[],nextRecordsUrl:'/unbounded'},
  ]) {
    x.native.readiness=readiness;
    await assert.rejects(collectTradeFxCashQueryReadiness({...x.args,runtimeActorId:x.expected.runtimeActorId}),
      /TRADE_FX_CASH_QUERY_READINESS_UNVERIFIED/);
  }
});
