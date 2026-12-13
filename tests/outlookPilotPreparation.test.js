import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
function setup() {
  const enrollment = { tenantId:'10000000-0000-0000-0000-000000000000', objectId:'20000000-0000-0000-0000-000000000000',
    expiresAt:900, snapshot, mailbox:'fcos-outlook-pilot@cosulich.com.hk', username, userId:'005000000000000001' };
  const plan = { environment:'devee', orgId:env.orgId, instanceUrl:env.instanceUrl, origin, username,
    fcosUserId:'offline', email:'pilot@example.invalid', recordId:'a00000000000000001', expectedSnapshot:'1'.repeat(64),
    salesforceUserId:enrollment.userId, slot:'NOM B', file:{ ...file, sourceId:'FCOS-OUTLOOK-PILOT-'+snapshot } };
  const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
  const intent = {
    planHash: digest([origin,'devee',env.orgId,env.instanceUrl,username,'offline','pilot@example.invalid',
      enrollment.userId,plan.recordId,plan.slot,plan.expectedSnapshot,file.name,file.mime,file.size,sha256,plan.file.sourceId]),
    requestKey: digest(['offline',env.orgId,plan.recordId,plan.slot,file.name,sha256]),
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
