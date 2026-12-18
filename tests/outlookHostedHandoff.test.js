import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createHandoffReceiver,dialogAttempt,encodeHandoff } from '../src/outlookFiling/handoff.js';

const origin='https://fcos.example';
const attempt='a'.repeat(48);
const selected=()=> {
  const bytes=new TextEncoder().encode('%PDF-1.7\n'+'test\n'.repeat(20000));
  return {bytes,name:'NOM B.pdf',mime:'application/pdf',sha256:createHash('sha256').update(bytes).digest('hex'),
    sourceId:'b'.repeat(64),source:{kind:'attachment'}};
};
const event=(data,which=origin)=>({origin:which,message:JSON.stringify({attempt,...data})});

test('handoff keeps the exact reviewed PDF and accepts only the pinned dialog origin and nonce', async()=>{
  const {meta,parts}=encodeHandoff(selected());
  const receive=createHandoffReceiver(origin,attempt);
  assert.equal(await receive(event({type:'start',meta},'https://external.example')),null);
  assert.equal(await receive(event({type:'start',meta,attempt:'d'.repeat(48)})),null);
  assert.equal(await receive(event({type:'start',meta})),null);
  let accepted;
  for (let index=0; index<parts.length; index++) accepted=await receive(event({type:'file-part',part:parts[index],index}));
  assert.equal(accepted.file.sha256,meta.sha256);
  assert.equal(accepted.file.base64,parts.join(''));
  assert.equal(await receive(event({type:'start',meta})),null);
});

test('dialog link tolerates only Office host metadata and PDF bytes must match after transfer', async()=>{
  assert.equal(dialogAttempt(origin+'/outlook/nom-b-review.html?attempt='+attempt, origin),attempt);
  const url = origin+'/outlook/nom-b-review.html?attempt='+attempt;
  assert.equal(dialogAttempt(url+'&_host_Info=Outlook',origin), attempt);
  assert.equal(dialogAttempt(url+'&_host_info=Outlook',origin), attempt);
  assert.throws(()=>dialogAttempt(url+'&_host_Info=Outlook&_host_info=duplicate',origin));
  assert.throws(()=>dialogAttempt(url+'&attempt='+attempt,origin));
  assert.throws(()=>dialogAttempt(url+'&file=anything',origin));
  assert.throws(()=>dialogAttempt(url+'#fragment',origin));
  assert.throws(()=>dialogAttempt('https://external.example/outlook/nom-b-review.html?attempt='+attempt,origin));
  const {meta,parts}=encodeHandoff(selected());
  const receive=createHandoffReceiver(origin,attempt);
  await receive(event({type:'start',meta:{...meta,sha256:'c'.repeat(64)}}));
  for (let index=0; index<parts.length-1; index++) await receive(event({type:'file-part',part:parts[index],index}));
  await assert.rejects(receive(event({type:'file-part',part:parts.at(-1),index:parts.length-1})),/differs/);
});

test('oversized PDFs and reordered chunks are rejected', async()=>{
  const file=selected();
  assert.throws(()=>encodeHandoff({...file,bytes:new Uint8Array(513*1024)}),/512 KiB/);
  const {meta,parts}=encodeHandoff(file);
  const receive=createHandoffReceiver(origin,attempt);
  await receive(event({type:'start',meta}));
  await assert.rejects(receive(event({type:'file-part',part:parts[1],index:1})),/not be received/);
});

test('mailbox proof travels only in the matching attempt and is delivered with verified PDF',async()=>{
  const {meta,parts}=encodeHandoff(selected());
  const receive=createHandoffReceiver(origin,attempt);
  await receive(event({type:'start',meta,mailboxToken:'wrong.token.value',attempt:'d'.repeat(48)}));
  await receive(event({type:'start',meta,mailboxToken:'a.b.c'}));
  let accepted;
  for (let index=0;index<parts.length;index++) accepted=await receive(event({type:'file-part',part:parts[index],index}));
  assert.equal(accepted.mailboxToken,'a.b.c');
  const invalid=createHandoffReceiver(origin,attempt);
  await assert.rejects(invalid(event({type:'start',meta,mailboxToken:'not a token'})),/invalid/);
});
