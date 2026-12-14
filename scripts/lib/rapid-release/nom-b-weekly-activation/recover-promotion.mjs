import assert from 'node:assert/strict';
import { digest, isDigest, requireCondition as check } from '../contract.mjs';
import { assertAliasBinding, verifiedWeeklyStage, weeklyPromotionRequest } from './promote-stage.mjs';

const recoveryEvent = 'nom_b_weekly_recovery.admitted';

function single(chain, event) {
  const matches = chain.filter(row=>row.payload.event===event);
  check(matches.length<=1,'NOM_B_WEEKLY_RECOVERY_DUPLICATE_EVENT');
  return matches[0];
}

export function weeklyRecoveryReader(provider, authorize) {
  // Deliberately expose no deployment, promotion, rollback, or setting-write method.
  return Object.freeze({
    project:()=>provider.project(),
    nativeConfiguration:()=>provider.nativeConfiguration(),
    currentProduction:()=>provider.currentProduction(),
    dedicatedTradeFxReporterConfiguration:()=>provider.dedicatedTradeFxReporterConfiguration(),
    productionAliasFacts:()=>provider.productionAliasFacts(),
    async discover({phase,request}) {
      check(phase==='promote','NOM_B_WEEKLY_RECOVERY_REQUIRES_PROMOTION');
      const current=await provider.currentProduction();
      return current.id===request.deploymentId ? {outcome:'applied',result:current} : {outcome:'unknown'};
    },
    async verifyApproval(approval) {
      assert.deepEqual(await authorize(),approval);
    },
    async assertOwnership({phase}) {
      check(phase==='promote','NOM_B_WEEKLY_RECOVERY_REQUIRES_PROMOTION');
      await authorize();
    },
  });
}

export function weeklyRecoveryLocator({chain,recovery}) {
  const admissions=chain.filter(row=>row.payload.event===recoveryEvent);
  const firstAdmission=admissions[0];
  const originalEnd=firstAdmission ? chain[firstAdmission.payload.sequence-1] : chain.at(-1);
  const originalPrefix=firstAdmission ? chain.slice(0,firstAdmission.payload.sequence) : chain;
  check(originalEnd?.payload.recordHash===recovery.originalHead
    && !single(chain,'release.terminated'),'NOM_B_WEEKLY_RECOVERY_JOURNAL_CHANGED');
  const intent=single(originalPrefix,'promote.intent');
  check(intent,'NOM_B_WEEKLY_RECOVERY_REQUIRES_PROMOTION');
  check(single(originalPrefix,'nom_b_weekly_activation.intent')?.payload.data.runId===recovery.originalRunId,
    'NOM_B_WEEKLY_RECOVERY_JOURNAL_CHANGED');
  return {admissions,intent,originalPrefix};
}

export function weeklyRecoveryOriginal({chain,recovery,plan,manifest,build}) {
  const {admissions,intent,originalPrefix}=weeklyRecoveryLocator({chain,recovery});
  const {proof}=verifiedWeeklyStage({chain:originalPrefix,manifest,plan,build});
  const manifestDigest=digest(manifest), planDigest=digest(plan);
  assert.deepEqual(single(originalPrefix,'nom_b_weekly_activation.intent')?.payload.data,
    {operationId:planDigest,planDigest,manifestDigest,runId:plan.runId,attempt:1});
  const request=weeklyPromotionRequest(proof,plan);
  const operationId=manifest.releaseId+'-promote';
  assert.deepEqual(intent.payload.data,{operationId,requestHash:digest(request),request});
  const result=single(chain,'promote.result')?.payload.data;
  if (result) {
    assert.deepEqual([result.operationId,result.outcome],[operationId,'applied']);
    assertAliasBinding(result.result,proof,manifest,plan);
  }

  return {admissions,intent,proof,manifestDigest,planDigest,operationId};
}

export async function admitWeeklyPromotionRecovery({recovery,plan,manifest,build,journal,provider,authorize}) {
  const chain=await journal.read();
  const {admissions,intent,proof,manifestDigest,planDigest,operationId}=
    weeklyRecoveryOriginal({chain,recovery,plan,manifest,build});
  const current=await provider.currentProduction();
  assertAliasBinding(current,proof,manifest,plan);
  check(current.target==='production','NOM_B_WEEKLY_RECOVERY_ALIAS_MISMATCH');
  const stamp=single(chain,'production.activated')?.payload.data;
  const alias=await provider.productionAliasFacts();
  check(alias.deploymentId===current.id,'NOM_B_WEEKLY_RECOVERY_ALIAS_MISMATCH');
  const began=Date.parse(intent.created_at);
  const ended=Date.parse(recovery.originalCompletedAt);
  const activation=stamp ? Date.parse(stamp.activatedAt) : alias.updatedAt;
  check(Number.isSafeInteger(activation) && activation>=began && activation<=ended
    && (stamp || activation<=Date.parse(plan.promotionDeadline)),
  'NOM_B_WEEKLY_RECOVERY_ACTIVATION_TIME_UNVERIFIED');
  const activatedAt=new Date(activation).toISOString();
  const activationEvidence={manifestHash:manifestDigest,deploymentId:proof.deploymentId,buildId:proof.buildId,activatedAt};
  if (stamp) assert.deepEqual(stamp,activationEvidence);
  const {runId,reviewDigest,...originalBinding}=recovery;
  const stableBinding={...originalBinding,planDigest,manifestDigest,operationId,
    promotionIntentHash:intent.payload.recordHash,deploymentId:proof.deploymentId,activatedAt};
  const seenRuns=new Set();
  for (const row of admissions) {
    const {runId:savedRun,reviewDigest:savedReview,...savedBinding}=row.payload.data;
    check(Number.isSafeInteger(savedRun) && savedRun>0 && savedRun!==recovery.originalRunId
      && !seenRuns.has(savedRun) && isDigest(savedReview),'NOM_B_WEEKLY_RECOVERY_JOURNAL_CHANGED');
    assert.deepEqual(savedBinding,stableBinding);
    seenRuns.add(savedRun);
  }
  const evidence={...stableBinding,runId,reviewDigest};
  const currentAdmission=admissions.find(row=>row.payload.data.runId===runId);
  if (currentAdmission) {
    check(currentAdmission===admissions.at(-1),'NOM_B_WEEKLY_RECOVERY_JOURNAL_CHANGED');
    assert.deepEqual(currentAdmission.payload.data,evidence);
  }

  await authorize();
  await journal.assertNoUnresolvedOtherRelease();
  let head=chain.at(-1).payload.recordHash;
  if (!currentAdmission) {
    const recorded=await journal.append(recoveryEvent,evidence,{expectedPreviousHash:head,idempotent:true});
    head=recorded.payload.recordHash;
  }
  if (!stamp) {
    await journal.append('production.activated',activationEvidence,{expectedPreviousHash:head,idempotent:true});
  }
}
