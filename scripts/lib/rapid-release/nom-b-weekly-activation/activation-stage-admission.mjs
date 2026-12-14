import assert from 'node:assert/strict';
import {digest} from '../contract.mjs';
import {assertSmokeProof} from '../engine.mjs';
import {assertTradeFxRuntimeDeployment} from '../trade-fx-runtime-profile.mjs';
import {verifyWeeklyConfigurationEvidence} from './configuration-evidence.mjs';
import {nextWeeklyOperation} from './operation-journal.mjs';
import {weeklyRuntimeScopeDigest} from './runtime-smoke-evidence.mjs';

// Validates copies of the native approval, quality receipt, and READY stage.
export function assertWeeklyActivationStage({plan, manifest, reviewed, build, staged}) {
  const manifestDigest = digest(manifest);
  assert.deepEqual([plan.manifestDigest,manifest.candidate.sha,manifest.previous.deploymentId,
    manifest.previous.configurationDigest], [manifestDigest,plan.sourceCommit,plan.baselineDeployment,plan.configurationDigest]);
  assert.match(plan.reporterDigest,/^[a-f0-9]{64}$/u);
  assert.deepEqual([manifest.selection.salesforce,manifest.selection.database,manifest.selection.normalRole,
    manifest.selection.broad,manifest.prerequisites],[false,false,true,true,null]);
  assert.deepEqual(reviewed,{
    runId:plan.runId,attempt:1,manifestDigest,planDigest:digest(plan),decision:'approved',
  });

  assert.match(plan.artifactDigest,/^[a-f0-9]{64}$/u);
  assert.deepEqual([build?.qualityPassed,build?.performancePassed,build?.candidateSha,build?.controllerSha,
    build?.sourceDigest,build?.lockDigest,build?.buildId,build?.artifactDigest],
  [true,true,manifest.candidate.sha,manifest.controllerSha,
    manifest.candidate.sourceDigest,manifest.candidate.lockDigest,manifest.build.buildId,plan.artifactDigest]);
  assert.match(staged.id,/^dpl_[A-Za-z0-9]+$/u);
  assert.notEqual(staged.id,plan.baselineDeployment);
  assert.deepEqual([staged.state,staged.target,staged.aliasAssigned,staged.sha,staged.buildId,staged.artifactDigest],
    ['READY','production',false,plan.sourceCommit,manifest.build.buildId,build.artifactDigest]);
  assert.equal(staged.tradeFxReporterDigest,plan.reporterDigest);
  assertTradeFxRuntimeDeployment(manifest,staged);
  assert.equal(staged.manifestHash,manifestDigest);
  return manifestDigest;
}

// Consumes independently verified provider and protected journal observations.
// It does not create approvals, perform writes, or accept an absent operation
// as evidence that the corresponding provider effect never occurred.
export function admitWeeklyCandidateStage({plan, manifest, reviewed, build, configuration, journalRecords,
  staged, stagedSmoke, runtimeSmoke}) {
  const manifestDigest = assertWeeklyActivationStage({plan,manifest,reviewed,build,staged});
  const {baseline,observed,values} = configuration;
  const config = verifyWeeklyConfigurationEvidence({baseline,observed,values,plan:{
    liveCommit:manifest.previous.sha,liveDeployment:plan.baselineDeployment,configurationDigest:plan.configurationDigest,
    approvedRosterDigest:plan.rosterDigest,
  }});
  const addedRows = observed.environment.filter(row=>config.keyNames.includes(row.key))
    .map(({key,id,updatedAt})=>({key,id,updatedAt,scopeVerified:true,expectedValueVerified:true}));
  assert.deepEqual(nextWeeklyOperation({plan,records:journalRecords,observedRows:addedRows}),
    {action:'verify-complete-configuration'});

  assertSmokeProof(stagedSmoke,manifest,staged);
  const scopeDigest = weeklyRuntimeScopeDigest({deploymentId:staged.id,buildId:staged.buildId,
    stageMode:'activation',rosterDigest:plan.rosterDigest,rosterNonce:plan.rosterNonce});
  assert.deepEqual(runtimeSmoke,{deploymentId:staged.id,buildId:staged.buildId,scopeDigest,weeklyConfigurationVerified:true,
    rosterVerified:true,readOnlyVerified:true,outboundDenied:true});

  return {
    manifestDigest,planDigest:reviewed.planDigest,runId:plan.runId,attempt:plan.attempt,
    deploymentId:staged.id,buildId:staged.buildId,artifactDigest:staged.artifactDigest,
    previousConfigurationDigest:config.previousConfigurationDigest,
    resultingConfigurationDigest:config.resultingConfigurationDigest,verifiedRecipientCount:config.verifiedRecipientCount,
    smokeDigest:digest(stagedSmoke),runtimeSmokeDigest:digest(runtimeSmoke),
  };
}
