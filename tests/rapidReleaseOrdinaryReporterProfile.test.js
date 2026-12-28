import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, digest, validateManifest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { phaseResult, promoteRelease } from '../scripts/lib/rapid-release/engine.mjs';
import { MemoryJournal } from '../scripts/lib/rapid-release/journal.mjs';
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
  ELEKTRA_POST_DOLPHIN_LIVE, NOM_B_SCHEMA_CONTROLLER_QUALIFICATION_ID,
  NOM_B_DEVEE_WORKER_409_QUALIFICATION_ID, NOM_B_DEVEE_POST_HK_QUALIFICATION_ID, NOM_B_DEVEE_POST_HK_SOURCE, NOM_B_DEVEE_POST_HK_LIVE,
  NOM_B_DEVEE_FILING_DIAGNOSTICS_QUALIFICATION_ID, NOM_B_DEVEE_PR542_GM_LIVE_ID, NOM_B_DEVEE_PR542_GM_SOURCE, NOM_B_DEVEE_PR542_GM_LIVE,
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

const pairedChargesOptions = {
  ...base, ...VARIABLE_CHARGE_PAIRED_GM_RELEASE,
  prerequisites: VARIABLE_CHARGE_PAIRED_GM_PREREQUISITES,
  moduleInventory: [...DEFAULT_MODULE_INVENTORY.filter(({ id }) => id !== 'xero_portal'),
    { id: 'terms_management', path: '/terms-management' }],
};

test('paired Variable Charges requires the exact migration and carries live reporting and Terms into staging', () => {
  const options = pairedChargesOptions;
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

test('paired Variable Charges verifies the current schema before migration and the migrated schema before promotion', async () => {
  const manifest = createManifest(pairedChargesOptions);
  const manifestHash = digest(manifest);
  const baseline = manifest.previous.schemaDigest;
  const migrated = baseline === 'd'.repeat(64) ? 'e'.repeat(64) : 'd'.repeat(64);
  const staged = { id: 'dpl_paired', state: 'READY', target: 'production', sha: manifest.candidate.sha,
    buildId: manifest.build.buildId, artifactDigest: 'f'.repeat(64), ...tradeFxRuntimeProfileBinding(manifest) };
  const proof = {
    passed: true, deploymentId: staged.id, buildId: staged.buildId, normalRole: true, login: true,
    restrictedAccess: true, businessWrites: 0, modules: manifest.selection.modules,
    monthlyOffice: { downloadVerified: true, tabsVerified: true, monthlyRowsVerified: true,
      hongKongCutoffVerified: true, outlinesVerified: true },
    staffPaymentBinding: { deploymentId: staged.id, manifestHash, httpStatus: 401 },
    normalRoleEvidence: {
      reads: [
        { module: 'cashflow_forecast', path: '/api/functions/cashflowForecast', authenticated: true, status: 200, dataVerified: true },
        { module: 'terms_management', path: '/api/functions/termsReviewList', authenticated: true, status: 200, dataVerified: true },
      ],
      desktopChecks: [{ module: 'terms_management', route: '/terms-management', rendered: true,
        businessSurface: true, dataSource: '/api/functions/termsReviewList' }],
    },
    tradeFxStagedDenials: {
      callback: { status: 404, code: 'SALESFORCE_COMPANY_FX_UNAVAILABLE' },
      cashReport: { status: 403, code: 'FCOS_DEPLOYMENT_READ_ONLY' },
    },
  };
  const approval = { manifestHash, candidateSha: staged.sha, buildId: staged.buildId, deploymentId: staged.id,
    previousDeploymentId: manifest.previous.deploymentId, environment: 'fcos-production-release',
    reviewer: targets().account, nativeReviewVerified: true, runId: 123, approvedAt: new Date().toISOString() };

  for (const schemaDigest of [baseline, migrated]) {
    const journal = new MemoryJournal();
    await journal.append('build.passed', { schemaVersion: 1, candidateSha: staged.sha, buildId: staged.buildId,
      sourceDigest: manifest.candidate.sourceDigest, lockDigest: manifest.candidate.lockDigest,
      controllerSha: manifest.controllerSha, node: manifest.build.node, qualityPassed: true,
      performancePassed: true, artifactDigest: staged.artifactDigest });
    await journal.append('stage.result', { result: staged });
    await journal.append('smoke.passed', proof);
    const phases = [];
    const aliasBoundary = new Error('Reached promotion boundary');
    const releasing = promoteRelease({ manifest, journal, approval, smoke: async () => proof,
      provider: { ready: async () => staged, verifyApproval: async () => {},
        currentProduction: async () => ({ id: manifest.previous.deploymentId }),
        assertOwnership: async ({ phase }) => { if (phase === 'promote') throw aliasBoundary; } },
      prerequisites: async () => {
        phases.push('migration');
        return { manifestHash, passed: true, backwardCompatible: true,
          database: { readbackVerified: true, destructiveRollback: false, schemaDigest } };
      },
      verifyTradeFxRuntimeAdmission: async (request) => {
        phases.push(request.phase);
        const observed = dedicatedReporterSchemaDigest(manifest, request.phase, manifestHash,
          phaseResult(await journal.read(), 'prerequisites'));
        assert.equal(observed, request.phase === 'pre-prerequisites' ? baseline : migrated);
        return { ...tradeFxRuntimeProfileBinding(manifest), phase: request.phase, manifestHash,
          profile: manifest.runtimeProfile, candidateSha: staged.sha, buildId: staged.buildId,
          previousDeploymentId: manifest.previous.deploymentId, observedAt: new Date().toISOString(), businessWrites: 0 };
      },
    });
    await assert.rejects(releasing, schemaDigest === baseline ? /RELEASE_LIST_REPORTER_SCHEMA_READBACK_REQUIRED/ : aliasBoundary);
    assert.deepEqual(phases, ['pre-prerequisites', 'migration', 'promote']);
    assert.equal(phaseResult(await journal.read(), 'promote'), undefined);
  }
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


test('NOM B schema qualification preserves the unchanged live build and cannot promote', async () => {
  const options = { controllerSha, candidate: VARIABLE_CHARGE_PAIRED_GM_RELEASE.candidate,
    previous: ELEKTRA_POST_DOLPHIN_LIVE, publicEnvironment, paths: [], releaseId: NOM_B_SCHEMA_CONTROLLER_QUALIFICATION_ID };
  const manifest = createManifest(options);
  validateManifest(manifest);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'promote' }), /QUALIFICATION_ONLY/u);
  assert.throws(() => createManifest({ ...options, paths: ['api/outlook/nomination-filing.js'] }), /NOM_B_SCHEMA_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
  assert.throws(() => createManifest({ ...options, previous: { ...options.previous, deploymentId: 'dpl_other' } }),
    /NOM_B_SCHEMA_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
});

test('post-GM DEVEE rehearsal qualifies only against the exact live GM build', async () => {
  const options = { controllerSha, candidate: NOM_B_DEVEE_PR542_GM_SOURCE,
    previous: NOM_B_DEVEE_PR542_GM_LIVE, publicEnvironment, paths: [], releaseId: NOM_B_DEVEE_PR542_GM_LIVE_ID,
    moduleInventory: [...DEFAULT_MODULE_INVENTORY.filter(({ id }) => id !== 'xero_portal'),
      { id: 'terms_management', path: '/terms-management' }] };
  const manifest = createManifest(options);
  validateManifest(manifest);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'promote' }), /QUALIFICATION_ONLY/u);
  assert.throws(() => createManifest({ ...options, previous: { ...options.previous, deploymentId: 'dpl_other' } }),
    /NOM_B_DEVEE_PR542_GM_LIVE/u);

  const diagnostics = createManifest({ ...options, releaseId: NOM_B_DEVEE_FILING_DIAGNOSTICS_QUALIFICATION_ID });
  assert.notEqual(diagnostics.releaseId, manifest.releaseId);
  assert.equal(diagnostics.build.buildId, manifest.build.buildId);
  await requireTradeFxRuntimeAdmission({ manifest: diagnostics, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: diagnostics, phase: 'promote' }), /QUALIFICATION_ONLY/u);
  assert.throws(() => createManifest({
    ...options, releaseId: diagnostics.releaseId, previous: { ...options.previous, deploymentId: 'dpl_other' },
  }), /NOM_B_DEVEE_FILING_DIAGNOSTICS/u);
});

test('post-Hong Kong DEVEE rehearsal admits the new live build for qualification only', async () => {
  const options = {
    controllerSha, candidate: NOM_B_DEVEE_POST_HK_SOURCE, previous: NOM_B_DEVEE_POST_HK_LIVE,
    publicEnvironment, paths: [], releaseId: NOM_B_DEVEE_POST_HK_QUALIFICATION_ID,
    moduleInventory: [...DEFAULT_MODULE_INVENTORY.filter(({ id }) => id !== 'xero_portal'),
      { id: 'terms_management', path: '/terms-management' }],
  };
  const manifest = createManifest(options);
  validateManifest(manifest);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'promote' }), /QUALIFICATION_ONLY/u);
  assert.throws(() => createManifest({ ...options, candidate: NOM_B_DEVEE_PR542_GM_SOURCE }),
    /NOM_B_DEVEE_POST_HK/u);
  assert.throws(() => createManifest({ ...options, previous: NOM_B_DEVEE_PR542_GM_LIVE }),
    /NOM_B_DEVEE_POST_HK/u);

  const workerDiagnostic = createManifest({ ...options, releaseId: NOM_B_DEVEE_WORKER_409_QUALIFICATION_ID });
  assert.notEqual(workerDiagnostic.releaseId, manifest.releaseId);
  await requireTradeFxRuntimeAdmission({ manifest: workerDiagnostic, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: workerDiagnostic, phase: 'promote' }), /QUALIFICATION_ONLY/u);
  assert.throws(() => createManifest({ ...options, releaseId: workerDiagnostic.releaseId, previous: NOM_B_DEVEE_PR542_GM_LIVE }),
    /NOM_B_DEVEE_WORKER_409/u);

  const { NOM_B_DISABLED_FILING_STAGE_ADMISSION_QUALIFICATION_ID: releaseId } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  assert.ok(![manifest.releaseId, workerDiagnostic.releaseId].includes(releaseId));
  const stageAdmission = createManifest({ ...options, releaseId });
  await requireTradeFxRuntimeAdmission({ manifest: stageAdmission, phase: 'handover-qualification' });
  for (const phase of ['stage', 'promote', 'rollback']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: stageAdmission, phase }), /QUALIFICATION_ONLY/u);
  }
  assert.throws(() => createManifest({ ...options, releaseId, previous: NOM_B_DEVEE_PR542_GM_LIVE }),
    /NOM_B_DISABLED_FILING_STAGE_ADMISSION/u);
  assert.throws(() => createManifest({ ...options, releaseId, candidate: NOM_B_DEVEE_PR542_GM_SOURCE }),
    /NOM_B_DISABLED_FILING_STAGE_ADMISSION/u);
  const { NOM_B_OAUTH_REGISTRATION_QUALIFICATION_ID: oauthReleaseId } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const oauthRegistration = createManifest({ ...options, releaseId: oauthReleaseId });
  await requireTradeFxRuntimeAdmission({ manifest: oauthRegistration, phase: 'handover-qualification' });
  for (const phase of ['stage', 'promote', 'rollback']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: oauthRegistration, phase }), /QUALIFICATION_ONLY/u);
  }
  assert.throws(() => createManifest({ ...options, releaseId: oauthReleaseId, previous: NOM_B_DEVEE_PR542_GM_LIVE }),
    /NOM_B_OAUTH_REGISTRATION/u);
});

test('dedicated NOM B client can stage with existing runtime and filing disabled', async () => {
  const { nomBDisabledFilingRecoveryId, nomBDisabledFilingLineageRecoveryId } = await import('../scripts/lib/rapid-release/routine-reporter-scope.mjs');
  const previous = {
    sha: 'bdfa3d053388bba5ddc9f11db32d8350966990ba',
    deploymentId: 'dpl_93HWiFQYk2ShcTTRUoRKinoc4Dhv',
    schemaDigest: 'e22fdea7b800687069e445117ce5081bc0e4b5af7bfa17d52ee1b12f90dd7099',
    configurationDigest: 'bce2a62b010120ab49fa597b83c77665a9107a27033b9e1a2c5e42c4c3fb5c56',
    tradeFxRuntimeDigest: '62dddf7376b406f190d6949da2e1795467efd29815efd896cd41bb24743c9853',
    tradeFxReporterDigest: '1684bb98a1dbe7b4fd34895f575409da8b1b8a52bc1e21108863a0abe314e000',
  };
  const sha = '1326923df1f94ea0fc01cc230ac0ca72b2fa134c';
  const paths = reviewedRoutineReporterBlobs['nom-b-disabled-filing-client'].map(([path]) => path);
  const options = {
    ...base, previous, paths,
    candidate: { sha, sourceDigest: '654fbd72b2ef9762fef1afbffe08792063da1b992ccaf88d9953a4ff1c822acd',
      lockDigest: '8d212b18bd5f5016717c8cc844a7bed0665b43e41690e7bfc9710c8d54560ea5' },
    releaseId: routineReporterReleaseId(sha),
    moduleInventory: [...DEFAULT_MODULE_INVENTORY.filter(({ id }) => id !== 'xero_portal'),
      { id: 'terms_management', path: '/terms-management' }],
  };
  const manifest = createManifest(options);
  assert.doesNotThrow(() => assertTradeFxRuntimeContinuity(manifest, previous));
  assert.throws(() => assertTradeFxRuntimeContinuity({ ...manifest, runtimeProfile: undefined }, previous),
    /TRADE_FX_ACTIVE_RUNTIME_WOULD_BE_LOST/);
  const args = tradeFxRuntimeProfileArgs(manifest, validateManifest(manifest));
  for (const expected of ['FCOS_ENABLE_NOMINATION_FILING=false', 'FCOS_TERMS_MODE=pilot',
    'FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=true']) assert.ok(args.includes(expected));
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'promote' }), /NOM_B_FILING_CLIENT_STAGE_ONLY/);
  for (const releaseId of [nomBDisabledFilingRecoveryId, nomBDisabledFilingLineageRecoveryId]) {
    const recovery = createManifest({ ...options, releaseId });
    assert.notEqual(validateManifest(recovery), validateManifest(manifest));
    for (const phase of ['promote', 'rollback']) {
      await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: recovery, phase }), /NOM_B_FILING_CLIENT_STAGE_ONLY/);
    }
    assert.throws(() => createManifest({ ...options, releaseId, previous: { ...previous, schemaDigest: '0'.repeat(64) } }),
      /NOM_B_DISABLED_FILING_CLIENT_SCOPE_INVALID/);
  }
  assert.throws(() => createManifest({ ...options, previous: { ...previous, deploymentId: 'dpl_other' } }),
    /NOM_B_DISABLED_FILING_CLIENT_SCOPE_INVALID/);
});

test('the Hong Kong NOM B pilot is admitted only for disabled staging on the verified live application', async () => {
  const { nomBDisabledFilingHongKong } = await import('../scripts/lib/rapid-release/routine-reporter-scope.mjs');
  const { NOM_B_DEVEE_POST_HK_LIVE: previous } = await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const { candidate, scope } = nomBDisabledFilingHongKong;
  const options = {
    ...base, previous, candidate,
    paths: reviewedRoutineReporterBlobs[scope].map(([path]) => path),
    releaseId: routineReporterReleaseId(candidate.sha),
    moduleInventory: [...DEFAULT_MODULE_INVENTORY.filter(({ id }) => id !== 'xero_portal'),
      { id: 'terms_management', path: '/terms-management' }],
  };
  const manifest = createManifest(options);
  const args = tradeFxRuntimeProfileArgs(manifest, validateManifest(manifest));
  for (const expected of ['FCOS_ENABLE_NOMINATION_FILING=false', 'FCOS_TERMS_MODE=pilot',
    'FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=true']) assert.ok(args.includes(expected));
  for (const phase of ['promote', 'rollback']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase }), /NOM_B_FILING_CLIENT_STAGE_ONLY/);
  }
  assert.throws(() => createManifest({ ...options, previous: { ...previous, deploymentId: 'dpl_other' } }),
    /NOM_B_DISABLED_FILING_CLIENT_SCOPE_INVALID/);
  assert.throws(() => createManifest({ ...options, candidate: { ...candidate, sourceDigest: '0'.repeat(64) } }),
    /NOM_B_DISABLED_FILING_CLIENT_SCOPE_INVALID/);
});

test('NOM B can qualify and stage on the exact Port Clearance baseline with filing disabled', async () => {
  const { NOM_B_OAUTH_PORT_CLEARANCE_QUALIFICATION_ID, NOM_B_OAUTH_PORT_CLEARANCE_LIVE } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const { nomBDisabledFilingAfterPortClearance, nomBOAuthPortClearanceSource } =
    await import('../scripts/lib/rapid-release/routine-reporter-scope.mjs');
  const moduleInventory = [...DEFAULT_MODULE_INVENTORY.filter(({ id }) => id !== 'xero_portal'),
    { id: 'terms_management', path: '/terms-management' }];
  const baseline = NOM_B_OAUTH_PORT_CLEARANCE_LIVE;
  const qualificationOptions = {
    controllerSha, candidate: nomBOAuthPortClearanceSource, previous: baseline, paths: [], publicEnvironment,
    releaseId: NOM_B_OAUTH_PORT_CLEARANCE_QUALIFICATION_ID, moduleInventory,
  };
  const qualification = createManifest(qualificationOptions);
  await requireTradeFxRuntimeAdmission({ manifest: qualification, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: qualification, phase: 'promote' }), /QUALIFICATION_ONLY/u);
  assert.throws(() => createManifest({ ...qualificationOptions, previous: NOM_B_DEVEE_POST_HK_LIVE }),
    /NOM_B_OAUTH_PORT_CLEARANCE_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);

  const { candidate, scope } = nomBDisabledFilingAfterPortClearance;
  const stageOptions = { ...base, candidate, previous: baseline, moduleInventory,
    releaseId: routineReporterReleaseId(candidate.sha), paths: reviewedRoutineReporterBlobs[scope].map(([path]) => path) };
  const stage = createManifest(stageOptions);
  assert.ok(tradeFxRuntimeProfileArgs(stage, validateManifest(stage)).includes('FCOS_ENABLE_NOMINATION_FILING=false'));
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: stage, phase: 'promote' }), /NOM_B_FILING_CLIENT_STAGE_ONLY/u);
  assert.throws(() => createManifest({ ...stageOptions, previous: NOM_B_DEVEE_POST_HK_LIVE }),
    /NOM_B_DISABLED_FILING_CLIENT_SCOPE_INVALID/u);
});

test('Salesforce journal diagnostics qualify only against unchanged NEW GLOBAL', async () => {
  const { JOURNAL_DIAGNOSTIC_QUALIFICATION_ID: releaseId, POST_GM_LIVE: previous,
    POST_INVOICE_GM_REASON_RELEASE: release } = await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const moduleInventory = [...DEFAULT_MODULE_INVENTORY.filter(({ id }) => id !== 'xero_portal'),
    { id: 'terms_management', path: '/terms-management' }];
  const options = { controllerSha, releaseId, previous, candidate: release.candidate, paths: [], publicEnvironment, moduleInventory };
  const manifest = createManifest(options);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'promote' }), /QUALIFICATION_ONLY/u);
  for (const change of [{ previous: release.previous }, { previous: { ...previous, schemaDigest: '0'.repeat(64) } },
    { candidate: { ...release.candidate, sourceDigest: '0'.repeat(64) } }, { paths: ['src/pages/Dashboard.jsx'] }]) {
    assert.throws(() => createManifest({ ...options, ...change }), /SALESFORCE_JOURNAL_DIAGNOSTIC_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
  }
});

test('GM paired review accepts only the reviewed desktop change on the live agent release', async () => {
  const { GM_DIRECT_CHARGES_QUALIFICATION_ID, HK_AGENT_CHARGES_LIVE, usesContractRegister } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const { hkAgentCharges, gmDirectCharges: { candidate, scope } } =
    await import('../scripts/lib/rapid-release/routine-reporter-scope.mjs');
  const { moduleInventory } = pairedChargesOptions;
  const previous = HK_AGENT_CHARGES_LIVE;
  const qualification = {
    controllerSha, candidate: hkAgentCharges.candidate, previous, paths: [], publicEnvironment,
    releaseId: GM_DIRECT_CHARGES_QUALIFICATION_ID, moduleInventory,
  };
  const handover = createManifest(qualification);
  await requireTradeFxRuntimeAdmission({ manifest: handover, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: handover, phase: 'promote' }), /QUALIFICATION_ONLY/);
  assert.throws(() => createManifest({ ...qualification, candidate }), /GM_DIRECT_CHARGES_CONTROLLER_QUALIFICATION_SCOPE_INVALID/);
  const paths = reviewedRoutineReporterBlobs[scope].map(([path]) => path);
  const options = { ...base, moduleInventory, candidate, previous, paths, releaseId: routineReporterReleaseId(candidate.sha) };
  const stage = createManifest(options);
  const args = tradeFxRuntimeProfileArgs(stage, validateManifest(stage));
  assert.equal(stage.selection.modules.length, 18);
  assert.equal(stage.selection.salesforce, false);
  assert.equal(stage.selection.database, false);
  assert.equal(stage.prerequisites, null);
  assert.ok(usesContractRegister(stage) && carriesTermsPilot(stage) && requiresStaffPaymentStageBinding(stage));
  assert.ok(requiresMonthlyOfficeWorkbookSmoke(stage));
  for (const flag of ['FCOS_ENABLE_NOMINATION_FILING=false', 'FCOS_CONTRACT_REGISTER=enabled',
    'FCOS_TRADE_FX_DEDICATED_REPORTER=true', 'FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=true']) assert.ok(args.includes(flag), flag);
  assert.throws(() => assertOutlookTermsPilotDeployment(stage, { id: previous.deploymentId, env: [] }), /CONTRACT_REGISTER_DISABLED/);
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: stage, phase: 'promote' }), /ACTIVATION_NOT_ADMITTED/);
  for (const changed of [
    { previous: { ...previous, deploymentId: 'dpl_Wrong' } },
    { candidate: { ...candidate, sourceDigest: 'b'.repeat(64) } },
    { candidate: { ...candidate, lockDigest: 'a'.repeat(64) } },
    { previous: { ...previous, schemaDigest: 'f'.repeat(64) } },
    { previous: { ...previous, configurationDigest: 'e'.repeat(64) } },
    { paths: paths.slice(1) },
    { paths: [...paths, 'api/not-reviewed.js'] },
  ]) assert.throws(() => createManifest({ ...options, ...changed }), /GM_DIRECT_CHARGES_SCOPE_INVALID/);
});

test('Hong Kong agent review retains reporting and register access on the exact live application', async () => {
  const { HK_AGENT_CHARGES_QUALIFICATION_ID, EXCEPTION_REVIEW_LIVE, REVIEW_RELEASE, usesContractRegister } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const { hkAgentCharges: { candidate, scope } } =
    await import('../scripts/lib/rapid-release/routine-reporter-scope.mjs');
  const { moduleInventory } = pairedChargesOptions;
  const previous = EXCEPTION_REVIEW_LIVE;
  const qualification = {
    controllerSha, candidate: REVIEW_RELEASE.candidate, previous, paths: [], publicEnvironment,
    releaseId: HK_AGENT_CHARGES_QUALIFICATION_ID, moduleInventory,
  };
  const handover = createManifest(qualification);
  await requireTradeFxRuntimeAdmission({ manifest: handover, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: handover, phase: 'promote' }), /QUALIFICATION_ONLY/);
  assert.throws(() => createManifest({ ...qualification, candidate }), /HK_AGENT_CHARGES_CONTROLLER_QUALIFICATION_SCOPE_INVALID/);
  const paths = reviewedRoutineReporterBlobs[scope].map(([path]) => path);
  const options = { ...base, moduleInventory, candidate, previous, paths, releaseId: routineReporterReleaseId(candidate.sha) };
  const stage = createManifest(options);
  const args = tradeFxRuntimeProfileArgs(stage, validateManifest(stage));
  assert.equal(stage.selection.modules.length, 18);
  assert.ok(usesContractRegister(stage) && carriesTermsPilot(stage) && requiresStaffPaymentStageBinding(stage));
  assert.ok(requiresMonthlyOfficeWorkbookSmoke(stage));
  for (const flag of ['FCOS_ENABLE_NOMINATION_FILING=false', 'FCOS_CONTRACT_REGISTER=enabled',
    'FCOS_TRADE_FX_DEDICATED_REPORTER=true', 'FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=true']) assert.ok(args.includes(flag), flag);
  assert.throws(() => assertOutlookTermsPilotDeployment(stage, { id: previous.deploymentId, env: [] }), /CONTRACT_REGISTER_DISABLED/);
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: stage, phase: 'promote' }), /ACTIVATION_NOT_ADMITTED/);
  for (const changed of [
    { previous: { ...previous, deploymentId: 'dpl_Wrong' } },
    { candidate: { ...candidate, sourceDigest: 'b'.repeat(64) } },
    { candidate: { ...candidate, lockDigest: 'a'.repeat(64) } },
    { paths: paths.slice(1) },
    { paths: [...paths, 'api/not-reviewed.js'] },
  ]) assert.throws(() => createManifest({ ...options, ...changed }), /HK_AGENT_CHARGES_SCOPE_INVALID/);
});

test('NOM B can qualify and stage on the exact Exception Review baseline with filing disabled', async () => {
  const { DISABLED_REVIEW_QUALIFICATION_ID, EXCEPTION_REVIEW_LIVE, REVIEW_RELEASE, usesContractRegister } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const { nomBDisabledAfterReview } =
    await import('../scripts/lib/rapid-release/routine-reporter-scope.mjs');
  const moduleInventory = [...DEFAULT_MODULE_INVENTORY.filter(({ id }) => id !== 'xero_portal'),
    { id: 'terms_management', path: '/terms-management' }];
  const baseline = EXCEPTION_REVIEW_LIVE;
  const qualificationOptions = {
    controllerSha, candidate: REVIEW_RELEASE.candidate, previous: baseline, paths: [], publicEnvironment,
    releaseId: DISABLED_REVIEW_QUALIFICATION_ID, moduleInventory,
  };
  const qualification = createManifest(qualificationOptions);
  await requireTradeFxRuntimeAdmission({ manifest: qualification, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: qualification, phase: 'promote' }), /QUALIFICATION_ONLY/u);
  assert.throws(() => createManifest({ ...qualificationOptions, previous: NOM_B_DEVEE_POST_HK_LIVE }),
    /DISABLED_OUTLOOK_AFTER_REVIEW_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);

  const { candidate, scope } = nomBDisabledAfterReview;
  const stageOptions = { ...base, candidate, previous: baseline, moduleInventory,
    releaseId: routineReporterReleaseId(candidate.sha), paths: reviewedRoutineReporterBlobs[scope].map(([path]) => path) };
  const stage = createManifest(stageOptions);
  assert.ok(usesContractRegister(stage));
  assert.ok(tradeFxRuntimeProfileArgs(stage, validateManifest(stage)).includes('FCOS_ENABLE_NOMINATION_FILING=false'));
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: stage, phase: 'promote' }), /NOM_B_FILING_CLIENT_STAGE_ONLY/u);
  assert.throws(() => createManifest({ ...stageOptions, previous: NOM_B_DEVEE_POST_HK_LIVE }),
    /NOM_B_DISABLED_FILING_CLIENT_SCOPE_INVALID/u);
});
