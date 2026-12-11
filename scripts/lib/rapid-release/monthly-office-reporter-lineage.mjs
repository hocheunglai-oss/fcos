import { digest, isDigest, isSha, requireCondition, targets, validateManifest } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { dedicatedReporterSchemaDigest, isCiaReporterContinuation, NOM_B_WEEKLY_REPORTER_RELEASE, dashboardObservationRecoveryReleaseId, DASHBOARD_REPORTER_RELEASE, DOLPHIN_REPORTER_RELEASE, inheritsStemFixedReporter, isDashboardReporterContinuation,
  isMonthlyOfficeReporterContinuation, isNomBWeeklyReporterContinuation, monthlyOfficeWorkbookRecoveryReleaseId,
  TRADE_FX_DEDICATED_REPORTER_PROFILE, tradeFxRuntimeProfileBinding } from './trade-fx-runtime-profile.mjs';

const stemRelease = Object.freeze({
  releaseId: 'rapid-958a485315cc-stem-fixed-payment-layout-preservation',
  manifestHash: 'c5a042e6b4e8e2a3054bdfd8ca253a42d06ffb7e388d6fe95c2884827dd63b0f',
  prepared: 8403108343, promotion: 8403629898, live: 8403744858, completed: 8403745227,
});
const workbookRelease = Object.freeze({
  releaseId: monthlyOfficeWorkbookRecoveryReleaseId,
  manifestHash: '45996215b5e4a3fe3b79ec0be31c551acceedd8a4079e294ebe51c3573d874da',
  prepared: 8415025696, promotion: 8415327211, live: 8415486409, completed: 8415487040,
});
const dolphinRelease = Object.freeze({
  releaseId: DOLPHIN_REPORTER_RELEASE.releaseId,
  manifestHash: 'e3d10a7b055ad07d5cf4a1a4828ff86bdf2a8423a4906a031cbbbf44325a158e',
  prepared: 8420514255, promotion: 8420822548, live: 8420964052, completed: 8420964439,
});
const environment = 'fcos-release-journal-v1';
const monthlyError = 'MONTHLY_OFFICE_REPORTER_PREDECESSOR_UNVERIFIED';

export async function readMonthlyOfficeReporterPredecessor({ github, manifest }) {
  requireCondition(isMonthlyOfficeReporterContinuation(manifest), monthlyError);
  return readStemFixedReporterPredecessor({ github, manifest });
}

export async function readStemFixedReporterPredecessor({ github, manifest }) {
  const error = isMonthlyOfficeReporterContinuation(manifest) ? monthlyError : 'STEM_FIXED_REPORTER_PREDECESSOR_UNVERIFIED';
  requireCondition(inheritsStemFixedReporter(manifest), error);
  const current = isCiaReporterContinuation(manifest)
    ? await readNomBReporterPredecessor({ github, manifest }) : manifest;
  const dolphinSuccessor = isNomBWeeklyReporterContinuation(current)
    ? await readDashboardReporterPredecessor({ github, manifest: current }) : current;
  const workbookSuccessor = isDashboardReporterContinuation(dolphinSuccessor)
    ? await readCompletedReporter({ github, manifest: dolphinSuccessor, pin: dolphinRelease, error }) : dolphinSuccessor;
  const stemSuccessor = isMonthlyOfficeReporterContinuation(workbookSuccessor)
    ? workbookSuccessor : await readCompletedReporter({ github, manifest: workbookSuccessor, pin: workbookRelease, error });
  requireCondition(isMonthlyOfficeReporterContinuation(stemSuccessor), error);
  return readCompletedReporter({ github, manifest: stemSuccessor, pin: stemRelease, error });
}

export async function readNomBReporterPredecessor({ github, manifest }) {
  const error = 'NOM_B_REPORTER_PREDECESSOR_UNVERIFIED';
  requireCondition(isCiaReporterContinuation(manifest), error);
  const { repository } = targets();
  const { sha, deploymentId, schemaDigest, configurationDigest } = manifest.previous;
  const records = await github.pages(`/repos/${repository}/deployments?environment=${environment}&sha=${sha}&per_page=100`);
  const pin = findCompletedReporterPin({ records, deploymentId, error });
  requireCondition(pin.releaseId === NOM_B_WEEKLY_REPORTER_RELEASE.releaseId
    && pin.manifestHash === '9e30ff818dce31898c7a43424d7496d518b0dd28e39a74060d9354b1779a3b67'
    && pin.promotion === 8430770285 && pin.live === 8430864519 && pin.completed === 8430864803, error);
  const original = verifyCompletedReporter({ records, manifest, pin, error, bindOriginal: true });
  const migration = records.find(row => row.id === 8430682313)?.payload;
  const promotion = records.find(row => row.id === pin.promotion)?.payload;
  requireCondition(isNomBWeeklyReporterContinuation(original) && original.previous.configurationDigest === configurationDigest
    && migration?.event === 'prerequisites.result' && migration.releaseId === pin.releaseId
    && migration.manifestHash === pin.manifestHash && migration.sequence < promotion.sequence
    && dedicatedReporterSchemaDigest(original, 'promote', pin.manifestHash, migration.data) === schemaDigest, error);
  return original;
}

export async function readDashboardReporterPredecessor({ github, manifest }) {
  const error = 'DASHBOARD_REPORTER_PREDECESSOR_UNVERIFIED';
  const { repository } = targets();
  const { sha, deploymentId, schemaDigest, configurationDigest } = manifest.previous;
  requireCondition(sha === DASHBOARD_REPORTER_RELEASE.candidate.sha && /^dpl_[A-Za-z0-9]+$/u.test(deploymentId), error);
  const records = await github.pages(`/repos/${repository}/deployments?environment=${environment}&sha=${sha}&per_page=100`);
  const pin = findCompletedReporterPin({ records, deploymentId, error });
  requireCondition([DASHBOARD_REPORTER_RELEASE.releaseId, dashboardObservationRecoveryReleaseId].includes(pin.releaseId), error);
  const dashboard = verifyCompletedReporter({ records, manifest, pin, error, bindOriginal: true });
  requireCondition(isDashboardReporterContinuation(dashboard)
    && dashboard.previous.schemaDigest === schemaDigest && dashboard.previous.configurationDigest === configurationDigest, error);
  return dashboard;
}

async function readCompletedReporter({ github, manifest, pin, error }) {
  const { repository } = targets();
  const records = await github.pages(`/repos/${repository}/deployments?environment=${environment}&sha=${manifest.previous.sha}&per_page=100`);
  return verifyCompletedReporter({ records, manifest, pin, error });
}

// Read-only evidence for qualifying ordinary application releases. The caller
// supplies the trusted provider observation; this never authorizes a release
// or treats candidate-declared runtime and reporter settings as capabilities.
export async function readVerifiedReporterPredecessor({ github, manifest, current }) {
  const error = 'LIVE_REPORTER_PREDECESSOR_UNVERIFIED';
  const { repository } = targets();
  const { sha, deploymentId, schemaDigest, configurationDigest } = manifest.previous;
  const age = Date.now() - Date.parse(current?.observedAt);
  requireCondition(manifest.runtimeProfile === TRADE_FX_DEDICATED_REPORTER_PROFILE && current?.sha === sha
    && isSha(sha) && /^dpl_[A-Za-z0-9]+$/u.test(deploymentId)
    && isDigest(schemaDigest) && isDigest(configurationDigest) && age >= 0 && age <= 120_000
    && current.currentDeploymentId === deploymentId && current.schemaDigest === schemaDigest
    && current.configurationDigest === configurationDigest
    && isDigest(current.tradeFxRuntimeDigest) && isDigest(current.tradeFxReporterDigest), error);
  const records = await github.pages(`/repos/${repository}/deployments?environment=${environment}&sha=${sha}&per_page=100`);
  const pin = findCompletedReporterPin({ records, deploymentId, error });
  return verifyCompletedReporter({ records, manifest, pin, error, current });
}

function findCompletedReporterPin({ records, deploymentId, error }) {
  const completions = records.filter(row => row.payload?.event === 'release.complete' && row.payload.data?.deploymentId === deploymentId);
  requireCondition(completions.length === 1, error);
  const { releaseId, manifestHash } = completions[0].payload;
  const pin = { releaseId, manifestHash, completed: completions[0].id };
  for (const [key, type] of [['prepared', 'release.prepared'], ['promotion', 'promote.result'], ['live', 'live.passed']]) {
    const matches = records.filter(row => row.payload?.releaseId === releaseId && row.payload.event === type);
    requireCondition(matches.length === 1, error);
    pin[key] = matches[0].id;
  }
  const ordered = [pin.prepared, pin.promotion, pin.live, pin.completed].map(id => records.find(row => row.id === id).payload.sequence);
  requireCondition(ordered.every((sequence, i) => Number.isSafeInteger(sequence) && (i === 0 || sequence > ordered[i - 1])), error);
  return pin;
}

function verifyCompletedReporter({ records, manifest, pin, error, current, bindOriginal = Boolean(current) }) {
  const { releaseId, manifestHash } = pin;
  const { repository } = targets();
  const { sha, deploymentId } = manifest.previous;
  const owned = records.filter((row) => row.payload?.releaseId === releaseId);
  requireCondition(owned.every((row) => row.sha === sha && row.ref === sha && row.environment === environment
    && row.task === 'fcos-release-journal' && row.creator?.login === 'github-actions[bot]' && row.creator.id === 41898282
    && row.repository_url === `https://api.github.com/repos/${repository}`), error);
  const chain = validateChain(owned, manifestHash, releaseId);
  requireCondition(owned.length === chain.length && !pendingOperations(chain).length, error);
  function event(id, type) {
    const record = chain.find((row) => row.id === id);
    requireCondition(record?.payload.event === type, error);
    return record.payload.data;
  }
  const original = event(pin.prepared, 'release.prepared').manifest;
  validateManifest(original);
  const promotion = event(pin.promotion, 'promote.result');
  const live = event(pin.live, 'live.passed');
  const completion = event(pin.completed, 'release.complete');
  const binding = tradeFxRuntimeProfileBinding(bindOriginal ? original : manifest);
  if (current) requireCondition(original.runtimeProfile === manifest.runtimeProfile
    && original.selection.database === false && original.selection.salesforce === false
    && original.previous.schemaDigest === current.schemaDigest
    && original.previous.configurationDigest === current.configurationDigest
    && current.tradeFxRuntimeDigest === binding.tradeFxRuntimeDigest
    && current.tradeFxReporterDigest === binding.tradeFxReporterDigest, error);
  const report = live.tradeFxDedicatedReporter;
  requireCondition(digest(original) === manifestHash && original.candidate.sha === sha
    && original.reportingActorHash === manifest.reportingActorHash && original.reporterConfigDigest === manifest.reporterConfigDigest
    && promotion.outcome === 'applied' && promotion.result.id === deploymentId && promotion.result.sha === sha
    && promotion.result.buildId === original.build.buildId && promotion.result.manifestHash === manifestHash
    && promotion.result.tradeFxRuntimeDigest === binding.tradeFxRuntimeDigest
    && promotion.result.tradeFxReporterDigest === binding.tradeFxReporterDigest
    && live.deploymentId === deploymentId && live.buildId === original.build.buildId && live.observationMs >= 300_000
    && live.passed === true && live.businessWrites === 0 && completion.deploymentId === deploymentId
    && report?.actorHash === manifest.reportingActorHash && report.candidateSha === sha
    && report.deploymentId === deploymentId && report.manifestHash === manifestHash
    && report.signedReadVerified === true && report.reportReadComplete === true
    && report.permissionsReadOnlyVerified === true && report.businessWrites === 0, error);
  return original;
}
