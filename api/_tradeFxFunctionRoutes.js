import { listCompanyFxHistory, saveHistoricalCompanyFxRate } from './_companyFxHistoryAdmin.js';
import { isDeploymentReadOnly } from './_deploymentReadOnly.js';
import { sendJson } from './_salesforce.js';
import {
  COMPANY_FX_RANGE_ROUTES, companyFxRangeRouteEnabled, createCompanyFxRateRange,
  loadCompanyFxRangeSuggestions, loadCompanyFxRateRangeForDate, prepareCompanyFxRateRangeApproval,
  saveCompanyFxWarningThreshold,
} from './_companyFxRangeAdmin.js';
import {
  loadTradeCashValuationReport, tradeCashValuationReportEnabled, TRADE_CASH_VALUATION_REPORT_HANDLER,
} from './_tradeCashValuationReportService.js';

const historyModules = Object.freeze(['buyer_invoices', 'incoming_payments']);
const rangeModules = Object.freeze(['dashboard', ...historyModules]);
export const TRADE_FX_FUNCTION_MODULES = Object.freeze({
  companyFxHistoryGet: historyModules,
  companyFxHistorySave: historyModules,
  ...Object.fromEntries(COMPANY_FX_RANGE_ROUTES.map(name => [name, rangeModules])),
  [TRADE_CASH_VALUATION_REPORT_HANDLER]: Object.freeze(['cashflow_forecast']),
});

export function tradeFxFunctionPreflight(name, method, env = process.env) {
  if (name === TRADE_CASH_VALUATION_REPORT_HANDLER && !tradeCashValuationReportEnabled(env)) {
    return { status: 404, body: { error: 'The trade cash valuation report is unavailable.', code: 'TRADE_CASH_REPORT_UNAVAILABLE' } };
  }
  if (!companyFxRangeRouteEnabled(name, env)) {
    return { status: 404, body: { error: 'Company FX rate ranges are unavailable.', code: 'COMPANY_FX_RANGES_DISABLED' } };
  }
  if (name === TRADE_CASH_VALUATION_REPORT_HANDLER || COMPANY_FX_RANGE_ROUTES.includes(name)) {
    const suggestions = name === 'companyFxRangeSuggestions';
    if (method !== 'POST' && !(suggestions && method === 'GET')) {
      return { status: 405, allow: suggestions ? 'GET, POST' : 'POST', body: { error: 'Method not allowed.' } };
    }
  }
  return null;
}

export function sendTradeFxPreflight(name, method, res) {
  const denial = tradeFxFunctionPreflight(name, method);
  if (!denial) return false;
  if (denial.allow) res.setHeader('allow', denial.allow);
  sendJson(res, denial.body, denial.status);
  return true;
}

export function tradeCashValuationAvailable(context, isInterofficeAccess) {
  return tradeCashValuationReportEnabled() && !isInterofficeAccess(context) && !isDeploymentReadOnly();
}

export function createTradeFxFunctionHandlers({ requireCapability, requireActiveUser, isInterofficeAccess, appError }) {
  const options = { authorize: requireCapability };
  return {
    async companyFxHistoryGet(body, req, context) {
      return listCompanyFxHistory(body, context || await requireActiveUser(req));
    },
    async companyFxHistorySave(body, req, context) {
      return saveHistoricalCompanyFxRate(body, context || await requireActiveUser(req));
    },
    companyFxRangeSuggestions(body, _req, context) {
      if (Object.keys(body).length) throw appError('The FX suggestions request accepts no parameters.', 400);
      return loadCompanyFxRangeSuggestions(context, options);
    },
    companyFxRangePreview(body, _req, context) {
      return prepareCompanyFxRateRangeApproval(context, body, options);
    },
    companyFxRangeApprove(body, _req, context) {
      return createCompanyFxRateRange(context, body, options);
    },
    async companyFxRangeForDate(body, _req, context) {
      return { rateRange: await loadCompanyFxRateRangeForDate(context.client, body) };
    },
    companyFxRangeThresholdSave(body, _req, context) {
      return saveCompanyFxWarningThreshold(context, body, options);
    },
    [TRADE_CASH_VALUATION_REPORT_HANDLER](body, _req, context) {
      return loadTradeCashValuationReport(body, {
        profile: context.profile, interoffice: isInterofficeAccess(context),
      });
    },
  };
}
