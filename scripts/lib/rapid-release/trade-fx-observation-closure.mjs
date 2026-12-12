import { digest, requireCondition as check, validateManifest } from './contract.mjs';
import { pendingOperations } from './journal.mjs';
import { verifyResumedPromotion } from './trade-fx-runtime-continuation-evidence.mjs';
import { verifyTradeFxCanonicalActivation } from './trade-fx-runtime-profile.mjs';

export const fxObservation = Object.freeze({
  repositoryId: 1278654816, ownerId: 265701760, botId: 41898282, environmentId: 23178773471,
  originalRunId: 47466240570, originalAttempt: 1, handoverId: 8302226111,
  controller: '87794fc3c863f8fcf56a20d12af78cd88d6b3b44',
  sha: '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead',
  releaseId: 'rapid-61b883c04f0e-fx-runtime-continuation',
  manifestHash: '98d7c61e0c5c235547fe3fa4a28b7495119e15e11cae2175405ad900ae08fbd6',
  deploymentId: 'dpl_CkxdTEzypv6R7L7HumJW6YvLrrAE',
  stageReceipt: 8302276735, smokeReceipt: 8302434872, approvalReceipt: 8305026496,
  promotionReceipt: 8305030521, activationReceipt: 8305031034,
});

const error = 'FX_OBSERVATION_CLOSURE_HISTORY_MISMATCH';
export function readFxObservationHistory(chain) {
  const pin = fxObservation;
  check(chain.every(row=>row.creator?.id===pin.botId && row.sha===pin.sha) && !pendingOperations(chain).length
    && !chain.some(row=>/^(rollback\.|prerequisites\.)/u.test(row.payload.event)),error);
  const one = (event, id) => {
    const rows=chain.filter(row=>row.payload.event===event);
    check(rows.length===1 && (id===undefined || rows[0].id===id),error);
    return rows[0];
  };
  const source=one('release.prepared');
  const manifest=source.payload.data.manifest;
  check(validateManifest(manifest)===pin.manifestHash && manifest.controllerSha===pin.controller
    && manifest.releaseId===pin.releaseId && manifest.candidate.sha===pin.sha
    && manifest.authorization.financialAuthority===false && !manifest.selection.salesforce && !manifest.selection.database,error);
  const stage=one('stage.result',pin.stageReceipt);
  const smoke=one('smoke.passed',pin.smokeReceipt);
  const approval=one('approval.accepted',pin.approvalReceipt);
  const promotion=one('promote.result',pin.promotionReceipt);
  const activation=one('production.activated',pin.activationReceipt);
  const staged=promotion.payload.data.result;
  const stamp=activation.payload.data;
  check(staged.id===pin.deploymentId && approval.payload.data.runId===pin.originalRunId
    && stamp.deploymentId===staged.id && stamp.buildId===staged.buildId && stamp.manifestHash===pin.manifestHash
    && Number.isFinite(Date.parse(stamp.activatedAt)) && new Date(stamp.activatedAt).toISOString()===stamp.activatedAt
    && [stage,smoke,approval,promotion,activation].every((item,i,all)=>i===0||item.payload.sequence>all[i-1].payload.sequence),error);
  verifyResumedPromotion(chain,manifest,staged,'live');
  const savedLive=chain.filter(row=>row.payload.event==='live.passed');
  const complete=chain.filter(row=>row.payload.event==='release.complete');
  check(savedLive.length<=1 && complete.length<=1 && (!complete.length || savedLive.length===1
    && complete[0].payload.data.deploymentId===staged.id && complete[0].payload.sequence>savedLive[0].payload.sequence),error);
  check(!savedLive.length || savedLive[0].payload.sequence>activation.payload.sequence,error);
  return {manifest,staged,smoke:smoke.payload.data,approval:approval.payload.data,
    live:savedLive[0]?.payload.data,complete:complete[0],lastHash:chain.at(-1).payload.recordHash};
}

export function checkedFxObservation(history, proof) {
  const {manifest,staged,smoke}=history;
  check(proof?.passed===true && proof.deploymentId===staged.id && proof.buildId===staged.buildId
    && proof.observationMs>=300000 && proof.businessWrites===0 && proof.tradeFxRuntimeContinuation?.cashWitnessPending===true,error);
  return verifyTradeFxCanonicalActivation(manifest,proof,staged,digest(manifest),smoke.tradeFxStagedDenials);
}
