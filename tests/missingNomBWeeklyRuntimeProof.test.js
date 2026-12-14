import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import dispatcher from '../api/functions/[name].js';
import { FCOS_CONNECTION_POLICY, fcosConnectionIdentifier } from '../config/fcosConnections.js';

const deploymentId = 'dpl_fixture';
const stageHost = 'fcos-stage.vercel.app';
const liveHost = new URL(FCOS_CONNECTION_POLICY.attestation.endpoint).hostname;
const hashes = ['c', 'a', 'b'].map(part => part.repeat(64));
const rosterDigest = createHash('sha256').update(JSON.stringify([...hashes].sort())).digest('hex');
const body = { deploymentId, rosterDigest };

test('weekly runtime proof uses the real read-only dispatcher and discloses only scope and matches', async t => {
  const origin = `https://${fcosConnectionIdentifier('supabase', 'Project ref')}.supabase.co`;
  const originalEnv = {
    SUPABASE_URL: origin,
    SUPABASE_SECRET_KEY: 'fixture-only-key',
    FCOS_ENABLE_FCUNO_FEDERATION: 'false',
    FCOS_ENABLE_READ_ONLY_CI: 'false',
    FCOS_DISABLE_EMAIL_DELIVERY: 'false',
    FCOS_ENABLE_MISSING_NOM_B_WEEKLY: 'true',
    FCOS_NOM_B_WEEKLY_RECIPIENT_HASHES: hashes.join(','),
    VERCEL_ENV: 'production',
    VERCEL_DEPLOYMENT_ID: deploymentId,
  };
  for (const [name, value] of Object.entries(originalEnv)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }

  const user = { id:'00000000-0000-4000-8000-000000000001', email:'fixture@example.invalid' };
  const calls = [];
  let profileType = 'administrator';
  let active = true;
  let profileAvailable = true;
  t.mock.method(globalThis,'fetch', async (input, options) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    assert.equal(url.origin,origin,'No provider other than the stubbed auth server may be reached');
    calls.push(url.pathname);
    if (url.pathname === '/auth/v1/user') return Response.json(user);
    if (url.pathname === '/rest/v1/user_profiles') {
      if (!profileAvailable) return Response.json({message:'Unavailable'},{status:500});
      return Response.json({...user,user_type:profileType,active});
    }
    assert.equal(url.pathname,'/rest/v1/rpc/fcos_effective_access');
    assert.equal(options.method,'POST');
    return Response.json({user_id:user.id,permissions:{admin:true},capabilities:{}});
  });

  async function invoke({ host=stageHost, method='POST', payload=body, auth=true, forwardedHost }={}) {
    const headers = {host};
    if (auth) headers.authorization = 'Bearer fixture-session';
    if (forwardedHost) headers['x-forwarded-host'] = forwardedHost;
    const res = {headers:{},setHeader(key,value){this.headers[key.toLowerCase()]=value;},
      end(value){this.body=JSON.parse(value);}};
    await dispatcher({method,url:'/api/functions/missingNomBWeeklyRuntimeProof',headers,body:payload},res);
    return res;
  }

  assert.equal((await invoke({auth:false})).statusCode,401);
  assert.deepEqual(calls,[]);

  const staged = await invoke();
  assert.equal(staged.statusCode,200);
  assert.deepEqual(staged.body,{deploymentId,weeklyConfigured:true,rosterMatches:true,readOnly:true,outboundAllowed:false});
  assert.equal(staged.headers['cache-control'],'no-store');
  assert.equal(staged.headers['x-fcos-handler-mutation'],'0');
  assert.equal(staged.headers['x-fcos-external-action'],'0');
  assert.deepEqual(calls,['/auth/v1/user','/rest/v1/user_profiles','/rest/v1/rpc/fcos_effective_access']);

  const live = await invoke({host:liveHost});
  assert.deepEqual(live.body,{...staged.body,readOnly:false,outboundAllowed:true});
  process.env.FCOS_DISABLE_EMAIL_DELIVERY='true';
  assert.equal((await invoke({host:liveHost})).body.outboundAllowed,false);

  for(const replacement of ['d'.repeat(64),[hashes[0],hashes[0],hashes[2]].join(','),'']) {
    process.env.FCOS_NOM_B_WEEKLY_RECIPIENT_HASHES=replacement;
    assert.equal((await invoke()).body.rosterMatches,false);
  }
  process.env.FCOS_ENABLE_MISSING_NOM_B_WEEKLY='false';
  assert.equal((await invoke()).body.weeklyConfigured,false);

  assert.equal((await invoke({forwardedHost:liveHost})).statusCode,409);
  assert.equal((await invoke({payload:{...body,deploymentId:'dpl_other'}})).statusCode,409);
  assert.equal((await invoke({payload:{...body,email:'fixture@example.invalid'}})).statusCode,400);
  assert.equal((await invoke({payload:{...body,rosterDigest:1}})).statusCode,400);
  assert.equal((await invoke({method:'GET'})).statusCode,405);

  profileType='trader';
  assert.equal((await invoke()).statusCode,403,'a module grant alone cannot attest the configuration');
  assert.equal(calls.at(-1),'/rest/v1/rpc/fcos_effective_access');
  active=false;
  assert.equal((await invoke()).statusCode,403);

  profileAvailable=false;
  calls.length=0;
  assert.equal((await invoke({host:liveHost})).statusCode,500);
  assert.deepEqual(calls,['/auth/v1/user','/rest/v1/user_profiles']);
});
