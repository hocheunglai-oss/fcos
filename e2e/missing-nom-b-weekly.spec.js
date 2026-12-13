import { test, expect } from '@playwright/test';

const snapshot = {
  week: '2026-11-23', periodStart: '2026-11-23', periodEnd: '2026-11-29', asOf: '2026-11-30T00:00:00Z',
  totals: { missing: 7, overdue: 4, overdueDelivered: 2, filed: 3, onTime: 1, due: 5, remindersWeek: 6, remindersTotal: 9 },
  traders: [{ traderId: 'a', name: 'Ada', missing: 4, overdue: 3, overdueDelivered: 2, filed: 1, onTime: 1, due: 2, remindersWeek: 4, remindersTotal: 5 }, { traderId: 'b', name: 'Ben', missing: 3, overdue: 1, overdueDelivered: 0 }],
  cases: [{ stemId: '1', reference: 'STEM-001', trader: 'Ada', buyer: 'Buyer A', overdue: true, overdueDelivered: true }, { stemId: '2', reference: 'STEM-002', trader: 'Ben', buyer: 'Buyer B', overdue: true, overdueDelivered: false }],
  trend: [{ week: '2026-11-09', missing: 3, overdue: 2, overdueDelivered: 1, remindersWeek: 1 }, { week: '2026-11-16', missing: null, overdue: null, overdueDelivered: null, remindersWeek: null }, { week: '2026-11-23', missing: 7, overdue: 4, overdueDelivered: 2, remindersWeek: 6 }],
  unverified: 2, remindersCoverageIncomplete: true,
};
test.beforeEach(async ({ page, baseURL }) => {
  page.requestsSeen = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL).origin) return route.abort();
    if (url.pathname === '/fixture-api/missingNomBWeeklySnapshot') {
      page.requestsSeen.push({ method: route.request().method(), body: route.request().postDataJSON() });
      return route.fulfill({ json: page.denied ? { error: 'Access denied' } : { snapshot: page.report ?? snapshot } });
    }
    if (url.pathname.startsWith('/api/')) return route.abort();
    return route.continue();
  });
});
test('renders snapshot, chart gaps and case filters', async ({ page }) => {
  await page.goto('/e2e/fixtures/missing-nom-b-weekly.html?week=2026-11-23');
  await expect(page.getByRole('heading', { name: 'Weekly Missing Nom B report' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Overall', exact: true }).locator('..')).toContainText('Missing7');
  expect(page.requestsSeen).toEqual([{ method: 'POST', body: { week: '2026-11-23' } }]);
  await expect(page.getByRole('alert')).toContainText('Reminder coverage is incomplete');
  await expect(page.getByRole('heading', { name: 'Unverified' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'On-time scoring coverage' })).toHaveCount(0);
  const chart = page.getByRole('img', { name: /Weekly trend chart/ });
  await expect(chart).toBeVisible();
  for (const series of ['Missing', 'Overdue', 'Overdue (Delivered)', 'Reminders this week']) await expect(chart.getByText(series, { exact: true })).toBeVisible();
  const paths = await chart.locator('.recharts-line-curve').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('d')));
  expect(paths).toHaveLength(4);
  for (const path of paths) expect(path).not.toMatch(/[LC]/); // Isolated points must not be connected across a missing week.
  await expect(page.getByRole('row').filter({ hasText: '2026-11-16' })).toContainText('—');
  await page.getByLabel('Trader', { exact: true }).selectOption('a');
  await expect(page.getByText('STEM-001')).toBeVisible();
  await expect(page.getByText('STEM-002')).toHaveCount(0);
  await page.getByLabel('Status', { exact: true }).selectOption('delivered');
  await expect(page.getByText('STEM-001')).toBeVisible();
  await page.getByLabel('Trader', { exact: true }).selectOption('b');
  await expect(page.getByText('No cases match these filters.')).toBeVisible();
});
test('displays access denial without report', async ({ page }) => {
  page.denied = true;
  await page.goto('/e2e/fixtures/missing-nom-b-weekly.html?week=2026-11-23');
  await expect(page.getByRole('alert')).toHaveText('Access denied');
  await expect(page.getByRole('heading', { name: 'Overall', exact: true })).toHaveCount(0);
});

test('keeps same-name traders separate and leaves ambiguous legacy cases in All traders', async ({ page }) => {
  page.report = {
    ...snapshot,
    traders: snapshot.traders.map(entry => ({ ...entry, name: 'Ada' })),
    cases: [
      ...snapshot.cases.map((entry, index) => ({ ...entry, trader: { traderId: snapshot.traders[index].traderId, name: 'Ada' } })),
      { stemId: '3', reference: 'STEM-003', trader: 'Ada' },
      { stemId: '4', reference: 'STEM-004', trader: { id: 'other', name: 'Ada' } },
    ],
  };
  await page.goto('/e2e/fixtures/missing-nom-b-weekly.html?week=2026-11-23');
  const filter = page.getByLabel('Trader', { exact: true });
  await filter.selectOption('a');
  await expect(page.getByText(/^STEM-/)).toHaveText(['STEM-001']);
  await filter.selectOption('b');
  await expect(page.getByText(/^STEM-/)).toHaveText(['STEM-002']);
  await expect(filter.locator('option')).toHaveText(['All traders', 'Ada (1)', 'Ada (2)']);
  await filter.selectOption('all');
  await expect(page.getByText(/^STEM-/)).toHaveCount(4);
  await expect(page.getByRole('row').filter({ hasText: 'STEM-002' })).toContainText('Ada (2)');
});

test('on-time rate distinguishes excluded due cases and files outside the week', async ({ page }) => {
  page.report = {
    ...snapshot, unverified: 187, totals: { ...snapshot.totals, due: 8, onTime: 2 },
    scoringCoverage: { missingTime: 32, missingOwner: 2, missingBoth: 1, outsidePeriod: 152 },
  };
  await page.goto('/e2e/fixtures/missing-nom-b-weekly.html?week=2026-11-23');
  const coverage = page.getByRole('region', { name: 'On-time scoring coverage' });
  await expect(coverage).toContainText('Scored 8 of 43 cases due this week.');
  await expect(coverage).toContainText('Missing filing time only: 32 · Missing deadline owner only: 2 · Both missing: 1');
  await expect(coverage).toContainText('152 cases have a document without a verified filing time');
  await expect(page.getByRole('region', { name: 'Overall', exact: true })).toContainText('2/8 (25%)');
  await expect(page.getByRole('heading', { name: 'Unverified' })).toHaveCount(0);
  expect(page.requestsSeen).toHaveLength(1);
});

test('distinguishes an overdue scan from a catch-up without claiming continuous coverage', async ({ page }) => {
  const route = '/e2e/fixtures/missing-nom-b-weekly.html?week=2026-11-23';
  page.report = { ...snapshot, remindersScanThrough: '2026-11-07T15:05:49.516Z', remindersCoverageIncomplete: false };
  await page.goto(route);
  const alert = page.getByRole('alert');
  await expect(alert).toContainText(/7 Nov 2026(,| at) 23:05 HKT/);
  await expect(alert).toContainText('Counts include confirmed sends only.');
  page.report = { ...page.report, remindersScanThrough: '2026-11-22T16:00:00Z' };
  await page.reload();
  await expect(page.getByText(/does not verify that every scheduled scan ran/)).toBeVisible();
  await expect(alert).toHaveCount(0);
});
