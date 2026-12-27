import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { availablePdfs, readCurrent, prepareSource, revalidateSource } from '../src/outlook/hostedSources.js';
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const bytes = new TextEncoder().encode('%PDF-test');
function setup() {
  const a = { id:'a', name:'nom.pdf', contentType:'application/pdf', size:bytes.length, attachmentType:'file', isInline:false };
  const item = { itemId:'message', itemType:'message', subject:'Nomination', attachments:[a], body:{getAsync:(_type, cb)=>cb({status:'succeeded',value:'First line\nQuoted line'})}, getAllInternetHeadersAsync:cb=>cb({status:'succeeded',value:'From: sender@example.com\r\nTo: recipient@example.com\r\nDate: today'}), getAttachmentContentAsync:(_id,cb)=>cb({status:'succeeded',value:{format:'base64',content:Buffer.from(bytes).toString('base64')}}) };
  return { office:{context:{requirements:{isSetSupported:()=>true},mailbox:{item}}}, item, a };
}
test('only ordinary safe PDF attachments are selectable',()=>{
 const {a} = setup(); const convert = x => ({id:x.id,name:x.name,mime:x.contentType,size:x.size,kind:x.attachmentType,inline:x.isInline});
 assert.equal(availablePdfs([convert(a),convert({...a,id:'cloud',attachmentType:'cloud'}),convert({...a,id:'inline',isInline:true}),convert({...a,id:'bad',name:'../x.pdf'})]).length,1);
});
test('selected PDF can be reviewed when Outlook reports a different size', async () => {
 const {office,a}=setup(); a.size=882;
 const selected=await readCurrent(office);
 const prepared=await prepareSource(office,selected,{kind:'attachment',id:'a'});
 assert.deepEqual(prepared.bytes,bytes);
 assert.equal((await revalidateSource(office,selected,prepared)).file.size,bytes.length);
 await assert.rejects(prepareSource(office,selected,{kind:'attachment',id:'other'}),/no longer available/);
});
test('invalid PDF bytes and excessive actual size fail despite selectable metadata', async () => {
 const {office,item}=setup();
 const selected=await readCurrent(office);
 const source={kind:'attachment',id:'a'};
 const respond=content=>item.getAttachmentContentAsync=(_id,cb)=>cb({status:'succeeded',value:{format:'base64',content}});
 respond('!!!!');
 await assert.rejects(prepareSource(office,selected,source),/Invalid Outlook attachment content/);
 respond(Buffer.from('not a PDF').toString('base64'));
 await assert.rejects(prepareSource(office,selected,source),/not a PDF/);
 // 512 KiB + 1 has the same encoded length as 512 KiB.
 respond(Buffer.from('%PDF-'+'0'.repeat(512*1024-4)).toString('base64'));
 await assert.rejects(prepareSource(office,selected,source),/exceeds/);
 respond(Buffer.alloc(512*1024+4).toString('base64'));
 await assert.rejects(prepareSource(office,selected,source),/exceeds/);
});
test('attachment is re-read and changed content is rejected',async()=>{
 const {office,item} = setup(); const selected=await readCurrent(office); const prepared=await prepareSource(office,selected,{kind:'attachment',id:'a'});
 item.getAttachmentContentAsync=(_id,cb)=>cb({status:'succeeded',value:{format:'base64',content:Buffer.from('%PDF-else').toString('base64')}});
 await assert.rejects(revalidateSource(office,selected,prepared),/changed/);
});
test('changed message and unsupported Unicode fail closed',async()=>{
 const {office,item}=setup(); const selected=await readCurrent(office); item.subject='Changed';
 await assert.rejects(prepareSource(office,selected,{kind:'body'}),/changed/);
 item.body.getAsync=(_type,cb)=>cb({status:'succeeded',value:'貨物'});
 const fresh=await readCurrent(office); await assert.rejects(prepareSource(office,fresh,{kind:'body'}),/cannot be faithfully rendered/);
});
test('body preview creates a PDF on demand', async () => {
 const {office}=setup(); const selected=await readCurrent(office);
 const prepared=await prepareSource(office,selected,{kind:'body'});
 assert.equal(new TextDecoder().decode(prepared.bytes.slice(0,5)),'%PDF-');
 assert.equal(prepared.sourceId,selected.snapshot);
});
test('the same reviewed body reproduces its exact PDF bytes and hash', async () => {
 const {office,item}=setup();
 const source={kind:'body'};
 const first=await prepareSource(office,await readCurrent(office),source);
 const second=await prepareSource(office,await readCurrent(office),source);
 assert.deepEqual(second.bytes,first.bytes);
 assert.equal(second.sha256,first.sha256);
 item.subject='Revised nomination';
 const changed=await prepareSource(office,await readCurrent(office),source);
 assert.notEqual(changed.sha256,first.sha256);
});
