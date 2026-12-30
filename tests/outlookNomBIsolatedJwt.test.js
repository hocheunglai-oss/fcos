import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPair, exportSPKI, SignJWT } from 'jose';
import { isolatedNomBJwtScope } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-scope.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { createIsolatedNomBJwtHost, nomBProbeAudience, nomBProbeIssuer, nomBProbePath } from
  '../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-host.mjs';
import { createNomBProbeClaimStore } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-store.mjs';
import { createIsolatedNomBJwtClient } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-client.mjs';

const now = () => Date.parse('2026-12-29T12:00:00.000Z');
const hash = char => char.repeat(64);
const actor = '005000000000004AAA';
const org = '00D2x000000Ei4oEAC';
const deployment = 'dpl_IsolatedProbe';
const hostname = 'synthetic-probe.vercel.app';
const expected = { stagedDeployment: deployment, actor, org, manifestHash: hash('1') };
const { qualificationDigest } = isolatedNomBJwtScope;
const pairDigest = hash('3');
const releaseReceipt = 8929494744;
const [bodyRecord, pdfRecord] = ['a0N000000000001AAA', 'a0N000000000002AAA'];
const tuple = id => ({ recordId: id, key: hash('4'), requestHash: hash('5') });
const scope = (id = bodyRecord) => ({ action: 'probe', planHash: expected.manifestHash, pairDigest,
  sourceKind: id === bodyRecord ? 'email_body' : 'pdf_attachment', ...tuple(id) });

function privateStorage() {
  const blobs = new Map();
  let counter = 0;
  return {
    async get(path, options) {
      assert.equal(options.access, 'private');
      assert.equal(options.useCache, false);
      const blob = blobs.get(path);
      return blob ? { statusCode: 200, blob: { pathname: path, etag: blob.etag, size: Buffer.byteLength(blob.body) },
        stream: new Response(blob.body).body } : null;
    },
    async put(path, body, options) {
      assert.equal(options.access, 'private');
      assert.equal(options.addRandomSuffix, false);
      const existing = blobs.get(path);
      if (existing) assert.ok(options.allowOverwrite === true && options.ifMatch === existing.etag, 'write conflict');
      else assert.equal(options.allowOverwrite, false);
      blobs.set(path, { body, etag: '"' + ++counter + '"' });
    },
  };
}

async function harness({ breakRead = false, identityOnly, clock = now } = {}) {
  const { privateKey, publicKey } = await generateKeyPair('EdDSA');
  const env = { VERCEL: '1', VERCEL_ENV: 'production', VERCEL_URL: hostname, VERCEL_DEPLOYMENT_ID: deployment,
    FCOS_ENABLE_NOMINATION_FILING: 'false', FCOS_NOM_B_SALESFORCE_USER_ID: actor,
    FCOS_NOM_B_SALESFORCE_USERNAME: 'signed-pilot@example.test', FCOS_NOM_B_PROBE_NOMINATION_PREFIX: 'a0N',
    FCOS_NOM_B_PROBE_LIVE_DEPLOYMENT: 'dpl_9dKWa65yfGyvyqPZfAtGVUXQXhDm', FCOS_NOM_B_PROBE_PUBLIC_KEY: await exportSPKI(publicKey),
    FCOS_NOM_B_PROBE_QUALIFICATION_DIGEST: qualificationDigest, FCOS_NOM_B_PROBE_IDENTITY_ONLY: identityOnly,
    FCOS_NOM_B_PROBE_EXPIRES_AT:identityOnly === 'true' ? new Date(clock()+300_000).toISOString() : undefined };
  const calls = [];
  const claimStore = createNomBProbeClaimStore({ ...privateStorage(), storeId: 'store_PrivateTest',
    oidcToken: 'opaque.test.assertion', deployment });
  const createTransport = () => ({
    async verifyIdentity() { calls.push('jwt'); return { org, actor }; },
    async readReceiptStatus(params) {
      calls.push(params.recordId);
      if (breakRead) throw Error('provider read failed');
      return { committed: false };
    },
    async close() { calls.push('revoke'); },
  });
  const host = createIsolatedNomBJwtHost({ env, claimStore, createTransport, now:clock });
  async function request(payload, signed = payload, alterations = {}) {
    const time = clock() / 1000;
    const assertion = await new SignJWT({ qualificationDigest, releaseReceipt, scopeDigest: digest(signed), ...alterations })
      .setProtectedHeader({ alg: 'EdDSA' }).setIssuer(nomBProbeIssuer).setAudience(nomBProbeAudience)
      .setSubject(deployment).setIssuedAt(time).setExpirationTime(time + 60).sign(privateKey);
    return host(new Request('https://' + hostname + nomBProbePath, {
      method: 'POST', headers: { authorization: 'Bearer ' + assertion, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }));
  }
  return { host, request, calls, privateKey, env, claimStore, createTransport };
}

test('the isolated production runtime rejects enabled filing, ordinary Preview credentials and live deployment', async () => {
  const h = await harness();
  for (const override of [
    { FCOS_ENABLE_NOMINATION_FILING: 'true' }, { VERCEL_ENV: 'preview' },
    { VERCEL_DEPLOYMENT_ID: h.env.FCOS_NOM_B_PROBE_LIVE_DEPLOYMENT },
    { VERCEL_URL: 'fcos-hgo4knxz9-hocheunglai-6535s-projects.vercel.app' },
  ]) {
    assert.throws(() => createIsolatedNomBJwtHost({ ...h, env: { ...h.env, ...override }, now }),
      /NOM_B_HOST_RUNTIME_SCOPE_REFUSED/u);
  }
  assert.deepEqual(h.calls, []);
});

test('unsigned or altered requests never initiate Salesforce authentication and readiness opens just one JWT session', async () => {
  const h = await harness();
  const ready = await h.request({ action: 'ready', planHash: expected.manifestHash });
  assert.equal(ready.status, 200);
  const proof = await ready.json();
  assert.equal(proof.supportsScopedReceiptReadback, true);
  assert.equal(proof.sessionRevoked, true);
  assert.equal((await h.request({ action: 'ready', planHash: expected.manifestHash })).status, 409);
  assert.deepEqual(await (await h.request({ action: 'ready-receipt', planHash: expected.manifestHash })).json(), proof);
  assert.equal((await h.request(scope(pdfRecord), scope(bodyRecord))).status, 403);
  assert.equal((await h.request(scope(), scope(), { releaseReceipt: 1 })).status, 403);
  assert.equal((await h.request({ ...scope(), providerUrl: 'https://invalid.example' })).status, 403);
  assert.equal((await h.host(new Request('https://' + hostname + '/api/outlook/nomination-filing'))).status, 403);
  assert.deepEqual(h.calls, ['jwt', 'revoke']);
});

test('an identity-only host rejects valid signed fixture operations before Salesforce authentication', async () => {
  const h = await harness({ identityOnly:'true' });
  assert.equal((await h.request(scope())).status,403);
  assert.equal((await h.request({...scope(), action:'receipt'})).status,403);
  assert.deepEqual(h.calls,[]);
  assert.equal((await h.request({action:'ready',planHash:expected.manifestHash})).status,200);
  assert.equal((await h.request({action:'ready-receipt',planHash:expected.manifestHash})).status,200);
  assert.equal((await h.request({action:'ready',planHash:expected.manifestHash})).status,409);
  assert.deepEqual(h.calls,['jwt','revoke']);
});

test('raced and replayed requests can run only one JWT receipt read for a case, while recovery only rereads its receipt', async () => {
  const h = await harness();
  const responses = await Promise.all([h.request(scope()), h.request(scope())]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  assert.equal((await h.request({ ...scope(), key: hash('8') })).status, 409);
  const original = await responses.find(r => r.ok).json();
  const observed = await h.request({ ...scope(), action: 'receipt' });
  assert.deepEqual(await observed.json(), original);
  assert.deepEqual(h.calls, ['jwt', bodyRecord, 'revoke']);
  assert.equal((await h.request(scope(pdfRecord))).status, 200);
  assert.deepEqual(h.calls, ['jwt', bodyRecord, 'revoke', 'jwt', pdfRecord, 'revoke']);
});

test('a failed receipt read closes the JWT and never advances or repeats its claimed case', async () => {
  const h = await harness({ breakRead: true });
  assert.equal((await h.request(scope())).status, 409);
  assert.equal((await h.request(scope())).status, 409);
  assert.equal((await h.request({ ...scope(), action: 'receipt' })).status, 404);
  assert.deepEqual(h.calls, ['jwt', bodyRecord, 'revoke']);
});

test('the protected client verifies unaliased identity and native actor state around both readbacks', async () => {
  const h = await harness();
  const owner = {
    async readProtectedDeployment() { return { id: deployment, hostname, qualificationDigest, productionAlias: false,
      protectionVerified: true, originalPreviewsProtected: 2, filingOff: true }; },
    async assertBoundFixtureTuple({ recordId, pairDigest: observe }) {
      assert.equal(observe, pairDigest);
      assert.ok([bodyRecord, pdfRecord].includes(recordId));
      return { recordId, pairDigest, sourceKind: recordId === bodyRecord ? 'email_body' : 'pdf_attachment' };
    },
    async readHostedActorState() { return 0; },
  };
  const access = 'synthetic-bypass-only-for-the-test';
  const client = createIsolatedNomBJwtClient({ owner, hostname, deployment, qualificationDigest, signer: h.privateKey,
    automationAccess: access, now, fetchImpl: (url, init) => {
      assert.equal(init.headers['x-vercel-protection-bypass'], access);
      return h.host(new Request(url, init));
    } });
  assert.equal((await client.readPreflight(expected)).protectionVerified, true);
  for (const id of [bodyRecord, pdfRecord]) {
    const call = { expected, pairDigest, ...tuple(id) };
    assert.equal((await client.readReceiptStatus(call)).actorSessionsAfter, 0);
    assert.equal((await client.reconcileReceiptStatus(call)).sessionRevoked, true);
  }
  assert.deepEqual(h.calls, ['jwt', 'revoke', 'jwt', bodyRecord, 'revoke', 'jwt', pdfRecord, 'revoke']);
});

test('original readiness readback never initiates a fresh JWT exchange', async () => {
  const h = await harness({identityOnly:'true'});
  const seen = [];
  const owner = {
    async readProtectedDeployment() { return {id:deployment,hostname,qualificationDigest,productionAlias:false,
      protectionVerified:true,originalPreviewsProtected:2,filingOff:true}; },
    async assertBoundFixtureTuple() { assert.fail('fixture request'); },
    async readHostedActorState() { return 0; },
  };
  const client = createIsolatedNomBJwtClient({owner,hostname,deployment,qualificationDigest,signer:h.privateKey,
    automationAccess:'test-only',now,fetchImpl:(url,init)=>{
      seen.push(JSON.parse(init.body).action);
      return h.host(new Request(url,init));
    }});
  await assert.rejects(client.readOriginalPreflight(expected),/OUTCOME_REQUIRES_READBACK/u);
  assert.deepEqual(seen,['ready-receipt']);
  assert.deepEqual(h.calls,[]);
  await client.readPreflight(expected);
  const result = await client.readOriginalPreflight(expected);
  assert.equal(result.sessionRevoked,true);
  assert.deepEqual(seen,['ready-receipt','ready','ready-receipt']);
  assert.deepEqual(h.calls,['jwt','revoke']);
});


test('identity-only expiry blocks new authentication and retains original receipt readback', async () => {
  let current=now();
  const h=await harness({identityOnly:'true',clock:()=>current});
  assert.throws(()=>createIsolatedNomBJwtHost({...h,env:{...h.env,FCOS_NOM_B_PROBE_EXPIRES_AT:undefined},now:()=>current}),
    /RUNTIME_SCOPE_REFUSED/u);
  const ready={action:'ready',planHash:expected.manifestHash};
  assert.equal((await h.request(ready)).status,200);
  current+=301_000;
  assert.equal((await h.request(ready)).status,403);
  assert.equal((await h.request({...ready,action:'ready-receipt'})).status,200);
  assert.deepEqual(h.calls,['jwt','revoke']);
});
