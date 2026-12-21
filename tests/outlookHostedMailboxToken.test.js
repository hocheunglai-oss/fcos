import test from 'node:test';
import assert from 'node:assert/strict';
import { acquirePilotMailboxToken } from '../src/outlookFiling/mailboxToken.js';

const config={tenantId:'60cd7946-7dbf-4e94-8da4-537f72d1f833',clientId:'935cafef-5d3d-4dd8-83db-7f929818a5dc',scope:'NomB.Pilot'};
const result={tenantId:config.tenantId,account:{username:'fcos-outlook-pilot@cosulich.com.hk'},expiresOn:new Date(Date.now()+60000),accessToken:'a.b.c'};
test('NAA requests only the configured delegated scope with an in-memory cache',async()=>{
  const token=await acquirePilotMailboxToken(config,async options=>{
    assert.equal(options.cache.cacheLocation,'memoryStorage');
    assert.equal(options.auth.authority,'https://login.microsoftonline.com/'+config.tenantId);
    return {acquireTokenSilent:async request=>{assert.deepEqual(request.scopes,['api://'+config.clientId+'/'+config.scope]);return result;}};
  });
  assert.equal(token,'a.b.c');
});
test('rejects invalid configuration and another signed-in mailbox',async()=>{
  await assert.rejects(acquirePilotMailboxToken({...config,scope:'Mail.Read'},async()=>({acquireTokenSilent:async()=>({...result,account:{username:'staff@example.com'}})})),/could not be verified/);
  await assert.rejects(acquirePilotMailboxToken({...config,clientId:'invalid'}),/could not be verified/);
});
