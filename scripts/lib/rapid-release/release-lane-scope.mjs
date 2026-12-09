import { digest, isSha, requireCondition, selectChecks } from './contract.mjs';

const stemBundle = 'fcbStemExtraCosts';
const stemBundleRoot = `force-app/main/default/lwc/${stemBundle}/`;
const stemBundleFiles = new Set(['css', 'html', 'js'].map(extension => `${stemBundleRoot}${stemBundle}.${extension}`));
const stemEvidenceFiles = new Set([
  'tests/stemExtraChargeFixedUnit.test.js',
]);
const ordinaryAppFile = /^(?:src\/|e2e\/|tests\/|playwright\.)/u;
const authorityPath = /^(?:\.github\/|\.codex\/|\.githooks\/|AGENTS\.md$|config\/|scripts\/|vercel\.json$)/u;

function pathsForScope(changes) {
  requireCondition(Array.isArray(changes) && changes.length > 0, 'RELEASE_SCOPE_EMPTY');
  const entries = changes.map(({ status, path }) => {
    requireCondition(['A', 'M', 'D', 'T'].includes(status) && typeof path === 'string' && path.length > 0
      && !path.startsWith('/') && !/[\\\0\r\n\t]/u.test(path)
      && path.split('/').every(part => part && part !== '.' && part !== '..'), 'RELEASE_SCOPE_PATH_INVALID');
    return { status, path };
  }).sort((left, right) => left.path.localeCompare(right.path));
  requireCondition(new Set(entries.map(entry => entry.path)).size === entries.length, 'RELEASE_SCOPE_DUPLICATE_PATH');
  return entries;
}

// A shadow classification is evidence for review. Provider submission requires
// the separately qualified controller, behavior scope and native approvals.
export function assessReleaseLane({ predecessor, candidate, changes }) {
  requireCondition(isSha(predecessor) && isSha(candidate) && predecessor !== candidate, 'RELEASE_SCOPE_SOURCE_INVALID');
  const entries = pathsForScope(changes);
  const paths = entries.map(entry => entry.path);
  const scope = { predecessor, candidate, changes: entries };
  const checks = selectChecks(paths);
  let lane = 'standard-review';
  let reason = 'requires-dependency-and-behavior-review';
  let bundle = null;

  if (paths.some(path => authorityPath.test(path))) {
    lane = 'controller-or-configuration-review';
    reason = 'release-authority-or-provider-configuration-changed';
  } else if (entries.every(entry => entry.status === 'M' && stemBundleFiles.has(entry.path)
      || ['A', 'M'].includes(entry.status) && stemEvidenceFiles.has(entry.path))
      && paths.some(path => stemBundleFiles.has(path))) {
    lane = 'salesforce-component-review';
    reason = 'existing-allowlisted-bundle-requires-behavior-and-native-evidence';
    bundle = stemBundle;
  } else if (checks.salesforce || checks.database) {
    lane = 'salesforce-or-database-review';
    reason = 'native-metadata-schema-or-mixed-change';
  } else if (entries.every(entry => entry.status !== 'T' && ordinaryAppFile.test(entry.path))
      && paths.some(path => path.startsWith('src/'))) {
    lane = 'application-review';
    reason = 'source-paths-fit-application-review';
  }

  return Object.freeze({ schemaVersion: 1, mode: 'shadow', lane, reason, bundle, scopeDigest: digest(scope),
    predecessor, candidate, paths, checks });
}
