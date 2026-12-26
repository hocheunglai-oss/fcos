import test from 'node:test';
import assert from 'node:assert/strict';
import { deploymentRequestSafety } from '../api/_deploymentReadOnly.js';
import { deploymentHeader, relayLiveMarketCron, relayLiveReportCron } from '../api/_marketCronIngress.js';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';

const origin = new URL(FCOS_CONNECTION_POLICY.attestation.endpoint).origin;
const path = '/api/functions/marketReportDriveSyncCron';
const env = { VERCEL_ENV: 'production', VERCEL_URL: 'fcos-example.vercel.app', VERCEL_DEPLOYMENT_ID: 'dpl_active', CRON_SECRET: 'fixture-only' };
const headers = { host: env.VERCEL_URL, authorization: 'Bearer fixture-only' };
const req = { method: 'GET', url: path, headers };
const tryRelay = (request, environment, fetchImpl) => relayLiveMarketCron(request, {
  env: environment, safety: deploymentRequestSafety(request,environment), fetchImpl, report: () => {},
});

test('only the authenticated generated domain of the live deployment relays the Market cron', async () => {
  const requests = [];
  const native = {...req, url:path+'?name=marketReportDriveSyncCron'};
  const runtime = {...env, VERCEL: '1', VERCEL_ENV: undefined, VERCEL_URL: undefined};
  const result = await tryRelay(native, runtime, async (url, init) => {
    requests.push({ url: String(url), init });
    return requests.length === 1
      ? new Response('{}', { headers: { [deploymentHeader]: 'dpl_active' } })
      : new Response('{"importedCount":2}');
  });
  assert.deepEqual(requests.map(r => r.url), [origin + '/api/release-identity', origin + path]);
  assert.equal(requests[0].init.headers, undefined);
  assert.deepEqual(requests[1].init.headers, { authorization: headers.authorization, [deploymentHeader]: 'dpl_active' });
  assert.ok(requests.every(r => r.init.redirect === 'error'));
  assert.deepEqual(await result.json(), { importedCount: 2 });
  assert.equal(deploymentRequestSafety(req,env).readOnly, true);
});

test('preview, explicit read-only, forged authority, wrong paths and unauthenticated calls cannot relay', async () => {
  const unexpected = async () => assert.fail('network access before authority established');
  for (const [request, environment] of [
    [req, {...env, VERCEL_ENV:'preview'}], [req, {...env, FCOS_ENABLE_READ_ONLY_CI:'true'}],
    [req, {...env, VERCEL_DEPLOYMENT_ID:undefined}], [{...req, method:'POST'}, env],
    [{...req, url:'/api/functions/emailRouterMaintenanceCron'}, env], [{...req, headers:{...headers,authorization:'Bearer different'}}, env],
    [{...req, headers:{...headers, [deploymentHeader]:'dpl_active'}}, env],
    [{...req, headers:{...headers, 'x-forwarded-host':'example.com'}}, env],
    [{...req, headers:{...headers, host:'fcos-other.example.com'}}, env],
  ]) assert.equal(await tryRelay(request,environment,unexpected), null);
});

test('unpromoted, stale and unavailable deployment identity cannot trigger the canonical job', async () => {
  for (const identity of [
    () => new Response('{}', { headers:{ [deploymentHeader]:'dpl_other' } }),
    () => new Response('{}'),
    () => new Response('{}',{status:503,headers:{[deploymentHeader]:'dpl_active'}}),
  ]) {
    let calls = 0;
    assert.equal(await tryRelay(req,env,async (url, init) => {
      calls += 1;
      assert.equal(String(url),origin+'/api/release-identity');
      assert.equal(init.headers,undefined);
      return identity();
    }),null);
    assert.equal(calls,1);
  }
});

test('Release List schedule can reach only the current live deployment with cron authority', async () => {
  const url = '/api/functions/releaseListSyncCron';
  const relay = (request, fetchImpl) => relayLiveReportCron('releaseListSyncCron', request, {
    env, safety:deploymentRequestSafety(request,env), fetchImpl, report:()=>{},
  });
  assert.equal(await relay({...req,url,headers:{host:env.VERCEL_URL}},assert.fail),null);
  assert.equal(await relay({...req,url},async()=>Response.json({}, {headers:{[deploymentHeader]:'dpl_other'}})),null);
  const seen = [];
  await relay({...req,url}, async endpoint => {
    seen.push(String(endpoint));
    return Response.json({}, {headers:{[deploymentHeader]:env.VERCEL_DEPLOYMENT_ID}});
  });
  assert.deepEqual(seen,[origin+'/api/release-identity',origin+url]);
});

test('renewal scheduler relays only for the authenticated live Contract Register', async () => {
  const name = 'termsReviewCron';
  const url = '/api/functions/' + name;
  const enabled = { ...env, FCOS_CONTRACT_REGISTER: 'enabled' };
  const relay = (request, runtime, fetchImpl) => relayLiveReportCron(name, request, {
    env: runtime, safety: deploymentRequestSafety(request, runtime), fetchImpl, report: () => {},
  });
  const scheduled = { ...req, url: url + '?name=' + name };
  const calls = [];
  const simulate = async (endpoint, options) => {
    calls.push([String(endpoint), options.headers]);
    return Response.json({}, { headers: { [deploymentHeader]: env.VERCEL_DEPLOYMENT_ID } });
  };
  await relay(scheduled, enabled, simulate);
  assert.deepEqual(calls, [
    [origin + '/api/release-identity', undefined],
    [origin + url, { authorization: headers.authorization, [deploymentHeader]: env.VERCEL_DEPLOYMENT_ID }],
  ]);
  for (const [request, runtime] of [
    [scheduled, env], [scheduled, { ...enabled, VERCEL_ENV: 'preview' }],
    [scheduled, { ...enabled, FCOS_ENABLE_READ_ONLY_CI: 'true' }],
    [{ ...scheduled, headers: { host: env.VERCEL_URL } }, enabled],
    [{ ...scheduled, headers: { ...headers, [deploymentHeader]: 'dpl_active' } }, enabled],
    [{ ...scheduled, method: 'POST' }, enabled], [req, enabled],
  ]) assert.equal(await relay(request, runtime, assert.fail), null);
  assert.equal(await relay(scheduled, enabled, async () =>
    Response.json({}, { headers: { [deploymentHeader]: 'dpl_other' } })), null);
});
