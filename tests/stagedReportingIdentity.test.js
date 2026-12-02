import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { readOnlyCiProfile } from '../api/_readOnlyCiAccess.js';
import { stagedReportingIdentity } from '../api/_stagedReportingIdentity.js';

const production = fcosSalesforceEnvironment('production');
const userId = '005000000000001AAA';
const deploymentId = 'dpl_Mocked1';
const host = 'fcos-mocked.vercel.app';
const profile = readOnlyCiProfile({ active: false });
const challenge = 'a'.repeat(32);
const req = { method: 'POST', headers: { 'x-fcos-salesforce-actor-challenge': challenge } };
const orgResponse = (orgId = production.orgId, extra = '') => '<Envelope><Body><getUserInfoResponse><result>'
  + '<organizationId>' + orgId + '</organizationId><userId>' + userId + '</userId>' + extra
  + '</result></getUserInfoResponse></Body></Envelope>';
function setup(xml = orgResponse()) {
  const calls = [];
  return { calls, dependencies: {
    env: { VERCEL_URL: host, VERCEL_DEPLOYMENT_ID: deploymentId },
    safety: { hostname: host, reason: 'noncanonical_or_unknown_host', readOnly: true, canonical: false },
    identity: () => ({ buildId: 'b'.repeat(64), commit: 'c'.repeat(40) }),
    authMode: () => 'jwt', instanceUrl: () => production.instanceUrl, apiVersion: () => 'v65.0',
    accessToken: async () => { calls.push('session'); return 'fixture-session'; },
    request: async (url, options) => {
      assert.equal(url.href, production.instanceUrl + '/services/Soap/u/65.0');
      assert.equal(options.headers.SOAPAction, 'getUserInfo');
      assert.equal(options.redirect, 'error');
      assert.match(options.body, /fixture-session/u);
      calls.push('identity');
      return new Response(xml);
    },
  } };
}

test('verified CI gets a proof bound to the unaliased build without raw Salesforce actor material', async () => {
  const { calls, dependencies } = setup();
  const result = await stagedReportingIdentity(req, profile, dependencies);
  assert.deepEqual(calls, ['session', 'identity']);
  assert.equal(result.actorHash, createHash('sha256').update(userId.slice(0, 15)).digest('hex'));
  assert.deepEqual([result.challenge, result.deploymentId, result.businessWrites], [challenge, deploymentId, 0]);
  assert.doesNotMatch(JSON.stringify(result), /fixture-session|005000000000001/u);
});

test('canonical, wrong-host, plain profile and malformed challenge requests do not fetch', async () => {
  const { calls, dependencies } = setup();
  await assert.rejects(stagedReportingIdentity(req, { ...profile }, dependencies), { status: 404 });
  await assert.rejects(stagedReportingIdentity(req, profile, {
    ...dependencies, safety: { ...dependencies.safety, canonical: true },
  }), { status: 404 });
  await assert.rejects(stagedReportingIdentity(req, profile, {
    ...dependencies, env: { ...dependencies.env, VERCEL_URL: 'fcos-other.vercel.app' },
  }), { status: 404 });
  await assert.rejects(stagedReportingIdentity({
    ...req, headers: { 'x-fcos-salesforce-actor-challenge': [challenge, challenge] },
  }, profile, dependencies), { status: 404 });
  assert.deepEqual(calls, []);
});

test('refuses a different Salesforce auth mode before token retrieval', async () => {
  const { dependencies, calls } = setup();
  await assert.rejects(stagedReportingIdentity(req, profile, { ...dependencies, authMode: () => 'refresh_token' }), { status: 424 });
  assert.deepEqual(calls, []);
});

test('wrong-org, duplicate and external entity envelopes fail with a redacted error', async () => {
  for (const body of [orgResponse('00D000000000001AAA'), orgResponse(production.orgId, '<userId>' + userId + '</userId>'),
    '<!DOCTYPE root SYSTEM "https://example.invalid">' + orgResponse()]) {
    await assert.rejects(stagedReportingIdentity(req, profile, setup(body).dependencies), {
      status: 424, message: 'Salesforce did not verify the staged application identity.',
    });
  }
});
