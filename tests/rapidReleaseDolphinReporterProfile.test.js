import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, digest, targets, validateManifest } from '../scripts/lib/rapid-release/contract.mjs';
import { readStemFixedReporterPredecessor } from '../scripts/lib/rapid-release/monthly-office-reporter-lineage.mjs';
import {
  DOLPHIN_CONTROLLER_QUALIFICATION_ID, DOLPHIN_REPORTER_RELEASE, MONTHLY_OFFICE_REPORTER_RELEASE, STAFF_PAYMENT_REPORTER_PREDECESSOR,
  TRADE_FX_DEDICATED_REPORTER_PROFILE, appReporterReleaseForCandidate, assertTradeFxRuntimeContinuity,
  inheritsStemFixedReporter, isMonthlyOfficeReporterContinuation, monthlyOfficeWorkbookRecoveryReleaseId, requiresStaffPaymentStageBinding,
  tradeFxRuntimeProfileArgs, tradeFxRuntimeProfileBinding, validateTradeFxRuntimeProfile,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const pin = DOLPHIN_REPORTER_RELEASE;
const { reportingActorHash, reporterConfigDigest } = STAFF_PAYMENT_REPORTER_PREDECESSOR;
const manifest = createManifest({
  ...pin, controllerSha: 'c'.repeat(40), runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE,
  reportingActorHash, reporterConfigDigest,
  publicEnvironment: {
    VITE_SUPABASE_URL: 'https://' + targets().supabaseProject + '.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + 'a'.repeat(22),
  },
});

test('DOLPHIN inherits the STEM reporter with staff-payment reads bound to its own deployment', async () => {
  const manifestHash = validateManifest(manifest);
  assert.equal(appReporterReleaseForCandidate(manifest.candidate.sha), pin);
  assert.equal(inheritsStemFixedReporter(manifest), true);
  assert.equal(isMonthlyOfficeReporterContinuation(manifest), false);
  assert.equal(requiresStaffPaymentStageBinding(manifest), true);
  assert.equal(manifest.prerequisites, null);
  assert.equal(manifest.authorization.financialAuthority, false);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(manifest.selection.database, false);
  assert.throws(() => tradeFxRuntimeProfileArgs(manifest), /STAFF_PAYMENT_STAGE_MANIFEST_HASH_REQUIRED/u);
  const args = tradeFxRuntimeProfileArgs(manifest, manifestHash);
  for (const value of ['FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=true', 'FCOS_TRADE_FX_DEDICATED_REPORTER=true',
    'FCOS_STAFF_PAYMENT_MANIFEST_HASH=' + manifestHash, 'FCOS_STAFF_PAYMENT_WORKFLOW_SHA=' + manifest.controllerSha]) {
    assert.ok(args.includes(value), value);
  }
  const live = { tradeFxRuntimeDigest: '62dddf7376b406f190d6949da2e1795467efd29815efd896cd41bb24743c9853',
    tradeFxReporterDigest: '1684bb98a1dbe7b4fd34895f575409da8b1b8a52bc1e21108863a0abe314e000' };
  assert.deepEqual(tradeFxRuntimeProfileBinding(manifest), live);
  assert.throws(() => assertTradeFxRuntimeContinuity(manifest, { ...live, tradeFxReporterDigest: digest('other reporter') }),
    /TRADE_FX_ACTIVE_REPORTER_WOULD_BE_LOST/u);
  const github = { pages: async url => {
    assert.ok(url.includes('sha=' + pin.previous.sha));
    return [];
  } };
  await assert.rejects(readStemFixedReporterPredecessor({ github, manifest }), /STEM_FIXED_REPORTER_PREDECESSOR_UNVERIFIED/u);
});

test('DOLPHIN rejects drift in the application, live baseline, reporter, and affected checks', () => {
  const otherDigest = digest('drift');
  for (const change of [
    { releaseId: MONTHLY_OFFICE_REPORTER_RELEASE.releaseId }, { releaseId: monthlyOfficeWorkbookRecoveryReleaseId },
    ...Object.keys(pin.candidate).map(key => ({ candidate: { ...pin.candidate, [key]: otherDigest } })),
    ...Object.keys(pin.previous).map(key => ({ previous: { ...pin.previous, [key]: otherDigest } })),
    { paths: [...pin.paths, 'api/_variableCharges.js'] }, { paths: pin.paths.slice(1) },
    { paths: [...pin.paths.slice(1), pin.paths[1]] },
    { prerequisites: {} }, { reportingActorHash: otherDigest }, { reporterConfigDigest: otherDigest },
    ...['database', 'salesforce', 'normalRole', 'broad'].map(key => ({ selection: { ...manifest.selection, [key]: !manifest.selection[key] } })),
    ...['buyer_invoices', 'incoming_payments', 'cashflow_forecast'].map(id => ({
      selection: { ...manifest.selection, modules: manifest.selection.modules.filter(module => module !== id) },
    })),
  ]) assert.throws(() => validateTradeFxRuntimeProfile(manifest.runtimeProfile, { ...manifest, ...change }),
    /DOLPHIN_REPORTER_CONTINUITY_SCOPE_INVALID/u);
  assert.throws(() => validateTradeFxRuntimeProfile(undefined, { ...manifest, releaseId: 'another-release',
    reportingActorHash: undefined, reporterConfigDigest: undefined }), /DOLPHIN_REPORTER_CONTINUITY_SCOPE_INVALID/u);
});


test('handover qualifies the unchanged live workbook without admitting an ordinary release', () => {
  const input = {
    candidate: MONTHLY_OFFICE_REPORTER_RELEASE.candidate,
    previous: pin.previous,
    paths: [],
    releaseId: DOLPHIN_CONTROLLER_QUALIFICATION_ID,
    controllerSha: 'c'.repeat(40),
    publicEnvironment: manifest.build.publicEnvironment,
  };
  const qualification = createManifest(input);
  assert.ok(validateManifest(qualification));
  const live = tradeFxRuntimeProfileBinding(manifest);
  assert.throws(() => assertTradeFxRuntimeContinuity(qualification, live), /TRADE_FX_ACTIVE_/u);
  assert.throws(() => createManifest({ ...input, paths: ['src/components/payments/VariableCharges.jsx'] }),
    /DOLPHIN_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
  assert.throws(() => createManifest({ ...input, previous: { ...input.previous, deploymentId: 'dpl_other' } }),
    /DOLPHIN_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
});
