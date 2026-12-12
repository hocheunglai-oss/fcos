import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { CIA_REPORTER_RELEASE, inheritsStemFixedReporter, requiresMonthlyOfficeWorkbookSmoke, requiresStaffPaymentStageBinding,
  STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const input = {
  ...CIA_REPORTER_RELEASE,
  controllerSha: 'a'.repeat(40),
  runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE,
  reportingActorHash: STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,
  reporterConfigDigest: STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest,
  publicEnvironment: { VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only' },
};

test('the exact CIA app preserves reporter, staff-payment and workbook checks without a provider prerequisite', () => {
  const manifest = createManifest(input);
  assert.equal(inheritsStemFixedReporter(manifest), true);
  assert.equal(requiresStaffPaymentStageBinding(manifest), true);
  assert.equal(requiresMonthlyOfficeWorkbookSmoke(manifest), true);
  assert.equal(manifest.selection.normalRole, true);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.prerequisites, null);
});

test('the CIA admission refuses drift in source, live schema, reporter configuration and changed paths', () => {
  for (const change of [
    { candidate: { ...input.candidate, sourceDigest: 'e'.repeat(64) } },
    { previous: { ...input.previous, schemaDigest: 'e'.repeat(64) } },
    { reporterConfigDigest: 'e'.repeat(64) },
    { paths: input.paths.slice(1) },
  ]) assert.throws(() => createManifest({ ...input, ...change }), { code: 'CIA_REPORTER_CONTINUITY_SCOPE_INVALID' });
});
