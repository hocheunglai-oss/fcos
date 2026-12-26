import test from 'node:test';
import assert from 'node:assert/strict';
import { hash } from '../api/_termsWorkflow.js';
import { prepareContract, registerRows } from '../api/_contractRegister.js';
const bytes=Buffer.from('%PDF-1.7\nsynthetic');
const b={title:'Fuel',customer:'Test',entity:'HK',effectiveDate:'2026-01-01',expiryDate:'2027-04-01',
  noticeDays:30,renewalRule:'30 days',sha256:hash(bytes),base64:bytes.toString('base64'),confirmed:true};
const prepare=(overrides={})=>prepareContract({...b,...overrides},'owner','2026-01-01');
test('signed version, explicit confirmation and dates are required',()=>{
  for (const invalid of [{confirmed:false},{sha256:hash(Buffer.from('other'))},{noticeDays:''},
    {expiryDate:'2026-02-30'},{effectiveDate:'2027-05-01'},{openEnded:true},{expiryDate:null}])
    assert.throws(()=>prepare(invalid));
});
test('renewals use notice deadline, existing cadence and 09:00 HKT',()=>{
  const {approval,jobs}=prepare();
  assert.equal(approval.noticeDate,'2027-03-02');
  assert.equal(jobs.length,5);
  assert.equal(jobs[0].dueAt,'2026-12-02T01:00:00Z');
  assert.equal(jobs.at(-1).dueAt,'2027-03-02T01:00:00Z');
  assert.equal(prepare({openEnded:true,expiryDate:null,noticeDays:null}).jobs.length,0);
});
test('projection excludes private strategy, drafts and legacy acceptance files',()=>{
  const {a,approval}=prepare();
  a.decisions.push({reason:'PRIVATE'});
  a.drafts.push({text:'PRIVATE'});
  approval.terms=['PRIVATE'];
  a.files.push({id:'e',kind:'email',sha256:b.sha256});
  approval.evidenceId='e';
  const rows=registerRows([a,{library:true}],'2026-02-01');
  assert.equal(rows.length,1);
  assert.equal(rows[0].signedHash,null);
  assert.equal(rows[0].status,'Active');
  assert.ok(!JSON.stringify(rows).includes('PRIVATE'));
  a.files[0].kind='signed-contract';
  assert.equal(registerRows([a],'2027-05-01')[0].status,'Expired');
  assert.equal(registerRows([a],'2027-05-01')[0].signedHash,b.sha256);
});

test('offline archive verifies every revision and rejects altered source files',async()=>{
  const { archive }=await import('../scripts/archive-terms-private.mjs');
  const { realpath, mkdtemp, mkdir, writeFile, readFile }=await import('node:fs/promises');
  const { randomUUID }=await import('node:crypto');
  const root=await mkdtemp((await realpath('/tmp'))+'/register-');
  const id=randomUUID(),file=randomUUID(),src=root+'/export',dir=src+'/files/'+id;
  await mkdir(dir,{recursive:true});
  const payload={id,revision:1,files:[{id:file,sha256:hash(bytes)}]};
  await writeFile(src+'/records.json',JSON.stringify([{id,revision:1,payload}]));
  await writeFile(src+'/history.json',JSON.stringify([{record_id:id,revision:1,snapshot:payload}]));
  await writeFile(src+'/jobs.json','[]');
  await writeFile(dir+'/'+file,bytes);
  assert.equal((await archive(src,root+'/copy')).files,1);
  assert.deepEqual(await readFile(root+'/copy/files/'+id+'/'+file),bytes);
  await writeFile(dir+'/'+file,'changed');
  await assert.rejects(archive(src,root+'/bad'),/digest mismatch/);
  await assert.rejects(readFile(root+'/bad/verified.json'),{code:'ENOENT'});
});

test('register mode rejects old review actions and refuses ordinary staff confirmation',async t=>{
  const {termsRequest}=await import('../api/_termsManagement.js');
  const env={FCOS_TERMS_MODE:'enabled',FCOS_CONTRACT_REGISTER:'enabled',FCOS_TERMS_MANAGER_ID:'manager'};
  for(const [key,value] of Object.entries(env)){
    const old=process.env[key];
    process.env[key]=value;
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old;});
  }
  const profile={active:true,id:'staff'};
  const client={from(table){return {select(){return this;},eq(){return {data:[profile]};},
    order(){assert.equal(table,'terms_records');return {data:[]};}};}};
  const invoke=action=>termsRequest({action},{client,profile},async()=>true);
  assert.deepEqual((await invoke('list')).register,[]);
  await assert.rejects(invoke('registerSigned'),{status:403});
  profile.id='manager';
  assert.deepEqual(await invoke('list'),{manager:true,userId:'manager',register:[],reminders:[]});
  for(const action of ['mailSearch','create','accept','download','draft'])
    await assert.rejects(invoke(action),{status:403});
});
