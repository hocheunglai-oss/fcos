import { requireCondition } from './contract.mjs';

const finite = value => typeof value === 'number' && Number.isFinite(value);

export function dashboardGpFloor(rows, prior) {
  const values = rows.flatMap(row => prior ? [row.currentGrossProfit, row.priorGrossProfit] : [row.currentGrossProfit]).filter(finite);
  return Math.min(0, ...values);
}

export async function verifyDashboardGpAxisDesktop({ page, origin }) {
  await page.addInitScript(target => {
    if (location.origin === target && location.pathname === '/' && !sessionStorage.getItem('fcos:release-dashboard-witness')) {
      localStorage.setItem('fcos:dashboard-filter-v3', JSON.stringify({ datePreset: 'custom', selectedYears: [2026], selectedMonths: [12] }));
      sessionStorage.setItem('fcos:release-dashboard-witness', '1');
    }
  }, origin);
  const pending = page.waitForResponse(result => result.url() === `${origin}/api/functions/dashboardAnalytics` && result.request().method() === 'POST', { timeout: 30000 });
  await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const response = await pending;
  requireCondition(response.status() === 200 && await response.finished() === null && page.url() === `${origin}/`, 'SMOKE_GP_READ_FAILED');
  const payload = await response.json();
  const comparison = (payload?.data ?? payload)?.trend?.monthlyComparison;
  const request = response.request().postDataJSON();
  const scope = request?.data ?? request;
  requireCondition(JSON.stringify(scope?.dateWindows) === JSON.stringify([{ startDate: '2026-12-01', endDate: '2026-12-31' }]) && comparison?.calendarYear === '2026' && Array.isArray(comparison.rows) && comparison.rows.length > 0, 'SMOKE_GP_SCOPE_INVALID');
  const currencies = [...new Set(comparison.rows.map(row => row.currency || 'USD'))].sort();
  requireCondition(currencies.every(currency => /^[A-Z]{3}$/.test(currency)), 'SMOKE_GP_CURRENCY_INVALID');
  const section = page.getByRole('heading', { name: 'Monthly gross profit, volume and margin', exact: true }).locator('xpath=ancestor::section[1]');
  await section.waitFor({ state: 'visible', timeout: 30000 });
  const format = value => page.evaluate(value => Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 }), value);
  let hoverCount = 0;
  for (const prior of [false, true, false]) {
    const toggle = section.getByRole('button', { name: `Prior year · ${prior ? 'Shown' : 'Hidden'}`, exact: true });
    if (prior || await toggle.count() === 0) await section.getByRole('button', { name: `Prior year · ${prior ? 'Hidden' : 'Shown'}`, exact: true }).click();
    requireCondition(await toggle.getAttribute('aria-pressed') === String(prior), 'SMOKE_GP_TOGGLE_INVALID');
    for (const currency of currencies) {
      const rows = comparison.rows.filter(row => (row.currency || 'USD') === currency);
      const chart = section.getByLabel(`${currency} monthly gross profit, volume and gross margin chart. Scroll horizontally to view all months.`, { exact: true });
      requireCondition(await chart.count() === 1 && await chart.isVisible(), 'SMOKE_GP_CHART_MISSING');
      const axis = chart.locator('.recharts-yAxis').first();
      const floor = await format(dashboardGpFloor(rows, prior));
      requireCondition(await axis.locator('.recharts-cartesian-axis-tick-value').first().textContent() === floor, 'SMOKE_GP_AXIS_INVALID');
      const bars = chart.locator('.recharts-bar');
      requireCondition(await bars.count() === (prior ? 4 : 2), 'SMOKE_GP_SERIES_INVALID');
      requireCondition(await chart.getByText(`Current gross profit · ${currency}`, { exact: true }).count() === 1 && await chart.getByText(`Prior-year gross profit · ${currency}`, { exact: true }).count() === (prior ? 1 : 0), 'SMOKE_GP_SERIES_INVALID');
      const row = rows.find(item => finite(item.currentGrossProfit));
      if (!row) continue;
      const label = await page.evaluate(month => { const [year, m] = month.split('-').map(Number); return new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, m - 1, 1))); }, row.month);
      const tick = chart.locator('.recharts-xAxis .recharts-cartesian-axis-tick').filter({ hasText: label });
      requireCondition(await tick.count() === 1, 'SMOKE_GP_MONTH_INVALID');
      await chart.evaluate(element => element.scrollIntoView({ block: 'center' }));
      await tick.evaluate(element => element.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
      const tickBox = await tick.boundingBox(); const chartBox = await chart.boundingBox();
      requireCondition(Boolean(tickBox && chartBox), 'SMOKE_GP_CHART_MISSING');
      await page.mouse.move(tickBox.x + tickBox.width / 2, chartBox.y + chartBox.height / 2);
      const tooltip = chart.locator('.recharts-tooltip-wrapper');
      await tooltip.waitFor({ state: 'visible', timeout: 5000 });
      const fields = [['Combined gross profit', `${currency} ${await format(row.currentGrossProfit)}`, finite(row.priorGrossProfit) ? `${currency} ${await format(row.priorGrossProfit)}` : `${currency} Unavailable`], ['Actual-delivery GP', finite(row.currentActualGrossProfit) ? `${await format(row.currentActualGrossProfit)} ${currency}` : 'Unavailable', finite(row.priorActualGrossProfit) ? `${await format(row.priorActualGrossProfit)} ${currency}` : 'Unavailable'], ['Expected-delivery GP', finite(row.currentExpectedGrossProfit) ? `${await format(row.currentExpectedGrossProfit)} ${currency}` : 'Unavailable', finite(row.priorExpectedGrossProfit) ? `${await format(row.priorExpectedGrossProfit)} ${currency}` : 'Unavailable']];
      for (const [name, value, priorValue] of fields) {
        const cell = tooltip.getByText(name, { exact: true });
        requireCondition(await cell.count() === 1 && await cell.locator('xpath=following-sibling::*[1]').innerText() === value, 'SMOKE_GP_TOOLTIP_INVALID');
        if (prior) requireCondition(await cell.locator('xpath=following-sibling::*[2]').innerText() === priorValue, 'SMOKE_GP_TOOLTIP_INVALID');
      }
      const volume = async (quantity, packageMassMissing) => {
        if (packageMassMissing) return 'Package tonnage unavailable';
        return finite(quantity) ? `${await format(quantity)} MT` : 'Unavailable';
      };
      const volumeCell = tooltip.getByText('Volume', { exact: true });
      requireCondition(await volumeCell.count() === 1
        && await volumeCell.locator('xpath=following-sibling::*[1]').innerText() === await volume(row.currentVolume, row.currentPackageMassMissing),
      'SMOKE_DASHBOARD_VOLUME_INVALID');
      if (prior) requireCondition(await volumeCell.locator('xpath=following-sibling::*[2]').innerText()
        === await volume(row.priorVolume, row.priorPackageMassMissing), 'SMOKE_DASHBOARD_VOLUME_INVALID');
      hoverCount++;
    }
  }
  requireCondition(hoverCount > 0, 'SMOKE_GP_NO_HOVER');
  return { currenciesVerified: currencies.length, statesVerified: 3, axesVerified: true, seriesVerified: true, hoverVerified: true };
}

export function assertDashboardGpAxisDesktopReceipt(proof) {
  requireCondition(proof && Object.keys(proof).sort().join(',') === 'axesVerified,currenciesVerified,hoverVerified,seriesVerified,statesVerified' && Number.isSafeInteger(proof.currenciesVerified) && proof.currenciesVerified > 0 && proof.statesVerified === 3 && proof.axesVerified === true && proof.seriesVerified === true && proof.hoverVerified === true, 'SMOKE_GP_RECEIPT_INVALID');
}
