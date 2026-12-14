import assert from 'node:assert/strict';
import test from 'node:test';
import {verifyStagedWeeklyRuntime,weeklyRuntimeScopeDigest} from '../scripts/lib/rapid-release/nom-b-weekly-activation/runtime-smoke-evidence.mjs';

const baseUrl = 'https://fcos-approved-stage.vercel.app';
function harness() {
  const deployment = {url:baseUrl,id:'dpl_Verified',buildId:'reviewed-build',aliasAssigned:false};
  const review = {stageMode:'activation',deploymentId:deployment.id, buildId:deployment.buildId,rosterDigest:'a'.repeat(64)};
  const browser = {requestUrl:baseUrl+'/api/functions/authContext',method:'POST',
    url:baseUrl+'/api/functions/missingNomBWeeklyRuntimeProof',status:200,requests:[],disposals:0,
    headers:{'cache-control':'no-store','x-fcos-handler-mutation':'0','x-fcos-external-action':'0'},
    response:{deploymentId:deployment.id,weeklyConfigured:true,rosterMatches:true,readOnly:true,outboundAllowed:false}};
  const route = {request:()=>({url:()=>browser.requestUrl,method:()=>browser.method}),async fetch(options) {
    browser.requests.push(options);
    return {url:()=>browser.url,status:()=>browser.status,headers:()=>browser.headers,
      json:async()=>browser.response,dispose:async()=>{browser.disposals++;}};
  }};
  return {review,deployment,browser,route};
}
test('proves one exact read on the same authenticated stage without retaining the roster digest',async()=>{
  const sample=harness();
  const result=await verifyStagedWeeklyRuntime(sample);
  assert.deepEqual(result,{deploymentId:'dpl_Verified',buildId:'reviewed-build',scopeDigest:weeklyRuntimeScopeDigest(sample.review),weeklyConfigurationVerified:true,
    rosterVerified:true,readOnlyVerified:true,outboundDenied:true});
  assert.deepEqual(sample.browser.requests,[{
    url:sample.browser.url,method:'POST',maxRedirects:0,maxRetries:0,timeout:15000,
    postData:JSON.stringify({deploymentId:sample.deployment.id,rosterDigest:sample.review.rosterDigest}),
  }]);
  assert.equal(sample.browser.disposals,1);
});
for(const [name, mutate] of [
  ['an untrusted URL',s=>{s.deployment.url='https://example.invalid';}],
  ['an aliased deployment',s=>{s.deployment.aliasAssigned=true;}],
  ['the wrong staged ID',s=>{s.review.deploymentId='dpl_Other';}],
  ['the wrong build',s=>{s.review.buildId='other-build';}],
  ['a request from another origin',s=>{s.browser.requestUrl='https://other.vercel.app/api/functions/authContext';}],
  ['an unrelated request on the same origin',s=>{s.browser.requestUrl=baseUrl+'/api/functions/authContext?debug=1';}],
  ['a GET session request',s=>{s.browser.method='GET';}],
]) {
  test('rejects '+name+' before borrowing the session',async()=>{
    const sample=harness();mutate(sample);
    await assert.rejects(verifyStagedWeeklyRuntime(sample));
    assert.equal(sample.browser.requests.length,0);
  });
}
for(const [name,mutate] of [
  ['a redirect',s=>{s.browser.url='https://other.vercel.app/api/functions/missingNomBWeeklyRuntimeProof';}],
  ['an unauthorized result',s=>{s.browser.status=403;}],
  ['a cacheable proof',s=>{s.browser.headers['cache-control']='max-age=10';}],
  ['a mutation classification',s=>{s.browser.headers['x-fcos-handler-mutation']='1';}],
  ['an external action classification',s=>{s.browser.headers['x-fcos-external-action']='1';}],
  ['a different serving deployment',s=>{s.browser.response.deploymentId='dpl_Other';}],
  ['disabled configuration',s=>{s.browser.response.weeklyConfigured=false;}],
  ['a different roster',s=>{s.browser.response.rosterMatches=false;}],
  ['a writable deployment',s=>{s.browser.response.readOnly=false;}],
  ['open outbound mail',s=>{s.browser.response.outboundAllowed=true;}],
  ['any unexpected response field',s=>{s.browser.response.rosterDigest=s.review.rosterDigest;}],
]) {
  test('rejects '+name+' after one attempt and releases the response',async()=>{
    const sample=harness();mutate(sample);
    await assert.rejects(verifyStagedWeeklyRuntime(sample));
    assert.equal(sample.browser.requests.length,1);
    assert.equal(sample.browser.disposals,1);
  });
}

test('proves the exact deployment serves with weekly delivery disabled before activation',async()=>{
  const sample=harness();
  sample.review.stageMode='delivery-disabled';
  sample.browser.response.weeklyConfigured=false;
  sample.browser.response.rosterMatches=false;
  const result=await verifyStagedWeeklyRuntime(sample);
  assert.deepEqual(result,{deploymentId:'dpl_Verified',buildId:'reviewed-build',scopeDigest:weeklyRuntimeScopeDigest(sample.review),weeklyConfigurationVerified:true,
    rosterVerified:false,readOnlyVerified:true,outboundDenied:true});
});

for(const field of ['weeklyConfigured','rosterMatches','outboundAllowed']) {
  test('delivery-disabled mode refuses unexpected '+field,async()=>{
    const sample=harness();
    sample.review.stageMode='delivery-disabled';
    sample.browser.response.weeklyConfigured=false;
    sample.browser.response.rosterMatches=false;
    sample.browser.response[field]=true;
    await assert.rejects(verifyStagedWeeklyRuntime(sample));
    assert.equal(sample.browser.requests.length,1);
    assert.equal(sample.browser.disposals,1);
  });
}

test('an unknown stage mode cannot use the browser session',async()=>{
  const sample=harness();
  sample.review.stageMode='other';
  await assert.rejects(verifyStagedWeeklyRuntime(sample));
  assert.equal(sample.browser.requests.length,0);
});
