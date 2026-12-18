import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, validateManifest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import {
  assertTradeFxRuntimeContinuity, dedicatedReporterSchemaDigest, inheritsStemFixedReporter,
  isOrdinaryAppReporterContinuation, ordinaryAppReporterPaths, ordinaryAppReporterReleaseId,
  ORDINARY_REPORTER_QUALIFICATION_ID, RELEASE_LIST_REPORTER_RELEASE, ROUTINE_SPEED_LIVE,
  requireTradeFxRuntimeAdmission, requiresMonthlyOfficeWorkbookSmoke, requiresStaffPaymentStageBinding,
  STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE, tradeFxRuntimeProfileBinding,
  AI_MODEL_CATALOG_LIVE, AI_MODEL_CATALOG_RELEASE, BUYER_INVOICE_OVERDUE_QUALIFICATION_ID, tradeFxRuntimeProfileArgs,
  assertOutlookTermsPilotDeployment, carriesTermsPilot, OUTLOOK_DEVEE_PILOT_LIVE,
  ELEKTRA_BDN_CONTROLLER_QUALIFICATION_ID, ELEKTRA_BDN_LIVE, OUTLOOK_DEVEE_BASELINE_QUALIFICATION_ID,
  VARIABLE_CHARGE_PAIRED_GM_RELEASE, VARIABLE_CHARGE_PAIRED_GM_PREREQUISITES,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';
import { outlookTermsRecoveryCandidate, outlookTermsRecoveryId, reviewedRoutineReporterBlobs, routineReporterReleaseId } from '../scripts/lib/rapid-release/routine-reporter-scope.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';

const controllerSha = 'a'.repeat(40);
const candidate = { sha: 'b'.repeat(40), sourceDigest: 'c'.repeat(64), lockDigest: RELEASE_LIST_REPORTER_RELEASE.candidate.lockDigest };
const publicEnvironment = {
  VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only',
};
const { reportingActorHash, reporterConfigDigest } = STAFF_PAYMENT_REPORTER_PREDECESSOR;
const base = {
  controllerSha, candidate, previous: ROUTINE_SPEED_LIVE, publicEnvironment, paths: ordinaryAppReporterPaths,
  releaseId: ordinaryAppReporterReleaseId(candidate.sha), runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE,
  reportingActorHash, reporterConfigDigest,
};

test('paired Variable Charges requires the exact migration and carries live reporting and Terms into staging', () => {
  const options = {
    ...base, ...VARIABLE_CHARGE_PAIRED_GM_RELEASE,
    prerequisites: VARIABLE_CHARGE_PAIRED_GM_PREREQUISITES,
    moduleInventory: [...DEFAULT_MODULE_INVENTORY.filter(({ id }) => id !== 'xero_portal'),
      { id: 'terms_management', path: '/terms-management' }],
  };
  const manifest = createManifest(options);
  const manifestHash = validateManifest(manifest);
  assert.equal(manifest.selection.database, true);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(requiresMonthlyOfficeWorkbookSmoke(manifest), true);
  assert.ok(tradeFxRuntimeProfileArgs(manifest, manifestHash).includes('FCOS_TERMS_MODE=pilot'));
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'stage', manifestHash), manifest.previous.schemaDigest);
  assert.throws(() => dedicatedReporterSchemaDigest(manifest, 'reporting-readiness', manifestHash),
    /REPORTER_SCHEMA_READBACK_REQUIRED/);
  assert.throws(() => createManifest({ ...options, prerequisites: null }),
    /VARIABLE_CHARGE_PAIRED_GM_REPORTER_SCOPE_INVALID/);
  assert.throws(() => createManifest({ ...options, previous: { ...options.previous, deploymentId: 'dpl_other' } }),
    /VARIABLE_CHARGE_PAIRED_GM_REPORTER_SCOPE_INVALID/);
});

test('Buyer Invoice overdue scope preserves the exact AI baseline and Terms pilot', async () => {
  const selected = { ...base, candidate: { ...candidate, lockDigest: AI_MODEL_CATALOG_RELEASE.candidate.lockDigest },
    releaseId: routineReporterReleaseId(candidate.sha), previous: AI_MODEL_CATALOG_LIVE,
    moduleInventory: [...DEFAULT_MODULE_INVENTORY, { id: 'terms_management', path: '/terms-management' }],
    paths: reviewedRoutineReporterBlobs['buyer-invoice-overdue'].map(([path]) => path) };
  const manifest = createManifest(selected);
  assert(manifest.selection.modules.includes('terms_management'));
  assert.equal(manifest.selection.database, false);
  assert(tradeFxRuntimeProfileArgs(manifest, validateManifest(manifest)).includes('FCOS_TERMS_MODE=pilot'));
  assert.throws(() => createManifest({ ...selected, previous: { ...selected.previous, schemaDigest: 'f'.repeat(64) } }),
    /BUYER_INVOICE_OVERDUE_BASELINE_INVALID/);
  assert.throws(() => createManifest({ ...selected, moduleInventory: DEFAULT_MODULE_INVENTORY }), /BUYER_INVOICE_OVERDUE_BASELINE_INVALID/);

  const qualification = createManifest({ controllerSha, candidate: AI_MODEL_CATALOG_RELEASE.candidate,
    previous: AI_MODEL_CATALOG_LIVE, publicEnvironment, paths: [], releaseId: BUYER_INVOICE_OVERDUE_QUALIFICATION_ID });
  await requireTradeFxRuntimeAdmission({ manifest: qualification, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: qualification, phase: 'stage' }), /QUALIFICATION_ONLY/);
});

test('Outlook recovery retains the installed Terms pilot and rejects the old staging identity', () => {
  const options = {
    ...base, candidate: { ...candidate, sha: outlookTermsRecoveryCandidate },
    previous: OUTLOOK_DEVEE_PILOT_LIVE, releaseId: routineReporterReleaseId(outlookTermsRecoveryCandidate),
    moduleInventory: [...DEFAULT_MODULE_INVENTORY, { id: 'terms_management', path: '/terms-management' }],
    paths: reviewedRoutineReporterBlobs['outlook-hosted-nom-b'].map(([path]) => path),
  };
  const manifest = createManifest(options);
  assert.equal(manifest.releaseId, outlookTermsRecoveryId);
  assert.equal(carriesTermsPilot(manifest), true);
  assert.ok(manifest.selection.modules.includes('terms_management'));
  const args = tradeFxRuntimeProfileArgs(manifest, validateManifest(manifest));
  assert.equal(args.filter(arg => arg === 'FCOS_TERMS_MODE=pilot').length, 1);
  assert.ok(args.includes('FCOS_TERMS_MANAGER_SHA256=f908ea75b4885600c32b912706ec6e24c3dcb30cf95b29b185e81877c25b74ce'));
  const terms = ['FCOS_TERMS_MODE', 'FCOS_TERMS_MANAGER_SHA256'];
  const observed = { id: 'dpl_StagedOutlook', meta: { githubCommitSha: outlookTermsRecoveryCandidate } };
  assertOutlookTermsPilotDeployment(manifest, { ...observed, env: terms });
  for (const env of [undefined, [], terms.slice(0, 1), terms.slice(1)]) {
    assert.throws(() => assertOutlookTermsPilotDeployment(manifest, { ...observed, env }),
      /OUTLOOK_TERMS_PILOT_DEPLOYMENT_MISMATCH/);
    assert.throws(() => assertOutlookTermsPilotDeployment(manifest, { id: manifest.previous.deploymentId, env }),
      /OUTLOOK_TERMS_PILOT_DEPLOYMENT_MISMATCH/);
  }
  assert.throws(() => createManifest({ ...options, releaseId: 'rapid-7609aed6194e-routine-app-v1' }),
    /ROUTINE_APP_REPORTER_SCOPE_INVALID/);
  assert.throws(() => createManifest({ ...options, moduleInventory: DEFAULT_MODULE_INVENTORY }),
    /OUTLOOK_TERMS_PILOT_BASELINE_INVALID/);
  assert.throws(() => createManifest({ ...options, previous: { ...options.previous, deploymentId: 'dpl_Other' } }),
    /OUTLOOK_TERMS_PILOT_BASELINE_INVALID/);
});

test('successive ordinary changes keep the same controller, reporter and required smoke checks', () => {
  const first = createManifest(base);
  const secondCandidate = { ...candidate, sha: 'd'.repeat(40), sourceDigest: 'e'.repeat(64) };
  const second = createManifest({
    ...base, candidate: secondCandidate, releaseId: ordinaryAppReporterReleaseId(secondCandidate.sha),
    previous: { ...first.previous, sha: candidate.sha, deploymentId: 'dpl_nextRelease' },
  });
  for (const manifest of [first, second]) {
    assert.equal(validateManifest(manifest).length, 64);
    assert.equal(manifest.controllerSha, controllerSha);
    assert.equal(isOrdinaryAppReporterContinuation(manifest), true);
    assert.equal(inheritsStemFixedReporter(manifest), true);
    assert.equal(requiresMonthlyOfficeWorkbookSmoke(manifest), true);
    assert.equal(requiresStaffPaymentStageBinding(manifest), true);
    assert.equal(manifest.selection.normalRole, true);
    assert.equal(manifest.selection.database, false);
    assert.equal(manifest.selection.salesforce, false);
    assert.equal(dedicatedReporterSchemaDigest(manifest, 'promote'), ROUTINE_SPEED_LIVE.schemaDigest);
  }
  assertTradeFxRuntimeContinuity(second, tradeFxRuntimeProfileBinding(first));
});

test('ordinary app profile rejects different reporter or environment and unreviewed scope', () => {
  for (const changes of [
    { releaseId: ordinaryAppReporterReleaseId('d'.repeat(40)) },
    { reporterConfigDigest: 'a'.repeat(64) },
    { reportingActorHash: 'a'.repeat(64) },
    { paths: ['tests/marketYearBoundaryFallback.test.js'] },
    { paths: [...ordinaryAppReporterPaths, 'api/new-entrypoint.js'] },
    { paths: [...ordinaryAppReporterPaths, 'supabase/migrations/20300101_sample.sql'] },
    { candidate: { ...candidate, lockDigest: 'e'.repeat(64) } },
    { previous: { ...ROUTINE_SPEED_LIVE, schemaDigest: 'f'.repeat(64) } },
    { previous: { ...ROUTINE_SPEED_LIVE, configurationDigest: 'f'.repeat(64) } },
    { previous: { ...ROUTINE_SPEED_LIVE, sha: candidate.sha } },
  ]) {
    assert.throws(() => createManifest({ ...base, ...changes }));
  }
  assert.throws(() => createManifest({ ...base, runtimeProfile: undefined, reporterConfigDigest: undefined, reportingActorHash: undefined }),
    /ORDINARY_APP_REPORTER_SCOPE_INVALID/);
});

test('controller-only qualification does not allow staging or go-live', async () => {
  const manifest = createManifest({
    controllerSha, candidate: RELEASE_LIST_REPORTER_RELEASE.candidate, previous: ROUTINE_SPEED_LIVE, publicEnvironment,
    paths: [], releaseId: ORDINARY_REPORTER_QUALIFICATION_ID,
  });
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  for (const phase of ['stage', 'promote']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase }), /QUALIFICATION_ONLY/);
  }
});

test('BIMCO prefill only admits the reviewed successor and retains both pilot settings', async () => {
  const { BIMCO_PREFILL_BASELINE: previous } = await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const sha = '7541a95c7ea7d62a1bd1fd4c2eed6c5c78a8d1b3';
  const input = { ...base, previous, candidate: { ...candidate, sha, lockDigest: AI_MODEL_CATALOG_RELEASE.candidate.lockDigest },
    releaseId: routineReporterReleaseId(sha), moduleInventory: [...DEFAULT_MODULE_INVENTORY, { id: 'terms_management', path: '/terms-management' }],
    paths: reviewedRoutineReporterBlobs['bimco-prefill'].map(([path]) => path) };
  const manifest = createManifest(input);
  const args = tradeFxRuntimeProfileArgs(manifest, validateManifest(manifest));
  assert(carriesTermsPilot(manifest));
  assert(args.includes('FCOS_TERMS_MODE=pilot'));
  assert(args.some(arg => /^FCOS_TERMS_MANAGER_SHA256=[a-f0-9]{64}$/.test(arg)));
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.selection.salesforce, false);
  assert.throws(() => assertOutlookTermsPilotDeployment(manifest, { id: previous.deploymentId, env: ['FCOS_TERMS_MODE'] }));
  assert.throws(() => createManifest({ ...input, moduleInventory: DEFAULT_MODULE_INVENTORY }), /BIMCO_PREFILL_REGISTRY_INVALID/);
  assert.throws(() => createManifest({ ...input, previous: { ...previous, sha: 'f'.repeat(40) } }), /BIMCO_PREFILL_BASELINE_INVALID/);
  assert.throws(() => createManifest({ ...input, paths: [...input.paths, 'api/_termsManagement.js'] }));
});

test('baseline inspection runs before a candidate manifest exists', () => {
  assert.doesNotThrow(() => assertOutlookTermsPilotDeployment(undefined, { id: 'dpl_baseline' }));
});

test('BIMCO priority only admits the reviewed successor and retains both pilot settings', async () => {
  const { BIMCO_PRIORITY_LIVE: previous } = await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const sha = '5bebe643556a098143a6b8936db17748337aa5b6';
  const input = { ...base, previous, candidate: { ...candidate, sha, lockDigest: AI_MODEL_CATALOG_RELEASE.candidate.lockDigest },
    releaseId: routineReporterReleaseId(sha), moduleInventory: [...DEFAULT_MODULE_INVENTORY, { id: 'terms_management', path: '/terms-management' }],
    paths: reviewedRoutineReporterBlobs['bimco-priority'].map(([path]) => path) };
  const manifest = createManifest(input);
  const args = tradeFxRuntimeProfileArgs(manifest, validateManifest(manifest));
  assert.throws(() => createManifest({ ...input, candidate: { ...input.candidate, sha: 'a'.repeat(40) } }));
  assert(carriesTermsPilot(manifest));
  assert(args.includes('FCOS_TERMS_MODE=pilot'));
  assert(args.some(arg => /^FCOS_TERMS_MANAGER_SHA256=[a-f0-9]{64}$/.test(arg)));
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.selection.salesforce, false);
  assert.throws(() => assertOutlookTermsPilotDeployment(manifest, { id: previous.deploymentId, env: ['FCOS_TERMS_MODE'] }));
  assert.throws(() => createManifest({ ...input, moduleInventory: DEFAULT_MODULE_INVENTORY }), /BIMCO_PREFILL_REGISTRY_INVALID/);
  assert.throws(() => createManifest({ ...input, previous: { ...previous, sha: 'f'.repeat(40) } }), /BIMCO_PRIORITY_BASELINE_INVALID/);
  assert.throws(() => createManifest({ ...input, paths: [...input.paths, 'api/_termsWorkflow.js'] }));
});
test('Variable Charges BDN scope retains the Terms pilot and both affected smoke surfaces', () => {
  const paths = reviewedRoutineReporterBlobs['variable-charge-bdn-delivery'].map(([path]) => path);
  const input = { ...base, paths, releaseId: routineReporterReleaseId(candidate.sha),
    moduleInventory: [...DEFAULT_MODULE_INVENTORY, { id: 'terms_management', path: '/terms-management' }] };
  const manifest = createManifest(input);
  assert.equal(carriesTermsPilot(manifest), true);
  assert.ok(manifest.selection.modules.includes('buyer_invoices'));
  assert.ok(tradeFxRuntimeProfileArgs(manifest, validateManifest(manifest)).includes('FCOS_TERMS_MODE=pilot'));
  assert.throws(() => assertOutlookTermsPilotDeployment(manifest, { id: manifest.previous.deploymentId, env: [] }),
    /OUTLOOK_TERMS_PILOT_DEPLOYMENT_MISMATCH/);
  assert.throws(() => createManifest({ ...input, moduleInventory: DEFAULT_MODULE_INVENTORY }), /VARIABLE_CHARGE_BDN_SMOKE_SCOPE_INVALID/);
  assert.throws(() => createManifest({ ...input, paths: [...paths, 'api/_decisionDashboard.js'] }), /ROUTINE_APP_REPORTER_SCOPE_INVALID/);
});

test('ELEKTRA and Outlook DEVEE controller qualification uses the unmodified live application and cannot promote', async () => {
  const current = ELEKTRA_BDN_LIVE;
  const input = { controllerSha, candidate: { sha: current.sha,
    sourceDigest: '1f81ffa39147f12b2b7218682affb650708e3ab8e2615977689349f1b17e37dd',
    lockDigest: 'f74798f4d7b49a29d92341fe41346c5caaedbe4cf116e6218ab8d97f93e7ce23' },
    previous: current, publicEnvironment, paths: [], releaseId: ELEKTRA_BDN_CONTROLLER_QUALIFICATION_ID };
  for (const [releaseId, scopeError] of [
    [ELEKTRA_BDN_CONTROLLER_QUALIFICATION_ID, /ELEKTRA_BDN_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u],
    [OUTLOOK_DEVEE_BASELINE_QUALIFICATION_ID, /OUTLOOK_DEVEE_BASELINE_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u],
  ]) {
    const manifest = createManifest({ ...input, releaseId });
    await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'promote' }), /QUALIFICATION_ONLY/);
    assert.throws(() => createManifest({ ...input, releaseId, paths: ['api/_variableCharges.js'] }), scopeError);
  }
});
