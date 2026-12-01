import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { handleSalesforceCompanyFx, parseSalesforceCompanyFxPayload, salesforceCompanyFxSignature } from '../api/_salesforceCompanyFx.js';
import { verifyTradeFxApplicationRuntime } from '../api/_tradeFxReleaseReadiness.js';

const now=Date.parse('2026-12-02T01:15:00.000Z');
const org=fcosSalesforceEnvironment('production');
const actor='005000000000001AAA';
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const payload={version:3,purpose:'reporting-readiness',deploymentId:'dpl_Test1',buildId:'fcos-exact-proof',
  actorHash:createHash('sha256').update(actor.slice(0,15)).digest('hex')};
const env={FCOS_ENABLE_SALESFORCE_COMPANY_FX:'true',FCOS_ENABLE_TRADE_FX_RANGES:'true',FCOS_ENABLE_TRADE_CASH_COMPLETION_READ:'true',
  FCOS_ENABLE_TRADE_FX_RUNTIME_PROOF:'true',SALESFORCE_COMPANY_FX_ENVIRONMENT:'production',
  SALESFORCE_COMPANY_FX_SIGNING_PUBLIC_KEY:publicKey.export({type:'spki',format:'pem'}),
  VERCEL_ENV:'production',VERCEL_DEPLOYMENT_ID:payload.deploymentId};

function native() {
  const calls=[];
  const options={env,
    accessToken:async()=>{calls.push('session');return 'private&token';}, instanceUrl:()=>org.instanceUrl, apiVersion:()=> 'v67.0',
    buildIdentity:()=>({buildId:payload.buildId,commit:'a'.repeat(40)}),
    fetchImpl:async(url,opts)=>{
      assert.equal(url.origin,org.instanceUrl);
      assert.equal(opts.redirect,'error');
      calls.push(url.pathname);
      if (opts.method==='POST') {
        assert.equal(opts.headers.SOAPAction,'getUserInfo');
        assert.match(opts.body,/private&amp;token/);
        return {status:200,text:async()=>`<Envelope><Body><getUserInfoResponse><result>
          <organizationId>${org.orgId}</organizationId><userId>${actor}</userId>
        </result></getUserInfoResponse></Body></Envelope>`};
      }
      assert.equal(opts.method,'GET');
      assert.equal(opts.headers.Authorization,'Bearer private&token');
      assert.match(url.searchParams.get('q'),/CashValuations__r LIMIT 2\) FROM Trade_Cash_Event__c WHERE Id = null LIMIT 1$/u);
      return {status:200,json:async()=>({done:true,totalSize:0,records:[]})};
    },
  };
  return {calls,options};
}

test('uses the same application session for actor and bounded empty reporting query',async()=>{
  const x=native();
  const proof=await verifyTradeFxApplicationRuntime(payload,x.options);
  assert.deepEqual(x.calls,['session','/services/Soap/u/67.0','/services/data/v67.0/query/']);
  assert.equal(proof.completeEmptyProjection,true);
  assert.equal(proof.businessWrites,0);
  assert.doesNotMatch(JSON.stringify(proof),/private|005000000000001AAA/u);
});

test('build, deployment and runtime binding stop the native read when they mismatch',async()=>{
  const x=native();
  await assert.rejects(verifyTradeFxApplicationRuntime({...payload,deploymentId:'dpl_Other'},x.options));
  await assert.rejects(verifyTradeFxApplicationRuntime({...payload,buildId:'other-build'},x.options));
  assert.equal(x.calls.length,0);
  await assert.rejects(verifyTradeFxApplicationRuntime({...payload,actorHash:'b'.repeat(64)},x.options));
  assert.deepEqual(x.calls,['session','/services/Soap/u/67.0']);
  await assert.rejects(verifyTradeFxApplicationRuntime(payload,{...x.options,instanceUrl:()=> 'https://example.invalid'}));
  assert.deepEqual(x.calls,['session','/services/Soap/u/67.0','session']);
});

function incoming({body=JSON.stringify(payload),signedBody=body,host='fcos.fcuno.com',key='rsa',age=5000}={}) {
  const requestId='c'.repeat(32), timestamp=new Date(now-age).toISOString();
  const secret='test-company-fx-secret';
  const signature=key==='rsa'? 'rsa-sha256='+sign('RSA-SHA256',Buffer.from(timestamp+'.'+requestId+'.'+signedBody),privateKey).toString('base64')
    : 'sha256='+salesforceCompanyFxSignature({secret,timestamp,requestId,rawBody:signedBody});
  return {method:'POST',body,headers:{host,'x-salesforce-org-id':org.orgId,'x-salesforce-event-id':requestId,
    'x-salesforce-timestamp':timestamp,'x-salesforce-signature':signature}};
}

function response() {
  return {headers:new Map(),setHeader(name,value){this.headers.set(name,value);},end(text){this.value=JSON.parse(text);}};
}

test('sends a scoped redacted response through the existing native RSA callback',async()=>{
  const res=response(), x=native();
  await handleSalesforceCompanyFx(incoming(),res,{ env,now,verifyRuntime:body=>verifyTradeFxApplicationRuntime(body,x.options) });
  assert.equal(res.statusCode,200);
  assert.equal(res.value.requestId,'c'.repeat(32));
  assert.equal(res.value.version,3);
  assert.equal(res.headers.get('cache-control'),'no-store');
  assert.equal(res.value.completeEmptyProjection,true);
  assert.doesNotMatch(JSON.stringify(res.value),/private|005000000000001AAA/u);
});

for(const [name,req,options,status] of [
  ['immutable staged host',incoming({host:'fcos-abc123def-hocheunglai-6535s-projects.vercel.app'}),env,404],
  ['opt-in flag off',incoming(),{...env,FCOS_ENABLE_TRADE_FX_RUNTIME_PROOF:'false'},404],
  ['legacy HMAC key',incoming({key:'hmac'}),{...env,SALESFORCE_COMPANY_FX_SIGNING_PUBLIC_KEY:'',SALESFORCE_COMPANY_FX_SIGNING_SECRET:'test-company-fx-secret'},404],
  ['past the short probe window',incoming({age:65000}),env,404],
  ['tampered raw request',incoming({signedBody:'{}'}),env,401],
]) test('does not acquire an application session for '+name,async()=>{
  const res=response();
  await handleSalesforceCompanyFx(req,res,{env:options,now,verifyRuntime:()=>assert.fail('application session reached')});
  assert.equal(res.statusCode,status);
});

test('signed parser rejects duplicate, extra, and malformed scope fields',()=>{
  const good=JSON.stringify(payload);
  for(const body of [good.replace('{','{"version":3,'),JSON.stringify({...payload,extra:'unused'}),JSON.stringify({...payload,actorHash:'invalid'})]) {
    assert.throws(()=>parseSalesforceCompanyFxPayload(body,{allowReadiness:true}),/scope is invalid/);
  }
});

test('signed witness permits only its fixed exact payment-date scope',async()=>{
  const witness={...payload,purpose:'reporting-witness',cashEventId:'a00000000000001AAA',paymentDate:'2026-11-30',
    direction:'Sell',witnessDigest:'a'.repeat(64)};
  const res=response();
  await handleSalesforceCompanyFx(incoming({body:JSON.stringify(witness)}),res,{
    env,now,verifyRuntime:()=>assert.fail('wrong runtime-purpose handler'),
    verifyWitness:body=>{
      assert.deepEqual(body,witness);
      return {cashReportVerified:true,businessWrites:0};
    },
  });
  assert.equal(res.statusCode,200);
  assert.equal(res.value.purpose,'reporting-witness');
  for (const changed of [{cashEventId:"a0000'foreign"},{paymentDate:'2026-02-30'},{direction:'both'},{unreviewed:true}]) {
    assert.throws(()=>parseSalesforceCompanyFxPayload(JSON.stringify({...witness,...changed}),{allowReadiness:true}));
  }
});
