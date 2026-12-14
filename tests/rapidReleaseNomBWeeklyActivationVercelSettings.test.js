import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { createWeeklyVercelSettings } from '../scripts/lib/rapid-release/nom-b-weekly-activation/vercel-settings.mjs';
import { deriveWeeklyIntents } from '../scripts/lib/rapid-release/nom-b-weekly-activation/operation-journal.mjs';
import { environmentOperationComment } from '../scripts/lib/rapid-release/nom-b-weekly-activation/provider-operation-proof.mjs';
import { weeklyEnabledKey, weeklyRosterKey } from '../scripts/lib/rapid-release/nom-b-weekly-activation/configuration-evidence.mjs';

function fixture() {
  const pin = targets();
  const t = Date.parse('2026-12-14T10:00:00.000Z');
  const hashes = ['a','c','b'].map(value=>value.repeat(64));
  const values = {[weeklyRosterKey]:hashes.join(','),[weeklyEnabledKey]:'true'};
  const project = {id:pin.projectId,accountId:pin.teamId,autoAssignCustomDomains:false,nodeVersion:'24.x'};
  const live = {id:'dpl_Active',sha:'1'.repeat(40),state:'READY',tradeFxReporterDigest:'2'.repeat(64)};
  const initial = {id:'existing123',key:'FCOS_DISABLE_EMAIL_DELIVERY',type:'encrypted',target:['production'],updatedAt:t-1000};
  const baseline = {project,environment:[initial],catalogComplete:true,linkedSharedEnvironment:[],
    liveDeployment:live.id,liveCommit:live.sha};
  const plan = {runId:321,attempt:1,manifestDigest:'3'.repeat(64),sourceCommit:'4'.repeat(40),baselineDeployment:live.id,
    configurationDigest:digest({projectId:pin.projectId,accountId:pin.teamId,nodeVersion:'24.x',environment:[initial]}),
    rosterDigest:digest([...hashes].sort()),reporterDigest:live.tradeFxReporterDigest,vercelActorId:'principal123',
    settingsWriteDeadline:new Date(t+120000).toISOString()};
  const manifest = {previous:{sha:live.sha},candidate:{sha:plan.sourceCommit},build:{buildId:'c'.repeat(64)}};
  plan.artifactDigest='d'.repeat(64);
  const read = {principal:plan.vercelActorId,events:[],rows:[{...initial}],next:null,shared:[],status:201,time:t};
  const observations = {reads:[],posts:[],disposed:0};
  const [roster,flag] = deriveWeeklyIntents(plan);
  const context = intent => ({intent,recordedAt:t-100,value:values[intent.key]});
  const execute = (program,args) => {
    assert.equal(program,'vercel');
    if (args[0] === '--version') return 'Vercel CLI 68.2.0';
    assert.deepEqual([args[0],args[2],args[3]],['api','--method','GET']);
    const url = new URL('https://api.vercel.com'+args[1]);
    observations.reads.push(url);
    assert.equal(url.searchParams.get('teamId'),pin.teamId);
    if (url.pathname === '/v2/user') return JSON.stringify({user:{id:read.principal,username:pin.vercelAccount}});
    if (url.pathname === '/v1/env') return JSON.stringify({data:read.shared});
    if (url.pathname === '/v10/projects/'+pin.projectId+'/env') return JSON.stringify({envs:read.rows,pagination:{next:read.next}});
    if (url.pathname === '/v3/events') {
      const entityId=url.searchParams.get('entityId');
      return JSON.stringify({events:entityId ? read.events.filter(event=>event.payload.id===entityId) : read.events});
    }
    const match = read.rows.find(row=>url.pathname === '/v1/projects/'+pin.projectId+'/env/'+row.id);
    assert(match);
    assert.notEqual(match.key,initial.key,'No unrelated setting may be decrypted');
    return JSON.stringify({...match,value:values[match.key]});
  };
  const driver = createWeeklyVercelSettings({plan,manifest,baseline,env:{VERCEL_TOKEN:'synthetic-local-test-only'},execute,
    now:()=>read.time,vercel:{project:async()=>project,currentProduction:async()=>live},
    async fetchImpl(url,options) {
      const request = {url:String(url),...options,body:JSON.parse(options.body)};
      observations.posts.push(request);
      return {status:read.status,redirected:false,body:{async cancel(){observations.disposed++;}}};
    },
  });
  function explain(intent) {
    const row = {id:intent===roster?'roster123':'enable123',key:intent.key,type:'encrypted',target:['production'],
      updatedAt:t+1,createdAt:t+1,comment:environmentOperationComment(intent)};
    read.rows.push(row);
    read.events.push({id:'event-'+row.id,requestId:'request-'+row.id,type:'env-variable-add',
      principalId:plan.vercelActorId,createdAt:t+2,payload:{id:row.id,projectId:pin.projectId}});
  }
  return {driver,read,observations,roster,flag,context,explain,project,live,plan,manifest};
}

test('submits single encrypted create-only request with exact comment and reads the original provider operation',async()=>{
  const sample=fixture();
  assert.equal(await sample.driver.readOriginalOperation(sample.context(sample.roster)),null);
  await sample.driver.createOnlySetting(sample.context(sample.roster));
  const [request]=sample.observations.posts;
  const url=new URL(request.url);
  assert.equal(url.origin,'https://api.vercel.com');
  assert.equal(url.pathname,'/v10/projects/'+targets().projectId+'/env');
  assert.equal(url.searchParams.has('upsert'),false);
  assert.equal(request.redirect,'error');
  assert.equal(request.method,'POST');
  assert.deepEqual(request.body,{key:weeklyRosterKey,value:sample.context(sample.roster).value,
    type:'encrypted',target:['production'],comment:environmentOperationComment(sample.roster)});
  assert.equal(sample.observations.disposed,1);
  sample.explain(sample.roster);
  const proof=await sample.driver.readOriginalOperation(sample.context(sample.roster));
  assert.equal(proof.providerOperationId,'request-roster123');
  assert.equal(proof.nativeOwnershipVerified,true);
  const activity=sample.observations.reads.find(url=>url.pathname==='/v3/events');
  assert.equal(activity.searchParams.get('entityId'),'roster123');
  assert.ok(Date.parse(activity.searchParams.get('until'))>Date.parse(activity.searchParams.get('since')));
  assert.equal(JSON.stringify(proof).includes(request.body.value),false);
  assert.equal(sample.observations.posts.length,1);
});

test('the enable flag can be created only after the exact reviewed roster is present',async()=>{
  const sample=fixture();
  await assert.rejects(sample.driver.createOnlySetting(sample.context(sample.flag)),{code:'NOM_B_WEEKLY_CREATE_ONLY_PRECONDITION_CHANGED'});
  sample.explain(sample.roster);
  await sample.driver.createOnlySetting(sample.context(sample.flag));
  assert.equal(sample.observations.posts.length,1);
  assert.equal(sample.observations.posts[0].body.key,weeklyEnabledKey);
});

test('no provider activity is a wait, not evidence that a visible request can be resubmitted',async()=>{
  const sample=fixture();
  sample.explain(sample.roster);
  sample.read.events=[];
  assert.equal(await sample.driver.readOriginalOperation(sample.context(sample.roster)),null);
  await assert.rejects(sample.driver.createOnlySetting(sample.context(sample.roster)));
  assert.deepEqual(sample.observations.posts,[]);
});

for(const [label,mutate] of [
  ['a different account',s=>{s.read.principal='other-user';}],
  ['enabled automatic Production assignment',s=>{s.project.autoAssignCustomDomains=true;}],
  ['another live deployment',s=>{s.live.id='dpl_Other';}],
  ['removed reporting binding',s=>{delete s.live.tradeFxReporterDigest;}],
  ['an incomplete project catalog',s=>{s.read.next=123;}],
  ['a linked shared variable',s=>{s.read.shared.push({id:'shared'});}],
  ['a changed unrelated variable',s=>{s.read.rows[0].updatedAt++;}],
  ['an expired request deadline',s=>{s.read.time+=120001;}],
]) test('refuses '+label+' before POST',async()=>{
  const sample=fixture();
  mutate(sample);
  await assert.rejects(sample.driver.createOnlySetting(sample.context(sample.roster)));
  assert.deepEqual(sample.observations.posts,[]);
});

test('ambiguous HTTP 409 never creates a second request or claims receipt',async()=>{
  const sample=fixture();
  sample.read.status=409;
  await assert.rejects(sample.driver.createOnlySetting(sample.context(sample.roster)),
    {code:'NOM_B_WEEKLY_WRITE_ACKNOWLEDGEMENT_UNCERTAIN'});
  assert.equal(await sample.driver.readOriginalOperation(sample.context(sample.roster)),null);
  assert.equal(sample.observations.posts.length,1);
  assert.equal(sample.observations.disposed,1);
});

test('mismatched event principal and incomplete activity never verify an original request',async()=>{
  const sample=fixture();
  sample.explain(sample.roster);
  sample.read.events[0].principalId='other-principal';
  await assert.rejects(sample.driver.readOriginalOperation(sample.context(sample.roster)));
  sample.read.events=Array(20).fill(sample.read.events[0]);
  await assert.rejects(sample.driver.readOriginalOperation(sample.context(sample.roster)),{code:'NOM_B_WEEKLY_ACTIVITY_READ_INCOMPLETE'});
});

test('post-promotion catalog read requires the native alias to resolve to the reviewed artifact',async()=>{
  const sample=fixture();
  const proof={planDigest:digest(sample.plan),manifestDigest:sample.plan.manifestDigest,
    artifactDigest:sample.plan.artifactDigest,deploymentId:'dpl_Promoted'};
  await assert.rejects(sample.driver.readLiveConfiguration(proof),{code:'NOM_B_WEEKLY_VERCEL_TARGET_CHANGED'});
  Object.assign(sample.live,{id:proof.deploymentId,sha:sample.manifest.candidate.sha,buildId:sample.manifest.build.buildId,
    artifactDigest:proof.artifactDigest,manifestHash:proof.manifestDigest});
  sample.explain(sample.roster);
  sample.explain(sample.flag);
  const actual=await sample.driver.readLiveConfiguration(proof);
  assert.equal(actual.observed.liveDeployment,proof.deploymentId);
  assert.deepEqual(Object.keys(actual.values).sort(),[weeklyEnabledKey,weeklyRosterKey].sort());
  await assert.rejects(sample.driver.readLiveConfiguration({...proof,planDigest:'0'.repeat(64)}),
    {code:'NOM_B_WEEKLY_VERCEL_PROMOTED_TARGET_CHANGED'});
  assert.equal(sample.observations.posts.length,0);
});

test('before any settings write the native endpoint and row filter must prove the activity schema',async()=>{
  const sample=fixture();
  await assert.rejects(sample.driver.verifyActivityCapability(),{code:'NOM_B_WEEKLY_ACTIVITY_CAPABILITY_UNVERIFIED'});
  const [row]=sample.read.rows;
  row.createdAt=row.updatedAt;
  sample.read.events=[{id:'recorded-activity',requestId:'request-id',principalId:'recorded-principal',
    payload:{projectId:targets().projectId,id:row.id},type:'env-variable-add',createdAt:row.createdAt}];
  await sample.driver.verifyActivityCapability();
  const query=sample.observations.reads.at(-1);
  assert.equal(query.searchParams.get('entityId'),row.id);
  assert.equal(sample.observations.posts.length,0);
  assert.equal(sample.observations.reads.some(url=>url.pathname.endsWith('/env/'+row.id)),false);
});
