import assert from 'node:assert/strict';
import { digest, isDigest, isSha } from '../contract.mjs';
import { assertBuildReceipt, assertSmokeProof } from '../engine.mjs';
import { pendingOperations } from '../journal.mjs';
import { tradeFxRuntimeProfileBinding } from '../trade-fx-runtime-profile.mjs';
import { weeklyEnabledKey, weeklyRosterKey } from './configuration-evidence.mjs';

const transitionEvent = 'nom_b_weekly_configuration.verified';
const activationResult = 'nom_b_weekly_activation.result';

function one(chain,event,optional=false) {
  const matches = chain.filter(row=>row.payload.event===event);
  assert.ok(matches.length === 1 || optional && matches.length === 0,'NOM_B_WEEKLY_LINEAGE_EVENT_COUNT');
  return matches[0];
}

function field(chain,event,optional=false) {
  return one(chain,event,optional)?.payload.data;
}

function assertOrder(chain,rows) {
  assert.ok(rows.every((row,index)=>row && (index===0 || chain.indexOf(row)>chain.indexOf(rows[index-1]))),
    'NOM_B_WEEKLY_LINEAGE_ORDER');
}

function transitionBody(chain,manifest) {
  const manifestDigest = digest(manifest);
  const prepared = one(chain,'release.prepared');
  const build = one(chain,'build.passed');
  const entry = one(chain,'nom_b_weekly_activation.intent');
  const stageIntent = one(chain,'stage.intent');
  const stage = one(chain,'stage.result');
  const stageProof = one(chain,'nom_b_weekly_stage.verified');
  const promoteIntent = one(chain,'promote.intent');
  const promotion = one(chain,'promote.result');
  const observation = one(chain,'nom_b_weekly_observation.verified');
  const live = one(chain,'nom_b_weekly_live.verified');
  const settings = chain.filter(row=>['nom_b_weekly_setting.intent','nom_b_weekly_setting.result'].includes(row.payload.event));
  assert.equal(settings.length,4);
  assert.equal(chain[0],prepared);
  assertOrder(chain,[prepared,build,entry,...settings,stageIntent,stage,stageProof,promoteIntent,promotion,observation,live]);
  assert.equal(digest(prepared.payload.data.manifest),manifestDigest);
  assertBuildReceipt(build.payload.data,manifest);
  const {planDigest,runId,attempt} = entry.payload.data;
  assert.ok(isDigest(planDigest) && Number.isSafeInteger(runId) && runId>0 && attempt===1);
  assert.deepEqual(entry.payload.data,{operationId:planDigest,planDigest,manifestDigest,runId,attempt});

  const settingRows = [weeklyRosterKey,weeklyEnabledKey].map((key,index)=>{
    const intentRow = settings[index*2];
    const resultRow = settings[index*2+1];
    const intent = {kind:'intent',planDigest,key,operationId:digest({planDigest,key})};
    assert.equal(intentRow.payload.event,'nom_b_weekly_setting.intent');
    assert.equal(resultRow.payload.event,'nom_b_weekly_setting.result');
    assert.deepEqual(intentRow.payload.data,intent);
    const {rowId,updatedAt,providerOperationId} = resultRow.payload.data;
    assert.ok(/^[A-Za-z0-9_-]{1,160}$/u.test(rowId) && /^[A-Za-z0-9_-]{1,160}$/u.test(providerOperationId)
      && Number.isSafeInteger(updatedAt) && updatedAt>0,'NOM_B_WEEKLY_LINEAGE_ROW_INVALID');
    assert.deepEqual(resultRow.payload.data,{...intent,kind:'applied',rowId,updatedAt,providerOperationId});
    return rowId;
  });
  assert.equal(new Set(settingRows).size,2);

  const {proof,stagedSmoke} = stageProof.payload.data;
  const {result:staged} = stage.payload.data;
  const {result:promoted} = promotion.payload.data;
  const {deploymentId,buildId,artifactDigest,resultingConfigurationDigest} = proof;
  assert.ok(/^dpl_[A-Za-z0-9]+$/u.test(deploymentId) && deploymentId!==manifest.previous.deploymentId
    && isDigest(resultingConfigurationDigest) && resultingConfigurationDigest!==manifest.previous.configurationDigest
    && proof.verifiedRecipientCount===3);
  const binding = tradeFxRuntimeProfileBinding(manifest);
  for (const [phase,input,record,result] of [['stage',stageIntent,stage,staged],['promote',promoteIntent,promotion,promoted]]) {
    const operationId = manifest.releaseId+'-'+phase;
    const base = {buildId,previousDeploymentId:manifest.previous.deploymentId,configurationDigest:resultingConfigurationDigest};
    const request = phase==='stage'
      ? {...base,candidateSha:manifest.candidate.sha,artifactDigest,target:'production',skipDomain:true,...binding}
      : {...base,deploymentId,stageEvidenceDigest:digest(proof),planDigest};
    assert.deepEqual(input.payload.data,{operationId,request,requestHash:digest(request)});
    assert.deepEqual([record.payload.data.operationId,record.payload.data.outcome],[operationId,'applied']);
    assert.deepEqual([result.id,result.buildId,result.artifactDigest,result.sha,result.manifestHash,result.target],
      [deploymentId,buildId,artifactDigest,manifest.candidate.sha,manifestDigest,'production']);
    for (const [key,value] of Object.entries(binding)) assert.equal(result[key],value);
  }
  assertSmokeProof(stagedSmoke,manifest,staged);
  const runtime = stagedSmoke.weeklyRuntime;
  assert.deepEqual(runtime,{deploymentId,buildId,scopeDigest:runtime?.scopeDigest,weeklyConfigurationVerified:true,
    rosterVerified:true,readOnlyVerified:true,outboundDenied:true});
  assert.ok(isDigest(runtime.scopeDigest));
  assert.deepEqual([proof.manifestDigest,proof.planDigest,proof.runId,proof.attempt,proof.buildId,proof.artifactDigest,
    proof.previousConfigurationDigest,proof.smokeDigest,proof.runtimeSmokeDigest],
  [manifestDigest,planDigest,runId,attempt,manifest.build.buildId,build.payload.data.artifactDigest,
    manifest.previous.configurationDigest,digest(stagedSmoke),digest(stagedSmoke.weeklyRuntime)]);
  const observed = live.payload.data;
  const reporter = observed.reporterEvidence;
  assert.deepEqual(observation.payload.data,observed);
  assert.deepEqual([observed.planDigest,observed.manifestDigest,observed.deploymentId,observed.buildId,observed.stageDigest,
    observed.reporterProofDigest,promoted.state],
  [planDigest,manifestDigest,deploymentId,buildId,digest(proof),digest(reporter),'READY']);
  assert.ok(Number.isSafeInteger(observed.observationMs) && observed.observationMs>=300000);
  assert.deepEqual([reporter.manifestHash,reporter.deploymentId,reporter.buildId,reporter.candidateSha,
    reporter.signedReadVerified,reporter.reportReadComplete,reporter.permissionsReadOnlyVerified,reporter.businessWrites],
  [manifestDigest,deploymentId,buildId,manifest.candidate.sha,true,true,true,0]);
  if (manifest.reportingActorHash) assert.equal(reporter.actorHash,manifest.reportingActorHash);

  return {schemaVersion:1,kind:'fcos_nom_b_weekly_configuration_transition',planDigest,manifestDigest,runId,attempt,
    deploymentId,buildId,artifactDigest,commit:manifest.candidate.sha,previousDeploymentId:manifest.previous.deploymentId,
    previousCommit:manifest.previous.sha,previousConfigurationDigest:manifest.previous.configurationDigest,
    configurationDigest:resultingConfigurationDigest,schemaDigest:manifest.previous.schemaDigest,
    settingsDigest:digest(settings.map(row=>row.payload.data)),stageDigest:digest(proof),liveDigest:digest(observed),
    ...binding};
}

export function verifyWeeklyConfigurationLineage({chain,manifest,successorPrevious}) {
  const expected = transitionBody(chain,manifest);
  const transition = one(chain,transitionEvent);
  const live = one(chain,'live.passed');
  const result = one(chain,activationResult);
  const complete = one(chain,'release.complete');
  assertOrder(chain,[one(chain,'nom_b_weekly_live.verified'),transition,live,complete,result]);
  assert.deepEqual(transition.payload.data,expected);
  assert.deepEqual(result.payload.data,{operationId:expected.planDigest,transitionDigest:digest(expected)});
  assert.deepEqual(complete.payload.data,{deploymentId:expected.deploymentId});
  assert.deepEqual(live.payload.data,standardLive(chain,expected));
  assert.equal(pendingOperations(chain).length,0,'NOM_B_WEEKLY_LINEAGE_PENDING');
  assert.ok(!chain.some(row=>/^(?:rollback\.|salesforce\.|prerequisites\.|release\.terminated$)/u.test(row.payload.event)));
  assert.deepEqual([successorPrevious.sha,successorPrevious.deploymentId,successorPrevious.configurationDigest,successorPrevious.schemaDigest],
    [expected.commit,expected.deploymentId,expected.configurationDigest,expected.schemaDigest]);
  return expected;
}

function standardLive(chain,expected) {
  const verified = field(chain,'nom_b_weekly_live.verified');
  return {passed:true,deploymentId:expected.deploymentId,buildId:expected.buildId,
    observationMs:verified.observationMs,businessWrites:0,tradeFxDedicatedReporter:verified.reporterEvidence};
}

// Called only after original activation and read-only live verification. This
// closes the existing intent; it does not make a deployment or settings call.
export async function closeWeeklyConfigurationTransition({manifest,plan,journal,authorizeNativeReview,readLiveCompatibility,now=Date.now}) {
  let chain = await journal.read();
  const expected = transitionBody(chain,manifest);
  assert.deepEqual([expected.planDigest,expected.runId,expected.attempt,expected.manifestDigest],
    [digest(plan),plan.runId,plan.attempt,plan.manifestDigest]);
  const approval = {runId:expected.runId,attempt:expected.attempt,manifestDigest:expected.manifestDigest,
    planDigest:expected.planDigest,decision:'approved'};
  const current = await readLiveCompatibility();
  const age = now()-Date.parse(current.observedAt);
  assert.ok(age>=0 && age<60000 && isSha(current.sha),'NOM_B_WEEKLY_LIVE_COMPATIBILITY_STALE');
  assert.deepEqual([current.sha,current.currentDeploymentId,current.configurationDigest,current.schemaDigest],
    [expected.commit,expected.deploymentId,expected.configurationDigest,expected.schemaDigest]);
  for (const [key,value] of Object.entries(tradeFxRuntimeProfileBinding(manifest))) assert.equal(current[key],value);
  assert.deepEqual(await authorizeNativeReview(approval),approval);
  await journal.assertNoUnresolvedOtherRelease();

  const records = [[transitionEvent,expected],['live.passed',standardLive(chain,expected)],
    ['release.complete',{deploymentId:expected.deploymentId}],
    [activationResult,{operationId:expected.planDigest,transitionDigest:digest(expected)}]];
  for(const [event,data] of records) {
    const existing=one(chain,event,true);
    if (existing) assert.deepEqual(existing.payload.data,data);
    else chain = await appendVerified(journal,chain,event,data);
  }

  const transition = verifyWeeklyConfigurationLineage({chain,manifest,successorPrevious:{
    sha:current.sha,deploymentId:current.currentDeploymentId,configurationDigest:current.configurationDigest,schemaDigest:current.schemaDigest,
  }});
  return {state:'weekly_activation_closed',deploymentId:transition.deploymentId,transitionDigest:digest(transition)};
}

async function appendVerified(journal,chain,event,data) {
  const previousHash=chain.at(-1)?.payload.recordHash ?? null;
  await journal.append(event,data,{expectedPreviousHash:previousHash,idempotent:true});
  const read=await journal.read();
  assert.deepEqual(one(read,event).payload.data,data);
  return read;
}
