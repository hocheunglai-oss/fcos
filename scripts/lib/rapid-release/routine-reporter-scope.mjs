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
export const workNotificationSidebarPath = 'src/components/Layout.jsx';

export const dashboardGpAxisPaths = Object.freeze([
  'src/components/dashboard/DashboardAnalytics.jsx',
  'src/components/dashboard/monthlyGrossProfitAxis.js',
  'tests/dashboardAnalyticsChart.test.js',
]);

export const cacheRefreshCallbackPaths = Object.freeze([
  'src/api/appClient.js',
  'tests/appClientLostSave.test.js',
]);

const scopes = Object.freeze([
  ['nom-b-document-signature', 'api/_missingNomB.js', ['tests/missingNomBBackend.test.js']],
  ['markets', 'api/_marketIntelligenceTrading.js', ['tests/marketFallbackCalendarParity.test.js', 'tests/marketYearBoundaryFallback.test.js']],
]);

export function routineReporterScope(paths) {
  if (!Array.isArray(paths) || new Set(paths).size !== paths.length) return null;
  if (paths.length === dashboardExpectedProfitPaths.length
    && dashboardExpectedProfitPaths.every(path => paths.includes(path))) return 'dashboard-expected-profit';
  if (paths.length === dashboardGpAxisPaths.length
    && dashboardGpAxisPaths.every(path => paths.includes(path))) return 'dashboard-gp-axis';
  if (paths.length === cacheRefreshCallbackPaths.length
    && cacheRefreshCallbackPaths.every(path => paths.includes(path))) return 'cache-refresh-callbacks';
  if (workNotificationActionPaths.every(path => paths.includes(path))
    && (paths.length === workNotificationActionPaths.length
      || paths.length === workNotificationActionPaths.length + 1 && paths.includes(workNotificationSidebarPath))) {
    return 'work-notification-actions';
  }
  for (const [scope, app, tests] of scopes) {
    if (paths.includes(app) && paths.every(path => path === app || tests.includes(path))) return scope;
  }
  return null;
}

export function routineReporterReleaseId(sha) {
  return `rapid-${sha.slice(0, 12)}-routine-app-v1`;
}
