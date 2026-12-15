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

// These reviewed patches touch shared or security-relevant paths. Admit the
// exact before/after blobs, including each regression test.
export const reviewedRoutineReporterBlobs = Object.freeze({
  'cache-refresh-callbacks': [
    ['src/api/appClient.js', '4943fc4d5bc659bb05f825dc5b251f4eaa59d57a', '1e48cdc8a1363ed661f68a66d83dd492256fe498'],
    ['tests/appClientLostSave.test.js', '13e824e903046f63b1a0e0e9a58f337f4cb5d0a8', '273354103a930a6f0ecd25c05a85436183f33e44'],
  ],
  'email-router-mailbox-status': [
    ['src/components/email-router/EmailRouterWorkspace.jsx', 'e41d0bd1c03a3cd57ce75622ddd5ba016b8b6b4e', '79d7b37c61b6e9650e71ce76a5f9b73a559b2ef7'],
    ['tests/emailRouterMailboxStatus.test.js', null, 'fe30159222c8ce418a784b9aaea7914d452891ed'],
    ['tests/emailRouterSchema.test.js', 'c77db38c4245a9149764fc2200a83b697d38e70c', '6f293a468e985239ab09e70655eb9fa0dc8c40f2'],
  ],
  'hedge-preview-capabilities': [
    ['api/_hedgeDeskService.js', '328525b346bf3c83ec6d485251cc4ca6bc020456', 'f86373a4852d4ed677277daabdfb678decdceaa1'],
    ['tests/stagedModuleReads.test.js', '4d5aba413d040fe081b4a3da38800f9aded4a0bc', 'd8017a21d2ed98fcb4ca6acc785d61d0dd0139a5'],
  ],
  'markets-incident-review': [
    ['api/_systemIncidentRecovery.js', '311e391a734672169eaa4d120d8f55a2a7ddfadd', 'afebcee6ae3180dbe9377460054fdaf7976ec605'],
    ['api/functions/[name].js', '49fa11e4406795d5c98173230cbb808619bc1e01', '30098e7e281927a2bed7e2d42c9119e6f80ca134'],
    ['shared/systemIncidentPresentation.js', '8648d8a573442edb10e227e66273368da277b5e4', '6450dcf7ec687e5b70910c93a8acde03b0d16598'],
    ['tests/appWorkflowRecovery.test.js', '0d60aec5e535fe4a73cf5979654fa395897b94bb', '98aecc7f5c8fde2334e9e0ccfa7ec4c023a1c658'],
    ['tests/systemErrorNotifications.test.js', '55efb3c26edacfba4e77698629ff66ac89ae9e39', 'e22a8ee7ed6028edf4fb600a535531cde3d0c7d9'],
  ],
});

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
  for (const [scope, entries] of Object.entries(reviewedRoutineReporterBlobs)) {
    if (paths.length === entries.length && entries.every(([path]) => paths.includes(path))) return scope;
  }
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
