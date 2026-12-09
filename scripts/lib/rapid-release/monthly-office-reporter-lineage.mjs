import { digest, requireCondition, targets, validateManifest } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { inheritsStemFixedReporter, isMonthlyOfficeReporterContinuation, tradeFxRuntimeProfileBinding } from './trade-fx-runtime-profile.mjs';

const releaseId = 'rapid-958a485315cc-stem-fixed-payment-layout-preservation';
const manifestHash = 'c5a042e6b4e8e2a3054bdfd8ca253a42d06ffb7e388d6fe95c2884827dd63b0f';
const environment = 'fcos-release-journal-v1';
const monthlyError = 'MONTHLY_OFFICE_REPORTER_PREDECESSOR_UNVERIFIED';

export async function readMonthlyOfficeReporterPredecessor({ github, manifest }) {
  requireCondition(isMonthlyOfficeReporterContinuation(manifest), monthlyError);
  return readStemFixedReporterPredecessor({ github, manifest });
}

export async function readStemFixedReporterPredecessor({ github, manifest }) {
  const error = isMonthlyOfficeReporterContinuation(manifest) ? monthlyError : 'STEM_FIXED_REPORTER_PREDECESSOR_UNVERIFIED';
  requireCondition(inheritsStemFixedReporter(manifest), error);
  const { repository } = targets();
  const { sha, deploymentId } = manifest.previous;
  const records = await github.pages(`/repos/${repository}/deployments?environment=${environment}&sha=${sha}&per_page=100`);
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
  const original = event(8403108343, 'release.prepared').manifest;
  validateManifest(original);
  const promotion = event(8403629898, 'promote.result');
  const live = event(8403744858, 'live.passed');
  const completion = event(8403745227, 'release.complete');
  const binding = tradeFxRuntimeProfileBinding(manifest);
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
