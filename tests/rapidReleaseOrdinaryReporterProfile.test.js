import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, validateManifest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import {
  assertTradeFxRuntimeContinuity, dedicatedReporterSchemaDigest, inheritsStemFixedReporter,
  isOrdinaryAppReporterContinuation, ordinaryAppReporterPaths, ordinaryAppReporterReleaseId,
  ORDINARY_REPORTER_QUALIFICATION_ID, RELEASE_LIST_REPORTER_RELEASE, ROUTINE_SPEED_LIVE,
  requireTradeFxRuntimeAdmission, requiresMonthlyOfficeWorkbookSmoke, requiresStaffPaymentStageBinding,
  STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE, tradeFxRuntimeProfileBinding,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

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
