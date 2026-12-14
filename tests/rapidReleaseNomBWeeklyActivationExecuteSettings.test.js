import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { executeWeeklySettings } from '../scripts/lib/rapid-release/nom-b-weekly-activation/execute-settings.mjs';
import { weeklyEnabledKey, weeklyRosterKey } from '../scripts/lib/rapid-release/nom-b-weekly-activation/configuration-evidence.mjs';

function fixture() {
  const candidate = {sha:'a'.repeat(40),sourceDigest:'b'.repeat(64),lockDigest:'c'.repeat(64)};
  const previous = {sha:'d'.repeat(40),deploymentId:'dpl_Baseline'};
  const {projectId,teamId:accountId} = targets();
  const project = {id:projectId,accountId,autoAssignCustomDomains:false,nodeVersion:'24.x'};
  const environment = [{key:'BASELINE_SETTING',id:'keep',updatedAt:10,target:['production'],type:'encrypted'}];
  previous.configurationDigest = digest({projectId,accountId,nodeVersion:'24.x',environment});
  const baseline = {project,environment,liveDeployment:previous.deploymentId,liveCommit:previous.sha,
    catalogComplete:true,linkedSharedEnvironment:[]};
  const build = {schemaVersion:1,candidateSha:candidate.sha,sourceDigest:candidate.sourceDigest,lockDigest:candidate.lockDigest,
    controllerSha:'e'.repeat(40),qualityPassed:true,performancePassed:true,artifactDigest:'f'.repeat(64),
    buildId:'8'.repeat(64),node:'v24.18.0'};
  const manifest = {candidate,previous,controllerSha:build.controllerSha,build:{buildId:build.buildId,node:build.node},
    selection:{broad:true,normalRole:true,salesforce:false,database:false},prerequisites:null};
  const hashes = ['3','1','2'].map(char=>char.repeat(64));
  const privateValues = {[weeklyRosterKey]:hashes.join(','),[weeklyEnabledKey]:'true'};
  const manifestDigest = digest(manifest);
  const plan = {manifestDigest,sourceCommit:candidate.sha,baselineDeployment:previous.deploymentId,
    configurationDigest:previous.configurationDigest,rosterDigest:digest([...hashes].sort()),
    reporterDigest:'9'.repeat(64),artifactDigest:build.artifactDigest,runId:123,attempt:1};
  const approved = {runId:123,attempt:1,manifestDigest,planDigest:digest(plan),decision:'approved'};
  const nativeJournal = [];
  const nativeRows = [];
  const known = new Map();
  const pending = new Map();
  const privateObservations = {};
  const submits = [];
  const phase = {locked:false,decision:'approved',ackLost:false,lag:false,outerAckLost:false,otherRelease:false};
  const github = {candidateSha:candidate.sha,
    async pages(route) {
      assert.match(route,/environment=fcos-release-journal-v1/u);
      if (phase.otherRelease && !route.includes('&sha=')) {
        const original = nativeJournal.find(row=>row.payload.event==='nom_b_weekly_activation.intent');
        const content = {...original.payload,releaseId:'other-release',sequence:0,previousHash:null};
        delete content.recordHash;
        return [...nativeJournal,{...original,payload:{...content,recordHash:digest(content)}}];
      }
      return [...nativeJournal];
    },
    async write(_route, request) {
      assert(phase.locked);
      assert.equal(request.production_environment,false);
      const privateRoster = privateValues[weeklyRosterKey];
      assert.equal(JSON.stringify(request).includes(privateRoster),false);
      assert.equal(JSON.stringify(request).includes(plan.rosterDigest),false);
      nativeJournal.push({sha:candidate.sha,creator:{id:100},created_at:new Date().toISOString(),payload:request.payload});
      if (phase.outerAckLost && request.payload.event === 'nom_b_weekly_activation.intent') throw Error('ack lost');
    },
  };
  const journal = new DeploymentJournal({github,releaseId:'weekly-test-release',manifestHash:manifestDigest,actorIds:[100]});
  const options = {plan,manifest,build,baseline,privateValues,journal,
    async withExclusiveTransition(callback) {
      assert(!phase.locked);
      phase.locked=true;
      try { return await callback(); }
      finally { phase.locked=false; }
    },
    async authorizeNativeReview(request) {
      assert(phase.locked);
      assert.deepEqual(request,approved);
      return {...approved,decision:phase.decision};
    },
    async readConfiguration() {
      return { observed:{...structuredClone(baseline),environment:[...baseline.environment,...nativeRows]},values:{...privateObservations} };
    },
    async readOriginalOperation({intent,recordedAt}) {
      assert.equal(recordedAt,Date.parse(nativeJournal.find(row=>row.payload.data.operationId===intent.operationId).created_at));
      return known.get(intent.operationId);
    },
    async createOnlySetting({intent,value}) {
      assert(phase.locked);
      assert.equal(nativeJournal.at(-1).payload.event,'nom_b_weekly_setting.intent');
      assert.equal(value,privateValues[intent.key]);
      submits.push(intent.key);
      assert.equal(submits.filter(key=>key===intent.key).length,1);
      const row = {key:intent.key,id:'setting-'+submits.length,updatedAt:10+submits.length,target:['production'],type:'encrypted'};
      nativeRows.push(row);
      privateObservations[intent.key]=value;
      const proof = {operationId:intent.operationId,key:intent.key,rowId:row.id,updatedAt:row.updatedAt,
        nativeOwnershipVerified:true,outcome:'applied',providerOperationId:'request-'+row.id};
      (phase.lag?pending:known).set(intent.operationId,proof);
      if (phase.ackLost) throw Error('ack lost');
    },
  };
  return {options,phase,nativeJournal,submits,pending,known,nativeRows,privateObservations};
}

test('creates in reviewed order and holds the durable outer operation open for staging',async()=>{
  const s=fixture();
  const result=await executeWeeklySettings(s.options);
  assert.deepEqual(s.submits,[weeklyRosterKey,weeklyEnabledKey]);
  assert.equal(result.state,'settings_verified');
  assert.equal(result.configuration.verifiedRecipientCount,3);
  assert.deepEqual(pendingOperations(s.nativeJournal).map(row=>row.event),['nom_b_weekly_activation.intent']);
  assert.deepEqual(await executeWeeklySettings(s.options),result);
  assert.equal(s.submits.length,2);
});

test('recovers the same native outer intent and provider requests after their acknowledgements are lost',async()=>{
  const s=fixture();
  s.phase.outerAckLost=true;
  s.phase.ackLost=true;
  assert.equal((await executeWeeklySettings(s.options)).state,'settings_verified');
  assert.equal(s.nativeJournal.length,7);
  assert.equal(s.submits.length,2);
});

test('blocks enabling while the original roster request is unresolved even when its row is visible',async()=>{
  const s=fixture();
  s.phase.lag=true;
  const hold=await executeWeeklySettings(s.options);
  assert.equal(hold.state,'read-original-operation');
  assert.deepEqual(s.submits,[weeklyRosterKey]);
  assert.deepEqual(await executeWeeklySettings(s.options),hold);
  assert.equal(s.submits.length,1);
  for(const [operation,proof] of s.pending) s.known.set(operation,proof);
  s.phase.lag=false;
  assert.equal((await executeWeeklySettings(s.options)).state,'settings_verified');
  assert.deepEqual(s.submits,[weeklyRosterKey,weeklyEnabledKey]);
});

test('refuses an unowned roster write and leaves the journal alone',async()=>{
  const s=fixture();
  s.nativeRows.push({key:weeklyRosterKey,id:'unowned',updatedAt:14,target:['production'],type:'encrypted'});
  s.privateObservations[weeklyRosterKey]=s.options.privateValues[weeklyRosterKey];
  await assert.rejects(executeWeeklySettings(s.options),/NOM_B_WEEKLY_CONFIGURATION_ALREADY_CHANGED/);
  assert.deepEqual(s.nativeJournal.map(row=>row.payload.event),['release.prepared','build.passed']);
  assert.equal(s.submits.length,0);
});

test('refuses missing approval, a different build and an unresolved earlier release',async()=>{
  const s=fixture();
  s.phase.decision='waiting';
  await assert.rejects(executeWeeklySettings(s.options));
  assert.equal(s.submits.length,0);
  await assert.rejects(executeWeeklySettings({...s.options,build:{...s.options.build,artifactDigest:'a'.repeat(64)}}));
  assert.equal(s.nativeJournal.length,0);
  s.phase.decision='approved';
  s.phase.lag=true;
  await executeWeeklySettings(s.options);
  s.phase.otherRelease=true;
  await assert.rejects(executeWeeklySettings(s.options),{code:'EARLIER_RELEASE_OUTCOME_UNRESOLVED'});
  assert.equal(s.submits.length,1);
});

test('a native intent without a provable timestamp leaves the settings untouched',async()=>{
  const s=fixture();
  const original=s.options.journal.github.write;
  s.options.journal.github.write=async(...args)=>{
    await original(...args);
    if(s.nativeJournal.at(-1).payload.event==='nom_b_weekly_setting.intent') delete s.nativeJournal.at(-1).created_at;
  };
  await assert.rejects(executeWeeklySettings(s.options),/NOM_B_WEEKLY_NATIVE_INTENT_TIME_INVALID/);
  assert.deepEqual(s.submits,[]);
  assert.equal(pendingOperations(s.nativeJournal).length,2);
});
