import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPair, SignJWT } from 'jose';
import { verifyOutlookPilotToken } from '../api/_outlookPilotMailbox.js';
import { createOutlookStartupIdentity, pilotOrigin } from '../scripts/lib/outlook-startup-identity.mjs';
import { loadStartupIdentity, verifyStartupIdentity } from '../src/outlookFiling/startupIdentity.js';

const env = {
  FCOS_OUTLOOK_PILOT_TENANT_ID: '60cd7946-7dbf-4e94-8da4-537f72d1f833',
  FCOS_OUTLOOK_PILOT_MAILBOX_ID: 'a887e5cc-71bd-47ae-b247-5b79743dd164',
  FCOS_OUTLOOK_PILOT_APP_ID: '935cafef-5d3d-4dd8-83db-7f929818a5dc',
  FCOS_OUTLOOK_PILOT_FCOS_USER_ID: '1137613c-e7c7-4741-b043-4d5b21422f98',
};
const scope = 'NomB.PreviewIdentity';
const seconds = 1780000000;
const instant = seconds * 1000;
const pair = await generateKeyPair('RS256');
const issue = oid => new SignJWT({
  ver:'2.0',tid:env.FCOS_OUTLOOK_PILOT_TENANT_ID,oid,azp:env.FCOS_OUTLOOK_PILOT_APP_ID,scp:scope,
}).setProtectedHeader({alg:'RS256'}).setSubject('test-subject')
  .setIssuer('https://login.microsoftonline.com/' + env.FCOS_OUTLOOK_PILOT_TENANT_ID + '/v2.0')
  .setAudience(env.FCOS_OUTLOOK_PILOT_APP_ID).setIssuedAt(seconds-1).setExpirationTime(seconds+60).sign(pair.privateKey);

function setup(expiresAt=instant+30_000) {
  let now = instant;
  const handler=createOutlookStartupIdentity({
    env,expiresAt,now:()=>now,verify:input=>verifyOutlookPilotToken({...input,key:pair.publicKey}),
  });
  return {
    advance:ms=>{now+=ms;},
    async request(method, headers={}) {
      const reply={};
      await handler({method,headers},{
        writeHead(status,head){reply.status=status;reply.headers=head;},
        end(body){reply.body=JSON.parse(body);},
      });
      return reply;
    },
  };
}

test('startup discloses only the audience and scope and requires the exact signed pilot', async () => {
  const {request}=setup();
  const config=await request('GET');
  assert.deepEqual(config.body,{mailboxAuth:{tenantId:env.FCOS_OUTLOOK_PILOT_TENANT_ID,clientId:env.FCOS_OUTLOOK_PILOT_APP_ID,scope}});
  assert.equal(config.headers['cache-control'],'no-store');
  const good=await issue(env.FCOS_OUTLOOK_PILOT_MAILBOX_ID);
  const other=await issue(env.FCOS_OUTLOOK_PILOT_FCOS_USER_ID);
  assert.equal((await request('POST',{origin:pilotOrigin})).status,403);
  assert.equal((await request('POST',{origin:'https://other.example',authorization:'Bearer '+good})).status,403);
  assert.equal((await request('POST',{origin:pilotOrigin,'content-length':'4',authorization:'Bearer '+good})).status,403);
  assert.equal((await request('POST',{origin:pilotOrigin,authorization:'Bearer '+other})).status,403);
  const verified=await request('POST',{origin:pilotOrigin,authorization:'Bearer '+good});
  assert.deepEqual(verified.body,{ok:true,expiresAt:instant+30_000});
  assert.equal(verified.status,200);
});

test('expired startup cannot disclose config or accept a still-valid pilot token', async () => {
  const {request,advance}=setup();
  advance(30_000);
  const valid=await issue(env.FCOS_OUTLOOK_PILOT_MAILBOX_ID);
  assert.equal((await request('GET')).status,404);
  assert.equal((await request('POST',{origin:pilotOrigin,authorization:'Bearer '+valid})).status,404);
});

test('client requires a current server receipt instead of trusting the Office display name', async () => {
  const config={tenantId:env.FCOS_OUTLOOK_PILOT_TENANT_ID,clientId:env.FCOS_OUTLOOK_PILOT_APP_ID,scope};
  assert.deepEqual(await loadStartupIdentity(async ()=>new Response(JSON.stringify({mailboxAuth:config}))),config);
  const acquire=async ()=> 'sample.token.value';
  const result=await verifyStartupIdentity(config,{acquire,now:()=>instant,fetcher:async (route,request)=>{
    assert.equal(route,'/api/outlook/nom-b-startup-identity');
    assert.equal(request.method,'POST');
    assert.equal(request.headers.authorization,'Bearer sample.token.value');
    assert.equal(request.credentials,'omit');
    return new Response(JSON.stringify({ok:true,expiresAt:instant+30_000}));
  }});
  assert.equal(result,instant+30_000);
  await assert.rejects(verifyStartupIdentity(config,{acquire,now:()=>instant,
    fetcher:async ()=>new Response(JSON.stringify({ok:true,expiresAt:instant}))}),/could not verify/);
});

test('hosted startup opens verification only on the dedicated hostname and within its lease', async () => {
  const { createHostedOutlookStartup } = await import('../scripts/lib/outlook-startup-hosted.mjs');
  const { hostedPilotOrigin } = await import('../scripts/lib/outlook-startup-identity.mjs');
  const expected = {
    VERCEL: '1', FCOS_OUTLOOK_STARTUP_ORIGIN: hostedPilotOrigin,
    FCOS_ENABLE_NOMINATION_FILING: 'false',
    FCOS_OUTLOOK_STARTUP_EXPIRES_AT: new Date(instant+30_000).toISOString(),
  };
  async function request(host, envOverride={}) {
    let status;
    const hosted = createHostedOutlookStartup({
      env:{...expected,...envOverride},now:()=>instant,
      createIdentity:({origin,expiresAt})=>{
        assert.equal(origin,hostedPilotOrigin);
        assert.equal(expiresAt,instant+30_000);
        return (_req,res)=>res.writeHead(204).end();
      },
    });
    await hosted({headers:{host}}, {writeHead(code){status=code;return this;},end(){}});
    return status;
  }
  const host=new URL(hostedPilotOrigin).host;
  assert.equal(await request(host),204);
  assert.equal(await request('fcos.fcuno.com'),404);
  assert.equal(await request(host,{FCOS_ENABLE_NOMINATION_FILING:'true'}),404);
  assert.equal(await request(host,{FCOS_OUTLOOK_STARTUP_EXPIRES_AT:new Date(instant).toISOString()}),404);
});

test('hosted read-only pilot admits the signed mailbox during its lease and closes it at expiry', async () => {
  const { createHostedOutlookStartup } = await import('../scripts/lib/outlook-startup-hosted.mjs');
  const { hostedPilotOrigin } = await import('../scripts/lib/outlook-startup-identity.mjs');
  const expiresAt = instant + 30_000;
  let now = instant;
  const hosted = createHostedOutlookStartup({
    env: { ...env, VERCEL: '1', FCOS_OUTLOOK_STARTUP_ORIGIN: hostedPilotOrigin,
      FCOS_ENABLE_NOMINATION_FILING: 'false', FCOS_OUTLOOK_STARTUP_EXPIRES_AT: new Date(expiresAt).toISOString() },
    now: () => now,
    createIdentity: options => createOutlookStartupIdentity({ ...options, verify: input => verifyOutlookPilotToken({ ...input, key: pair.publicKey }) }),
  });
  async function request(token) {
    const reply = {};
    await hosted({ method: 'POST', headers: { host: new URL(hostedPilotOrigin).host, origin: hostedPilotOrigin,
      authorization: `Bearer ${token}` } }, {
      writeHead(code) { reply.status = code; return this; },
      end(body) { if (body) reply.body = JSON.parse(body); },
    });
    return reply;
  }
  const pilotToken = await issue(env.FCOS_OUTLOOK_PILOT_MAILBOX_ID);
  assert.deepEqual(await request(pilotToken), { status: 200, body: { ok: true, expiresAt } });
  assert.equal((await request(await issue(env.FCOS_OUTLOOK_PILOT_FCOS_USER_ID))).status, 403);
  now = expiresAt;
  assert.equal((await request(pilotToken)).status, 404);
});
