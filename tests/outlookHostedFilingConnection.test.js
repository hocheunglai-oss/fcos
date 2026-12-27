import assert from 'node:assert/strict';
import test from 'node:test';
import { createFilingConnection,isVerifiedReceipt,readFilingAvailability } from '../src/outlookFiling/api.js';

test('the protected rollout gate can report disabled without authenticating or writing',async()=>{
  for (const [status,code] of [[503,'NOMINATION_FILING_NOT_ACTIVATED'],[403,'FCOS_DEPLOYMENT_READ_ONLY'],[403,'FCOS_CI_READ_ONLY']]) {
    assert.equal(await readFilingAvailability(async(path,options)=>{
      assert.equal(path,'/api/outlook/nomination-filing');
      assert.equal(options.method,undefined);
      assert.equal(options.headers,undefined);
      return Response.json({code},{status});
    }),false);
  }
});

test('authenticated filing stays on the existing route and refuses an account change',async()=>{
  let owner='first';
  let calls=0;
  const target=createFilingConnection({
    auth:{getSession:async()=>({data:{session:{user:{id:owner},access_token:'access',provider_token:'provider'}}})},
    fetcher:async(url,init)=>{
      calls++;
      assert.equal(url,'/api/outlook/nomination-filing');
      assert.equal(init.headers.authorization,'Bearer access');
      assert.equal(init.headers['x-fcos-fcuno-provider-token'],'provider');
      assert.deepEqual(JSON.parse(init.body),{action:'destinations'});
      return Response.json([]);
    },
  });
  assert.deepEqual(await target('destinations'),[]);
  owner='second';
  await assert.rejects(target('destinations'),/account changed/);
  assert.equal(calls,1);
});

test('filing receipts must identify the reviewed bytes and locked destination',()=>{
  const file={name:'NOM B.pdf',sha256:'b'.repeat(64)};
  const destination={recordId:'a00123456789012345'};
  const receipt={mock:false,sha256:file.sha256,fileName:file.name,recordId:destination.recordId,slot:'NOM B',contentVersionId:'068123456789012345'};
  assert.equal(isVerifiedReceipt(receipt,file,destination),true);
  assert.equal(isVerifiedReceipt({...receipt,slot:'Others'},file,destination),false);
  assert.equal(isVerifiedReceipt({...receipt,sha256:'c'.repeat(64)},file,destination),false);
});

test('only an exact upload conflict with a closed unwritten operation allows fresh review',async()=>{
  const closed='FILING_NO_WRITE_NEW_CONFIRMATION_REQUIRED';
  for (const [action,status,code,mayReview] of [
    ['upload',409,closed,true],
    ['upload',500,closed,false],
    ['upload',409,'RECONCILIATION_REQUIRED',false],
    ['confirm',409,closed,false],
    ['reconcile',409,closed,false],
  ]) {
    const request=createFilingConnection({auth:{getSession:async()=>({data:{session:{user:{id:'pilot'},access_token:'fcos'}}})},
      fetcher:async()=>Response.json({code},{status})});
    await assert.rejects(request(action),error=>{
      assert.equal(error.code,code);
      assert.equal(error.uploadClosedWithoutWrite===true,mayReview);
      if (mayReview) assert.match(error.message,/Review the destination again/);
      return true;
    });
  }
});

test('production public config and in-memory mailbox proof use the same-origin filing route',async()=>{
  const config={tenantId:'60cd7946-7dbf-4e94-8da4-537f72d1f833',clientId:'935cafef-5d3d-4dd8-83db-7f929818a5dc',scope:'NomB.Pilot'};
  assert.deepEqual(await readFilingAvailability(async()=>Response.json({enabled:true,mailboxAuth:config})),{enabled:true,mailboxAuth:config});
  const request=createFilingConnection({auth:{getSession:async()=>({data:{session:{user:{id:'pilot'},access_token:'fcos'}}})},mailboxToken:()=>'a.b.c',fetcher:async(url,init)=>{
    assert.equal(url,'/api/outlook/nomination-filing');
    assert.equal(init.headers['x-fcos-outlook-mailbox-token'],'a.b.c');
    assert.equal(init.body.includes('a.b.c'),false);
    return Response.json([]);
  }});
  await request('destinations');
});
