import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPair, SignJWT } from 'jose';
import { createStaffPaymentReadinessHandler } from '../api/internal/staff-payment-readiness.js';

const { publicKey, privateKey } = await generateKeyPair('RS256');
const issuer = 'https://token.actions.githubusercontent.com';
const env = {
  VERCEL: '1', VERCEL_ENV: 'production', VERCEL_URL: 'fcos-candidate.vercel.app', VERCEL_DEPLOYMENT_ID: 'dpl_Candidate',
  FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ: 'true', FCOS_STAFF_PAYMENT_WORKFLOW_SHA: 'a'.repeat(40),
  FCOS_STAFF_PAYMENT_MANIFEST_HASH: 'b'.repeat(64), FCOS_TRADE_FX_REPORTER_ACTOR_HASH: 'c'.repeat(64),
};
const body = { version: 1, purpose: 'staff-payment-readiness', deploymentId: 'dpl_Candidate',
  buildId: 'd'.repeat(64), manifestHash: env.FCOS_STAFF_PAYMENT_MANIFEST_HASH };
const audience = `fcos:${body.purpose}:${body.deploymentId}:${body.buildId}:${body.manifestHash}`;
const claims = {
  iss: issuer, aud: audience, sub: 'repo:hocheunglai-oss/fcos:environment:fcos-production-release',
  repository: 'hocheunglai-oss/fcos', repository_id: '1278654816', repository_owner_id: '265701760',
  actor_id: '265701760', environment: 'fcos-production-release', workflow_sha: env.FCOS_STAFF_PAYMENT_WORKFLOW_SHA,
  workflow_ref: 'hocheunglai-oss/fcos/.github/workflows/fcos-rapid-release.yml@refs/heads/main',
  event_name: 'workflow_dispatch', ref: 'refs/heads/main',
};

async function invoke(options = {}) {
  const calls = [];
  const token = await new SignJWT({ ...claims, ...options.claims })
    .setProtectedHeader({ alg: 'RS256' }).setIssuedAt().setNotBefore('0s ago')
    .setExpirationTime(options.expiry || '2m').sign(privateKey);
  const req = { method: options.method || 'POST', headers: {
    host: options.host || env.VERCEL_URL, ...(options.noBearer ? {} : { authorization: 'Bearer ' + token }),
  }, body: { ...body, ...options.body } };
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(data) { this.body = data; } };
  const handler = createStaffPaymentReadinessHandler({ env: { ...env, ...options.env }, signingKeys: publicKey,
    buildIdentity: () => ({ buildId: body.buildId }),
    reportingClient: {
      async actorHash() { return options.actorHash || env.FCOS_TRADE_FX_REPORTER_ACTOR_HASH; },
      async request(path, fields) { calls.push(['positive', path, fields.method]); return options.report || { ok: true, version: 1, records: [] }; },
    },
    async fetchImpl(url, init) { calls.push(['negative', url.pathname + url.search, init.method, init.headers]);
      return { status: options.negativeHttp || 401 }; },
  });
  await handler(req, res);
  return { res, calls };
}

test('only the exact protected workflow obtains a receipt for two bounded GETs with no returned rows', async () => {
  const path = '/services/apexrest/fcos/trade-fx/staff-payment-report?fromDate=2099-01-01&toDate=2099-01-01';
  for (const sub of [claims.sub, 'repo:hocheunglai-oss@265701760/fcos@1278654816:environment:fcos-production-release']) {
    const { res, calls } = await invoke({ claims: { sub } });
    assert.equal(res.code, 200);
    assert.deepEqual(calls, [['positive', path, 'GET'], ['negative', path, 'GET', undefined]]);
    assert.deepEqual(res.body, { ...body, ok: true, orgId: '00D2x000000Ei4oEAC',
      reportingActorHash: env.FCOS_TRADE_FX_REPORTER_ACTOR_HASH, positiveHttp: 200, negativeHttp: 401,
      returnedRows: 0, businessWrites: 0 });
  }
});

test('wrong host, build, release, token identity or lifetime stops before either Salesforce GET', async () => {
  for (const [options, status] of [
    [{ method: 'GET' }, 405], [{ host: 'fcos.fcuno.com' }, 404], [{ host: 'another.vercel.app' }, 404],
    [{ body: { deploymentId: 'dpl_Other' } }, 404], [{ body: { buildId: 'e'.repeat(64) } }, 404],
    [{ body: { manifestHash: 'e'.repeat(64) } }, 404], [{ body: { fromDate: '2026-08-01' } }, 404],
    [{ env: { FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ: 'false' } }, 404],
    [{ noBearer: true }, 401], [{ claims: { aud: 'not-this-stage' } }, 401], [{ claims: { repository_id: '999' } }, 401],
    [{ claims: { workflow_sha: 'e'.repeat(40) } }, 401], [{ claims: { environment: 'fcos-hosted-preview' } }, 401],
    [{ claims: { actor_id: '999' } }, 401], [{ expiry: '8m' }, 401],
  ]) {
    const { res, calls } = await invoke(options);
    assert.equal(res.code, status);
    assert.deepEqual(calls, []);
  }
});

test('incomplete positive reads, unexpected data or negative-access mismatches produce no receipt or business rows', async () => {
  for (const options of [
    { report: { ok: true, version: 1, records: [{ Amount__c: 1 }] } }, { report: { ok: false } },
    { actorHash: 'e'.repeat(64) }, { negativeHttp: 200 },
  ]) {
    const { res } = await invoke(options);
    assert.equal(res.code, 502);
    assert.deepEqual(res.body, { ok: false });
  }
});
