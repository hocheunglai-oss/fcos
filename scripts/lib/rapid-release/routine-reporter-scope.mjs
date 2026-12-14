const scopes = Object.freeze([
  ['nom-b-document-signature', 'api/_missingNomB.js', ['tests/missingNomBBackend.test.js']],
  ['markets', 'api/_marketIntelligenceTrading.js', ['tests/marketFallbackCalendarParity.test.js', 'tests/marketYearBoundaryFallback.test.js']],
]);

export function routineReporterScope(paths) {
  if (!Array.isArray(paths) || new Set(paths).size !== paths.length) return null;
  for (const [scope, app, tests] of scopes) {
    if (paths.includes(app) && paths.every(path => path === app || tests.includes(path))) return scope;
  }
  return null;
}

export function routineReporterReleaseId(sha) {
  return `rapid-${sha.slice(0, 12)}-routine-app-v1`;
}
