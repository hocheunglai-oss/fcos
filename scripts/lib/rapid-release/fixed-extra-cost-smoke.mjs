import { requireCondition } from './contract.mjs';

export const fixedExtraCostStemId = 'a0Hfu00000Ms9KzEAJ';
export const fixedExtraCostStemRoute = `/stems/${fixedExtraCostStemId}`;
const detailPath = '/api/functions/salesforceStemDetail';
const stemReference = 'HK2627945T';
const expectedGrossProfit = '$1,000.00';

export async function verifyFixedExtraCostDesktop({ page, origin }) {
  const route = origin + fixedExtraCostStemRoute;
  const [response] = await Promise.all([
    page.waitForResponse(result => result.url() === origin + detailPath && result.request().method() === 'POST',
      { timeout: 30000 }),
    page.goto(route, { waitUntil: 'domcontentloaded', timeout: 30000 }),
  ]);
  requireCondition(response.status() === 200 && await response.finished() === null && page.url() === route,
    'SMOKE_FIXED_EXTRA_COST_READ_FAILED');
  const { record } = await response.json();
  requireCondition(record?.Id === fixedExtraCostStemId && record.Name?.startsWith(stemReference + ' '),
    'SMOKE_FIXED_EXTRA_COST_STEM_MISMATCH');

  const title = page.getByRole('heading', { name: record.Name, exact: true });
  await title.waitFor({ state: 'visible', timeout: 30000 });
  // The embedded header and detail are nested inside the outer workspace section.
  const detail = title.locator('xpath=ancestor::section[2]');
  const label = detail.getByText('Gross Profit', { exact: true });
  await label.waitFor({ state: 'visible', timeout: 30000 });
  const amount = label.locator('..').locator('span').nth(1);
  requireCondition(await title.count() === 1 && await label.count() === 1 && await detail.count() === 1 && await amount.isVisible()
    && (await amount.innerText()).trim() === expectedGrossProfit, 'SMOKE_FIXED_EXTRA_COST_GROSS_PROFIT_MISMATCH');
  return { stemId: fixedExtraCostStemId, stemReference, grossProfitUsd: 1000, desktopVerified: true };
}

export function assertFixedExtraCostDesktopReceipt(receipt) {
  requireCondition(receipt?.stemId === fixedExtraCostStemId && receipt.stemReference === stemReference
    && receipt.grossProfitUsd === 1000 && receipt.desktopVerified === true,
  'SMOKE_FIXED_EXTRA_COST_RECEIPT_INVALID');
}
