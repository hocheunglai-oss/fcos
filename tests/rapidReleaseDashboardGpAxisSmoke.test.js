import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardGpFloor, assertDashboardGpAxisDesktopReceipt } from '../scripts/lib/rapid-release/dashboard-gp-axis-smoke.mjs';

test('Dashboard GP witness uses only finite visible combined totals and includes zero', () => {
  const rows = [
    { currentGrossProfit: 4, priorGrossProfit: -9 },
    { currentGrossProfit: -2.35, priorGrossProfit: null },
    { currentGrossProfit: NaN, priorGrossProfit: -Infinity },
  ];
  assert.equal(dashboardGpFloor(rows, false), -2.35);
  assert.equal(dashboardGpFloor(rows, true), -9);
  assert.equal(dashboardGpFloor([{ currentGrossProfit: 2 }], false), 0);
});

test('Dashboard GP witness accepts only compact successful receipts', () => {
  const proof = { currenciesVerified: 2, statesVerified: 3, axesVerified: true, seriesVerified: true, hoverVerified: true };
  assert.doesNotThrow(() => assertDashboardGpAxisDesktopReceipt(proof));
  assert.throws(() => assertDashboardGpAxisDesktopReceipt({ ...proof, amount: 42 }), /SMOKE_GP_RECEIPT_INVALID/);
  assert.throws(() => assertDashboardGpAxisDesktopReceipt({ ...proof, statesVerified: 2 }), /SMOKE_GP_RECEIPT_INVALID/);
});
