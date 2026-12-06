import { execFileSync } from 'node:child_process';
import { canonical, changedPaths, git, requireCondition, sourceSnapshot, targets } from './contract.mjs';
import { verifyDedicatedReporterPermissionHistory } from './trade-fx-dedicated-permission-lineage.mjs';

const code = 'TRADE_FX_REPORTER_SOURCE_REVIEW_UNVERIFIED';
const baseline = {
  sha: '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead',
  buildId: '3db49929de1c347dc3e8c649eef0c8e35ddb718e8922d140471d81a6064d4197',
  deploymentId: 'dpl_CkxdTEzypv6R7L7HumJW6YvLrrAE',
};
const approvedCandidate = {
  sha: '36a13b88687d6308d607ba8d29ddb597b2489990',
  sourceDigest: 'b0debac19668c2513e013ce5b2e43c25fca06325adf93d65b93657f0a3a81201',
  lockDigest: '9b3d6eb4824ea8688022b9ba249041e25c44b8cebc5443d59c55d8a2da5da378',
};
const allowedPaths = [
  'api/_salesforce.js',
  'api/_tradeCashValuationReportService.js',
  'api/_tradeFxReleaseReadiness.js',
  'api/_tradeFxReportingSalesforce.js',
  'tests/tradeCashValuationReportService.test.js',
  'tests/tradeFxReportingSalesforce.test.js',
];
export const reporterSourceReviewKind = 'fcos-dedicated-fx-reporter-source-review/v1';

function nativeGitHub(cwd) {
  const shared = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const directory = shared.slice(0, shared.lastIndexOf('/'));
  const env = { ...process.env, GH_CONFIG_DIR: directory + '/.fcos-cli/github', GH_HOST: 'github.com' };
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) delete env[name];
  const gh = args => JSON.parse(execFileSync('gh', ['api', ...args], {
    env, encoding: 'utf8', timeout: 25000, maxBuffer: 2 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  }));
  return {
    async identity() {
      const user = gh(['user']);
      requireCondition(user.id === 265701760 && user.login === targets().account, code);
      return { user, repo: gh(['repos/' + targets().repository]) };
    },
    async read(path) { return gh([path]); },
    async pages(path) { return gh(['--paginate', '--slurp', path]).flat(); },
  };
}

async function readProductionVersion() {
  const response = await fetch(targets().origin + '/app-version.json', {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
  });
  requireCondition(response.status === 200, code);
  return response.json();
}

// This only admits the immutable app source to the existing review-only ref.
// A real staging manifest still binds the reporter actor, credential revisions,
// artifact and protected controller independently.
export async function verifyDedicatedReporterSourceReview({ cwd, candidateSha, manifest },
  { github, readLive = readProductionVersion } = {}) {
  requireCondition(canonical(manifest) === canonical({ kind: reporterSourceReviewKind, candidateSha: approvedCandidate.sha })
    && candidateSha === approvedCandidate.sha, code);
  const { sha, sourceDigest, lockDigest } = sourceSnapshot(cwd);
  requireCondition(canonical({ sha, sourceDigest, lockDigest }) === canonical(approvedCandidate)
    && git(cwd, ['rev-list', '--parents', '-n', '1', 'HEAD']) === sha + ' ' + baseline.sha
    && canonical(changedPaths(cwd, baseline.sha)) === canonical(allowedPaths)
    && JSON.parse(git(cwd, ['show', sha + ':vercel.json'])).git?.deploymentEnabled === false, code);
  const live = await readLive();
  requireCondition(live?.commit === baseline.sha && live.buildId === baseline.buildId, code);
  const record = await verifyDedicatedReporterPermissionHistory({
    github: github ?? nativeGitHub(cwd),
    productionManifest: {
      candidate: approvedCandidate, previous: baseline, build: { buildId: baseline.buildId },
      authorization: { financialAuthority: false }, selection: { salesforce: false, database: false }, prerequisites: null,
    },
  });
  return { candidateSha, sourceDigest, kind: reporterSourceReviewKind, liveBaseline: baseline.sha,
    permissionCompletionId: record.completionId, reviewOnly: true };
}
