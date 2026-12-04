import { FCOS_CONNECTION_POLICY } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { tradeFxSignedPredecessor, TRADE_FX_SIGNED_RUNTIME_PROFILE } from './trade-fx-runtime-profile.mjs';

export async function requireTradeFxSignedPredecessorClosure(github) {
  const predecessor = tradeFxSignedPredecessor;
  const { publication } = FCOS_CONNECTION_POLICY.providers.find(provider => provider.id === 'salesforce');
  const journal = new DeploymentJournal({
    github: { pages: github.pages, candidateSha: predecessor.sha },
    releaseId: predecessor.releaseId,
    manifestHash: predecessor.manifestHash,
    actorIds: [publication.requiredAccountId, 41898282],
  });
  assertTradeFxSignedPredecessorClosure(await journal.read(), predecessor);
}

export function assertTradeFxSignedPredecessorClosure(rows, predecessor) {
  const chain = rows.map(row => row.payload);
  const [prepared, approval, activation, witness, live, complete] = [
    'release.prepared', 'approval.accepted', 'trade_fx.entry_activation.result',
    'trade_fx.cash_witness_verified', 'live.passed', 'release.complete',
  ].map(event => {
    const indices = chain.flatMap((row, index) => row.event === event ? [index] : []);
    return indices.length === 1 ? indices[0] : -1;
  });
  const manifest = chain[prepared]?.data.manifest;
  const decision = chain[approval]?.data;
  const entry = chain[activation]?.data;
  const proof = chain[witness]?.data;
  const observation = chain[live]?.data;
  const exact = value => value?.manifestHash === predecessor.manifestHash
    && value.deploymentId === predecessor.deploymentId && value.buildId === predecessor.buildId;

  requireCondition(prepared >= 0 && prepared < approval && approval < activation && activation < witness
    && witness < live && live < complete && !pendingOperations(rows).length
    && manifest?.runtimeProfile === TRADE_FX_SIGNED_RUNTIME_PROFILE && digest(manifest) === predecessor.manifestHash
    && exact(decision) && decision.runId === predecessor.runId && decision.nativeReviewVerified === true
    && entry.outcome === 'applied' && entry.result?.entryEnabled === true && entry.result.legacySettingsPreserved === true
    && entry.result.businessWrites === 0 && exact(proof) && proof.actorHash === manifest.reportingActorHash
    && proof.entryReceiptHash === digest(entry) && isDigest(proof.witnessDigest)
    && proof.cashReportVerified === true && proof.businessWrites === 0
    && observation.passed === true && observation.deploymentId === predecessor.deploymentId
    && observation.buildId === predecessor.buildId && observation.observationMs >= 300000
    && observation.businessWrites === 0 && digest(observation.tradeFxCashWitness ?? null) === digest(proof)
    && chain[complete].data.deploymentId === predecessor.deploymentId,
  'TRADE_FX_STEM_PREDECESSOR_CASH_CLOSURE_REQUIRED');
}
