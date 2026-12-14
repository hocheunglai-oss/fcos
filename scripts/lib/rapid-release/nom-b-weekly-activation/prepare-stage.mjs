import assert from 'node:assert/strict';
import { digest } from '../contract.mjs';
import { assertBuildReceipt, executeOperation } from '../engine.mjs';
import { assertBuildArtifact } from '../build.mjs';
import { tradeFxRuntimeProfileBinding } from '../trade-fx-runtime-profile.mjs';
import { admitWeeklyCandidateStage, assertWeeklyActivationStage } from './activation-stage-admission.mjs';
import { verifyWeeklyConfigurationEvidence } from './configuration-evidence.mjs';
import { nextWeeklyOperation } from './operation-journal.mjs';
import { runNomBWeeklyActivationSmoke } from '../smoke.mjs';

export const stageEvidence = 'nom_b_weekly_stage.verified';

function settingsRecords(chain, plan, manifestDigest) {
  const entries = chain.map(row=>row.payload);
  const outer = entries.filter(row=>row.event === 'nom_b_weekly_activation.intent');
  assert.equal(outer.length,1);
  const planDigest = digest(plan);
  assert.deepEqual(outer[0].data,{operationId:planDigest,planDigest,manifestDigest,runId:plan.runId,attempt:1});
  assert.ok(!entries.some(row=>['nom_b_weekly_activation.result','promote.intent','release.terminated'].includes(row.event)),
    'NOM_B_WEEKLY_ACTIVATION_ALREADY_ADVANCED');
  const settings = entries.filter(row=>['nom_b_weekly_setting.intent','nom_b_weekly_setting.result'].includes(row.event));
  assert.equal(settings.length,4);
  assert.ok(entries.indexOf(settings[0]) > entries.indexOf(outer[0]));
  return settings.map(row=>row.data);
}

async function pinStageDeployment(provider,id) {
  const staged = await provider.ready(id);
  const raw = await provider.rawDeployment(id);
  assert.equal(raw.id,id);
  assert.equal(staged.id,id);
  assert.equal(raw.aliasAssigned,false);
  return {...staged,aliasAssigned:false};
}

// Called inside the protected activation job while it holds the native
// staging transition. Standard stage intent and discovery govern submission.
export async function prepareWeeklyActivationStage({plan,manifest,build,baseline,settingsReceipt,journal,provider,
  authorizeNativeReview,readConfiguration,smokeOptions={},artifactDirectory}) {
  assertBuildReceipt(build,manifest);
  const manifestDigest = digest(manifest);
  assert.deepEqual([plan.manifestDigest,plan.sourceCommit,plan.baselineDeployment,plan.configurationDigest,plan.artifactDigest],
    [manifestDigest,manifest.candidate.sha,manifest.previous.deploymentId,manifest.previous.configurationDigest,build.artifactDigest]);
  assert.deepEqual([manifest.selection.salesforce,manifest.selection.database,manifest.selection.normalRole,
    manifest.selection.broad,manifest.prerequisites],[false,false,true,true,null]);
  const reviewed = {runId:plan.runId,attempt:1,manifestDigest,planDigest:digest(plan),decision:'approved'};
  const pinnedConfigurationPlan = {liveCommit:manifest.previous.sha,liveDeployment:plan.baselineDeployment,
    configurationDigest:plan.configurationDigest,approvedRosterDigest:plan.rosterDigest};

  async function authorize() {
    assert.deepEqual(await authorizeNativeReview(reviewed),reviewed);
    await journal.assertNoUnresolvedOtherRelease();
  }
  async function verifySettings(chain) {
    const configuration = {baseline,...await readConfiguration()};
    const proof = verifyWeeklyConfigurationEvidence({...configuration,plan:pinnedConfigurationPlan});
    assert.deepEqual(settingsReceipt,{state:'settings_verified',planDigest:reviewed.planDigest,configuration:proof});
    const rows = configuration.observed.environment.filter(row=>proof.keyNames.includes(row.key))
      .map(({key,id,updatedAt})=>({key,id,updatedAt,scopeVerified:true,expectedValueVerified:true}));
    const journalRecords = settingsRecords(chain,plan,manifestDigest);
    assert.equal(nextWeeklyOperation({plan,records:journalRecords,observedRows:rows}).action,'verify-complete-configuration');
    return {configuration,journalRecords};
  }

  await authorize();
  const initial = await journal.read();
  await verifySettings(initial);
  assertBuildArtifact(artifactDirectory,build,manifest);
  const stageId = manifest.releaseId+'-stage';
  if (!initial.some(row=>row.payload.event === 'stage.intent')) {
    await provider.assertOwnership({phase:'stage',manifest,manifestHash:manifestDigest});
    await provider.assertStageOperationAbsent(stageId);
  }
  const stagedResult = await executeOperation({phase:'stage',manifest,journal,provider,
    request:{candidateSha:manifest.candidate.sha,buildId:build.buildId,artifactDigest:build.artifactDigest,
      previousDeploymentId:manifest.previous.deploymentId,target:'production',skipDomain:true,
      configurationDigest:settingsReceipt.configuration.resultingConfigurationDigest,...tradeFxRuntimeProfileBinding(manifest)},
    submit:async context => {
      await authorize();
      await verifySettings(await journal.read());
      await provider.assertOwnership({phase:'stage',manifest,manifestHash:manifestDigest});
      return provider.stage({manifest,build,...context});
    }});
  if (stagedResult.waiting) return stagedResult;

  const staged = await pinStageDeployment(provider,stagedResult.id);
  assert.equal(staged.operationId,stageId);
  assertWeeklyActivationStage({plan,manifest,reviewed,build,staged});
  const chain = await journal.read();
  const saved = chain.filter(row=>row.payload.event===stageEvidence);
  assert.ok(saved.length<=1);
  const stagedSmoke = saved[0]?.payload.data.stagedSmoke ?? await runNomBWeeklyActivationSmoke(
    {...smokeOptions,manifest,staged},{plan,reviewed,build});
  const runtimeSmoke = stagedSmoke.weeklyRuntime;

  await authorize();
  const freshStage = await pinStageDeployment(provider,staged.id);
  assert.equal(freshStage.operationId,stageId);
  const inputs = await verifySettings(await journal.read());
  const proof = admitWeeklyCandidateStage({plan,manifest,reviewed,build,staged:freshStage,stagedSmoke,runtimeSmoke,...inputs});
  const data = {proof,stagedSmoke};
  if (saved.length) {
    assert.equal(digest(saved[0].payload.data),digest(data),'NOM_B_WEEKLY_STAGE_PROOF_CHANGED');
  } else {
    await journal.append(stageEvidence,data,{idempotent:true});
  }
  return {state:'weekly_stage_verified',stage:proof};
}
