import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { chromium } from '@playwright/test';
import { fixedExtraCostStemId, verifyFixedExtraCostDesktop } from '../scripts/lib/rapid-release/fixed-extra-cost-smoke.mjs';

test('the fixed-charge witness verifies the amount inside the nested STEM workspace sections', {
  skip: !existsSync(chromium.executablePath()) ? 'Playwright Chromium is not installed' : false,
}, async () => {
  const origin = 'https://fixed-charge-fixture.invalid';
  const name = 'HK2627945T - JWFC SUNRISE - ZHOUSHAN';
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [grossProfit, expectedCode] of [['$1,000.00', null], ['$3,500.00', 'SMOKE_FIXED_EXTRA_COST_GROSS_PROFIT_MISMATCH']]) {
      const page = await browser.newPage();
      await page.route('**/*', route => {
        if (route.request().url() === origin + '/api/functions/salesforceStemDetail') {
          return route.fulfill({ json: { record: { Id: fixedExtraCostStemId, Name: name } } });
        }
        return route.fulfill({ contentType: 'text/html', body: `
          <main><section><section><section><h1>${name}</h1></section>
            <div><span>Gross Profit</span><span>${grossProfit}</span></div>
          </section></section></main>
          <script>fetch('/api/functions/salesforceStemDetail', { method: 'POST' })</script>
        ` });
      });
      if (expectedCode) {
        await assert.rejects(verifyFixedExtraCostDesktop({ page, origin }), { code: expectedCode });
      } else {
        assert.equal((await verifyFixedExtraCostDesktop({ page, origin })).grossProfitUsd, 1000);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
