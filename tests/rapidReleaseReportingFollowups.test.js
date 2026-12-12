import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, targets, validateManifest } from '../scripts/lib/rapid-release/contract.mjs';
import { fxBuildAdoptionRunId } from '../scripts/lib/rapid-release/fx-verified-build-adoption.mjs';
import { assertDashboardGrossProfitChartReceipt } from '../scripts/lib/rapid-release/dashboard-gross-profit-smoke.mjs';
import { nomBWeeklyMigration } from '../scripts/lib/rapid-release/nom-b-weekly-migration-adapter.mjs';
import {
  dashboardObservationRecoveryReleaseId, DASHBOARD_CONTROLLER_QUALIFICATION_ID, DASHBOARD_RECOVERY_CONTROLLER_QUALIFICATION_ID,
  DASHBOARD_REPORTER_RELEASE, DOLPHIN_REPORTER_RELEASE,
  NOM_B_CONTROLLER_QUALIFICATION_ID, NOM_B_WEEKLY_REPORTER_RELEASE, STAFF_PAYMENT_REPORTER_PREDECESSOR,
  PROFORMA_DATE_CONTROLLER_QUALIFICATION_ID, PROFORMA_PDF_QAT_CONTROLLER_QUALIFICATION_ID, PROFORMA_DATE_CONTROLLER_LIVE,
  SALESFORCE_METADATA_CONTROLLER_QUALIFICATION_ID, SALESFORCE_ROUTINE_DEFAULT_QUALIFICATION_ID,
  MAYSHEN_PERMISSION_READBACK_QUALIFICATION_ID, assertTradeFxRuntimeContinuity, tradeFxRuntimeProfileBinding,
  TRADE_FX_DEDICATED_REPORTER_PROFILE, dedicatedReporterSchemaDigest, inheritsStemFixedReporter,
  isDashboardReporterContinuation, requiresMonthlyOfficeWorkbookSmoke,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const reportingConfig = {
  controllerSha: '3a239956d51459f44f92d71167e31569bbba4518',
  publicEnvironment: {
    VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only',
  },
  runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE,
  reportingActorHash: STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,
  reporterConfigDigest: STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest,
};
const prerequisites = {
  adapter: 'nom-b-weekly-migration',
  adapterDigest: 'df0a842482d41916031afb06e625a3b426fe6b9612f7aee0c54ecc1a25567ad2',
  plan: { migrations: [nomBWeeklyMigration] },
};

test('Dashboard controller qualifies the exact unchanged DOLPHIN baseline only', () => {
  const input = {
    candidate: DOLPHIN_REPORTER_RELEASE.candidate,
    previous: DASHBOARD_REPORTER_RELEASE.previous,
    paths: [],
    releaseId: DASHBOARD_CONTROLLER_QUALIFICATION_ID,
    controllerSha: reportingConfig.controllerSha,
    publicEnvironment: reportingConfig.publicEnvironment,
  };
  const qualification = createManifest(input);
  assert.ok(validateManifest(qualification));
  const recoveryInput = { ...input, releaseId: DASHBOARD_RECOVERY_CONTROLLER_QUALIFICATION_ID };
  const recovery = createManifest(recoveryInput);
  assert.notEqual(validateManifest(recovery), validateManifest(qualification));
  assert.equal(recovery.build.buildId, qualification.build.buildId);
  for (const change of [
    { candidate: DASHBOARD_REPORTER_RELEASE.candidate },
    { paths: DASHBOARD_REPORTER_RELEASE.paths },
    { previous: { ...input.previous, deploymentId: 'dpl_other' } },
  ]) assert.throws(() => createManifest({ ...recoveryInput, ...change }), /DASHBOARD_RECOVERY_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
  const liveBinding = tradeFxRuntimeProfileBinding(createManifest({ ...DOLPHIN_REPORTER_RELEASE, ...reportingConfig }));
  assert.throws(() => assertTradeFxRuntimeContinuity(qualification, liveBinding), /TRADE_FX_ACTIVE_/u);
  for (const change of [
    { candidate: DASHBOARD_REPORTER_RELEASE.candidate },
    { previous: { ...input.previous, deploymentId: 'dpl_other' } },
    { previous: { ...input.previous, schemaDigest: 'a'.repeat(64) } },
    { paths: DASHBOARD_REPORTER_RELEASE.paths },
  ]) assert.throws(() => createManifest({ ...input, ...change }), /DASHBOARD_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
});

test('Nom B controller qualifies only the unchanged exact Dashboard predecessor', () => {
  const input = {
    candidate: DASHBOARD_REPORTER_RELEASE.candidate,
    previous: NOM_B_WEEKLY_REPORTER_RELEASE.previous,
    paths: [],
    releaseId: NOM_B_CONTROLLER_QUALIFICATION_ID,
    controllerSha: reportingConfig.controllerSha,
    publicEnvironment: reportingConfig.publicEnvironment,
  };
  assert.ok(validateManifest(createManifest(input)));
  for (const change of [
    { candidate: NOM_B_WEEKLY_REPORTER_RELEASE.candidate },
    { previous: { ...input.previous, deploymentId: 'dpl_GJBb9voETuhJCVYiFKMPwR1s4eu7' } },
    { previous: { ...input.previous, deploymentId: 'dpl_other' } },
    { paths: NOM_B_WEEKLY_REPORTER_RELEASE.paths },
  ]) assert.throws(() => createManifest({ ...input, ...change }), /NOM_B_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
});

test('proforma date controller qualifies only the already-live Nom B deployment', () => {
  const input = {
    candidate: NOM_B_WEEKLY_REPORTER_RELEASE.candidate,
    previous: PROFORMA_DATE_CONTROLLER_LIVE,
    paths: [],
    releaseId: PROFORMA_DATE_CONTROLLER_QUALIFICATION_ID,
    controllerSha: reportingConfig.controllerSha,
    publicEnvironment: reportingConfig.publicEnvironment,
  };
  assert.ok(validateManifest(createManifest(input)));
  for (const change of [
    { candidate: DASHBOARD_REPORTER_RELEASE.candidate },
    { previous: { ...input.previous, deploymentId: 'dpl_other' } },
    { previous: { ...input.previous, schemaDigest: 'a'.repeat(64) } },
    { paths: ['force-app/main/default/lwc/fcbInvoiceForm/fcbInvoiceForm.js'] },
  ]) {
    assert.throws(() => createManifest({ ...input, ...change }), /PROFORMA_DATE_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
    assert.throws(() => createManifest({ ...input, releaseId: PROFORMA_PDF_QAT_CONTROLLER_QUALIFICATION_ID, ...change }),
      /PROFORMA_PDF_QAT_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
  }
  assert.ok(validateManifest(createManifest({ ...input, releaseId: PROFORMA_PDF_QAT_CONTROLLER_QUALIFICATION_ID })));
});

test('Dashboard binds signed-in chart and audit proof to the complete verified workbook', () => {
  const manifest = createManifest({ ...DASHBOARD_REPORTER_RELEASE, ...reportingConfig });
  assert(isDashboardReporterContinuation(manifest));
  assert(inheritsStemFixedReporter(manifest));
  assert(requiresMonthlyOfficeWorkbookSmoke(manifest));
  const proof = {
    calendarYear: '2026', currency: 'USD', months: 9, visibleTooltips: 9, auditTrailVerified: true,
    workbookDigest: 'a34b988d660465c9ee2ae3161ff28fc02efcba4d3a55932d726eaba991e88d75',
  };
  assert.doesNotThrow(() => assertDashboardGrossProfitChartReceipt(proof));
  for (const invalid of [undefined, { ...proof, visibleTooltips: 8 }, { ...proof, auditTrailVerified: false },
    { ...proof, calendarYear: '2025' }, { ...proof, workbookDigest: '0'.repeat(64) }]) {
    assert.throws(() => assertDashboardGrossProfitChartReceipt(invalid), { code: 'SMOKE_DASHBOARD_GROSS_PROFIT_RECEIPT_REQUIRED' });
  }
});

test('Dashboard observation recovery preserves the build and needs its own approved manifest', () => {
  const original = createManifest({ ...DASHBOARD_REPORTER_RELEASE, ...reportingConfig });
  const recovery = createManifest({ ...DASHBOARD_REPORTER_RELEASE, ...reportingConfig,
    releaseId: dashboardObservationRecoveryReleaseId, controllerSha: 'd'.repeat(40) });
  assert.equal(recovery.build.buildId, original.build.buildId);
  assert.notEqual(validateManifest(recovery), validateManifest(original));
  assert.equal(fxBuildAdoptionRunId(recovery), 48412098896);
  assert.equal(fxBuildAdoptionRunId(original), null);
  assert(requiresMonthlyOfficeWorkbookSmoke(recovery));
  assert.throws(() => createManifest({ ...DASHBOARD_REPORTER_RELEASE, ...reportingConfig, releaseId: dashboardObservationRecoveryReleaseId,
    previous: { ...DASHBOARD_REPORTER_RELEASE.previous, deploymentId: 'dpl_other' } }), /DASHBOARD_REPORTER_CONTINUITY_SCOPE_INVALID/u);
});

test('Nom B admits only the reviewed migration and a durable same-manifest schema result', () => {
  const exact = { ...NOM_B_WEEKLY_REPORTER_RELEASE, ...reportingConfig, prerequisites };
  const manifest = createManifest(exact);
  const manifestHash = validateManifest(manifest);
  const baseline = manifest.previous.schemaDigest;
  const postMigration = 'a'.repeat(64);
  assert(inheritsStemFixedReporter(manifest));
  assert(requiresMonthlyOfficeWorkbookSmoke(manifest));

  const result = {
    manifestHash, passed: true, backwardCompatible: true,
    database: { readbackVerified: true, schemaDigest: postMigration, destructiveRollback: false },
  };
  const receipt = { operationId: manifest.releaseId + '-prerequisites', outcome: 'applied', result };
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'stage', manifestHash, receipt), baseline);
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'promote', manifestHash), baseline);
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'promote', manifestHash, receipt), postMigration);
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'live', manifestHash, receipt), postMigration);

  for (const invalid of [undefined, { ...receipt, operationId: 'unrelated' }, { ...receipt, outcome: 'unknown' },
    { ...receipt, result: { ...result, manifestHash: 'b'.repeat(64) } },
    { ...receipt, result: { ...result, database: { ...result.database, schemaDigest: baseline } } },
    { ...receipt, result: { ...result, database: { ...result.database, destructiveRollback: true } } }]) {
    assert.throws(() => dedicatedReporterSchemaDigest(manifest, 'live', manifestHash, invalid),
      { code: 'NOM_B_WEEKLY_REPORTER_SCHEMA_READBACK_REQUIRED' });
  }
  for (const invalid of [
    { ...exact, prerequisites: { ...prerequisites, plan: { migrations: [] } } },
    { ...exact, prerequisites: { ...prerequisites, adapterDigest: 'b'.repeat(64) } },
    { ...exact, prerequisites: { ...prerequisites, plan: { ...prerequisites.plan, enableMail: true } } },
    { ...exact, previous: { ...exact.previous, deploymentId: 'dpl_invalid' } },
  ]) {
    assert.throws(() => createManifest(invalid), { code: 'NOM_B_WEEKLY_REPORTER_CONTINUITY_SCOPE_INVALID' });
  }
});

test('routine Salesforce controller qualification pins the unchanged live application and no prerequisites', () => {
  const input = {
    controllerSha: reportingConfig.controllerSha,
    publicEnvironment: reportingConfig.publicEnvironment,
    releaseId: SALESFORCE_METADATA_CONTROLLER_QUALIFICATION_ID,
    candidate: NOM_B_WEEKLY_REPORTER_RELEASE.candidate,
    previous: { ...PROFORMA_DATE_CONTROLLER_LIVE, observedAt: new Date().toISOString() },
    paths: [],
  };
  const manifest = createManifest(input);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.prerequisites, null);
  assert.throws(() => createManifest({ ...input, paths: ['force-app/main/default/classes/Other.cls'] }),
    { code: 'SALESFORCE_METADATA_CONTROLLER_QUALIFICATION_SCOPE_INVALID' });
  const successor = createManifest({ ...input, releaseId: SALESFORCE_ROUTINE_DEFAULT_QUALIFICATION_ID });
  assert.deepEqual(successor.selection, manifest.selection);
  assert.equal(successor.prerequisites, null);
  assert.throws(() => createManifest({ ...input, releaseId: SALESFORCE_ROUTINE_DEFAULT_QUALIFICATION_ID,
    previous: { ...input.previous, deploymentId: 'dpl_unrelated' } }),
  { code: 'SALESFORCE_ROUTINE_DEFAULT_CONTROLLER_QUALIFICATION_SCOPE_INVALID' });
});

test('Mayshen readback controller qualification admits only the unchanged live application', () => {
  const input = {
    controllerSha: reportingConfig.controllerSha,
    publicEnvironment: reportingConfig.publicEnvironment,
    releaseId: MAYSHEN_PERMISSION_READBACK_QUALIFICATION_ID,
    candidate: NOM_B_WEEKLY_REPORTER_RELEASE.candidate,
    previous: { ...PROFORMA_DATE_CONTROLLER_LIVE, observedAt: new Date().toISOString() },
    paths: [],
  };
  const manifest = createManifest(input);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.prerequisites, null);
  for (const change of [
    { paths: ['force-app/main/default/classes/Other.cls'] },
    { previous: { ...input.previous, deploymentId: 'dpl_unrelated' } },
  ]) assert.throws(() => createManifest({ ...input, ...change }), { code: 'MAYSHEN_PERMISSION_READBACK_CONTROLLER_QUALIFICATION_SCOPE_INVALID' });
});
