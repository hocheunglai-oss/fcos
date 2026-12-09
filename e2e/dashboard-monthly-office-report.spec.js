import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { createMonthlyOfficeReportWorkbook } from '../api/_monthlyOfficeReportWorkbook.js';

const contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const endpoint = '**/api/functions/dashboardMonthlyOfficeReportExport';

test('desktop annual report downloads independently of Dashboard filters and allows retry and cancellation', async ({ page }, testInfo) => {
  test.skip(process.env.FCOS_E2E_DASHBOARD_FIXTURE !== '1' || testInfo.project.use.isMobile, 'Local desktop Dashboard fixture only.');
  await page.clock.setFixedTime(new Date('2026-12-31T16:00:00Z'));
  const report = await createMonthlyOfficeReportWorkbook({ year: 2026, asOfDate: '2027-01-01', rows: [] });
  const downloads = [];
  page.on('download', (download) => downloads.push(download.suggestedFilename()));
  await page.route(endpoint, async (route) => route.fulfill({
    status: 503, contentType: 'application/json', json: { error: 'Salesforce returned an incomplete report selection.' },
  }));
  await page.goto('/e2e/fixtures/dashboard-preview.html?monthlyOffice=1');
  await page.getByRole('tab', { name: 'STEMs', exact: true }).click();
  const trigger = page.getByRole('button', { name: 'Export Monthly Office Report' });
  await trigger.click();
  const dialog = page.getByRole('dialog');
  const year = dialog.getByLabel('Reporting year');
  await expect(year).toHaveValue('2027');
  await year.selectOption('2026');
  await dialog.getByRole('button', { name: 'Download XLSX' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Salesforce returned an incomplete report selection.');
  expect(downloads).toEqual([]);

  await page.unroute(endpoint);
  await page.route(endpoint, async (route) => {
    expect(route.request().postDataJSON()).toEqual({ year: 2026 });
    await route.fulfill({ contentType, body: report, headers: { 'content-disposition': 'attachment; filename="FCOS_Monthly_Office_Report_2026.xlsx"' } });
  });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download XLSX' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('FCOS_Monthly_Office_Report_2026.xlsx');
  const opened = new ExcelJS.Workbook();
  await opened.xlsx.load(await readFile(await download.path()));
  expect(opened.worksheets.map(({ name }) => name)).toEqual(['Monthly Report', 'FCOS STEMs', 'Method']);
  await expect(dialog).toBeHidden();

  await page.unroute(endpoint);
  let releaseResponse;
  const requestGate = new Promise((resolve) => { releaseResponse = resolve; });
  await page.route(endpoint, async (route) => {
    await requestGate;
    await route.fulfill({ contentType, body: report }).catch(() => {});
  });
  try {
    await trigger.click();
    const pending = page.waitForRequest(endpoint);
    await dialog.getByRole('button', { name: 'Download XLSX' }).click();
    await pending;
    await expect(dialog.getByRole('status')).toHaveText('Preparing the Excel report…');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect(downloads).toEqual(['FCOS_Monthly_Office_Report_2026.xlsx']);
  } finally {
    releaseResponse();
  }
});
