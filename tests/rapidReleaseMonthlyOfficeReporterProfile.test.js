import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, digest, targets, validateManifest } from '../scripts/lib/rapid-release/contract.mjs';
import { fxBuildAdoptionRunId } from '../scripts/lib/rapid-release/fx-verified-build-adoption.mjs';
import { assertSmokeProof } from '../scripts/lib/rapid-release/engine.mjs';
import { readMonthlyOfficeReporterPredecessor } from '../scripts/lib/rapid-release/monthly-office-reporter-lineage.mjs';
import {
  MONTHLY_OFFICE_REPORTER_RELEASE,
  STAFF_PAYMENT_REPORTER_PREDECESSOR,
  TRADE_FX_DEDICATED_REPORTER_PROFILE,
  activatesStaffPaymentReporter,
  assertTradeFxRuntimeContinuity,
  isMonthlyOfficeReporterContinuation,
  monthlyOfficeWorkbookRecoveryReleaseId,
  requiresStaffPaymentStageBinding,
  retainsStaffPaymentReporter,
  tradeFxRuntimeProfileArgs,
  tradeFxRuntimeProfileBinding,
  validateTradeFxRuntimeProfile,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const { candidate, previous, paths, releaseId } = MONTHLY_OFFICE_REPORTER_RELEASE;
const { reportingActorHash, reporterConfigDigest } = STAFF_PAYMENT_REPORTER_PREDECESSOR;
const runtimeProfile = TRADE_FX_DEDICATED_REPORTER_PROFILE;

function monthlyOfficeManifest() {
  return createManifest({
    candidate, previous, paths, releaseId, runtimeProfile, reportingActorHash, reporterConfigDigest,
    controllerSha: 'c'.repeat(40),
    publicEnvironment: {
      VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
      VITE_SUPABASE_PUBLISHABLE_KEY: `sb_publishable_${'a'.repeat(22)}`,
    },
  });
}

test('the monthly office report carries forward the signed reporter and binds staff payment reads to staging', () => {
  const manifest = monthlyOfficeManifest();
  const manifestHash = validateManifest(manifest);
  assert.equal(manifestHash, digest(manifest));
  assert.equal(manifest.prerequisites, null);
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(isMonthlyOfficeReporterContinuation(manifest), true);
  assert.equal(requiresStaffPaymentStageBinding(manifest), true);
  assert.equal(retainsStaffPaymentReporter(manifest), false);
  assert.equal(activatesStaffPaymentReporter(manifest), false);
  assert.deepEqual(manifest.authorization.actions, ['prerequisites', 'promote', 'verify', 'compatible_rollback']);
  assert.equal(manifest.authorization.financialAuthority, false);

  const baselineBinding = {
    tradeFxRuntimeDigest: '62dddf7376b406f190d6949da2e1795467efd29815efd896cd41bb24743c9853',
    tradeFxReporterDigest: '1684bb98a1dbe7b4fd34895f575409da8b1b8a52bc1e21108863a0abe314e000',
  };
  assert.deepEqual(tradeFxRuntimeProfileBinding(manifest), baselineBinding);
  assert.doesNotThrow(() => assertTradeFxRuntimeContinuity(manifest, baselineBinding));
  assert.throws(() => tradeFxRuntimeProfileArgs(manifest), /STAFF_PAYMENT_STAGE_MANIFEST_HASH_REQUIRED/u);
  const args = tradeFxRuntimeProfileArgs(manifest, manifestHash);
  for (const binding of [
    'FCOS_ENABLE_TRADE_CASH_COMPLETION_READ=true',
    'FCOS_ENABLE_TRADE_FX_RANGES=true',
    'FCOS_ENABLE_TRADE_FX_RUNTIME_PROOF=true',
    'FCOS_TRADE_FX_DEDICATED_REPORTER=true',
    `FCOS_TRADE_FX_REPORTER_ACTOR_HASH=${reportingActorHash}`,
    'FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=true',
    `FCOS_STAFF_PAYMENT_MANIFEST_HASH=${manifestHash}`,
    `FCOS_STAFF_PAYMENT_WORKFLOW_SHA=${manifest.controllerSha}`,
  ]) assert.ok(args.includes(binding), binding);
});

test('the monthly office report profile rejects changes to its exact app-only scope', () => {
  const manifest = monthlyOfficeManifest();
  for (const change of [
    { releaseId: 'rapid-b70e9e4d0d22-other' },
    { candidate: { ...candidate, sha: '0'.repeat(40) } },
    { candidate: { ...candidate, sourceDigest: '0'.repeat(64) } },
    { candidate: { ...candidate, lockDigest: '0'.repeat(64) } },
    { previous: { ...previous, deploymentId: 'dpl_wrong' } },
    { previous: { ...previous, sha: '0'.repeat(40) } },
    { previous: { ...previous, configurationDigest: '0'.repeat(64) } },
    { previous: { ...previous, schemaDigest: '0'.repeat(64) } },
    { reportingActorHash: '0'.repeat(64) },
    { reporterConfigDigest: '0'.repeat(64) },
    { prerequisites: { plan: { staffPaymentCarryForward: true } } },
    { paths: [...paths, 'api/_tradeCashValuationReportService.js'] },
    { paths: [...paths.slice(1), paths[1]] },
    { selection: { ...manifest.selection, database: true } },
    { selection: { ...manifest.selection, salesforce: true } },
    { selection: { ...manifest.selection, normalRole: false } },
    { selection: { ...manifest.selection, modules: manifest.selection.modules.filter(id => id !== 'cashflow_forecast') } },
  ]) {
    assert.throws(() => validateTradeFxRuntimeProfile(runtimeProfile, { ...manifest, ...change }),
      /MONTHLY_OFFICE_REPORTER_CONTINUITY_SCOPE_INVALID/u, JSON.stringify(change));
  }
  assert.throws(() => validateTradeFxRuntimeProfile(undefined, { ...manifest, reportingActorHash: undefined, reporterConfigDigest: undefined }),
    /MONTHLY_OFFICE_REPORTER_CONTINUITY_SCOPE_INVALID/u);
});


test('workbook recovery remains app-only and requests the original protected build run', () => {
  const original = monthlyOfficeManifest();
  const manifest = { ...original, releaseId: monthlyOfficeWorkbookRecoveryReleaseId };
  assert.equal(fxBuildAdoptionRunId(original), null);
  assert.equal(fxBuildAdoptionRunId(manifest), 48329706056);
  assert.equal(validateManifest(manifest), digest(manifest));
  assert.equal(requiresStaffPaymentStageBinding(manifest), true);
  assert.throws(() => validateManifest({ ...manifest, prerequisites: { plan: {} } }));
  assert.throws(() => validateManifest({ ...manifest, releaseId: monthlyOfficeWorkbookRecoveryReleaseId + '-another' }),
    /MONTHLY_OFFICE_REPORTER_CONTINUITY_SCOPE_INVALID/u);
});

test('promotion cannot reuse staging evidence without the authenticated report download and Hong Kong cutoff', () => {
  const manifest = monthlyOfficeManifest();
  const staged = { id: 'dpl_monthly' };
  const proof = {
    passed: true, deploymentId: staged.id, buildId: manifest.build.buildId, normalRole: true,
    login: true, restrictedAccess: true, businessWrites: 0, modules: manifest.selection.modules,
    staffPaymentBinding: { deploymentId: staged.id, manifestHash: digest(manifest), httpStatus: 401 },
    normalRoleEvidence: { reads: [{ module: 'cashflow_forecast', path: '/api/functions/cashflowForecast', authenticated: true, status: 200, dataVerified: true }] },
    tradeFxStagedDenials: {
      callback: { status: 404, code: 'SALESFORCE_COMPANY_FX_UNAVAILABLE' },
      cashReport: { status: 403, code: 'FCOS_DEPLOYMENT_READ_ONLY' },
    },
    monthlyOffice: { downloadVerified: true, tabsVerified: true, monthlyRowsVerified: true, hongKongCutoffVerified: true, outlinesVerified: true },
  };
  assert.doesNotThrow(() => assertSmokeProof(proof, manifest, staged));
  assert.throws(() => assertSmokeProof({ ...proof, monthlyOffice: undefined }, manifest, staged), /SMOKE_MONTHLY_OFFICE_PROOF_REQUIRED/u);
  assert.throws(() => assertSmokeProof({ ...proof, monthlyOffice: { ...proof.monthlyOffice, hongKongCutoffVerified: false } }, manifest, staged), /SMOKE_MONTHLY_OFFICE_PROOF_REQUIRED/u);
});

test('reporter inheritance requires the completed pinned native release journal', async () => {
  const manifest = monthlyOfficeManifest();
  const github = { pages: async url => {
    assert.equal(url, `/repos/${targets().repository}/deployments?environment=fcos-release-journal-v1&sha=${previous.sha}&per_page=100`);
    return [];
  } };
  await assert.rejects(readMonthlyOfficeReporterPredecessor({ github, manifest }), /MONTHLY_OFFICE_REPORTER_PREDECESSOR_UNVERIFIED/u);
  await assert.rejects(readMonthlyOfficeReporterPredecessor({ github: {}, manifest: { ...manifest, releaseId: 'another-release' } }),
    /MONTHLY_OFFICE_REPORTER_PREDECESSOR_UNVERIFIED/u);
});
