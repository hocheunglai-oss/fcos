import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { generateKeyPair, exportSPKI, SignJWT } from 'jose';
import { isolatedNomBJwtScope } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-scope.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { createIsolatedNomBJwtHost, nomBProbeAudience, nomBProbeIssuer, nomBProbePath } from
  '../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-host.mjs';
import { createNomBProbeClaimStore, createNomBRollbackClaimStore } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-store.mjs';
import { createIsolatedNomBJwtClient } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-client.mjs';

const now = () => Date.parse('2026-12-29T12:00:00.000Z');
const hash = char => char.repeat(64);
const actor = '005000000000004AAA';
const org = '00D2x000000Ei4oEAC';
const deployment = 'dpl_IsolatedProbe';
const hostname = 'synthetic-probe.vercel.app';
const expected = { stagedDeployment: deployment, actor, org, manifestHash: hash('1'), controllerReceipt: 8995527819 };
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

function closedRollback(pendingClaims, unclaimedSources = []) {
  return { switchedOff: true, pendingClaims, unclaimedSources, deployment, reviewDigest: hash('7'), closedAt: new Date(now()).toISOString(),
    newRequestsRejected: true, lateEnrollmentDenied: pendingClaims === 0 };
}

async function rollbackHarness({ loseReply = false, loseCloseReply = false, beforeProvider } = {}) {
  const prior = await harness();
  const planHash = hash('7');
  const env = { ...prior.env, FCOS_NOM_B_PROBE_LIVE_DEPLOYMENT: 'dpl_CurrentLive',
    FCOS_NOM_B_ROLLBACK_REVIEW_DIGEST: planHash };
  const rollbackStore = createNomBRollbackClaimStore({ ...privateStorage(), storeId: 'store_PrivateTest',
    oidcToken: 'opaque.test.assertion', deployment, now });
  const calls = [];
  const hostActions = [];
  assert.throws(() => createIsolatedNomBJwtHost({ env, claimStore: prior.claimStore, rollbackStore, now }),
    /NOM_B_HOST_RUNTIME_SCOPE_REFUSED/);
  assert.throws(() => createIsolatedNomBJwtHost({ env, claimStore: prior.claimStore, rollbackStore, rollbackArtifactEnvironment: 'devee', now }),
    /NOM_B_HOST_RUNTIME_SCOPE_REFUSED/u);
  assert.throws(() => createIsolatedNomBJwtHost({ env: { ...env, FCOS_NOM_B_ROLLBACK_ENVIRONMENT: 'devee' },
    claimStore: prior.claimStore, rollbackStore, rollbackArtifactEnvironment: 'production', now }), /NOM_B_HOST_RUNTIME_SCOPE_REFUSED/u);
  const host = createIsolatedNomBJwtHost({ env, claimStore: prior.claimStore, rollbackStore, rollbackArtifactEnvironment: 'production', now,
    createRollbackTransport: ({ scope, assertExclusive }) => async operation => {
      if (beforeProvider) await beforeProvider();
      await assertExclusive();
      calls.push(operation.source);
      if (loseReply) throw Error('synthetic missing provider response');
      return { rolledBack: true, noResidue: true, transition: { newVersion: 2 },
        receipt: { receipt: { recordId: scope.cases.find(item => item.source === operation.source).nominationId,
          sha256: digest(operation.bytes) } } };
    },
  });
  const client = createIsolatedNomBJwtClient({ hostname, deployment, qualificationDigest,
    signer: prior.privateKey, automationAccess: 'synthetic-automation-access', rollbackReviewDigest: planHash, now,
    owner: {
      readProtectedDeployment: async () => ({ id: deployment, hostname, qualificationDigest,
        productionAlias: false, protectionVerified: true, originalPreviewsProtected: 2, filingOff: true }),
      assertBoundFixtureTuple() {},
      readHostedActorState() {},
      async assertBoundRollbackCase({ sourceKind }) { assert.ok(['email_body', 'pdf_attachment'].includes(sourceKind)); },
    },
    fetchImpl: async (url, init) => {
      const { action } = JSON.parse(init.body);
      hostActions.push(action);
      const response = await host(new Request(url, init));
      if (loseCloseReply && action === 'rollback-close') throw Error('synthetic missing switch-off response');
      return response;
    },
  });
  const bytes = Buffer.from('synthetic PDF');
  const requestFor = sourceKind => ({ sourceKind, operationId: digest(sourceKind), bytes,
    scope: { org, deployment, installedReceipt: 8975974812, controllerReceipt: expected.controllerReceipt, cases: [
      { source: 'email_body', nominationId: bodyRecord, pdfDigest: digest(bytes) },
      { source: 'pdf_attachment', nominationId: pdfRecord, pdfDigest: digest(bytes) },
    ] } });
  return { calls, client, host, hostActions, requestFor };
}

test('a signed rollback command is refused by the readback-only artifact', async () => {
  const h = await harness();
  assert.equal((await h.request({ action: 'rollback-close', planHash: hash('7') })).status, 403);
  assert.deepEqual(h.calls, []);
});

test('a lost switch-off response is reconciled without starting a new switch-off or sealing slots on read', async () => {
  const { calls, client, hostActions, requestFor } = await rollbackHarness({ loseCloseReply: true });
  await assert.rejects(client.readSwitchOff(expected), /OUTCOME_REQUIRES_READBACK/u);
  await client.runRollback(expected, requestFor('email_body'));
  await assert.rejects(client.switchOff(expected), /synthetic missing switch-off response/u);
  const original = await client.readSwitchOff(expected);
  assert.deepEqual(original, closedRollback(0, ['pdf_attachment']));
  assert.deepEqual(await client.readSwitchOff(expected), original);
  assert.deepEqual(calls, ['email_body']);
  assert.equal(hostActions.filter(action => action === 'rollback-close').length, 1);
});

test('the signed rollback host accepts each reviewed source once, recovers stored receipts and seals unused slots', async () => {
  const { calls, client, requestFor } = await rollbackHarness();
  const body = requestFor('email_body');
  const attachment = requestFor('pdf_attachment');
  const both = await Promise.all([client.runRollback(expected, body), client.runRollback(expected, attachment)]);
  assert.deepEqual(both.map(item => item.sourceKind), ['email_body', 'pdf_attachment']);
  assert.deepEqual(await client.readRollback(expected, attachment), both[1]);
  assert.equal(both[1].controllerReceipt, expected.controllerReceipt);
  await assert.rejects(client.readRollback({ ...expected, controllerReceipt: expected.controllerReceipt + 1 }, attachment), /RECEIPT_CHANGED/u);
  await assert.rejects(client.runRollback(expected, { ...attachment,
    scope: { ...attachment.scope, controllerReceipt: expected.controllerReceipt + 1 } }), /PLAN_CHANGED/u);
  await assert.rejects(client.runRollback(expected, { ...attachment, operationId: hash('8') }), /OUTCOME_REQUIRES_READBACK/);
  assert.deepEqual(await client.switchOff(expected), closedRollback(0));
  await assert.rejects(client.runRollback(expected, body), /OUTCOME_REQUIRES_READBACK/);
  assert.deepEqual(await client.readRollback(expected, body), both[0]);
  assert.deepEqual([...calls].sort(), ['email_body','pdf_attachment']);

  const unused = await rollbackHarness();
  assert.deepEqual(await unused.client.switchOff(expected), closedRollback(0, ['email_body', 'pdf_attachment']));
  await assert.rejects(unused.client.runRollback(expected, unused.requestFor('email_body')), /OUTCOME_REQUIRES_READBACK/);
  assert.deepEqual(unused.calls, []);
});

test('an uncertain rollback effect is kept pending after switch-off and neither submitted nor accepted again', async () => {
  const { calls, client, requestFor } = await rollbackHarness({ loseReply: true });
  const body = requestFor('email_body');
  await assert.rejects(client.runRollback(expected, body), /OUTCOME_REQUIRES_READBACK/);
  assert.deepEqual(await client.switchOff(expected), closedRollback(1, ['pdf_attachment']));
  await assert.rejects(client.readRollback(expected, body), /OUTCOME_REQUIRES_READBACK/);
  await assert.rejects(client.runRollback(expected, body), /OUTCOME_REQUIRES_READBACK/);
  assert.deepEqual(calls, ['email_body']);
});

test('closing while a claimed request waits for the provider reports the unsettled slot and blocks entry', async () => {
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const { calls, client, requestFor } = await rollbackHarness({ async beforeProvider() {
    entered.resolve();
    await resume.promise;
  } });
  const run = assert.rejects(client.runRollback(expected, requestFor('email_body')), /OUTCOME_REQUIRES_READBACK/);
  await entered.promise;
  assert.deepEqual(await client.switchOff(expected), closedRollback(1, ['pdf_attachment']));
  resume.resolve();
  await run;
  assert.deepEqual(calls, []);
});


test('the protected client signs only a bound DEVEE write and sends no assertion on receipt reads', async () => {
  const { privateKey: ownerSigner } = await generateKeyPair('EdDSA');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const target = fcosSalesforceEnvironment('devee');
  const sandbox = { ...expected, org: target.orgId, actor: '005HF000006agBlYAI', username: 'fcos-nom-b-filing@cosulich.com.hk.devee' };
  const calls = [];
  let permitted = false;
  let environment = 'devee';
  const clientId = 'non-secret-synthetic-devee-client-id';
  const client = createIsolatedNomBJwtClient({ hostname, deployment, qualificationDigest, signer: ownerSigner,
    automationAccess: 'synthetic-access', rollbackReviewDigest: sandbox.manifestHash,
    deveeSalesforceSigning: { clientId, privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }) },
    owner: {
      readProtectedDeployment: async () => ({ id: deployment, hostname, qualificationDigest, rollbackEnvironment: environment,
        productionAlias: false, protectionVerified: true, originalPreviewsProtected: 2, filingOff: true }),
      assertBoundFixtureTuple() {},
      readHostedActorState() {},
      async assertBoundRollbackCase() { assert.equal(permitted, true, 'outside reviewed nomination'); },
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.action === 'rollback') {
        const [, payload] = body.delegated.assertion.split('.');
        const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        assert.deepEqual([claims.aud, claims.sub, claims.iss], [target.instanceUrl, sandbox.username, clientId]);
        assert.ok(claims.exp - Math.floor(Date.now() / 1000) <= 180);
        assert.ok(!init.body.includes('PRIVATE KEY'));
      } else assert.equal(body.delegated, undefined);
      calls.push(body.action);
      return Response.json({ operationId: body.operationId, sourceKind: body.sourceKind, sessionRevoked: true,
        serverSavepointVerified: true, terminal: true, deployment, reviewDigest: sandbox.manifestHash,
        controllerReceipt: sandbox.controllerReceipt, installedReceipt: 8975974812 });
    },
  });
  const operation = { scope: { org: sandbox.org, actor: sandbox.actor, controllerReceipt: sandbox.controllerReceipt },
    sourceKind: 'email_body', operationId: hash('b'), bytes: Buffer.from('approved synthetic input') };
  await assert.rejects(client.runRollback(sandbox, operation), /outside reviewed nomination/u);
  permitted = true;
  await assert.rejects(client.runRollback(expected, operation), /DEVEE_ACTOR_CHANGED/u);
  environment = undefined;
  await assert.rejects(client.runRollback(sandbox, operation), /DEPLOYMENT_CHANGED/u);
  assert.deepEqual(calls, []);
  environment = 'devee';
  await client.runRollback(sandbox, operation);
  await client.readRollback(sandbox, operation);
  assert.deepEqual(calls, ['rollback', 'rollback-receipt']);
});
