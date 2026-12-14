import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, targets, validateManifest } from '../scripts/lib/rapid-release/contract.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import { readVerifiedReporterPredecessor } from '../scripts/lib/rapid-release/monthly-office-reporter-lineage.mjs';
import {
  REVIEWED_ROSTER_QUALIFICATION_ID, REVIEWED_ROSTER_RELEASE, isReviewedRosterContinuation,
  ROUTINE_APP_HANDOVER_BASELINE, ROUTINE_APP_HANDOVER_QUALIFICATION_ID,
  FIXED_EXTRA_COST_QUALIFICATION_ID, FIXED_EXTRA_COST_RELEASE, isFixedExtraCostContinuation,
  DIRECT_FILING_QUALIFICATION_ID, DIRECT_FILING_RELEASE, isDirectFilingContinuation,
  WEEKLY_CUTOFF_QUALIFICATION_ID, WEEKLY_CUTOFF_RELEASE, isWeeklyCutoffContinuation,
  BUYER_SCOPE_QUALIFICATION_ID, BUYER_SCOPE_RELEASE, isBuyerScopeContinuation,
  WEEKLY_COVERAGE_QUALIFICATION_ID, WEEKLY_COVERAGE_RELEASE, isWeeklyCoverageContinuation,
  DASHBOARD_CLEAR_QUALIFICATION_ID, DASHBOARD_CLEAR_RELEASE, WEEKLY_OUTCOME_RELEASE,
  isDashboardClearContinuation, isWeeklyOutcomeContinuation, requireTradeFxRuntimeAdmission,
  requiresMonthlyOfficeWorkbookSmoke, requiresReleaseListSmoke, requiresStaffPaymentStageBinding,
  requiresWeeklyOutcomeSmoke, STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE,
  tradeFxRuntimeProfileBinding,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';
import { stagedBrowserRequestAllowed } from '../scripts/lib/rapid-release/smoke.mjs';

const common = {
  controllerSha: 'a'.repeat(40),
  publicEnvironment: { VITE_SUPABASE_URL: 'https://' + targets().supabaseProject + '.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only' },
  moduleInventory: DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'xero_portal'),
};
const { reportingActorHash, reporterConfigDigest } = STAFF_PAYMENT_REPORTER_PREDECESSOR;
for (const [name, release, prior, qualification, matches] of [
  ['Reviewed roster', REVIEWED_ROSTER_RELEASE, FIXED_EXTRA_COST_RELEASE, REVIEWED_ROSTER_QUALIFICATION_ID, isReviewedRosterContinuation],
  ['Fixed extra costs', FIXED_EXTRA_COST_RELEASE, DIRECT_FILING_RELEASE, FIXED_EXTRA_COST_QUALIFICATION_ID, isFixedExtraCostContinuation],
  ['Direct filing', DIRECT_FILING_RELEASE, WEEKLY_CUTOFF_RELEASE, DIRECT_FILING_QUALIFICATION_ID, isDirectFilingContinuation],
  ['Weekly cutoff', WEEKLY_CUTOFF_RELEASE, BUYER_SCOPE_RELEASE, WEEKLY_CUTOFF_QUALIFICATION_ID, isWeeklyCutoffContinuation],
  ['Buyer scope', BUYER_SCOPE_RELEASE, WEEKLY_COVERAGE_RELEASE, BUYER_SCOPE_QUALIFICATION_ID, isBuyerScopeContinuation],
  ['Dashboard', DASHBOARD_CLEAR_RELEASE, WEEKLY_OUTCOME_RELEASE, DASHBOARD_CLEAR_QUALIFICATION_ID, isDashboardClearContinuation],
  ['Weekly coverage', WEEKLY_COVERAGE_RELEASE, DASHBOARD_CLEAR_RELEASE, WEEKLY_COVERAGE_QUALIFICATION_ID, isWeeklyCoverageContinuation],
]) {
  const input = { ...common, ...release, reportingActorHash, reporterConfigDigest,
    runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE };

  test(name + " qualification binds only the unchanged predecessor", async () => {
    const options = { ...common, previous: input.previous, candidate: prior.candidate,
      paths: [], releaseId: qualification };
    const manifest = createManifest(options);
    await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
    for (const phase of ['stage', 'production']) {
      await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase }), /QUALIFICATION_ONLY/);
    }
    assert.throws(() => createManifest({ ...options, candidate: input.candidate }));
    assert.throws(() => createManifest({ ...options, paths: input.paths }));
    assert.throws(() => createManifest({ ...options, moduleInventory: common.moduleInventory.slice(1) }), /REGISTRY_INVALID/);
  });

  test(name + ' selection retains signed staff, workbook, weekly and Release List verification', () => {
    const m = createManifest(input);
    assert.equal(validateManifest(m).length, 64);
    assert.equal(matches(m), true);
    assert.equal(isWeeklyOutcomeContinuation(m), false);
    for (const needed of [requiresStaffPaymentStageBinding,
      requiresMonthlyOfficeWorkbookSmoke, requiresReleaseListSmoke]) assert.equal(needed(m), true);
    assert.equal(m.selection.modules.length, 17);
    assert.equal(m.selection.normalRole, true);
    assert.equal(m.selection.database, false);
    assert.equal(m.selection.salesforce, false);
    assert.equal(m.prerequisites, null);
    const origin = 'https://candidate.example.com';
    const allowed = (normal, name, body = '{}') => stagedBrowserRequestAllowed({
      url: () => origin + '/api/functions/' + name, method: () => 'POST',
      resourceType: () => 'fetch', postData: () => body, headers: () => ({}),
    }, { origin, normal, manifest: m });
    assert.equal(requiresWeeklyOutcomeSmoke(m), release !== FIXED_EXTRA_COST_RELEASE);
    assert.equal(allowed(true, 'missingNomBWeeklySnapshot'), release !== FIXED_EXTRA_COST_RELEASE);
    assert.equal(allowed(false, 'missingNomBWeeklySnapshot'), false);
    assert.equal(allowed(true, 'missingNomBWeeklySnapshot', '{"action":"send"}'), false);
    assert.equal(allowed(true, 'missingNomBWeeklyCron'), false);
  });

  test(name + ' release refuses unrelated source, lock, actor, environment, scope or role changes', () => {
    const { candidate, previous, paths } = input;
    for (const changes of [
      { releaseId: input.releaseId + '-other' }, { runtimeProfile: undefined },
      { reportingActorHash: 'c'.repeat(64) }, { reporterConfigDigest: 'b'.repeat(64) },
      ...Object.keys(candidate).map(key => ({ candidate: { ...candidate, [key]: 'b'.repeat(candidate[key].length) } })),
      ...Object.keys(previous).map(key => ({ previous: { ...previous, [key]: 'e'.repeat(previous[key].length) } })),
      { paths: paths.slice(1) }, { paths: [...paths, paths[0]] }, { paths: [...paths, 'api/other.js'] },
      { moduleInventory: common.moduleInventory.map(m => m.id === 'dashboard' ? { ...m, path: '/other' } : m) },
      { moduleInventory: common.moduleInventory.slice(1) }, { prerequisites: { adapter: 'release-list-migration' } },
    ]) assert.throws(() => createManifest({ ...input, ...changes }), JSON.stringify(changes));
  });

  test(name + ' refuses an invented predecessor completion', async () => {
    const manifest = createManifest(input);
    const current = { ...manifest.previous, currentDeploymentId: manifest.previous.deploymentId,
      observedAt: new Date().toISOString(), ...tradeFxRuntimeProfileBinding(manifest) };
    let calls = 0;
    const github = { pages: async () => {
      calls++;
      return ['release.prepared', 'promote.result', 'live.passed', 'release.complete'].map((event, sequence) => ({
        id: sequence + 1, payload: { event, sequence, releaseId: prior.releaseId,
          manifestHash: 'a'.repeat(64), data: { deploymentId: current.deploymentId } },
      }));
    } };
    await assert.rejects(readVerifiedReporterPredecessor({ github, manifest, current }), /ORDINARY_APP_REPORTER_PREDECESSOR_UNVERIFIED/);
    assert.equal(calls, 1);
  });
}

test('weekly cutoff requires each reviewed path and refuses same-size substitutions', () => {
  const release = WEEKLY_CUTOFF_RELEASE;
  const input = { ...common, ...release, reportingActorHash, reporterConfigDigest,
    runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE };
  assert.equal(release.paths.length, 17);
  assert.equal(new Set(release.paths).size, release.paths.length);
  assert.ok(release.paths.includes('vercel.json'));
  assert.ok(release.paths.includes('api/_missingNomBWeekly.js'));
  for (const path of release.paths) {
    const remainder = release.paths.filter(value => value !== path);
    assert.throws(() => createManifest({ ...input, paths: remainder }));
    assert.throws(() => createManifest({ ...input, paths: [...remainder, 'api/_missingNomB.js'] }));
  }
  assert.throws(() => createManifest({ ...input, previous: BUYER_SCOPE_RELEASE.previous }));
});

test('direct filing requires each reviewed path and refuses same-size substitutions', () => {
  const release = DIRECT_FILING_RELEASE;
  const input = { ...common, ...release, reportingActorHash, reporterConfigDigest,
    runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE };
  assert.equal(release.paths.length, 3);
  assert.equal(new Set(release.paths).size, release.paths.length);
  assert.deepEqual(release.paths, ['api/_missingNomBWeekly.js', 'tests/missingNomBWeekly.test.js', 'tests/nomBDirectFiling.test.js']);
  assert.ok(release.paths.includes('api/_missingNomBWeekly.js'));
  for (const path of release.paths) {
    const remainder = release.paths.filter(value => value !== path);
    assert.throws(() => createManifest({ ...input, paths: remainder }));
    assert.throws(() => createManifest({ ...input, paths: [...remainder, 'api/_missingNomB.js'] }));
  }
  assert.throws(() => createManifest({ ...input, previous: WEEKLY_CUTOFF_RELEASE.previous }));
});

test('fixed extra cost witness admits only the pinned STEM route and bounded activity read', () => {
  const manifest = createManifest({ ...common, ...FIXED_EXTRA_COST_RELEASE, reportingActorHash,
    reporterConfigDigest, runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE });
  const origin = 'https://candidate.example.com';
  const allowed = (normal, path, { method = 'GET', body = null, profile = manifest } = {}) =>
    stagedBrowserRequestAllowed({
      url: () => origin + path, method: () => method, resourceType: () => body ? 'fetch' : 'document',
      postData: () => body && JSON.stringify(body), headers: () => ({}),
    }, { origin, normal, manifest: profile });
  const stemId = 'a0Hfu00000Ms9KzEAJ';
  assert.equal(allowed(true, '/stems/' + stemId), true);
  assert.equal(allowed(false, '/stems/' + stemId), false);
  assert.equal(allowed(true, '/stems/' + stemId + '?ignore=1'), false);
  assert.equal(allowed(true, '/stems/a0Hfu00000JNonZEAT'), false);
  assert.equal(allowed(true, '/stems/' + stemId, { profile: {} }), false);
  const activity = '/api/functions/stemWorkspaceActivity';
  assert.equal(allowed(true, activity, { method: 'POST', body: { stemId } }), true);
  assert.equal(allowed(false, activity, { method: 'POST', body: { stemId } }), false);
  assert.equal(allowed(true, activity, { method: 'POST', body: { stemId, action: 'update' } }), false);
  assert.equal(allowed(true, activity, { method: 'POST', body: { stemId: 'a0Hfu00000JNonZEAT' } }), false);
  assert.equal(allowed(true, '/api/functions/collaborationCreate', { method: 'POST', body: { stemId } }), false);
});

test('reviewed roster requires each reviewed path and refuses same-size substitutions', () => {
  const release = REVIEWED_ROSTER_RELEASE;
  const input = { ...common, ...release, reportingActorHash, reporterConfigDigest,
    runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE };
  assert.equal(release.paths.length, 3);
  assert.equal(new Set(release.paths).size, release.paths.length);
  assert.deepEqual(release.paths, ['api/_missingNomBWeekly.js', 'docs/missing-nom-b-weekly.md', 'tests/missingNomBWeekly.test.js']);
  assert.ok(release.paths.includes('api/_missingNomBWeekly.js'));
  for (const path of release.paths) {
    const remainder = release.paths.filter(value => value !== path);
    assert.throws(() => createManifest({ ...input, paths: remainder }));
    assert.throws(() => createManifest({ ...input, paths: [...remainder, 'api/_missingNomB.js'] }));
  }
  assert.throws(() => createManifest({ ...input, previous: FIXED_EXTRA_COST_RELEASE.previous }));
});


test('reviewed weekly smoke cannot inherit the fixed-charge desktop path, request a write, or open historical reports using a supplied date', () => {
  const manifest = createManifest({ ...common, ...REVIEWED_ROSTER_RELEASE, reportingActorHash,
    reporterConfigDigest, runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE });
  const origin = 'https://candidate.example.com';
  const allowed = (path, body, normal = true, headers = {}) => stagedBrowserRequestAllowed({
    url: () => origin + path, method: () => body ? 'POST' : 'GET', resourceType: () => body ? 'fetch' : 'document',
    postData: () => body && JSON.stringify(body), headers: () => headers,
  }, { origin, normal, manifest });
  const snapshot = '/api/functions/missingNomBWeeklySnapshot';
  const page = '/missing-nom-b/weekly';
  const stemId = 'a0Hfu00000Ms9KzEAJ';
  assert.equal(allowed(page), true);
  assert.equal(allowed(snapshot, {}), true);
  for (const normal of [true, false]) {
    assert.equal(allowed('/stems/' + stemId, null, normal), false);
    assert.equal(allowed('/api/functions/stemWorkspaceActivity', { stemId }, normal), false);
    assert.equal(allowed(page + '?week=2026-12-14', null, normal), false);
    assert.equal(allowed(snapshot, { week: '2026-12-14' }, normal), false);
    assert.equal(allowed(snapshot, {}, normal, { 'x-fcos-function-name': 'missingNomBWeeklyCron' }), false);
    assert.equal(allowed('/api/functions/missingNomBWeeklyCron', {}, normal), false);
  }
  assert.equal(allowed(page, null, false), false);
  assert.equal(allowed(snapshot, {}, false), false);
});


test('routine app controller handover qualifies only the exact unchanged Nom B build', async () => {
  const options = { ...common, releaseId: ROUTINE_APP_HANDOVER_QUALIFICATION_ID,
    candidate: REVIEWED_ROSTER_RELEASE.candidate, previous: ROUTINE_APP_HANDOVER_BASELINE, paths: [] };
  const manifest = createManifest(options);
  assert.deepEqual(manifest.candidate, REVIEWED_ROSTER_RELEASE.candidate);
  assert.equal(manifest.previous.sha, manifest.candidate.sha);
  assert.equal(validateManifest(manifest).length, 64);
  assert.deepEqual([manifest.selection.salesforce, manifest.selection.database, manifest.selection.broad, manifest.prerequisites],
    [false, false, false, null]);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });

  for (const phase of ['stage', 'promote', 'reporting-readiness']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase }), /QUALIFICATION_ONLY/u);
  }

  for (const previous of [REVIEWED_ROSTER_RELEASE.previous,
    { ...options.previous, deploymentId: 'dpl_OtherNomBDeployment' },
    { ...options.previous, schemaDigest: 'f'.repeat(64) },
    { ...options.previous, configurationDigest: 'f'.repeat(64) }]) {
    assert.throws(() => createManifest({ ...options, previous }), /ROUTINE_APP_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
  }
  for (const candidate of [FIXED_EXTRA_COST_RELEASE.candidate,
    { ...options.candidate, sourceDigest: 'f'.repeat(64) },
    { ...options.candidate, lockDigest: 'f'.repeat(64) }]) {
    assert.throws(() => createManifest({ ...options, candidate }), /ROUTINE_APP_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
  }
  assert.throws(() => createManifest({ ...options, paths: ['api/_missingNomB.js'] }),
    /ROUTINE_APP_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
  assert.throws(() => createManifest({ ...options, moduleInventory: DEFAULT_MODULE_INVENTORY }),
    /DASHBOARD_CLEAR_REGISTRY_INVALID/u);
  assert.throws(() => createManifest({ ...options, releaseId: 'rapid-b1471db205ca-unreviewed-qualification' }),
    /BACKLOG_APP_REPORTER_CONTINUITY_SCOPE_INVALID/u);
});
