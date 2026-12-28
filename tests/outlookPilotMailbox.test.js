import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPair, SignJWT } from 'jose';
import { outlookPilotBinding, requireOutlookPilotMailbox } from '../api/_outlookPilotMailbox.js';
import nominationFilingHandler from '../api/outlook/nomination-filing.js';

const env = {
  FCOS_OUTLOOK_PILOT_TENANT_ID: '60cd7946-7dbf-4e94-8da4-537f72d1f833',
  FCOS_OUTLOOK_PILOT_MAILBOX_ID: 'a887e5cc-71bd-47ae-b247-5b79743dd164',
  FCOS_OUTLOOK_PILOT_APP_ID: '935cafef-5d3d-4dd8-83db-7f929818a5dc',
  FCOS_OUTLOOK_PILOT_FCOS_USER_ID: '1137613c-e7c7-4741-b043-4d5b21422f98',
  FCOS_OUTLOOK_PILOT_SCOPE: 'NomB.Pilot',
};
const binding = outlookPilotBinding(env);
const profile = { id: binding.fcosUserId, email: 'fcos-outlook-pilot@cosulich.com.hk' };
const context = { profile, authUser: { id: binding.fcosUserId } };
const key = await generateKeyPair('RS256');
const otherKey = await generateKeyPair('RS256');
const sec = 1780000000;

async function token({ actorClaims = {}, standardClaims = {}, signer = key.privateKey } = {}) {
  return new SignJWT({ ver: '2.0', tid: binding.tenantId, oid: binding.mailboxId, azp: binding.applicationId,
    scp: binding.scope, ...actorClaims })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuedAt(standardClaims.iat ?? sec - 10)
    .setExpirationTime(standardClaims.exp ?? sec + 120)
    .setIssuer(standardClaims.iss ?? 'https://login.microsoftonline.com/' + binding.tenantId + '/v2.0')
    .setAudience(standardClaims.aud ?? binding.applicationId)
    .setSubject('pairwise-pilot-subject')
    .sign(signer);
}

function verify(header, actor = context) {
  return requireOutlookPilotMailbox({ context: actor, req: { headers: { 'x-fcos-outlook-mailbox-token': header } },
    binding, key: key.publicKey, now: sec * 1000 });
}

test('production requires a complete mailbox binding for its own resource', () => {
  assert.ok(binding);
  assert.equal(outlookPilotBinding({}), null);
  assert.equal(outlookPilotBinding({ ...env, FCOS_OUTLOOK_PILOT_SCOPE: '' }), null);
  assert.equal(outlookPilotBinding({ ...env, FCOS_OUTLOOK_PILOT_APP_ID: '00000003-0000-0000-c000-000000000000' }), null);
});

test('the FCOS pilot and the signed delegated Outlook pilot identity must both match', async () => {
  const valid = await token();
  await verify(valid);
  await assert.rejects(verify(valid, { ...context, authUser: { id: binding.mailboxId } }), { code: 'OUTLOOK_PILOT_IDENTITY_REQUIRED' });
  await assert.rejects(verify(valid, { ...context, profile: { ...profile, email: 'staff@example.com' } }), { code: 'OUTLOOK_PILOT_IDENTITY_REQUIRED' });
  await assert.rejects(verify([valid, valid]), { code: 'OUTLOOK_PILOT_IDENTITY_REQUIRED' });
  await assert.rejects(verify(undefined), { code: 'OUTLOOK_PILOT_IDENTITY_REQUIRED' });
});

test('refuse substituted mailbox, tenant, resource, OAuth client, scope, app-only, expiry and forged signature', async () => {
  for (const change of [
    { actorClaims: { oid: binding.fcosUserId } },
    { actorClaims: { tid: binding.mailboxId } },
    { actorClaims: { azp: binding.mailboxId } },
    { actorClaims: { scp: 'Other.Scope' } },
    { actorClaims: { idtyp: 'app' } },
    { actorClaims: { ver: '1.0' } },
    { standardClaims: { aud: '00000003-0000-0000-c000-000000000000' } },
    { standardClaims: { iss: 'https://login.microsoftonline.com/common/v2.0' } },
    { standardClaims: { exp: sec } },
    { standardClaims: { iat: sec + 10 } },
    { signer: otherKey.privateKey },
  ]) await assert.rejects(verify(await token(change)), { code: 'OUTLOOK_PILOT_IDENTITY_REQUIRED' });
});

test('Production with a flag but no mailbox binding still returns disabled before authenticating', t => {
  const keys = ['FCOS_ENABLE_NOMINATION_FILING', 'FCOS_NOMINATION_FILING_ENVIRONMENT', ...Object.keys(env)];
  const previous = new Map(keys.map(name => [name, process.env[name]]));
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  for (const name of Object.keys(env)) delete process.env[name];
  process.env.FCOS_ENABLE_NOMINATION_FILING = 'true';
  process.env.FCOS_NOMINATION_FILING_ENVIRONMENT = 'production';
  const res = { statusCode: 0, setHeader() {}, end(body) { this.body = JSON.parse(body); } };
  nominationFilingHandler(undefined, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'NOMINATION_FILING_NOT_ACTIVATED');
});

test('enabled and fully bound pilot environments expose only public auth settings', t => {
  const pilotConnection = {
    FCOS_NOM_B_SALESFORCE_USERNAME: 'nom-b-fixture@example.test',
    FCOS_NOM_B_SALESFORCE_USER_ID: '005000000000001AAA',
    FCOS_NOM_B_SALESFORCE_CLIENT_ID: 'test-filing-client',
    FCOS_NOM_B_SALESFORCE_PRIVATE_KEY: 'test-filing-key',
  };
  const keys=['FCOS_ENABLE_NOMINATION_FILING','FCOS_NOMINATION_FILING_ENVIRONMENT','VERCEL_ENV',...Object.keys(env),...Object.keys(pilotConnection)];
  const previous=new Map(keys.map(name=>[name,process.env[name]]));
  t.after(()=>{for(const [name,value] of previous) value===undefined ? delete process.env[name] : process.env[name]=value;});
  Object.assign(process.env,env,{FCOS_ENABLE_NOMINATION_FILING:'true',FCOS_NOMINATION_FILING_ENVIRONMENT:'production'});
  const res={setHeader(){},end(body){this.body=JSON.parse(body);}};
  for (const key of Object.keys(pilotConnection)) delete process.env[key];
  nominationFilingHandler({method:'GET'},res);
  assert.equal(res.statusCode,503);
  Object.assign(process.env,pilotConnection);
  nominationFilingHandler({method:'GET'},res);
  assert.equal(res.statusCode,200);
  assert.deepEqual(res.body,{enabled:true,mailboxAuth:{tenantId:binding.tenantId,clientId:binding.applicationId,scope:binding.scope}});
  assert.equal(JSON.stringify(res.body).includes(binding.mailboxId),false);
  assert.equal(JSON.stringify(res.body).includes(binding.fcosUserId),false);
  process.env.FCOS_NOMINATION_FILING_ENVIRONMENT = 'devee';
  nominationFilingHandler({ method: 'GET' }, res);
  assert.equal(res.statusCode, 200);
  process.env.VERCEL_ENV = 'production';
  nominationFilingHandler({ method: 'GET', headers: { host: 'fcos.fcuno.com' } }, res);
  assert.equal(res.statusCode, 503);
  process.env.FCOS_NOMINATION_FILING_ENVIRONMENT = 'production';
  process.env.VERCEL_ENV = 'preview';
  nominationFilingHandler({ method: 'GET', headers: { host: 'fcos.fcuno.com' } }, res);
  assert.equal(res.statusCode, 503);
});
