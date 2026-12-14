import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparePilotReadback } from '../scripts/lib/outlook-pilot/readback.mjs';
import { createPilotReservation } from '../scripts/lib/outlook-pilot/reserve.mjs';
import { readFileSync, chmodSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { createPilotPreparation } from '../scripts/lib/outlook-pilot/prepare.mjs';

const message = readFileSync(new URL('fixtures/outlook/synthetic-nom-b.eml', import.meta.url), 'utf8');
const email = message.replaceAll('\r\n', '\n');
const bytes = Buffer.from(email.split('filename="FCOS-DEVEE-synthetic-NOM-B.pdf"')[1].split('\n\n')[1].split('\n--')[0], 'base64');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const env = fcosSalesforceEnvironment('devee');
const snapshot = 'a'.repeat(64);
const origin = 'https://localhost:9443';
const username = 'person@example.invalid.devee';
const file = { name:'FCOS-DEVEE-synthetic-NOM-B.pdf', mime:'application/pdf', size:bytes.length, sha256, sourceId:snapshot };
function setup(fcosUserId = 'offline') {
  const enrollment = { tenantId:'10000000-0000-0000-0000-000000000000', objectId:'20000000-0000-0000-0000-000000000000',
    expiresAt:900, snapshot, mailbox:'fcos-outlook-pilot@cosulich.com.hk', username, userId:'005000000000000001' };
  const plan = { environment:'devee', orgId:env.orgId, instanceUrl:env.instanceUrl, origin, username,
    fcosUserId, email:'pilot@example.invalid', recordId:'a00000000000000001', expectedSnapshot:'1'.repeat(64),
    salesforceUserId:enrollment.userId, slot:'NOM B', file:{ ...file, sourceId:'FCOS-OUTLOOK-PILOT-'+snapshot } };
  const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
  const intent = {
    planHash: digest([origin,'devee',env.orgId,env.instanceUrl,username,fcosUserId,'pilot@example.invalid',
      enrollment.userId,plan.recordId,plan.slot,plan.expectedSnapshot,file.name,file.mime,file.size,sha256,plan.file.sourceId]),
    requestKey: digest([fcosUserId,env.orgId,plan.recordId,plan.slot,file.name,sha256]),
    destination: { environment:'devee', recordId:plan.recordId, slot:plan.slot },
    salesforceUserId: enrollment.userId, expectedSnapshot:plan.expectedSnapshot, file:{...plan.file},
    requiresDurableIntentBeforeCommit:true,
  };
  const state = { intent, time:1, actor:{...enrollment,expiresAt:500}, admin:false, calls:0, end:50 };
  const options = { enrollment, plan, now:()=>state.time, verifyMailbox:async()=>state.actor,
    guardOptions:{principal:async()=>({isAdmin:state.admin, active:true})},
    createGuard: config => ({ prepare:async (handle, address, payload) => {
      state.calls++;
      await config.principal();
      assert.equal(config.canonicalEnvironment.orgId,env.orgId);
      assert.equal(address,origin);
      assert.deepEqual(payload,bytes);
      state.time=state.end;
      return state.intent;
    } }) };
  return { options, state, input:{origin,file:{...file,bytes:Buffer.from(bytes)}} };
}
test('dated synthetic fixture maps only the enrolled PDF to preparation',async()=>{
  assert.match(email,/^Date: Mon, 23 Nov 2026 00:00:00 \+0000\n/);
  const {options,state,input}=setup();
  const prepare=createPilotPreparation(options);
  const result=prepare(input);
  input.file.bytes.fill(0);
  assert.deepEqual(await result,state.intent);
  assert.equal(state.calls,1);
});
for (const [name,edit] of Object.entries({
  'missing local actor':f=>delete f.options.plan.fcosUserId,
  'missing actor email':f=>delete f.options.plan.email,
  'invalid Salesforce record':f=>f.options.plan.recordId='short',
  'malformed initial fingerprint':f=>f.options.plan.expectedSnapshot='invalid',
  'foreign mailbox':f=>f.options.enrollment.mailbox='other@example.invalid',
  'unapproved actor':f=>f.options.plan.salesforceUserId='005000000000000002',
  'administrator':f=>f.options.plan.username=env.username,
  'production':f=>f.options.plan.environment='production',
  'arbitrary snapshot':f=>f.options.plan.file.sourceId='FCOS-OUTLOOK-PILOT-other',
  'substituted digest':f=>f.options.plan.file.sha256='0'.repeat(64),
  'long enrollment':f=>f.options.enrollment.expiresAt=900002,
})) test('rejects '+name,()=>{const f=setup();edit(f);assert.throws(()=>createPilotPreparation(f.options),/mismatch/);});
for(const [name,edit] of Object.entries({
  'foreign tenant':f=>f.state.actor.tenantId='foreign',
  'wrong mailbox principal':f=>f.state.actor.objectId='other',
  'expired token':f=>f.state.actor.expiresAt=1,
  'another source':f=>f.input.file.sourceId='b'.repeat(64),
  'altered bytes':f=>f.input.file.bytes[5]++,
  'different origin':f=>f.input.origin='https://example.invalid',
})) test('stops before Salesforce for '+name,async()=>{
  const f=setup();edit(f);await assert.rejects(createPilotPreparation(f.options)(f.input),/mismatch/);assert.equal(f.state.calls,0);
});
test('refuses admin privilege and a session expiring during preparation',async()=>{
  for(const patch of [{admin:true},{end:500}]) {
    const f=setup();Object.assign(f.state,patch);
    await assert.rejects(createPilotPreparation(f.options)(f.input),/mismatch/);
  }
});

for (const [name, change] of Object.entries({
  'flag alone': state => state.intent={requiresDurableIntentBeforeCommit:true},
  'destination': state => state.intent.destination.recordId='a00000000000000002',
  'org': state => state.intent.destination.environment='production',
  'slot': state => state.intent.destination.slot='NOM A',
  'reader': state => state.intent.salesforceUserId='005000000000000002',
  'slot fingerprint': state => state.intent.expectedSnapshot='b'.repeat(64),
  'PDF': state => state.intent.file.sha256='f'.repeat(64),
  'source': state => state.intent.file.sourceId='unverified',
  'approval': state => state.intent.planHash='c'.repeat(64),
  'idempotency key': state => state.intent.requestKey='d'.repeat(64),
  'extra data': state => state.intent.unexpected='other',
})) test('rejects mismatched prepared intent: '+name,async()=>{
  const {options,state,input}=setup();
  change(state);
  await assert.rejects(createPilotPreparation(options)(input),/mismatch/);
});

function journal(t) {
  const root=mkdtempSync(join(realpathSync(tmpdir()),'fcos-synthetic-journal-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const directory=join(root,'journal');
  mkdirSync(directory,{mode:0o700});
  return directory;
}

test('one exclusive private reservation across concurrent callers and restart',async t=>{
  const directory=journal(t);
  const {options,input,state}=setup();
  const open=()=>createPilotReservation({...options,directory});
  const results=await Promise.allSettled(Array.from({length:8},()=>open()(input)));
  const successful=results.filter(r=>r.status==='fulfilled');
  assert.equal(successful.length,1);
  assert.equal(results.filter(r=>r.reason?.message.includes('Reconcile')).length,7);
  const marker=successful[0].value;
  assert.deepEqual(readdirSync(directory),[marker.slot+'.json']);
  const filePath=join(directory,marker.slot+'.json');
  const original=readFileSync(filePath,'utf8');
  assert.equal(statSync(filePath).mode & 0o777,0o600);
  assert.deepEqual(JSON.parse(original),marker);
  assert.equal(marker.requestKey,state.intent.requestKey);
  assert.equal(marker.planHash,state.intent.planHash);
  for (const secret of [options.plan.email,options.plan.recordId,username,file.name,options.enrollment.mailbox,
    options.enrollment.objectId,options.enrollment.tenantId,bytes.toString('base64')]) assert(!original.includes(secret));
  await assert.rejects(open()(input),/Reconcile/);
  assert.equal(readFileSync(filePath,'utf8'),original);
});

test('a truncated marker cannot be reused after a crash',async t=>{
  const directory=journal(t);
  const {options,input}=setup();
  const key=createHash('sha256').update(JSON.stringify([env.orgId,options.plan.recordId.slice(0,15),'NOM B'])).digest('hex');
  const filePath=join(directory,key+'.json');
  writeFileSync(filePath,'{',{mode:0o600});
  await assert.rejects(createPilotReservation({...options,directory})(input),/Reconcile/);
  assert.equal(readFileSync(filePath,'utf8'),'{');
});

test('a denied actor or altered plan never reserves a slot',async t=>{
  const directory=journal(t);
  for(const change of [f=>f.state.admin=true,f=>f.state.intent.planHash='f'.repeat(64),f=>f.state.end=600]) {
    const f=setup();change(f);
    await assert.rejects(createPilotReservation({...f.options,directory})(f.input),/mismatch/);
  }
  assert.deepEqual(readdirSync(directory),[]);
});

test('journal refuses aliases, broad access and directory replacement during checks',async t=>{
  const directory=journal(t);
  const {options,input}=setup();
  const open=dir=>createPilotReservation({...options,directory:dir});
  symlinkSync(directory,directory+'-alias');
  assert.throws(()=>open(directory+'-alias'),/Reconcile/);
  chmodSync(directory,0o750);
  assert.throws(()=>open(directory),/Reconcile/);
  chmodSync(directory,0o700);
  const reserve=open(directory);
  renameSync(directory,directory+'-prior');
  mkdirSync(directory,{mode:0o700});
  await assert.rejects(reserve(input),/Reconcile/);
  assert.deepEqual(readdirSync(directory),[]);
});

test('changing the approved actor and request key does not unlock an occupied destination',async t=>{
  const directory=journal(t);
  const a=setup(), b=setup('second-offline-actor');
  const first=await createPilotReservation({...a.options,directory})(a.input);
  const second=await createPilotPreparation(b.options)(b.input);
  assert.notEqual(first.requestKey,second.requestKey);
  assert.notEqual(first.planHash,second.planHash);
  await assert.rejects(createPilotReservation({...b.options,directory})(b.input),/Reconcile/);
  assert.deepEqual(readdirSync(directory),[first.slot+'.json']);
});

test('reconcile one saved DEVEE PDF against the journal without releasing the slot',async t=>{
  const directory=journal(t);
  const {options,input,state}=setup();
  const reserve=createPilotReservation({...options,directory});
  const marker=await reserve(input);
  const original=readFileSync(join(directory,marker.slot+'.json'),'utf8');
  const actor=options.enrollment.userId, recordId=options.plan.recordId;
  const documentId='069000000000001AAA', versionId='068000000000001AAA';
  const common={salesforceUserId:actor,recordId,slot:'NOM B',versionNumber:1,receivedStatus:'🟢'};
  const stemId='a0H000000000001AAA', reference='HK2600001T';
  const stemName=reference+' - FCOSFILINGBuyer';
  const title=stemName+' - NOM B.pdf';
  const receipt={...common,createdAt:'1970-01-01T00:00:01Z',key:marker.requestKey,mock:false,slotVerified:true,receivedVerified:true,
    contentDocumentId:documentId,contentVersionId:versionId,snapshotFingerprint:snapshot,
    title,fileName:file.name,mime:file.mime,size:file.size,sha256:file.sha256};
  const current={...common,documentId,versionId,fingerprint:snapshot,ownerId:actor,
    recordAudience:'AllUsers:V',sharingPrivacy:'N',sharingOption:'A',recordTypeDeveloperName:'Buyer',
    stemName,slotBase:stemName+' - NOM B',latestName:file.name,currentMime:file.mime};
  const query=(...records)=>({done:true,records,totalSize:records.length});
  const link={ContentDocumentId:documentId,LinkedEntityId:recordId,ShareType:'V',Visibility:'AllUsers'};
  const document={Id:documentId,OwnerId:actor,LatestPublishedVersionId:versionId,SharingPrivacy:'N',SharingOption:'A'};
  const version={ContentDocumentId:documentId,Id:versionId,CreatedById:actor,FirstPublishLocationId:actor,ContentSize:file.size,
    CreatedDate:'1970-01-01T00:00:01.999+0000',PublishStatus:'P',Title:title,VersionNumber:'1',IsLatest:true,PathOnClient:file.name};
  const result={receipt,snapshot:current,requestHash:marker.planHash};
  const scope={Name:'ActivePilot',Organization_Id__c:env.orgId,Actor_Id__c:actor,
    File_SHA256__c:file.sha256,Nomination_Id__c:recordId,
    Stem_Digest__c:createHash('sha256').update(stemId+'|'+reference).digest('hex')};
  const parent={Id:recordId,OwnerId:actor,Deprecated__c:false,Received__c:'🟢',
    RecordType:{DeveloperName:'Buyer'},STEM__c:stemId,STEM__r:{Name:stemName,RefCode__c:reference}};
  const evidence={enrolledScope:query(scope),nomination:query(parent),orgId:env.orgId,instanceUrl:env.instanceUrl,isSandbox:true,documentId,bytes,
    initialReceipt:{...receipt},observedAt:2050,links:query(link),documents:query(document),versions:query(version),distributions:query()};
  const verify=({m=JSON.parse(original),i=state.intent,r=result,e=evidence}={})=>comparePilotReadback(m,i,r,e);
  assert.equal(verify(),true);
  assert.equal(verify({e:{...evidence,versions:query({...version,CreatedDate:'1970-01-01T00:00:01.001Z'})}}),true);
  for(const change of [
    {nomination:query({...parent,STEM__c:'a0H000000000002AAA'})},
    {nomination:undefined},{nomination:query()},{nomination:query(parent,parent)},
    {nomination:{...query(parent),done:false}},{nomination:{...query(parent),nextRecordsUrl:'next'}},
    {enrolledScope:undefined},{enrolledScope:query()},{enrolledScope:query(scope,scope)},
    ...[{Id:actor},{OwnerId:recordId},{Deprecated__c:true},{Received__c:'🔴'},
      {RecordType:{DeveloperName:'Supplier'}},{STEM__r:{Name:stemName,RefCode__c:'HK2600002T'}},
      {STEM__r:{Name:'different',RefCode__c:reference}}].map(diff=>({nomination:query({...parent,...diff})})),
    ...[{Name:'other'},{Organization_Id__c:'other'},{Nomination_Id__c:actor},{Actor_Id__c:recordId},
      {File_SHA256__c:snapshot},{Stem_Digest__c:undefined},{Stem_Digest__c:snapshot}]
      .map(diff=>({enrolledScope:query({...scope,...diff})})),
  ])assert.equal(verify({e:{...evidence,...change}}),false);
  // Even consistent receipt, title, snapshot and administrator data must
  // still agree with the private enrollment captured before the pilot.
  const otherStem='HK2600002T - FCOSFILINGBuyer';
  const otherTitle=otherStem+' - NOM B.pdf';
  const otherReceipt={...receipt,title:otherTitle};
  assert.equal(verify({
    r:{...result,receipt:otherReceipt,snapshot:{...current,stemName:otherStem,slotBase:otherStem+' - NOM B'}},
    e:{...evidence,initialReceipt:otherReceipt,versions:query({...version,Title:otherTitle}),
      nomination:query({...parent,STEM__c:'a0H000000000002AAA',STEM__r:{Name:otherStem,RefCode__c:'HK2600002T'}})},
  }),false);
  // A valid later GET must not hide a contradictory or partial original receipt.
  for (const [field,value] of Object.entries({
    mock:true,slotVerified:false,receivedVerified:false,receivedStatus:'pending',
    versionNumber:2,title:'different.pdf',fileName:'other.pdf',mime:'image/png',size:file.size+1,
  })) {
    for (const replacement of [value,undefined]) {
      const initialReceipt={...receipt,[field]:replacement};
      assert.equal(verify({e:{...evidence,initialReceipt}}),false,field);
    }
  }
  for(const createdAt of [undefined,'','1970-02-30T00:00:01Z','1970-01-01T00:00:01+0000',
    '1970-01-01T00:00:01.000Z','1970-01-01T00:00:00Z','1970-01-01T00:00:03Z']){
    const altered={...receipt,createdAt};
    assert.equal(verify({r:{...result,receipt:altered},e:{...evidence,initialReceipt:altered}}),false);
  }
  const owner={...link,LinkedEntityId:actor,ShareType:'I'};
  assert.equal(verify({e:{...evidence,links:query(owner,link)}}),true);
  for(const change of [
    {m:{...marker,reservedAt:2000}},{m:{...marker,reservedAt:undefined}},
    {m:null},{m:{...marker,slot:'0'.repeat(64)}},{i:{...state.intent,expectedSnapshot:snapshot}},
    {r:null},{r:{...result,requestHash:'f'.repeat(64)}},
    ...[{mock:true},{key:'stale'},{slotVerified:false},{salesforceUserId:'other'},{recordId:'other'},
      {versionNumber:2},{sha256:'changed'},{snapshotFingerprint:'old'},{receivedStatus:'pending'}]
      .map(delta=>({r:{...result,receipt:{...receipt,...delta}}})),
    ...[{versionId:'new'},{ownerId:'other'},{recordTypeDeveloperName:'Supplier'},{sharingPrivacy:'P'},
      {recordAudience:'AllUsers:C'},{currentMime:'image/png'},{latestName:'other.pdf'}]
      .map(delta=>({r:{...result,snapshot:{...current,...delta}}})),
    ...[{documents:undefined},{documents:query()},{documents:query(document,document)},
      {documents:{...query(document),done:false}},{documents:{...query(document),nextRecordsUrl:'cursor'}},
      {documents:{...query(document),totalSize:2}},
      ...[{Id:'other'},{OwnerId:'other'},{LatestPublishedVersionId:'other'},{SharingPrivacy:'P'},{SharingOption:'R'}]
        .map(delta=>({documents:query({...document,...delta})})),
      ...[undefined,recordId,'other'].map(FirstPublishLocationId=>({versions:query({...version,FirstPublishLocationId})})),
      {initialReceipt:null},{initialReceipt:{...receipt,createdAt:'1970-01-01T00:00:02Z'}},
      {initialReceipt:{...receipt,key:'another'}},{observedAt:1998},{observedAt:undefined},
      ...[undefined,'bad','1970-01-01T00:00:02.000Z','1970-01-01T00:00:00.001Z']
        .map(CreatedDate=>({versions:query({...version,CreatedDate})})),
      {versions:query({...version,PublishStatus:'D'})},{orgId:'other'},{isSandbox:false},{instanceUrl:'other'},{documentId:'other'},
      {bytes:Buffer.alloc(bytes.length)},{versions:query(version,version)},{versions:query({...version,IsLatest:false})},
      {distributions:query({})},{distributions:{...query(),done:false}},{links:query()},
      {links:query({...link,ShareType:'C'})},{links:query(link,link)},{links:query(link,owner,owner)},
      {links:query(link,{...owner,LinkedEntityId:'other'})},{links:{...query(link),totalSize:2}}]
      .map(delta=>({e:{...evidence,...delta}})),
  ])assert.equal(verify(change),false);
  await assert.rejects(reserve(input),/Reconcile/);
  assert.equal(readFileSync(join(directory,marker.slot+'.json'),'utf8'),original);
});
