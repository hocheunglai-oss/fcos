import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileDashboardDecember, assertDashboardExpectedProfitDesktopReceipt } from '../scripts/lib/rapid-release/dashboard-expected-profit-smoke.mjs';

const request = { data: { dateWindows: [{ startDate: '2026-12-01', endDate: '2026-12-31' }], filters: { accountIds: [] } } };
const summary = { data: { complete: true, financials: [{ currency: 'USD', netPnl: 15.34 }, { currency: 'EUR', netPnl: -1.5 }] } };
const analytics = { data: { trend: { monthlyComparison: { calendarYear: '2026', rows: [
  { month: '2026-12', currency: 'USD', currentActualGrossProfit: 10.12, currentExpectedGrossProfit: 5.22, currentGrossProfit: 15.34 },
  { month: '2026-12', currency: 'EUR', currentActualGrossProfit: -2, currentExpectedGrossProfit: 0.5, currentGrossProfit: -1.5 },
] } } } };
const check = (s = summary, a = analytics, r = request, q = request) => reconcileDashboardDecember(s, a, r, q);

test('reconciles every distinct currency in integer cents for identical December requests', () => {
  assert.deepEqual(check().map(({ combined }) => combined), [1534, -150]);
});
test('accepts chart gaps for currencies outside the selected month', () => {
  const sample = structuredClone(analytics);
  sample.data.trend.monthlyComparison.rows.push({
    month: '2026-12', currency: 'GBP', currentActualGrossProfit: null,
    currentExpectedGrossProfit: null, currentGrossProfit: null,
  });
  assert.equal(check(summary, sample).length, 2);
  sample.data.trend.monthlyComparison.rows[2].currentExpectedGrossProfit = 0;
  assert.throws(() => check(summary, sample));
});
test('rejects changed filters or partial month', () => {
  assert.throws(() => check(summary, analytics, request, { data: { ...request.data, filters: { accountIds: ['other'] } } }));
  assert.throws(() => check(summary, analytics, { data: { ...request.data, dateWindows: [{ startDate: '2026-12-01', endDate: '2026-12-14' }] } }, request));
});
test('rejects incomplete, missing, duplicate, nonfinite and inconsistent evidence', () => {
  assert.throws(() => check({ data: { ...summary.data, complete: false } }));
  assert.throws(() => check({ data: { ...summary.data, financials: [summary.data.financials[0]] } }));
  const rows = analytics.data.trend.monthlyComparison.rows;
  const withRows = rows => ({ data: { trend: { monthlyComparison: { calendarYear: '2026', rows } } } });
  assert.throws(() => check(summary, withRows([rows[0], rows[0]])));
  assert.throws(() => check(summary, withRows([{ ...rows[0], currentExpectedGrossProfit: null }, rows[1]])));
  assert.throws(() => check(summary, withRows([{ ...rows[0], currentGrossProfit: 15.35 }, rows[1]])));
});
test('receipt requires all observed checks and a nonzero currency count', () => {
  const receipt = { period: '2026-12', currenciesVerified: 2, reconciled: true, tileVerified: true, tooltipVerified: true, priorToggleVerified: true };
  assert.doesNotThrow(() => assertDashboardExpectedProfitDesktopReceipt(receipt));
  for (const key of ['reconciled', 'tileVerified', 'tooltipVerified', 'priorToggleVerified']) assert.throws(() => assertDashboardExpectedProfitDesktopReceipt({ ...receipt, [key]: false }));
  assert.throws(() => assertDashboardExpectedProfitDesktopReceipt({ ...receipt, currenciesVerified: 0 }));
});
