import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { createTradeFxReportingClient, STAFF_PAYMENT_REPORT_PATH } from '../api/_tradeFxReportingSalesforce.js';
import { verifyTradeFxApplicationRuntime } from '../api/_tradeFxReleaseReadiness.js';

const org=fcosSalesforceEnvironment('production');
const user='005000000000001AAA';
const actorHash=createHash('sha256').update(user.slice(0,15)).digest('hex');
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const env={
  FCOS_TRADE_FX_DEDICATED_REPORTER:'true',
  FCOS_TRADE_FX_REPORTER_CLIENT_ID:'reporter-only-client',
  FCOS_TRADE_FX_REPORTER_USERNAME:'reporter@example.invalid',
  FCOS_TRADE_FX_REPORTER_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'}),
  FCOS_TRADE_FX_REPORTER_ACTOR_HASH:actorHash,
};
const userInfo=(actor=user,orgId=org.orgId)=>'<Envelope><Body><getUserInfoResponse><result>'+
  `<organizationId>${orgId}</organizationId><userId>${actor}</userId></result></getUserInfoResponse></Body></Envelope>`;
const query='/query/?q=SELECT%20Id%20FROM%20Trade_Cash_Event__c';
const empty={done:true,totalSize:0,records:[]};
function fixture({ configuration=env, responseOrg=org.instanceUrl, identity=userInfo(), firstQueryExpired=false }={}) {
  const calls=[];
  let tokenCount=0, queries=0;
  const client=createTradeFxReportingClient({env:configuration,apiVersion:()=> 'v67.0',fetchImpl:async(raw,options)=>{
    const url=new URL(raw);
    calls.push([url.origin,url.pathname,options.method]);
    assert.equal(options.redirect,'error');
    if(url.hostname==='login.salesforce.com'){
      assert.equal(url.pathname,'/services/oauth2/token');
      assert.equal(options.method,'POST');
      const claim=JSON.parse(Buffer.from(options.body.get('assertion').split('.')[1],'base64url'));
      assert.deepEqual([claim.iss,claim.sub,claim.aud],[env.FCOS_TRADE_FX_REPORTER_CLIENT_ID,env.FCOS_TRADE_FX_REPORTER_USERNAME,url.origin]);
      return {ok:true,json:async()=>({access_token:'reporter-session-'+ ++tokenCount,instance_url:responseOrg})};
    }
    assert.equal(url.origin,org.instanceUrl);
    if(url.pathname.startsWith('/services/Soap/')){
      assert.equal(options.headers.SOAPAction,'getUserInfo');
      assert.match(options.body,/reporter-session-/u);
      return {status:200,text:async()=>identity};
    }
    assert.equal(options.method,'GET');
    assert.match(options.headers.authorization,/^Bearer reporter-session-/u);
    if (url.pathname===STAFF_PAYMENT_REPORT_PATH) return {status:200,json:async()=>({ok:true,version:1,records:[]})};
    if(firstQueryExpired && ++queries===1) return {status:401};
    return {status:200,json:async()=>empty};
  }});
  return {client,calls};
}

test('uses and caches the verified reporter session separately from the existing integration',async()=>{
  const {client,calls}=fixture();
  assert.deepEqual(await Promise.all([client.actorHash(),client.request(query),client.request(query)]),[actorHash,empty,empty]);
  assert.equal(calls.filter(([host])=>host==='https://login.salesforce.com').length,1);
  assert.equal(calls.filter(([,path])=>path.startsWith('/services/Soap/')).length,1);
  assert.equal(calls.filter(([,path,method])=>path==='/services/data/v67.0/query/'&&method==='GET').length,2);
});

test('rejects foreign org, wrong actor and incomplete configuration before any report read',async()=>{
  for(const fixtureOptions of [
    {responseOrg:'https://example.invalid'},
    {identity:userInfo('005000000000002AAA')},
    {identity:userInfo(user,'00D000000000001AAA')},
    {configuration:{...env,FCOS_TRADE_FX_REPORTER_PRIVATE_KEY:''}},
    {configuration:{...env,FCOS_TRADE_FX_REPORTER_USERNAME:org.username}},
  ]){
    const {client,calls}=fixture(fixtureOptions);
    await assert.rejects(client.request(query),{code:'TRADE_CASH_REPORT_SALESFORCE_SCOPE'});
    assert.ok(!calls.some(([,path])=>path.startsWith('/services/data/')));
  }
});

test('rejects out-of-scope Salesforce endpoints and writes before authenticating',async()=>{
  const {client,calls}=fixture();
  for(const path of ['/sobjects/Account/', '/sobjects/Trade_Cash_Event__c/', '//other.test/query/', '/query/../sobjects/']) {
    await assert.rejects(client.request(path));
  }
  await assert.rejects(client.request(query,{method:'POST'}));
  assert.deepEqual(calls,[]);
});

test('refreshes only the dedicated session once after an expired read',async()=>{
  const {client,calls}=fixture({firstQueryExpired:true});
  assert.deepEqual(await client.request(query),empty);
  assert.equal(calls.filter(([host])=>host==='https://login.salesforce.com').length,2);
});

test('signed verification uses the reporter and fails closed on actor mismatch',async()=>{
  const {client,calls}=fixture();
  const runtime={...env,FCOS_ENABLE_TRADE_FX_RANGES:'true',FCOS_ENABLE_TRADE_CASH_COMPLETION_READ:'true',
    VERCEL_ENV:'production',VERCEL_DEPLOYMENT_ID:'dpl_fixtureReporter'};
  const payload={deploymentId:runtime.VERCEL_DEPLOYMENT_ID,buildId:'exact',actorHash};
  const options={env:runtime,reportingClient:client,buildIdentity:()=>({commit:'a'.repeat(40),buildId:'exact'}),
    accessToken:()=>assert.fail('The general integration must not provide the reporter token')};
  await assert.rejects(verifyTradeFxApplicationRuntime({...payload,actorHash:'a'.repeat(64)},options),/actor changed/u);
  assert.ok(!calls.some(([,path])=>path.startsWith('/services/data/')));
  const proof=await verifyTradeFxApplicationRuntime(payload,options);
  assert.equal(proof.actorHash,actorHash);
  assert.equal(proof.completeEmptyProjection,true);
  assert.equal(proof.businessWrites,0);
});

test('staff Payment projection uses a fixed GET path and is included in signed runtime readiness',async()=>{
  const {client,calls}=fixture();
  await assert.rejects(client.request(STAFF_PAYMENT_REPORT_PATH+'?fromDate=2026-11-01&toDate=2026-11-30&id=123'));
  await assert.rejects(client.request(STAFF_PAYMENT_REPORT_PATH+'?fromDate=2026-11-01&toDate=2026-11-30',{method:'POST'}));
  assert.deepEqual(calls,[]);
  const runtime={...env,FCOS_ENABLE_TRADE_FX_RANGES:'true',FCOS_ENABLE_TRADE_CASH_COMPLETION_READ:'true',
    FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ:'true',VERCEL_ENV:'production',VERCEL_DEPLOYMENT_ID:'dpl_fixtureStaffReporter'};
  const payload={deploymentId:runtime.VERCEL_DEPLOYMENT_ID,buildId:'exact',actorHash};
  const result=await verifyTradeFxApplicationRuntime(payload,{env:runtime,reportingClient:client,
    buildIdentity:()=>({commit:'a'.repeat(40),buildId:'exact'})});
  assert.equal(result.completeEmptyProjection,true);
  assert.deepEqual(calls.at(-1),[org.instanceUrl,STAFF_PAYMENT_REPORT_PATH,'GET']);
});
