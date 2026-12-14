import assert from 'node:assert/strict';
import { digest } from '../contract.mjs';
import { assertSmokeProof, executeOperation, recordProductionActivation } from '../engine.mjs';
import { assertTradeFxRuntimeDeployment } from '../trade-fx-runtime-profile.mjs';
import { verifyWeeklyConfigurationAfterPromotion, verifyWeeklyConfigurationEvidence } from './configuration-evidence.mjs';
import { nextWeeklyOperation } from './operation-journal.mjs';
import { prepareWeeklyActivationStage, stageEvidence } from './prepare-stage.mjs';

const observationMs = 300000;
const hongKong = new Intl.DateTimeFormat('en-HK',{timeZone:'Asia/Hong_Kong',weekday:'short',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

function reportWindow(time) {
  const parts = Object.fromEntries(hongKong.formatToParts(time).map(({type,value})=>[type,value]));
  const minute = 60*Number(parts.hour)+Number(parts.minute);
  return parts.weekday === 'Mon' && minute >= 660 && minute < 810;
}

export function verifyWeeklyPromotionTime({now,deadline}) {
  const end = Date.parse(deadline);
  assert.ok(Number.isFinite(end) && new Date(end).toISOString() === deadline
    && Number.isSafeInteger(now) && now+observationMs <= end
    && !reportWindow(now) && !reportWindow(now+observationMs),
  'NOM_B_WEEKLY_PROMOTION_WINDOW_CLOSED');
}

function one(records,event) {
  const entries = records.filter(row=>row.payload.event===event);
  assert.ok(entries.length<=1,'NOM_B_WEEKLY_REPEATED_EVENT');
  return entries[0]?.payload.data;
}

export function assertAliasBinding(current, proof, manifest, plan) {
  assert.deepEqual([current?.id,current?.buildId,current?.sha,current?.artifactDigest,current?.manifestHash,current?.state,
    current?.tradeFxReporterDigest],
  [proof.deploymentId,proof.buildId,manifest.candidate.sha,proof.artifactDigest,proof.manifestDigest,'READY',plan.reporterDigest]);
  assertTradeFxRuntimeDeployment(manifest,current);
}

export function verifiedWeeklyStage({chain,manifest,plan,build}) {
  const manifestDigest = digest(manifest);
  const planDigest = digest(plan);
  const {proof,stagedSmoke} = one(chain,stageEvidence) ?? {};
  assert.ok(proof && stagedSmoke,'NOM_B_WEEKLY_VERIFIED_STAGE_REQUIRED');
  const staged = one(chain,'stage.result')?.result;
  assert.equal(staged?.id,proof.deploymentId);
  assert.deepEqual([proof.manifestDigest,proof.planDigest,proof.runId,proof.attempt,proof.artifactDigest,proof.buildId,
    proof.previousConfigurationDigest,proof.smokeDigest,proof.runtimeSmokeDigest],
  [manifestDigest,planDigest,plan.runId,1,build.artifactDigest,manifest.build.buildId,
    plan.configurationDigest,digest(stagedSmoke),digest(stagedSmoke.weeklyRuntime)]);
  assertSmokeProof(stagedSmoke,manifest,staged);
  return {proof,staged};

}

export function weeklyPromotionRequest(proof, plan) {
  return {deploymentId:proof.deploymentId,previousDeploymentId:plan.baselineDeployment,buildId:proof.buildId,
    stageEvidenceDigest:digest(proof),configurationDigest:proof.resultingConfigurationDigest,planDigest:digest(plan)};
}

export async function promoteWeeklyActivation({stageOptions,readLiveConfiguration,observe,verifyReporter,now=Date.now}) {
  const {plan,manifest,build,baseline,journal,provider,authorizeNativeReview} = stageOptions;
  const manifestDigest = digest(manifest);
  const planDigest = digest(plan);
  const approval = {runId:plan.runId,attempt:1,manifestDigest,planDigest,decision:'approved'};
  const operation = {operationId:planDigest,planDigest,manifestDigest,runId:plan.runId,attempt:1};
  const configurationPlan = {liveCommit:manifest.previous.sha,liveDeployment:plan.baselineDeployment,
    configurationDigest:plan.configurationDigest,approvedRosterDigest:plan.rosterDigest};
  async function authorize() {
    assert.deepEqual(await authorizeNativeReview(approval),approval);
    await journal.assertNoUnresolvedOtherRelease();
  }

  await authorize();
  let chain = await journal.read();
  const originalPromotion = one(chain,'promote.intent');
  assert.deepEqual(one(chain,'nom_b_weekly_activation.intent'),operation);
  assert.ok(!one(chain,'release.terminated'),'NOM_B_WEEKLY_ACTIVATION_TERMINATED');
  if (!originalPromotion) {
    verifyWeeklyPromotionTime({now:now(),deadline:plan.promotionDeadline});
    const ready = await prepareWeeklyActivationStage(stageOptions);
    if (ready.waiting) return ready;
    chain = await journal.read();
  }
  const {proof,staged} = verifiedWeeklyStage({chain,manifest,plan,build});

  const promoted = await executeOperation({phase:'promote',manifest,journal,provider,
    request:weeklyPromotionRequest(proof,plan),
    submit:async context=>{
      await authorize();
      const before = await provider.currentProduction();
      assert.deepEqual([before.id,before.sha,before.tradeFxReporterDigest],
        [manifest.previous.deploymentId,manifest.previous.sha,plan.reporterDigest]);
      const {aliasAssigned,id} = await provider.rawDeployment(proof.deploymentId);
      assert.deepEqual([aliasAssigned,id],[false,proof.deploymentId]);
      const exact = await provider.ready(id);
      assertAliasBinding(exact,proof,manifest,plan);
      const fresh = await stageOptions.readConfiguration();
      const config = verifyWeeklyConfigurationEvidence({baseline,...fresh,plan:configurationPlan});
      assert.equal(config.resultingConfigurationDigest,proof.resultingConfigurationDigest);
      verifyWeeklyPromotionTime({now:now(),deadline:plan.promotionDeadline});
      await provider.assertOwnership({phase:'promote',manifest,manifestHash:manifestDigest});
      return provider.promote({manifest,staged:exact,approval,...context});
    }});
  if (promoted.waiting) return promoted;

  let pendingCheck = 'alias';
  try {
    assertAliasBinding(await provider.currentProduction(),proof,manifest,plan);
    await recordProductionActivation({manifest,journal,provider,staged});
    const saved = await journal.read();
    const completed = one(saved,'nom_b_weekly_live.verified');
    let live = one(saved,'nom_b_weekly_observation.verified');
    if (completed) assert.deepEqual(live,completed);
    if (!live) {
      pendingCheck = 'observation';
      const observation = await observe({manifest,staged,durationMs:observationMs});
      assert.deepEqual([observation?.passed,observation?.deploymentId,observation?.buildId,observation?.businessWrites],
        [true,proof.deploymentId,proof.buildId,0]);
      assert.ok(Number.isSafeInteger(observation.observationMs)&&observation.observationMs>=observationMs);
      pendingCheck = 'reporter';
      const reporter = await verifyReporter({manifest,staged});
      assert.deepEqual([reporter?.manifestHash,reporter?.deploymentId,reporter?.buildId,reporter?.signedReadVerified,
        reporter?.permissionsReadOnlyVerified,reporter?.reportReadComplete,reporter?.businessWrites],
      [manifestDigest,proof.deploymentId,proof.buildId,true,true,true,0]);
      const {candidateSha,actorHash,permissionScopeDigest,observedAt,signedReadVerified,permissionsReadOnlyVerified,
        reportReadComplete,businessWrites} = reporter;
      assert.equal(candidateSha,manifest.candidate.sha);
      assert.match(actorHash,/^[a-f0-9]{64}$/u);
      assert.match(permissionScopeDigest,/^[a-f0-9]{64}$/u);
      const reporterEvidence = {manifestHash:manifestDigest,deploymentId:proof.deploymentId,buildId:proof.buildId,
        candidateSha,actorHash,permissionScopeDigest,observedAt,signedReadVerified,permissionsReadOnlyVerified,reportReadComplete,businessWrites};
      live = {planDigest,manifestDigest,deploymentId:proof.deploymentId,buildId:proof.buildId,
        observationMs:observation.observationMs,reporterEvidence,reporterProofDigest:digest(reporterEvidence),stageDigest:digest(proof)};
      pendingCheck = 'alias';
      assertAliasBinding(await provider.currentProduction(),proof,manifest,plan);
      pendingCheck = 'journal';
      await journal.append('nom_b_weekly_observation.verified',live,{idempotent:true});
    }
    assert.deepEqual([live.planDigest,live.manifestDigest,live.deploymentId,live.buildId,live.stageDigest],
      [planDigest,manifestDigest,proof.deploymentId,proof.buildId,digest(proof)]);

    pendingCheck = 'configuration';
    const current = await readLiveConfiguration(proof);
    const configuration = verifyWeeklyConfigurationAfterPromotion({baseline,...current,plan:configurationPlan},
      {deploymentId:proof.deploymentId,commit:manifest.candidate.sha});
    assert.equal(configuration.resultingConfigurationDigest,proof.resultingConfigurationDigest);
    const observedRows = current.observed.environment.filter(row=>configuration.keyNames.includes(row.key))
      .map(({key,id,updatedAt})=>({key,id,updatedAt,scopeVerified:true,expectedValueVerified:true}));
    const records = (await journal.read()).filter(row=>['nom_b_weekly_setting.intent','nom_b_weekly_setting.result'].includes(row.payload.event))
      .map(row=>row.payload.data);
    assert.equal(nextWeeklyOperation({plan,records,observedRows}).action,'verify-complete-configuration');
    assertAliasBinding(await provider.currentProduction(),proof,manifest,plan);
    pendingCheck = 'journal';
    if (!completed) await journal.append('nom_b_weekly_live.verified',live,{idempotent:true});
    return {state:'weekly_live_verified_pending_closeout',deploymentId:proof.deploymentId,live};
  } catch {
    // An observation failure cannot authorize an alias or settings rollback.
    // Keep the enclosing operation active for fresh readback or exact recovery.
    return {state:'weekly_live_readback_required',deploymentId:proof.deploymentId,pendingCheck};
  }
}
