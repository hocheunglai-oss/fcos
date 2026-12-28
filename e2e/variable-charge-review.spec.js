import { expect, test } from '@playwright/test';

test.describe('variable charge review draft transitions', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop review layout.');
  const edit = (page) => page.getByRole('button', { name: 'Edit charges, decisions and review notes' }).click();
  const done = (page) => page.getByRole('button', { name: 'Done', exact: true }).click();
  const review = (page) => page.getByRole('button', { name: 'Continue to review' }).click();
  const back = (page) => page.getByRole('button', { name: 'Back to charges' }).click();
  const gmBoth = async (page, reason) => {
    await edit(page);
    await expect(page.getByText(/GM Review · Assigned to/)).toHaveCount(2);
    if (reason) await page.getByRole('textbox', { name: 'Reason for both legs (optional)' }).fill(reason);
    expect(await page.evaluate(() => window.variableChargeFixture)).toMatchObject({ requests: [], gmReviews: [] });
  };
  const toApproval = async (page) => {
    await done(page);
    await review(page);
  };

  test.skip(process.env.FCOS_E2E_VARIABLE_CHARGE_FIXTURE !== '1', 'Opt-in local fixture with all operations stubbed.');

  test('Hong Kong agent defaults are editable until a single explicit paired approval and fresh check', async ({ page }) => {
    await page.goto('/e2e/fixtures/variable-charge-review.html?scenario=hk-agent');
    await expect(page.getByText(/Buyer invoice not ready/)).toBeVisible();
    await edit(page);
    const decision = (name, value) => page.getByRole('group', { name, exact: true })
      .getByRole('button', { name: value, exact: true });
    for (const name of ['BASIC CALLING COST', 'AGENCY FEE', 'Port Clearance Fee', 'LIGHT DUES', 'ANCHORAGE DUES']) {
      await expect(decision(name + ' supplier review', 'Correct')).toHaveAttribute('aria-pressed', 'true');
    }
    for (const name of ['AGENCY FEE', 'Port Clearance Extension', 'LIGHT DUES', 'ANCHORAGE DUES']) {
      await expect(decision(name + ' buyer review', 'Do Not Charge')).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(decision('BASIC CALLING COST buyer review', 'Charge Buyer')).toHaveAttribute('aria-pressed', 'true');
    await decision('ANCHORAGE DUES buyer review', 'Charge Buyer').click();
    await done(page);
    await edit(page);
    await expect(decision('ANCHORAGE DUES buyer review', 'Charge Buyer')).toHaveAttribute('aria-pressed', 'true');
    await decision('ANCHORAGE DUES buyer review', 'Do Not Charge').click();
    await toApproval(page);
    expect(await page.evaluate(() => window.variableChargeFixture)).toMatchObject({ requests: [], statutorySaves: [], gmReviews: [] });
    await page.getByRole('button', { name: 'Approve Both', exact: true }).click();
    await expect(page.getByText('Buyer invoice ready', { exact: true })).toBeVisible();
    const requests = await page.evaluate(() => window.variableChargeFixture.requests);
    expect(requests).toHaveLength(1);
    expect(await page.evaluate(() => window.variableChargeFixture.gmReviews)).toEqual([]);
    expect(requests[0]).not.toHaveProperty('gmReviewId');
    expect(requests[0].cost.rowOutcomes.map(row => row.outcome)).toEqual(Array(5).fill('correct'));
    expect(requests[0].buyerCharge.rowChargeDecisions.filter(row => row.decision === 'include'))
      .toEqual([expect.objectContaining({ sourceId: 'a042x0000000001AAA' })]);
    await expect(page.getByText('Both legs approved')).toBeVisible();
    await back(page);
    await edit(page);
    await expect(page.getByRole('status', { name: 'ANCHORAGE DUES buyer review approved' })).toBeVisible();
  });

  test('reopening a confirmed agent charge shows the saved buyer amount even without a draft choice', async ({ page }) => {
    await page.goto('/e2e/fixtures/variable-charge-review.html?scenario=hk-agent-approved');
    await edit(page);
    const row = page.locator('article').filter({ has: page.getByRole('heading', { name: 'ANCHORAGE DUES', exact: true }) });
    await expect(row.getByRole('status', { name: 'ANCHORAGE DUES buyer review approved' })).toBeVisible();
    await expect(row.getByText('USD 12.34', { exact: true }).first()).toBeVisible();
    expect(await page.evaluate(() => window.variableChargeFixture.requests)).toEqual([]);
  });

  test('Approve Both records the missing HKD conversion when Port Clearance is marked Correct', async ({ page }) => {
    await page.goto('/e2e/fixtures/variable-charge-review.html?scenario=port-clearance-conversion');
    await edit(page);
    const dialog = page.getByRole('dialog', { name: 'Edit charges and review notes' });
    for (const product of ['BASIC CALLING COST', 'Port Clearance Fee']) {
      await dialog.getByRole('group', { name: new RegExp(`${product} supplier review`, 'i') })
        .getByRole('button', { name: 'Correct', exact: true }).click();
    }
    await dialog.getByRole('group', { name: 'BASIC CALLING COST buyer review' })
      .getByRole('button', { name: 'Charge Buyer', exact: true }).click();
    await toApproval(page);
    await page.getByRole('button', { name: 'Approve Both', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.variableChargeFixture.requests.length)).toBe(1);
    const payload = await page.evaluate(() => window.variableChargeFixture.requests[0]);
    expect(payload.cost.rowOutcomes).toContainEqual(expect.objectContaining({
      sourceId: 'a042x0000000005AAA', outcome: 'changed',
    }));
    expect(payload.cost.extraCostUpdates).toEqual([expect.objectContaining({
      extraCostId: 'a042x0000000005AAA', inputCurrency: 'HKD', supplierCost: 58, quantity: 1,
    })]);
    expect(payload.buyerCharge.extraCostUpdates).toEqual([]);
  });

  for (const scenario of ['post-invoice-gm', 'post-invoice-trader']) {
    test(`${scenario} can save with no override reason or resolution note`, async ({ page }) => {
      await page.goto(`/e2e/fixtures/variable-charge-review.html?scenario=${scenario}`);
      await expect(page.getByRole('textbox', { name: /General Manager override reason/ })).toHaveCount(0);
      await expect(page.getByRole('textbox', { name: 'Resolution Note (Optional)', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Save Resolution', exact: true }).click();
      await expect(page.getByText('Synthetic resolution captured; no external write performed.')).toBeVisible();
      const requests = await page.evaluate(() => window.variableChargeFixture);
      expect(requests.resolutions).toHaveLength(1);
      expect(requests.resolutions[0]).toMatchObject({ note: null });
      expect(requests.resolutions[0]).not.toHaveProperty('reason');
      expect(requests.gmReviews).toEqual([]);
      expect(requests.requests).toEqual([]);
    });
  }

  test('DOLPHIN 09 complete bundle shows the same itemized supplier total on both screens', async ({ page }) => {
    await page.goto('/e2e/fixtures/variable-charge-review.html?scenario=dolphin-complete-bundle');
    await expect(page.getByText(/USD 486\.48/)).toBeVisible();
    await expect(page.getByRole('row', { name: /BASIC CALLING COST.*USD 0\.00.*USD 1,720\.00/ })).toBeVisible();
    await edit(page);
    const dialog = page.getByRole('dialog', { name: 'Edit charges and review notes' });
    for (const id of ['supplier-review-note', 'buyer-review-note']) {
      await expect(dialog.locator(`label[for="${id}-0012x0000000001AAA"]`)).toContainText('(optional)');
    }
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await review(page);
    await expect(page.getByText('Supplier leg · LEAGUER SHIPPING LTD', { exact: true })).toBeVisible();
    await expect(page.getByText('USD 486.48', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.variableChargeFixture.requests)).toEqual([]);
    expect(await page.evaluate(() => window.variableChargeFixture.statutorySaves)).toEqual([]);
  });

  test('DOLPHIN 09 approves both legs with zero Anchorage Dues after saving Light Dues', async ({ page }) => {
    await page.goto('/e2e/fixtures/variable-charge-review.html?scenario=dolphin');
    const approveBoth = page.getByRole('button', { name: 'Approve Both', exact: true });
    await expect(page.getByRole('heading', { name: 'Charges by leg' })).toBeVisible();
    const reviewBothLegs = async () => {
      await edit(page);
      for (const name of ['BASIC CALLING COST', 'ANCHORAGE DUES', 'LIGHT DUES']) {
        await page.getByRole('group', { name: `${name} supplier review` }).getByRole('button', { name: 'Correct', exact: true }).click();
      }
      await expect(page.getByRole('group', { name: 'ANCHORAGE DUES buyer review' }).getByRole('button', { name: 'Charge Buyer' })).toHaveAttribute('aria-pressed', 'true');
      await page.locator('#supplier-review-note-0012x0000000001AAA').fill('Supplier charges reviewed');
      await page.locator('#buyer-review-note-0012x0000000001AAA').fill('Light Dues included in basic calling cost');
      await toApproval(page);
    };
    await reviewBothLegs();
    const blocker = page.getByText('Use Save Anchorage & Light Dues before approving.', { exact: true });
    await expect(blocker).toBeVisible();
    await expect(approveBoth).toBeDisabled();
    await back(page);
    const save = page.getByRole('button', { name: 'Save Anchorage & Light Dues', exact: true });
    await expect(save).toBeInViewport();
    await save.click();
    await expect.poll(() => page.evaluate(() => window.variableChargeFixture.statutorySaves)).toEqual([
      expect.objectContaining({
        name: 'variableChargesStatutorySave',
        anchorageRows: [expect.objectContaining({ extraCostId: 'a042x0000000002AAA' })],
        lightDuesRows: [expect.objectContaining({ extraCostId: 'a042x0000000003AAA' })],
      }),
    ]);
    await expect(save).toBeEnabled();
    await reviewBothLegs();
    await expect(blocker).toHaveCount(0);
    await expect(approveBoth).toBeEnabled();
    await approveBoth.click();
    await expect.poll(() => page.evaluate(() => window.variableChargeFixture.requests.length)).toBe(1);
    const [payload] = await page.evaluate(() => window.variableChargeFixture.requests);
    expect(payload.sides).toEqual(['cost', 'buyer_charge']);
    expect(payload.buyerCharge.rowChargeDecisions).toContainEqual(expect.objectContaining({
      sourceId: 'a042x0000000002AAA', decision: 'include',
    }));
  });

  test('GM can edit both legs directly without approving or changing the assigned traders', async ({ page }) => {
    await page.goto('/e2e/fixtures/variable-charge-review.html');
    await edit(page);
    const dialog = page.getByRole('dialog', { name: 'Edit charges and review notes' });
    const supplier = dialog.getByRole('group', { name: 'BASIC CALLING COST supplier review' });
    const buyer = dialog.getByRole('group', { name: 'BASIC CALLING COST buyer review' });
    const editCost = supplier.getByRole('button', { name: 'Edit Cost', exact: true });
    const chargeBuyer = buyer.getByRole('button', { name: 'Charge Buyer', exact: true });
    const supplierNote = dialog.locator('#supplier-review-note-0012x0000000001AAA');
    const buyerNote = dialog.locator('#buyer-review-note-0012x0000000001AAA');
    for (const control of [editCost, chargeBuyer, supplierNote, buyerNote]) await expect(control).toBeEnabled();
    for (const name of ['cost trader', 'buyer trader']) await expect(dialog.getByText('GM Review · Assigned to ' + name)).toBeVisible();
    await expect(dialog.getByText(/View Only|Review Both Legs as GM/)).toHaveCount(0);
    await toApproval(page);
    await expect(page.getByRole('button', { name: 'Approve Both' })).toBeDisabled();
    expect(await page.evaluate(() => window.variableChargeFixture)).toMatchObject({ requests: [], statutorySaves: [], gmReviews: [] });
  });

  for (const scenario of ['viewer', 'partial', 'unsynchronized']) {
    test(scenario + ' cannot unlock both legs', async ({ page }) => {
      await page.goto('/e2e/fixtures/variable-charge-review.html?scenario=' + scenario);
      await edit(page);
      await expect(page.getByRole('button', { name: 'Edit Cost', exact: true })).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Charge Buyer', exact: true })).toBeDisabled();
      await expect(page.getByText(/View Only · Assigned to/)).toHaveCount(2);
      await toApproval(page);
      await expect(page.getByRole('button', { name: 'Approve Both' })).toBeDisabled();
      expect(await page.evaluate(() => window.variableChargeFixture)).toMatchObject({ requests: [], gmReviews: [] });
    });
  }

  for (const scenario of ['survey', 'split']) {
    test(scenario + ' lets the GM review one charge and submit both decisions together', async ({ page }) => {
      await page.goto('/e2e/fixtures/variable-charge-review.html?scenario=' + scenario);
      await gmBoth(page);
      await page.getByRole('button', { name: 'Correct', exact: true }).click();
      await page.getByRole('button', { name: 'Do Not Charge', exact: true }).click();
      await toApproval(page);
      expect(await page.evaluate(() => window.variableChargeFixture.gmReviews)).toEqual([]);
      await page.getByRole('button', { name: 'Approve Both' }).click();
      await expect.poll(() => page.evaluate(() => window.variableChargeFixture.requests.length)).toBe(1);
      const { gmReviews, requests } = await page.evaluate(() => window.variableChargeFixture);
      expect(gmReviews).toHaveLength(1);
      expect(requests[0]).toMatchObject({ gmReviewBoth: true, gmReviewId: gmReviews[0].operationId, gmOverrideReason: null,
        cost: { rowOutcomes: [{ outcome: 'correct' }] }, buyerCharge: { rowChargeDecisions: [{ decision: 'exclude' }] } });
    });
  }

  test('switching suppliers clears the previous GM reason', async ({ page }) => {
    await page.goto('/e2e/fixtures/variable-charge-review.html?scenario=other-supplier');
    await gmBoth(page, 'First supplier only');
    await toApproval(page);
    await page.getByRole('combobox').filter({ hasText: 'Test supplier' }).click();
    await page.getByRole('option', { name: /Second supplier/ }).click();
    await expect(page.getByRole('textbox', { name: 'Reason for both legs (optional)' })).toHaveValue('');
    expect(await page.evaluate(() => window.variableChargeFixture)).toMatchObject({ requests: [], gmReviews: [] });
  });

  for (const scenario of ['gm-denied', 'gm-wrong-id', 'gm-missing-id']) {
    test(scenario + ' prevents approval even with a reason', async ({ page }) => {
      await page.goto('/e2e/fixtures/variable-charge-review.html?scenario=' + scenario);
      await review(page);
      await page.getByRole('textbox', { name: 'Reason for both legs (optional)' }).fill('Checked both');
      await page.getByRole('button', { name: 'Approve Both' }).click();
      await expect(page.getByText(/GM permission no longer active|Unable to verify the GM audit record/).first()).toBeVisible();
      const { requests, gmReviews } = await page.evaluate(() => window.variableChargeFixture);
      expect(gmReviews).toHaveLength(1);
      expect(requests).toEqual([]);
    });
  }

  for (const scenario of ['hk-agent-gm', 'gm-delayed']) {
    test(scenario + ' confirms the five calculated charges once with a matching audit receipt', async ({ page }) => {
      await page.goto('/e2e/fixtures/variable-charge-review.html?scenario=' + scenario);
      await gmBoth(page, 'Both legs reviewed');
      await toApproval(page);
      const approve = page.getByRole('button', { name: 'Approve Both' });
      expect(await page.evaluate(() => window.variableChargeFixture)).toMatchObject({ requests: [], gmReviews: [] });
      await approve.click();
      if (scenario === 'gm-delayed') {
        await expect(approve).toBeDisabled();
        await approve.evaluate((button) => button.click());
        expect(await page.evaluate(() => window.variableChargeFixture.requests)).toEqual([]);
        await page.evaluate(() => window.releaseReview());
      }
      await expect(page.getByText('Buyer invoice ready', { exact: true })).toBeVisible();
      const { requests, gmReviews, statutorySaves } = await page.evaluate(() => window.variableChargeFixture);
      expect(gmReviews).toHaveLength(1);
      expect(requests).toHaveLength(1);
      expect(statutorySaves).toEqual([]);
      expect(gmReviews[0].gmOverrideReason).toBe('Both legs reviewed');
      expect(requests[0]).toMatchObject({
        stemId: gmReviews[0].stemId, supplierId: gmReviews[0].supplierId,
        gmReviewBoth: true, gmReviewId: gmReviews[0].operationId, gmOverrideReason: 'Both legs reviewed',
        sides: ['cost', 'buyer_charge'], expectedRevisions: { cost: 1, buyer_charge: 1 },
        expectedFingerprints: { cost: 'cost', buyer_charge: 'buyer' },
      });
      expect(requests[0].cost.rowOutcomes.map(row => row.outcome)).toEqual(Array(5).fill('correct'));
      expect(requests[0].buyerCharge.rowChargeDecisions).toHaveLength(5);
      await expect(page.getByText('Both legs approved')).toBeVisible();
    });
  }

  test('Approve Both defaults the description and keeps an unchanged buyer price', async ({ page }) => {
    await page.goto('/e2e/fixtures/variable-charge-review.html');
    await gmBoth(page);
    await page.getByRole('button', { name: 'Edit Cost', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('BASIC CALLING COST');
    await expect(page.locator('label').filter({ hasText: /^Description/ })).toContainText('*');
    await expect(page.locator('label').filter({ hasText: /^Supplier Fixed Cost/ })).toContainText('*');
    await expect(page.locator('label[for="supplier-review-note-0012x0000000001AAA"]')).toContainText('(optional)');
    await expect(page.locator('label[for="buyer-review-note-0012x0000000001AAA"]')).toContainText('(optional)');
    await page.getByRole('textbox', { name: 'Supplier Fixed Cost (USD)', exact: true }).fill('1809.25');
    await page.getByRole('button', { name: 'Correct', exact: true }).click();
    const approveBoth = page.getByRole('button', { name: 'Approve Both', exact: true });
    await toApproval(page);
    // Neither leg requires a manually entered audit note.
    await expect(approveBoth).toBeEnabled();
    await approveBoth.click();
    await expect.poll(() => page.evaluate(() => window.variableChargeFixture.requests.length)).toBe(1);
    const payload = await page.evaluate(() => window.variableChargeFixture.requests[0]);
    expect(payload.cost.extraCostUpdates[0]).toMatchObject({ supplierCost: 1809.25, description: 'BASIC CALLING COST' });
    expect(payload.cost.supplierReviewNote).toBe('');
    expect(payload.buyerCharge.extraCostUpdates).toEqual([]);
    const reviews = await page.evaluate(() => window.variableChargeFixture.gmReviews);
    expect(reviews).toHaveLength(1);
    expect(payload.gmReviewId).toBe(reviews[0].operationId);
    expect(payload.gmReviewBoth).toBe(true);
    expect(payload.gmOverrideReason).toBeNull();
  });

  test('GM supplier approval keeps an edited cost after Correct on an existing charge without a description', async ({ page }) => {
    await page.goto('/e2e/fixtures/variable-charge-review.html');
    await review(page);
    await page.getByText('Review one leg as GM', { exact: true }).click();
    await page.getByRole('button', { name: 'Review Supplier Leg as GM' }).click();
    await page.getByRole('textbox', { name: 'Reason', exact: true }).fill('Supplier invoice checked by GM');
    await page.getByRole('button', { name: 'Start Review', exact: true }).click();
    await back(page);
    await edit(page);
    const supplier = page.getByRole('group', { name: 'BASIC CALLING COST supplier review' });
    await supplier.getByRole('button', { name: 'Edit Cost', exact: true }).click();
    await page.getByRole('textbox', { name: 'Supplier Fixed Cost (USD)', exact: true }).fill('1888.25');
    await supplier.getByRole('button', { name: 'Correct', exact: true }).click();
    await expect(page.getByRole('dialog').getByText('USD 1,888.25', { exact: true })).toBeVisible();
    await page.locator('#supplier-review-note-0012x0000000001AAA').fill('Supplier invoice reviewed');
    await toApproval(page);
    const approve = page.getByRole('button', { name: 'Approve Supplier Costs', exact: true });
    await expect(approve).toBeEnabled();
    await approve.click();
    await expect.poll(() => page.evaluate(() => window.variableChargeFixture.requests.length)).toBe(1);
    const payload = await page.evaluate(() => window.variableChargeFixture.requests[0]);
    expect(payload.sides).toEqual(['cost']);
    expect(await page.evaluate(() => window.variableChargeFixture.gmReviews)).toEqual([]);
    expect(payload.cost.rowOutcomes[0].outcome).toBe('changed');
    expect(payload.cost.extraCostUpdates[0]).toMatchObject({ supplierCost: 1888.25, inputCurrency: 'USD' });
    expect(payload.cost.extraCostUpdates[0].description).toBe('BASIC CALLING COST');
    expect(payload.buyerCharge).toBeUndefined();
    expect(payload.gmOverrideReason).toBe('Supplier invoice checked by GM');
  });

  test('Correct and cancellation undo preserve independent buyer edits during GM review of both legs', async ({ page }) => {
    await page.goto('/e2e/fixtures/variable-charge-review.html');
    await gmBoth(page, 'Both invoices checked by GM');
    const supplier = page.getByRole('group', { name: 'BASIC CALLING COST supplier review' });
    const buyer = page.getByRole('group', { name: 'BASIC CALLING COST buyer review' });
    await buyer.getByRole('button', { name: 'Charge Buyer', exact: true }).click();
    await page.getByRole('button', { name: 'Edit Buyer Price' }).click();
    await page.getByRole('textbox', { name: 'Buyer Fixed Charge (USD)', exact: true }).fill('2300');
    await supplier.getByRole('button', { name: 'Edit Cost', exact: true }).click();
    await page.getByRole('textbox', { name: 'Supplier Fixed Cost (USD)', exact: true }).fill('1900');
    await supplier.getByRole('button', { name: 'Correct', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Buyer Fixed Charge (USD)', exact: true })).toHaveValue('2300');
    await buyer.getByRole('button', { name: 'Do Not Charge', exact: true }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('button', { name: 'Remove Extra Cost', exact: true }).click();
    await supplier.getByRole('button', { name: 'Correct', exact: true }).click();
    await expect(buyer.getByRole('button', { name: 'Do Not Charge', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('dialog').getByText('USD 1,900.00', { exact: true })).toBeVisible();
    await buyer.getByRole('button', { name: 'Charge Buyer', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Buyer Fixed Charge (USD)', exact: true })).toHaveValue('2300');
    await page.locator('#supplier-review-note-0012x0000000001AAA').fill('Supplier invoice checked');
    await page.locator('#buyer-review-note-0012x0000000001AAA').fill('Buyer invoice checked');
    await toApproval(page);
    const approveBoth = page.getByRole('button', { name: 'Approve Both', exact: true });
    await expect(approveBoth).toBeEnabled();
    await approveBoth.click();
    await expect.poll(() => page.evaluate(() => window.variableChargeFixture.requests.length)).toBe(1);
    const payload = await page.evaluate(() => window.variableChargeFixture.requests[0]);
    expect(payload.gmOverrideReason).toBe('Both invoices checked by GM');
    expect(payload.cost.rowOutcomes[0].outcome).toBe('changed');
    expect(payload.cost.extraCostUpdates[0].supplierCost).toBe(1900);
    expect(payload.cost.extraCostUpdates[0].description).toBe('BASIC CALLING COST');
    expect(payload.cost.cancellations).toEqual([]);
    expect(payload.buyerCharge.extraCostUpdates[0].buyerPrice).toBe(2300);
  });
});
