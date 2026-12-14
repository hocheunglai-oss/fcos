import { isDeepStrictEqual } from 'node:util';
import { requireCondition } from './contract.mjs';

const window2026 = [{ startDate: '2026-12-01', endDate: '2026-12-31' }];
const cents = value => {
  requireCondition(typeof value === 'number' && Number.isFinite(value) && Number.isSafeInteger(Math.round(value * 100)), 'SMOKE_DASHBOARD_AMOUNT_INVALID');
  return Math.round(value * 100);
};

// This checks the response bodies and the actual request payloads, never a reconstructed query.
export function reconcileDashboardDecember(summary, analytics, summaryRequest, analyticsRequest) {
  const a = summaryRequest?.data ?? summaryRequest;
  const b = analyticsRequest?.data ?? analyticsRequest;
  requireCondition(isDeepStrictEqual(a, b) && isDeepStrictEqual(a?.dateWindows, window2026), 'SMOKE_DASHBOARD_SCOPE_MISMATCH');
  const tile = summary?.data ?? summary;
  const comparison = (analytics?.data ?? analytics)?.trend?.monthlyComparison;
  requireCondition(tile?.complete === true && Array.isArray(tile.financials) && tile.financials.length > 0
    && comparison?.calendarYear === '2026' && Array.isArray(comparison.rows), 'SMOKE_DASHBOARD_INCOMPLETE');
  const december = comparison.rows.filter(row => row.month === '2026-12');
  const rows = december.filter(row => row.currentGrossProfit !== null
    || row.currentActualGrossProfit !== null || row.currentExpectedGrossProfit !== null);
  const currencies = tile.financials.map(row => row.currency);
  requireCondition(currencies.every(currency => typeof currency === 'string' && /^[A-Z]{3}$/.test(currency))
    && new Set(currencies).size === currencies.length && rows.length === currencies.length
    && new Set(rows.map(row => row.currency)).size === rows.length
    && rows.every(row => currencies.includes(row.currency)), 'SMOKE_DASHBOARD_CURRENCIES_MISMATCH');
  return rows.map(row => {
    const tileRow = tile.financials.find(item => item.currency === row.currency);
    const combined = cents(row.currentGrossProfit);
    requireCondition(combined === cents(row.currentActualGrossProfit) + cents(row.currentExpectedGrossProfit)
      && combined === cents(tileRow.netPnl), 'SMOKE_DASHBOARD_RECONCILIATION_FAILED');
    return { ...row, combined };
  });
}

export async function verifyDashboardExpectedProfitDesktop({ page, origin }) {
  // Isolated staging browser context only: initialize the dashboard's ordinary saved filter.
  await page.addInitScript((targetOrigin) => {
    if (location.origin === targetOrigin && location.pathname === '/' && !sessionStorage.getItem('fcos:release-dashboard-witness')) {
      localStorage.setItem('fcos:dashboard-filter-v3', JSON.stringify({ datePreset: 'custom', selectedYears: [2026], selectedMonths: [12] }));
      sessionStorage.setItem('fcos:release-dashboard-witness', '1');
    }
  }, origin);
  const responseFor = name => page.waitForResponse(result => result.url() === `${origin}/api/functions/${name}` && result.request().method() === 'POST', { timeout: 30000 });
  const [summary, analytics] = await Promise.all([
    responseFor('dashboardSummary'),
    responseFor('dashboardAnalytics'),
    page.goto(`${origin}/`, { waitUntil: 'domcontentloaded', timeout: 30000 }),
  ]);
  requireCondition(summary.status() === 200 && analytics.status() === 200 && await summary.finished() === null && await analytics.finished() === null && page.url() === `${origin}/`, 'SMOKE_DASHBOARD_READ_FAILED');
  const rows = reconcileDashboardDecember(await summary.json(), await analytics.json(), summary.request().postDataJSON(), analytics.request().postDataJSON());
  const chartSection = page.getByRole('heading', { name: 'Monthly gross profit, volume and margin', exact: true }).locator('xpath=ancestor::section[1]');
  await chartSection.waitFor({ state: 'visible', timeout: 30000 });
  const format = async (value, digits, minimum = 0) => page.evaluate(({ value, digits, minimum }) => Number(value).toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: minimum }), { value, digits, minimum });
  for (const row of rows) {
    const tile = page.getByLabel(`${row.currency} Gross Profit: ${await format(row.currentGrossProfit, 2, 2)}`, { exact: true });
    requireCondition(await tile.count() === 1 && await tile.isVisible(), 'SMOKE_DASHBOARD_TILE_MISMATCH');
    const chart = chartSection.getByLabel(`${row.currency} monthly gross profit, volume and gross margin chart. Scroll horizontally to view all months.`, { exact: true });
    requireCondition(await chart.count() === 1 && await chart.isVisible(), 'SMOKE_DASHBOARD_CHART_MISSING');
    const tick = chart.locator('.recharts-cartesian-axis-tick').filter({ hasText: 'Dec 2026' });
    requireCondition(await tick.count() === 1, 'SMOKE_DASHBOARD_DECEMBER_MISSING');
    await chart.evaluate(element => element.scrollIntoView({ block: 'center' }));
    await tick.evaluate(element => element.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    const tickBox = await tick.boundingBox();
    const chartBox = await chart.boundingBox();
    requireCondition(Boolean(tickBox && chartBox), 'SMOKE_DASHBOARD_CHART_MISSING');
    await page.mouse.move(tickBox.x + tickBox.width / 2, chartBox.y + chartBox.height / 2);
    const tooltip = chart.locator('.recharts-tooltip-wrapper');
    await tooltip.waitFor({ state: 'visible', timeout: 5000 });
    const volume = row.currentPackageMassMissing ? 'Package tonnage unavailable' : row.currentVolume == null
      ? 'Unavailable' : `${await format(row.currentVolume, 2)} MT`;
    const margin = row.currentGrossMarginPct == null ? 'Unavailable' : `${await format(row.currentGrossMarginPct, 2)}%`;
    requireCondition(await tooltip.getByText('Dec 2026', { exact: true }).isVisible()
      && await tooltip.getByText(`${row.currency} ${await format(row.currentGrossProfit, 2)}`, { exact: true }).isVisible()
      && await tooltip.getByText('Gross profit', { exact: true }).isVisible()
      && await tooltip.getByText('Volume', { exact: true }).isVisible()
      && await tooltip.getByText('Volume', { exact: true }).locator('xpath=following-sibling::*[1]').innerText() === volume
      && await tooltip.getByText('Gross margin', { exact: true }).isVisible()
      && await tooltip.getByText('Gross margin', { exact: true }).locator('xpath=following-sibling::*[1]').innerText() === margin, 'SMOKE_DASHBOARD_TOOLTIP_INVALID');
  }
  const prior = chartSection.getByRole('button', { name: 'Prior year · Hidden', exact: true });
  requireCondition(await prior.getAttribute('aria-pressed') === 'false', 'SMOKE_DASHBOARD_PRIOR_INVALID');
  await prior.click();
  requireCondition(await chartSection.getByRole('button', { name: 'Prior year · Shown', exact: true }).getAttribute('aria-pressed') === 'true', 'SMOKE_DASHBOARD_PRIOR_INVALID');
  return { period: '2026-12', currenciesVerified: rows.length, reconciled: true, tileVerified: true, tooltipVerified: true, priorToggleVerified: true };
}

export function assertDashboardExpectedProfitDesktopReceipt(receipt) {
  requireCondition(receipt?.period === '2026-12' && Number.isSafeInteger(receipt.currenciesVerified) && receipt.currenciesVerified > 0
    && receipt.reconciled === true && receipt.tileVerified === true && receipt.tooltipVerified === true && receipt.priorToggleVerified === true, 'SMOKE_DASHBOARD_RECEIPT_INVALID');
}
