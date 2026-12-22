import { isDeepStrictEqual } from 'node:util';
import { requireCondition } from './contract.mjs';

const windows = [{ startDate: '2027-01-01', endDate: '2027-12-31' }];
const bodyOf = body => body?.data ?? body;

export function verifySelectedYearResponses(summary, analytics, summaryRequest, analyticsRequest) {
  requireCondition([summaryRequest, analyticsRequest].every(request =>
    isDeepStrictEqual(bodyOf(request)?.dateWindows, windows)), 'SMOKE_DASHBOARD_YEAR_SCOPE_MISMATCH');
  const totals = bodyOf(summary);
  const comparison = bodyOf(analytics)?.trend?.monthlyComparison;
  requireCondition(totals?.complete === true && Number.isSafeInteger(totals.matchingCount)
    && totals.matchingCount >= 0, 'SMOKE_DASHBOARD_YEAR_KPIS_INCOMPLETE');
  requireCondition(comparison?.calendarYear === '2027' && Array.isArray(comparison.rows)
    && comparison.rows.every(row => /^2027-(0[1-9]|1[0-2])$/.test(row.month)),
  'SMOKE_DASHBOARD_YEAR_CHART_INVALID');
  return { totals, chartHasRows: comparison.rows.length > 0 };
}

export async function verifyDashboardSelectedYearDesktop({ page, origin }) {
  await page.addInitScript(target => {
    if (location.origin === target && location.pathname === '/' && !sessionStorage.getItem('fcos:release-dashboard-year-witness')) {
      localStorage.setItem('fcos:dashboard-filter-v3', JSON.stringify({
        datePreset: 'custom', selectedYears: [2026], selectedMonths: Array.from({ length: 12 }, (_, month) => month + 1),
      }));
      sessionStorage.setItem('fcos:release-dashboard-year-witness', '1');
    }
  }, origin);
  await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.getByRole('button', { name: 'Edit dates', exact: true }).click();
  await page.getByRole('button', { name: '2027', exact: true }).click();
  const responseFor = name => page.waitForResponse(response => {
    if (response.url() !== `${origin}/api/functions/${name}` || response.request().method() !== 'POST') return false;
    return isDeepStrictEqual(bodyOf(response.request().postDataJSON())?.dateWindows, windows);
  }, { timeout: 60000 });
  const [summary, analytics] = await Promise.all([
    responseFor('dashboardSummary'),
    responseFor('dashboardAnalytics'),
    page.getByRole('button', { name: '2026', exact: true }).click(),
  ]);
  requireCondition(summary.ok() && analytics.ok() && await summary.finished() === null && await analytics.finished() === null
    && page.url() === `${origin}/`, 'SMOKE_DASHBOARD_YEAR_READ_FAILED');
  const { totals, chartHasRows } = verifySelectedYearResponses(
    await summary.json(), await analytics.json(), summary.request().postDataJSON(), analytics.request().postDataJSON(),
  );
  const kpis = page.getByRole('region', { name: 'Dashboard KPIs', exact: true });
  const count = await page.evaluate(value => value.toLocaleString(), totals.matchingCount);
  const matching = kpis.getByText('Matching STEMs', { exact: true }).locator('xpath=following-sibling::dd[1]');
  await matching.filter({ hasText: new RegExp(`^${count}$`) }).waitFor({ state: 'visible', timeout: 30000 });
  const chart = chartHasRows
    ? page.getByText(/^Calendar year 2027 · actual and expected deliveries/)
    : page.getByText('No monthly data for 2027', { exact: true });
  await chart.waitFor({ state: 'visible', timeout: 30000 });
  requireCondition(await page.getByRole('button', { name: '2027', exact: true }).getAttribute('aria-pressed') === 'true'
    && await page.getByRole('button', { name: '2026', exact: true }).getAttribute('aria-pressed') === 'false',
  'SMOKE_DASHBOARD_YEAR_SELECTION_INVALID');
  return { year: '2027', selectedFromPicker: true, kpiScopeVerified: true, chartScopeVerified: true, chartHasRows };
}

export function assertDashboardSelectedYearDesktopReceipt(proof) {
  requireCondition(proof?.year === '2027' && proof.selectedFromPicker === true && proof.kpiScopeVerified === true
    && proof.chartScopeVerified === true && typeof proof.chartHasRows === 'boolean', 'SMOKE_DASHBOARD_YEAR_RECEIPT_INVALID');
}
