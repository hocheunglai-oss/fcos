import { createHash } from 'node:crypto';
import { requireCondition } from './contract.mjs';

// Summary!F15:F23 in the reviewed workbook, hashed as ISO month and USD cents.
const workbookDigest = 'f8a2b5cf7802e0b94835fd750dd449ac4280ea1d7c236ae219ee1910b950e569';
const months = Array.from({ length: 9 }, (_, i) => `2026-0${i + 1}`);
const timeout = 45_000;

export async function verifyDashboardGrossProfitChart({ page, origin, role }) {
  requireCondition(role === 'general_manager', 'DASHBOARD_GROSS_PROFIT_ROLE_REQUIRED');
  const responsePromise = page.waitForResponse(response => response.url() === `${origin}/api/functions/dashboardAnalytics`
    && response.request().method() === 'POST', { timeout: 120_000 });
  const [response] = await Promise.all([
    responsePromise,
    (async () => {
      await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded', timeout });
      await page.getByRole('button', { name: 'Load analytics', exact: true }).click({ timeout });
    })(),
  ]);
  requireCondition(response.status() === 200, 'DASHBOARD_GROSS_PROFIT_READ_FAILED');
  const request = response.request().postDataJSON();
  const payload = request.data ?? request;
  const filters = payload.filters ?? {};
  requireCondition(!payload.disputeOnly && payload.counterparty == null
    && (filters.koreaDeskMode ?? 'all') === 'all'
    && ['accountIds', 'supplierIds', 'portIds', 'countryCodes', 'excludedCountryCodes']
      .every(key => (filters[key] ?? []).length === 0), 'DASHBOARD_GROSS_PROFIT_FILTER_MISMATCH');
  const raw = await response.json();
  const comparison = (raw.data ?? raw).trend?.monthlyComparison;
  requireCondition(comparison?.calendarYear === '2026' && Array.isArray(comparison.rows), 'DASHBOARD_GROSS_PROFIT_YEAR_MISMATCH');
  const rows = comparison.rows.filter(row => row.currency === 'USD' && months.includes(row.month));
  const values = new Map(rows.map(row => [row.month, row.currentGrossProfit]));
  requireCondition(rows.length === months.length && months.every(month => Number.isFinite(values.get(month))),
    'DASHBOARD_GROSS_PROFIT_MONTH_MISSING');
  const cents = months.map(month => [month, Math.round(values.get(month) * 100)]);
  const digest = createHash('sha256').update(JSON.stringify(cents)).digest('hex');
  requireCondition(digest === workbookDigest, 'DASHBOARD_GROSS_PROFIT_WORKBOOK_MISMATCH');

  const chart = page.getByLabel('USD monthly gross profit, volume and gross margin chart. Scroll horizontally to view all months.');
  await chart.waitFor({ state: 'visible', timeout });
  const tooltip = chart.locator('.recharts-tooltip-wrapper');
  for (const [month, amount] of cents) {
    const [label, number] = await page.evaluate(([key, value]) => [
      new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' })
        .format(new Date(`${key}-01T00:00:00Z`)),
      Number(value / 100).toLocaleString(undefined, { maximumFractionDigits: 2 }),
    ], [month, amount]);
    const tick = chart.locator('.recharts-xAxis .recharts-cartesian-axis-tick').filter({ hasText: label });
    await tick.scrollIntoViewIfNeeded({ timeout });
    const [bounds, plot] = await Promise.all([tick.boundingBox(), chart.locator('.recharts-wrapper').boundingBox()]);
    requireCondition(bounds && plot, 'DASHBOARD_GROSS_PROFIT_CHART_AXIS_MISSING');
    await page.mouse.move(bounds.x + bounds.width / 2, plot.y + plot.height / 2);
    await tooltip.getByText(label, { exact: true }).waitFor({ state: 'visible', timeout: 5_000 });
    await tooltip.getByText(`USD ${number}`, { exact: true }).first().waitFor({ state: 'visible', timeout: 5_000 });
  }
  return { calendarYear: '2026', currency: 'USD', months: months.length, visibleTooltips: months.length, workbookDigest };
}
