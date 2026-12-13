import { test, expect } from '@playwright/test';

test('AI administration keeps usage and restores automatic choices after a manual override', async ({ page, baseURL }) => {
  test.skip(!baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname), 'Local synthetic fixture only');
  await page.goto('/e2e/fixtures/ai-routing.html');
  const selection = page.getByRole('combobox', { name: 'AI model' });
  await expect(page.getByText('GPT-6 Luna · low reasoning')).toBeVisible();
  await expect(page.getByText('GPT-6.2 Sol · medium reasoning')).toBeVisible();
  await expect(page.getByRole('row', { name: /GPT-5.6 Sol/ })).toContainText('12');
  await selection.click();
  for (const label of ['GPT-6 Luna', 'GPT-6.1 Terra', 'GPT-6.2 Sol', 'GPT-6.3 Astra']) {
    await expect(page.getByRole('option', { name: new RegExp(label) })).toBeVisible();
  }
  await page.getByRole('option', { name: /GPT-5.6 Sol · Legacy/ }).click();
  const save = page.getByRole('button', { name: 'Save selection' });
  await save.click();
  await expect(page.getByText('Saved selection: gpt-5.6-sol')).toBeVisible();
  await selection.click();
  await page.getByRole('option', { name: /GPT-6.1 Terra/ }).click();
  await page.getByRole('button', { name: /Refresh Dashboard/ }).click();
  await expect(selection).toContainText('GPT-5.6 Sol');
  await selection.click();
  await page.getByRole('option', { name: /Automatic by task/ }).click();
  await save.click();
  await expect(page.getByText('Saved selection: auto')).toBeVisible();
  await expect(page.getByText('Automatic routing by task')).toBeVisible();
  await expect(page.getByRole('row', { name: /GPT-5.6 Sol/ })).toContainText('12');
});
