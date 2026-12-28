// Trusted controller policy copied from the reviewed rapid-release source.
// Keep application authorization and existing main harness behavior unchanged.
export const BASELINE_NAVIGATION_CATEGORIES = Object.freeze([
  'timeout', 'interrupted', 'context_closed', 'redirect_limit', 'network_error', 'unclassified',
]);

export const READ_ONLY_CI_HANDLERS = Object.freeze([
  'authContext', 'portalApplicationsList', 'navigationPreferencesGet', 'workspacePreferencesGet',
  'workNotificationsList',
  'dashboardFilterOptions', 'dashboardSummary', 'dashboardStemList', 'dashboardAnalytics',
  'dashboardCounterpartySearch', 'dashboardAccountCreditDirectory', 'dashboardAccountExposureBatch',
  'dashboardAccountInsight', 'dashboardAccountCreditStatement', 'dashboardAiSettingsGet',
  'dashboardAccountInsightReportOptions', 'dashboardAccountInsightReportPresetsList',
  'salesforceStemDetail', 'salesforceStemDocuments',
  'marketPulseSnapshot', 'marketIntelligenceBrief', 'marketIntelligenceCurve',
  'marketIntelligenceValuation', 'marketIntelligenceAlertRulesGet', 'marketIntradayTimeline', 'marketReportCatalogue',
]);
const marketReadActions = new Set([
  'snapshot', 'market_history', 'intelligence_brief', 'intelligence_curve',
  'intelligence_valuation', 'intelligence_alert_rules_get',
]);

export function isReadOnlyMarketAction(body = {}) {
  return marketReadActions.has(String(body?.action || 'snapshot'));
}

export const CI_DENIAL_PROBES = Object.freeze([
  ['/api/functions/adminUserSave', {}],
  ['/api/functions/variableChargesBuyerConfirm', {}],
  ['/api/functions/hedgePhysicalSalesforceApply', {}],
  ['/api/functions/workspacePreferencesSave', {}],
  ['/api/functions/financeSettingsSave', {}],
  ['/api/functions/missingNomBList', {}],
  ['/api/functions/missingNomBUpload', {}],
  ['/api/functions/marketBookContext', {}],
  ['/api/functions/marketTraderWorkspace', {}],
  ['/api/functions/marketTraderWorkspaceSave', {}],
  ['/api/functions/hedgeMarkets', { action: 'save_spreads' }],
  ['/api/functions/dashboardAccountInsightExport', {}],
  ['/api/functions/salesforceDocumentDownload', {}],
  ['/api/work-notifications', {}],
].map(([path, body]) => Object.freeze({ path, body: Object.freeze(body) })));

// Closed vocabulary for failure evidence persisted outside the browser process.
export const SMOKE_BROWSER_DIAGNOSTIC_KINDS = Object.freeze(['gate_denial', 'runtime_error', 'websocket', 'cdp_failure', 'unknown']);
export const SMOKE_BROWSER_DIAGNOSTIC_ROLES = Object.freeze(['restricted', 'normal']);
export const SMOKE_BROWSER_DIAGNOSTIC_PHASES = Object.freeze(['setup', 'issuer_navigation', 'sign_in', 'normal_module_reads', 'baseline', 'desktop', 'restricted_access']);
const cdpCommands = ['session', 'enable', 'continue_request', 'fail_request'];
const cdpReasons = ['target_closed', 'session_closed', 'stale_request', 'other'];
function isSafeCdpDiagnostic(value) {
  return value && typeof value === 'object' && Object.keys(value).length === 5
    && Object.keys(value).every(key => ['command', 'reason', 'gateDenial', 'runtimeError', 'websocket'].includes(key))
    && cdpCommands.includes(value.command) && cdpReasons.includes(value.reason)
    && [value.gateDenial, value.runtimeError, value.websocket].every(flag => typeof flag === 'boolean');
}
export function isSafeSmokeBrowserDiagnostic(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && ['kind', 'role', 'phase'].every(key => Object.hasOwn(value, key))
    && Object.keys(value).every(key => ['kind', 'role', 'phase', 'cdp'].includes(key))
    && (!Object.hasOwn(value, 'cdp') || (value.kind === 'cdp_failure' && isSafeCdpDiagnostic(value.cdp)))
    && SMOKE_BROWSER_DIAGNOSTIC_KINDS.includes(value.kind)
    && SMOKE_BROWSER_DIAGNOSTIC_ROLES.includes(value.role)
    && SMOKE_BROWSER_DIAGNOSTIC_PHASES.includes(value.phase);
}
