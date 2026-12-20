import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { createPreviewIdentityHandler } from '../api/outlook/nom-b-preview-identity.js';
import { outlookPilotBinding, requireOutlookPilotMailbox } from '../api/_outlookPilotMailbox.js';
import { enforceFcunoFederatedAccess } from '../api/_fcunoIdentityFederation.js';
import { readPreviewIdentityAvailability, verifyPreviewMailbox } from '../src/outlookFiling/api.js';

const now = 1780000000000;
const env = { VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_URL: 'fcos-test-abcdef.vercel.app', VERCEL_DEPLOYMENT_ID: 'dpl_123',
  FCOS_ENABLE_NOM_B_PREVIEW_IDENTITY: 'true', FCOS_NOM_B_PREVIEW_IDENTITY_EXPIRES_AT: new Date(now + 60000).toISOString(),
  FCOS_OUTLOOK_PILOT_TENANT_ID: '60cd7946-7dbf-4e94-8da4-537f72d1f833', FCOS_OUTLOOK_PILOT_MAILBOX_ID: 'a887e5cc-71bd-47ae-b247-5b79743dd164',
  FCOS_NOM_B_PREVIEW_IDENTITY_APP_ID: 'a0a6fdd9-f777-4854-880d-e2a8382e278c',
  FCOS_OUTLOOK_PILOT_APP_ID: '935cafef-5d3d-4dd8-83db-7f929818a5dc', FCOS_OUTLOOK_PILOT_FCOS_USER_ID: '1137613c-e7c7-4741-b043-4d5b21422f98', FCOS_OUTLOOK_PILOT_SCOPE: 'NomB.Pilot' };
const binding = outlookPilotBinding({ ...env, FCOS_OUTLOOK_PILOT_APP_ID: env.FCOS_NOM_B_PREVIEW_IDENTITY_APP_ID,
  FCOS_OUTLOOK_PILOT_SCOPE: 'NomB.PreviewIdentity' });
const context = { profile: { id: binding.fcosUserId, email: 'fcos-outlook-pilot@cosulich.com.hk', active: true, user_type: 'trader' }, authUser: { id: binding.fcosUserId } };
const keys = await generateKeyPair('RS256');
const signed = await new SignJWT({ ver: '2.0', tid: binding.tenantId, oid: binding.mailboxId, azp: binding.applicationId, scp: binding.scope })
  .setProtectedHeader({ alg: 'RS256' }).setIssuer('https://login.microsoftonline.com/' + binding.tenantId + '/v2.0')
  .setAudience(binding.applicationId).setSubject('pilot').setIssuedAt(now / 1000 - 1).setExpirationTime(now / 1000 + 60).sign(keys.privateKey);
const request = { method: 'POST', headers: { host: env.VERCEL_URL, 'x-fcos-outlook-mailbox-token': signed } };
async function invoke({ environment = env, req = request, authenticate = async (_req, options) => { assert.deepEqual(options, { existingFederatedSessionOnly: true }); return context; } } = {}) {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(value) { this.body = JSON.parse(value); } };
  await createPreviewIdentityHandler({ env: environment, now: () => now, authenticate,
    verifyMailbox: args => requireOutlookPilotMailbox({ ...args, key: keys.publicKey, now }) })(req, res);
  return res;
}

test('only the signed mailbox and dedicated non-admin actor pass; results reveal no identity', async () => {
  const res = await invoke(); assert.equal(res.statusCode, 200); assert.deepEqual(res.body, { ok: true });
  assert.equal(res.headers['cache-control'], 'no-store');
  for (const actor of [{ ...context, profile: { ...context.profile, user_type: 'administrator' } },
    { ...context, profile: { ...context.profile, active: false } }, { ...context, authUser: { id: binding.mailboxId } }]) {
    assert.equal((await invoke({ authenticate: async () => actor })).statusCode, 403);
  }
  assert.equal((await invoke({ req: { ...request, headers: { ...request.headers, 'x-fcos-outlook-mailbox-token': 'debug' } } })).statusCode, 403);
  const denied = await invoke({ authenticate: async () => { throw new Error('secret must not escape'); } });
  assert.deepEqual(denied.body, { ok: false });
});

test('disabled, expired, non-preview, mismatched host and unbound deployment fail before authentication', async () => {
  let calls = 0; const authenticate = async () => { calls++; return context; };
  for (const patch of [{ VERCEL_ENV: 'production' }, { FCOS_ENABLE_NOM_B_PREVIEW_IDENTITY: 'false' },
    { FCOS_ENABLE_NOMINATION_FILING: 'true' },
    { FCOS_NOM_B_PREVIEW_IDENTITY_APP_ID: env.FCOS_OUTLOOK_PILOT_APP_ID },
    { VERCEL_URL: 'other.vercel.app' }, { VERCEL_DEPLOYMENT_ID: '' },
    { FCOS_NOM_B_PREVIEW_IDENTITY_EXPIRES_AT: new Date(now).toISOString() },
    { FCOS_NOM_B_PREVIEW_IDENTITY_EXPIRES_AT: new Date(now + 86400001).toISOString() }]) {
    assert.equal((await invoke({ environment: { ...env, ...patch }, authenticate })).statusCode, 404);
  }
  assert.equal(calls, 0);
});

test('the Preview advertises only its distinct OAuth audience and scope before sign-in', async () => {
  const res = await invoke({ req: { method: 'GET', headers: { host: env.VERCEL_URL } }, authenticate: () => assert.fail('config must not authenticate') });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { mailboxAuth: { tenantId: binding.tenantId, clientId: binding.applicationId, scope: 'NomB.PreviewIdentity' } });
  const production = await invoke({ environment: { ...env, VERCEL_ENV: 'production' }, req: { method: 'GET', headers: { host: env.VERCEL_URL } } });
  assert.equal(production.statusCode, 404);
  const productionToken = await new SignJWT({ ver: '2.0', tid: binding.tenantId, oid: binding.mailboxId, azp: env.FCOS_OUTLOOK_PILOT_APP_ID, scp: env.FCOS_OUTLOOK_PILOT_SCOPE })
    .setProtectedHeader({ alg: 'RS256' }).setIssuer('https://login.microsoftonline.com/' + binding.tenantId + '/v2.0')
    .setAudience(env.FCOS_OUTLOOK_PILOT_APP_ID).setSubject('pilot').setIssuedAt(now / 1000 - 1).setExpirationTime(now / 1000 + 60).sign(keys.privateKey);
  assert.equal((await invoke({ req: { ...request, headers: { ...request.headers, 'x-fcos-outlook-mailbox-token': productionToken } } })).statusCode, 403);
});

test('the disabled review proof sends only the two in-memory credentials and no PDF', async () => {
  const mailboxAuth = { tenantId: binding.tenantId, clientId: binding.applicationId, scope: binding.scope };
  assert.equal(await readPreviewIdentityAvailability(() => assert.fail('no canonical request'), 'fcos.fcuno.com'), null);
  assert.deepEqual(await readPreviewIdentityAvailability(async (path, options) => {
    assert.equal(path, '/api/outlook/nom-b-preview-identity');
    assert.equal(options.credentials, 'omit');
    return { ok: true, json: async () => ({ mailboxAuth }) };
  }, env.VERCEL_URL), mailboxAuth);
  const auth = { getSession: async () => ({ data: { session: { access_token: 'federated', provider_token: 'must-not-send' } } }) };
  await verifyPreviewMailbox({ auth, mailboxToken: signed, fetcher: async (path, options) => {
    assert.equal(path, '/api/outlook/nom-b-preview-identity');
    assert.deepEqual(options.headers, { authorization: 'Bearer federated', 'x-fcos-outlook-mailbox-token': signed });
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, undefined);
    return { ok: true, json: async () => ({ ok: true }) };
  } });
});

test('existing-session-only rejects bootstrap and legacy without any write request', async () => {
  const sec = Math.floor(Date.now() / 1000), subject = 'subject', sessionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const authUser = { id: binding.fcosUserId, identities: [{ provider: 'custom:fcuno', provider_id: subject }] };
  const token = method => `header.${Buffer.from(JSON.stringify({ sub: authUser.id, session_id: sessionId, iat: sec, amr: [{ method, timestamp: sec }] })).toString('base64url')}.signature`;
  let writes = 0, stored = null;
  const client = { from(table) { return { select() { return this; }, eq() { return this; }, async maybeSingle() {
    return { data: table === 'fcos_external_identity_links' ? { id: 'link', auth_user_id: authUser.id, source_active: true, use_fcos: true, revision: 1, credential_revision: 1, revoked_before: '1970-01-01' } : table === 'fcos_external_identity_sessions' ? stored : context.profile, error: null };
  }, insert() { writes++; throw new Error('write'); }, update() { writes++; throw new Error('write'); }, upsert() { writes++; throw new Error('write'); } }; } };
  const options = { client, authUser, profile: context.profile, env: { FCOS_ENABLE_FCUNO_FEDERATION: 'true', FCUNO_IDENTITY_ISSUER: 'https://fcuno.com', FCOS_ENABLE_FCUNO_LEGACY_PASSWORD_LOGIN: 'true', VERCEL_ENV: 'preview' },
    existingFederatedSessionOnly: true, providerAccessToken: 'attempted-bootstrap' };
  await assert.rejects(enforceFcunoFederatedAccess({ ...options, accessToken: token('oauth') }));
  await assert.rejects(enforceFcunoFederatedAccess({ ...options, accessToken: token('password') }));
  stored = { session_id: sessionId, auth_user_id: authUser.id, identity_link_id: 'link', issuer: 'https://fcuno.com', subject,
    authenticated_at: new Date(sec * 1000).toISOString(), credential_revision: 1, identity_revision: 1, provider_issued_at: new Date(sec * 1000).toISOString() };
  assert.equal((await enforceFcunoFederatedAccess({ ...options, accessToken: token('oauth') })).id, authUser.id);
  assert.equal(writes, 0);
});
