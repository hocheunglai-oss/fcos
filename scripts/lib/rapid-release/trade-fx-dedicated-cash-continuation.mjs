import { digest, requireCondition as check, targets, validateManifest } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { buildCashWitnessApex, readCashWitness } from './trade-fx-cash-witness.mjs';
import { runCanonicalSalesforceProbe } from './trade-fx-canonical-valuation-probe.mjs';
import { bindDedicatedReporterConfig, readDedicatedReporterPermissionScope } from './trade-fx-dedicated-reporter-read.mjs';
import { verifyDedicatedReporterPermissionLineage } from './trade-fx-dedicated-permission-lineage.mjs';
import { assertTradeFxRuntimeDeployment, usesTradeFxDedicatedReporter } from './trade-fx-runtime-profile.mjs';
import { readOriginalTradeFxCashActivation } from './trade-fx-runtime-continuation-evidence.mjs';
import { tradeFxRuntimeActorHash } from './trade-fx-signed-runtime-readiness.mjs';

export const cashContinuation = Object.freeze({
  repositoryId: 1278654816, ownerId: 265701760, botId: 41898282, environmentId: 23178773471,
  handoverId: 8321124625, runId: 47611847764, controller: 'd60dd605d13f7d1b36263c4ba6f7cfeea239ba4a',
  sha: '36a13b88687d6308d607ba8d29ddb597b2489990', releaseId: 'rapid-36a13b88687d-fx-dedicated-reporter',
  manifestHash: 'd755ebc1db1af5a4684a2025e1228189a4484f6bfe04d65141d1649092465075', deploymentId: 'dpl_6LuBZVCMTCxB2CgpibgTqj1K7LNB',
  buildId: 'a767cee6aabb7c868e761601b80a27897189cc9a888b18ea19d28e554c5554a0',
  sourceReceiptId: 8321163301, approvalReceiptId: 8321258436, promotionReceiptId: 8321262264,
  liveReceiptId: 8321318771, completeReceiptId: 8321318861,
});
const pin = cashContinuation;
const event = 'trade_fx.dedicated_cash_witness_verified';
const error = 'DEDICATED_CASH_CONTINUATION_HISTORY_UNVERIFIED';
const isDigest = value => /^[a-f0-9]{64}$/u.test(value || '');
const botCreated = row => row.creator?.id === pin.botId && row.creator.login === 'github-actions[bot]'
  && row.sha === pin.sha && row.ref === pin.sha && row.repository_url === 'https://api.github.com/repos/' + targets().repository
  && row.environment === 'fcos-release-journal-v1' && row.task === 'fcos-release-journal';

export function readDedicatedCashHistory(chain) {
  check(chain.length > 0 && chain.every(botCreated)
    && !pendingOperations(chain).length && !chain.some(row => row.payload.event.startsWith('rollback.')), error);
  const exact = (name, id) => {
    const rows = chain.filter(row => row.payload.event === name);
    check(rows.length === 1 && rows[0].id === id, error);
    return rows[0];
  };
  const source = exact('release.prepared', pin.sourceReceiptId);
  const approval = exact('approval.accepted', pin.approvalReceiptId);
  const promoted = exact('promote.result', pin.promotionReceiptId);
  const live = exact('live.passed', pin.liveReceiptId);
  const complete = exact('release.complete', pin.completeReceiptId);
  const manifest = source.payload.data.manifest;
  const staged = promoted.payload.data.result;
  const signed = live.payload.data.tradeFxDedicatedReporter;
  check(validateManifest(manifest) === pin.manifestHash && usesTradeFxDedicatedReporter(manifest)
    && manifest.candidate.sha === pin.sha && manifest.controllerSha === pin.controller
    && manifest.build.buildId === pin.buildId && manifest.authorization.financialAuthority === false
    && approval.payload.data.runId === pin.runId && approval.payload.data.nativeReviewVerified === true
    && approval.payload.data.deploymentId === pin.deploymentId && promoted.payload.data.outcome === 'applied'
    && staged.id === pin.deploymentId && staged.sha === pin.sha && staged.buildId === pin.buildId
    && staged.manifestHash === pin.manifestHash && isDigest(staged.artifactDigest)
    && live.payload.data.passed === true && live.payload.data.observationMs >= 300000
    && live.payload.data.businessWrites === 0 && live.payload.data.deploymentId === staged.id
    && live.payload.data.buildId === staged.buildId && complete.payload.data.deploymentId === staged.id
    && signed?.phase === 'live' && signed.manifestHash === pin.manifestHash && signed.deploymentId === staged.id
    && signed.buildId === pin.buildId && signed.candidateSha === pin.sha && signed.actorHash === manifest.reportingActorHash
    && signed.signedReadVerified === true && signed.permissionsReadOnlyVerified === true
    && signed.reportReadComplete === true && isDigest(signed.permissionScopeDigest) && signed.businessWrites === 0
    && [source, approval, promoted, live, complete].every((row, i, rows) =>
      i === 0 || row.payload.sequence > rows[i - 1].payload.sequence), error);
  assertTradeFxRuntimeDeployment(manifest, staged);
  const receipts = chain.filter(row => row.payload.event === event);
  check(receipts.length <= 1 && (!receipts.length || receipts[0].payload.sequence > complete.payload.sequence), error);
  return { manifest, staged, permissionScopeDigest: signed.permissionScopeDigest,
    cashReceipt: receipts[0], lastHash: chain.at(-1).payload.recordHash };
}

export async function recordDedicatedCashWitness({ original, history, verifyLive, probe, approve, withPublicationLock,
  reread, append, closeoutRunId }) {
  const { manifest, staged } = history;
  check(Number.isSafeInteger(closeoutRunId) && closeoutRunId > 0, 'DEDICATED_CASH_CONTINUATION_RUN_REQUIRED');
  const binding = {
    original, reporterRunId: pin.runId, reporterLiveReceiptId: pin.liveReceiptId,
    manifestHash: digest(manifest), deploymentId: staged.id, buildId: staged.buildId,
    actorHash: manifest.reportingActorHash, permissionScopeDigest: history.permissionScopeDigest, businessWrites: 0,
  };
  const assertReceipt = row => {
    const { witnessDigest, continuationRunId, ...actual } = row.payload.data;
    check(isDigest(witnessDigest) && Number.isSafeInteger(continuationRunId) && continuationRunId > 0
      && digest(actual) === digest(binding), error);
    return { state: 'cash_witness_verified', receiptId: row.id, deploymentId: staged.id, paymentWrites: 0 };
  };
  await verifyLive(history);
  if (history.cashReceipt) return assertReceipt(history.cashReceipt);
  const result = await probe(history, original.openedAt);
  if (result.pending === true) return { state: 'awaiting_qualifying_cash_event', deploymentId: staged.id, paymentWrites: 0 };
  check(result.cashReportVerified === true && result.businessWrites === 0 && result.deploymentId === staged.id
    && result.buildId === staged.buildId && isDigest(result.witnessDigest), 'DEDICATED_CASH_WITNESS_UNVERIFIED');
  const observedAt = Date.now();
  return withPublicationLock(manifest, async () => {
    await approve();
    const current = await reread();
    if (current.cashReceipt) return assertReceipt(current.cashReceipt);
    check(current.lastHash === history.lastHash, 'DEDICATED_CASH_CONTINUATION_HISTORY_ADVANCED');
    await verifyLive(current);
    check(Date.now() - observedAt <= 120000, 'DEDICATED_CASH_WITNESS_PROOF_EXPIRED');
    const payload = { ...binding, continuationRunId: closeoutRunId, witnessDigest: result.witnessDigest };
    try {
      return assertReceipt(await append(payload, history.lastHash));
    } catch {
      const { cashReceipt } = await reread();
      check(cashReceipt && digest(cashReceipt.payload.data) === digest(payload), 'DEDICATED_CASH_RECEIPT_REQUIRES_READBACK');
      return assertReceipt(cashReceipt);
    }
  });
}

export async function runDedicatedCashContinuation({ github, writer, provider, closeoutRunId, env,
  verifyAdmission, withPublicationLock }) {
  const journal = new DeploymentJournal({ github: { ...github, candidateSha: pin.sha, write: writer.write },
    actorIds: [pin.botId], otherReleaseActorIds: [pin.ownerId, pin.botId],
    releaseId: pin.releaseId, manifestHash: pin.manifestHash });
  const reread = async () => readDedicatedCashHistory(await journal.read());
  await verifyAdmission();
  const [original, history] = await Promise.all([readOriginalTradeFxCashActivation(github), reread()]);
  const actorId = env.FCOS_TRADE_FX_DEDICATED_REPORTER_ACTOR_ID;
  check(/^005[A-Za-z0-9]{15}$/u.test(actorId || '')
    && tradeFxRuntimeActorHash(actorId) === history.manifest.reportingActorHash, 'DEDICATED_CASH_REPORTER_ACTOR_MISMATCH');
  const verifyLive = async ({ manifest, staged }) => {
    await provider.project();
    const [live, config] = await Promise.all([provider.currentProduction(), provider.dedicatedTradeFxReporterConfiguration()]);
    check(live.id === staged.id && live.target === 'production' && live.state === 'READY' && live.sha === pin.sha
      && live.buildId === pin.buildId && live.artifactDigest === staged.artifactDigest && live.manifestHash === pin.manifestHash
      && bindDedicatedReporterConfig(config) === manifest.reporterConfigDigest, 'DEDICATED_CASH_REPORTER_DEPLOYMENT_CHANGED');
    assertTradeFxRuntimeDeployment(manifest, live);
  };
  const probe = async ({ manifest, staged, permissionScopeDigest }, openedAt) => {
    const permissions = await verifyDedicatedReporterPermissionLineage({ github, productionManifest: manifest,
      readCurrentPermissionScope: () => readDedicatedReporterPermissionScope({ manifest, env, cwd: process.cwd() }) });
    check(permissions.scopeDigest === permissionScopeDigest, 'DEDICATED_CASH_REPORTER_PERMISSION_CHANGED');
    const expected = { deploymentId: staged.id, buildId: staged.buildId, commit: pin.sha, actorHash: manifest.reportingActorHash };
    const apex = buildCashWitnessApex({ ...expected, reportingActorId: actorId, openedAt });
    return readCashWitness(await runCanonicalSalesforceProbe({ apex, env }), expected);
  };
  return recordDedicatedCashWitness({ original, history, verifyLive, probe, approve: verifyAdmission, withPublicationLock,
    reread: async () => {
      await journal.assertNoUnresolvedOtherRelease();
      return reread();
    }, append: (payload, expectedPreviousHash) => journal.append(event, payload, { expectedPreviousHash }), closeoutRunId });
}
