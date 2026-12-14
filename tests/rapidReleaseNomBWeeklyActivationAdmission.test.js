import assert from 'node:assert/strict';
import test from 'node:test';
import {digest,targets} from '../scripts/lib/rapid-release/contract.mjs';
import {admitWeeklyCandidateStage as admit} from '../scripts/lib/rapid-release/nom-b-weekly-activation/activation-stage-admission.mjs';
import {deriveWeeklyIntents,nextWeeklyOperation} from '../scripts/lib/rapid-release/nom-b-weekly-activation/operation-journal.mjs';
import {weeklyEnabledKey as enabled,weeklyRosterKey as roster} from '../scripts/lib/rapid-release/nom-b-weekly-activation/configuration-evidence.mjs';
import {weeklyRuntimeScopeDigest} from '../scripts/lib/rapid-release/nom-b-weekly-activation/runtime-smoke-evidence.mjs';

import {admitWeeklyPromotionRecovery,weeklyRecoveryReader} from '../scripts/lib/rapid-release/nom-b-weekly-activation/recover-promotion.mjs';
import {weeklyPromotionRequest} from '../scripts/lib/rapid-release/nom-b-weekly-activation/promote-stage.mjs';

function fixture() {
  const {projectId,teamId} = targets();
  const project={id:projectId,accountId:teamId,autoAssignCustomDomains:false,nodeVersion:'24.x'};
  const hashes=['b','a','c'].map(c=>c.repeat(64));
  const row = (key,id) => ({key,id,updatedAt:12,target:['production'],type:'encrypted'});
  const previousConfig=[row('GLOBAL_MAIL_GUARD','baseline-mail')];
  const baseline={project,environment:previousConfig,liveDeployment:'dpl_Old',liveCommit:'a'.repeat(40),
    catalogComplete:true,linkedSharedEnvironment:[]};
  const configurationDigest=digest({projectId,accountId:teamId,nodeVersion:'24.x',environment:previousConfig});
  const observed=structuredClone(baseline);
  const rows=[row(roster,'roster-record'),row(enabled,'enabled-record')];
  observed.environment.push(...rows);
  const build={buildId:'build-exact',artifactDigest:'8'.repeat(64),candidateSha:'d'.repeat(40),
    controllerSha:'7'.repeat(40),sourceDigest:'9'.repeat(64),lockDigest:'a'.repeat(64),qualityPassed:true,performancePassed:true};
  const manifest={releaseId:'weekly-recovery-fixture',previous:{sha:baseline.liveCommit,deploymentId:baseline.liveDeployment,configurationDigest},
    candidate:{sha:build.candidateSha,sourceDigest:build.sourceDigest,lockDigest:build.lockDigest},
    controllerSha:build.controllerSha,build:{buildId:build.buildId},prerequisites:null,
    selection:{database:false,salesforce:false,broad:true,normalRole:true,modules:['admin']}};
  const plan={sourceCommit:manifest.candidate.sha,baselineDeployment:baseline.liveDeployment,
    configurationDigest,rosterDigest:digest([...hashes].sort()),manifestDigest:digest(manifest),
    reporterDigest:'6'.repeat(64),artifactDigest:build.artifactDigest,runId:123,attempt:1,
    promotionDeadline:'2026-12-14T11:20:00.000Z'};
  const reviewed={runId:plan.runId,attempt:1,manifestDigest:plan.manifestDigest,planDigest:digest(plan),decision:'approved'};
  const journalRecords=[];
  deriveWeeklyIntents(plan).forEach((intent,index)=>{
    const {key,id:rowId,updatedAt}=rows[index];
    journalRecords.push(intent);
    const result=nextWeeklyOperation({plan,records:journalRecords,observedRows:rows.slice(0,index+1)
      .map(({key,id,updatedAt})=>({key,id,updatedAt,scopeVerified:true,expectedValueVerified:true})),
      operationProof:{key,operationId:intent.operationId,nativeOwnershipVerified:true,outcome:'applied',
        rowId,updatedAt,providerOperationId:'request-'+rowId}}).result;
    journalRecords.push(result);
  });
  const staged={id:'dpl_Staged',sha:plan.sourceCommit,state:'READY',target:'production',aliasAssigned:false,
    tradeFxReporterDigest:plan.reporterDigest,manifestHash:digest(manifest),
    buildId:build.buildId,artifactDigest:build.artifactDigest};
  const stagedSmoke={passed:true,deploymentId:staged.id,buildId:staged.buildId,login:true,restrictedAccess:true,
    businessWrites:0,normalRole:true,modules:['admin']};
  const runtimeSmoke={deploymentId:staged.id,buildId:staged.buildId,
    scopeDigest:weeklyRuntimeScopeDigest({deploymentId:staged.id,buildId:staged.buildId,
      stageMode:'activation',rosterDigest:plan.rosterDigest}),weeklyConfigurationVerified:true,rosterVerified:true,
    readOnlyVerified:true,outboundDenied:true};
  return {plan,manifest,reviewed,build,journalRecords,staged,stagedSmoke,runtimeSmoke,
    configuration:{baseline,observed,values:{[roster]:hashes.join(','),[enabled]:'true'}}};
}

test('binds protected review, journal, cleaned configuration and normal staging proof to one deployment',()=>{
  const sample=fixture();
  const result=admit(sample);
  assert.equal(result.deploymentId,sample.staged.id);
  assert.notEqual(result.previousConfigurationDigest,result.resultingConfigurationDigest);
  assert.equal(result.verifiedRecipientCount,3);
  assert.ok(!JSON.stringify(result).includes(sample.plan.rosterDigest));
  assert.equal(result.runtimeSmokeDigest,digest(sample.runtimeSmoke));
});

for (const [name,mutate] of [
  ['pending review',s=>{s.reviewed.decision='waiting';}],
  ['changed review scope',s=>{s.reviewed.planDigest='1'.repeat(64);}],
  ['different run or attempt',s=>{s.reviewed.attempt=2;}],
  ['changed manifest',s=>{s.manifest.candidate.sha='1'.repeat(40);}],
  ['unresolved enable submission',s=>{s.journalRecords.pop();}],
  ['unrelated environment drift',s=>{s.configuration.observed.environment[0].updatedAt++;}],
  ['lost or changed live alias',s=>{s.configuration.observed.liveDeployment='dpl_Other';}],
  ['alias already assigned',s=>{s.staged.aliasAssigned=true;}],
  ['interrupted stage',s=>{s.staged.state='BUILDING';}],
  ['different quality artifact',s=>{s.build.artifactDigest='2'.repeat(64);}],
  ['different quality controller',s=>{s.build.controllerSha='2'.repeat(40);}],
  ['stage metadata scoped to a different manifest',s=>{s.staged.manifestHash='2'.repeat(64);}],
  ['different staged artifact',s=>{s.staged.artifactDigest='1'.repeat(64);}],
  ['reporter binding missing',s=>{delete s.staged.tradeFxReporterDigest;}],
  ['missing ordinary role coverage',s=>{s.stagedSmoke.normalRole=false;}],
  ['business write in staged smoke',s=>{s.stagedSmoke.businessWrites=1;}],
  ['runtime proof from another deployment',s=>{s.runtimeSmoke.deploymentId='dpl_Other';}],
  ['runtime proof with another roster digest',s=>{s.runtimeSmoke.scopeDigest='1'.repeat(64);}],
  ['runtime with open mail',s=>{s.runtimeSmoke.outboundDenied=false;}],
]) test('rejects '+name,()=>{const sample=fixture();mutate(sample);assert.throws(()=>admit(sample));});

function recoveryFixture() {
  const sample=fixture();
  const {plan,manifest,build,reviewed,staged,stagedSmoke,runtimeSmoke}=sample;
  stagedSmoke.weeklyRuntime=runtimeSmoke;
  const proof=admit(sample);
  const results=[];
  const chain=[];
  const entry=(event,data,created_at='2026-12-14T11:05:00Z')=>{
    const payload={event,data,sequence:chain.length,previousHash:chain.at(-1)?.payload.recordHash ?? null};
    return {created_at,payload:{...payload,recordHash:digest(payload)}};
  };
  function seed(event,data) { chain.push(entry(event,data)); }
  const manifestDigest=digest(manifest), planDigest=digest(plan);
  seed('nom_b_weekly_activation.intent',{operationId:planDigest,planDigest,manifestDigest,runId:plan.runId,attempt:1});
  seed('stage.result',{result:staged});
  seed('nom_b_weekly_stage.verified',{proof,stagedSmoke});
  const request=weeklyPromotionRequest(proof,plan);
  const operationId=manifest.releaseId+'-promote';
  seed('promote.intent',{operationId,request,requestHash:digest(request)});
  const recovery={runId:124,originalRunId:plan.runId,originalHead:chain.at(-1).payload.recordHash,
    originalCompletedAt:'2026-12-14T11:10:00.000Z',reviewDigest:'4'.repeat(64)};
  const alias={deploymentId:staged.id,updatedAt:Date.parse('2026-12-14T11:06:00Z')};
  const live={...staged};
  const journal={read:async()=>[...chain],assertNoUnresolvedOtherRelease:async()=>{},
    async append(event,data,{expectedPreviousHash}) {
      assert.equal(expectedPreviousHash,chain.at(-1).payload.recordHash);
      const row=entry(event,data);
      chain.push(row);
      results.push(event);
      return row;
    }};
  const authorize=async()=>reviewed;
  const provider=weeklyRecoveryReader({currentProduction:async()=>live,productionAliasFacts:async()=>alias,
    promote:()=>{throw Error('unexpected write');}},authorize);
  return {options:{recovery,plan,manifest,build,journal,provider,authorize},alias,live,chain,results,seed};
}

test('recovery uses original provider activation time and resumes without any Vercel mutator',async()=>{
  const f=recoveryFixture();
  for (const name of ['stage','promote','rollback','rawDeployment','ready','write']) {
    assert.equal(f.options.provider[name],undefined);
  }
  await admitWeeklyPromotionRecovery(f.options);
  assert.deepEqual(f.results,['nom_b_weekly_recovery.admitted','production.activated']);
  assert.equal(f.chain.at(-1).payload.data.activatedAt,'2026-12-14T11:06:00.000Z');
  await admitWeeklyPromotionRecovery(f.options);
  assert.equal(f.results.length,2);
  await assert.rejects(f.options.provider.discover({phase:'stage'}),{code:'NOM_B_WEEKLY_RECOVERY_REQUIRES_PROMOTION'});
});

for (const [name,mutate] of [
  ['wrong reviewed journal head',f=>{f.options.recovery.originalHead='f'.repeat(64);}],
  ['no native promotion intent',f=>{f.chain.pop();f.options.recovery.originalHead=f.chain.at(-1).payload.recordHash;}],
  ['original request hash mismatch',f=>{f.chain.at(-1).payload.data.requestHash='a'.repeat(64);}],
  ['changed source at the live alias',f=>{f.live.sha='b'.repeat(40);}],
  ['production alias changed between reads',f=>{f.alias.deploymentId='dpl_Different';}],
  ['alias timestamp predates original intent',f=>{f.alias.updatedAt=Date.parse('2026-06-14T11:06:00Z');}],
  ['alias timestamp is newer than the original run',f=>{f.alias.updatedAt=Date.parse('2026-12-14T11:11:00Z');}],
  ['saved result with wrong source',f=>{
    f.seed('promote.result',{operationId:f.options.manifest.releaseId+'-promote',outcome:'applied',result:{...f.live,sha:'b'.repeat(40)}});
    f.options.recovery.originalHead=f.chain.at(-1).payload.recordHash;
  }],
]) test('recovery leaves the journal unchanged for '+name,async()=>{
  const f=recoveryFixture();
  mutate(f);
  await assert.rejects(admitWeeklyPromotionRecovery(f.options));
  assert.deepEqual(f.results,[]);
});

test('a fresh approved recovery can resume the same promotion after the earlier recovery stopped',async()=>{
  const f=recoveryFixture();
  await admitWeeklyPromotionRecovery(f.options);
  const first=f.chain.find(row=>row.payload.event==='nom_b_weekly_recovery.admitted');
  f.options.recovery={...f.options.recovery,runId:125,reviewDigest:'5'.repeat(64)};
  await admitWeeklyPromotionRecovery(f.options);
  const newer=f.chain.at(-1);
  assert.equal(newer.payload.event,'nom_b_weekly_recovery.admitted');
  assert.deepEqual([first.payload.data.runId,newer.payload.data.runId,newer.payload.data.reviewDigest],[124,125,'5'.repeat(64)]);
  assert.deepEqual(newer.payload.data.originalHead,first.payload.data.originalHead);
  assert.deepEqual(f.results,['nom_b_weekly_recovery.admitted','production.activated','nom_b_weekly_recovery.admitted']);
  await admitWeeklyPromotionRecovery(f.options);
  assert.equal(f.results.length,3);
});

test('fresh recovery completes a missing activation stamp after the first admission was written',async()=>{
  const f=recoveryFixture();
  const append=f.options.journal.append;
  f.options.journal.append=async (event,...args)=>{
    if (event==='production.activated') throw Error('interrupted');
    return append(event,...args);
  };
  await assert.rejects(admitWeeklyPromotionRecovery(f.options),/interrupted/);
  f.options.journal.append=append;
  f.options.recovery={...f.options.recovery,runId:125,reviewDigest:'5'.repeat(64)};
  await admitWeeklyPromotionRecovery(f.options);
  assert.deepEqual(f.results,['nom_b_weekly_recovery.admitted','nom_b_weekly_recovery.admitted','production.activated']);
  assert.equal(f.chain.at(-1).payload.data.activatedAt,'2026-12-14T11:06:00.000Z');
});

test('a fresh approval does not accept a prior admission with changed stable evidence',async()=>{
  const f=recoveryFixture();
  await admitWeeklyPromotionRecovery(f.options);
  f.chain.find(row=>row.payload.event==='nom_b_weekly_recovery.admitted').payload.data.deploymentId='dpl_Other';
  f.options.recovery={...f.options.recovery,runId:125,reviewDigest:'5'.repeat(64)};
  await assert.rejects(admitWeeklyPromotionRecovery(f.options));
  assert.deepEqual(f.results,['nom_b_weekly_recovery.admitted','production.activated']);
});

test('a known recovery run requires its original review and cannot be reused after a successor',async()=>{
  const f=recoveryFixture();
  const first={...f.options.recovery};
  await admitWeeklyPromotionRecovery(f.options);
  f.options.recovery={...first,reviewDigest:'5'.repeat(64)};
  await assert.rejects(admitWeeklyPromotionRecovery(f.options));
  f.options.recovery={...first,runId:125,reviewDigest:'5'.repeat(64)};
  await admitWeeklyPromotionRecovery(f.options);
  f.options.recovery=first;
  await assert.rejects(admitWeeklyPromotionRecovery(f.options),{code:'NOM_B_WEEKLY_RECOVERY_JOURNAL_CHANGED'});
  assert.equal(f.results.length,3);
});
