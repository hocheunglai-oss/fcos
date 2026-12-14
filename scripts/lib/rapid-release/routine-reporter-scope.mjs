export const dashboardExpectedProfitPaths = Object.freeze([
  'api/_decisionDashboard.js',
  'api/functions/[name].js',
  'src/components/dashboard/DashboardAnalytics.jsx',
  'src/components/dashboard/DashboardKpis.jsx',
  'src/content/page-methodologies.json',
  'src/lib/pageMethodologies.js',
  'tests/dashboardAnalyticsChart.test.js',
  'tests/decisionDashboard.test.js',
  'tests/performanceArchitecture.test.js',
]);

export const workNotificationActionPaths = Object.freeze([
  'src/components/WorkNotifications.jsx',
  'tests/workNotificationActions.test.js',
]);

export const dashboardGpAxisPaths = Object.freeze([
  'src/components/dashboard/DashboardAnalytics.jsx',
  'src/components/dashboard/monthlyGrossProfitAxis.js',
  'tests/dashboardAnalyticsChart.test.js',
]);

const scopes = Object.freeze([
  ['nom-b-document-signature', 'api/_missingNomB.js', ['tests/missingNomBBackend.test.js']],
  ['markets', 'api/_marketIntelligenceTrading.js', ['tests/marketFallbackCalendarParity.test.js', 'tests/marketYearBoundaryFallback.test.js']],
]);

export function routineReporterScope(paths) {
  if (!Array.isArray(paths) || new Set(paths).size !== paths.length) return null;
  if (paths.length === dashboardExpectedProfitPaths.length
    && dashboardExpectedProfitPaths.every(path => paths.includes(path))) return 'dashboard-expected-profit';
  if (paths.length === workNotificationActionPaths.length
    && workNotificationActionPaths.every(path => paths.includes(path))) return 'work-notification-actions';
  if (paths.length === dashboardGpAxisPaths.length
    && dashboardGpAxisPaths.every(path => paths.includes(path))) return 'dashboard-gp-axis';
  for (const [scope, app, tests] of scopes) {
    if (paths.includes(app) && paths.every(path => path === app || tests.includes(path))) return scope;
  }
  return null;
}

export function routineReporterReleaseId(sha) {
  return `rapid-${sha.slice(0, 12)}-routine-app-v1`;
}
