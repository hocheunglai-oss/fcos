import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, targets, validateManifest } from '../scripts/lib/rapid-release/contract.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import { readVerifiedReporterPredecessor } from '../scripts/lib/rapid-release/monthly-office-reporter-lineage.mjs';
import {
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
const input = { ...common, ...DASHBOARD_CLEAR_RELEASE, reportingActorHash, reporterConfigDigest,
  runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE };

test('Dashboard controller qualification binds only the unchanged weekly build', async () => {
  const options = { ...common, previous: input.previous, candidate: WEEKLY_OUTCOME_RELEASE.candidate,
    paths: [], releaseId: DASHBOARD_CLEAR_QUALIFICATION_ID };
  const manifest = createManifest(options);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  for (const phase of ['stage', 'production']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase }), /QUALIFICATION_ONLY/);
  }
  assert.throws(() => createManifest({ ...options, candidate: input.candidate }));
  assert.throws(() => createManifest({ ...options, paths: input.paths }));
  assert.throws(() => createManifest({ ...options, moduleInventory: common.moduleInventory.slice(1) }), /REGISTRY_INVALID/);
});

test('Dashboard selection retains signed staff, workbook, weekly and Release List verification', () => {
  const m = createManifest(input);
  assert.equal(validateManifest(m).length, 64);
  assert.equal(isDashboardClearContinuation(m), true);
  assert.equal(isWeeklyOutcomeContinuation(m), false);
  for (const needed of [requiresWeeklyOutcomeSmoke, requiresStaffPaymentStageBinding,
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
  assert.equal(allowed(true, 'missingNomBWeeklySnapshot'), true);
  assert.equal(allowed(false, 'missingNomBWeeklySnapshot'), false);
  assert.equal(allowed(true, 'missingNomBWeeklySnapshot', '{"action":"send"}'), false);
  assert.equal(allowed(true, 'missingNomBWeeklyCron'), false);
});

test('Dashboard release refuses unrelated source, lock, actor, environment, scope or role changes', () => {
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

test('an invented weekly completion cannot advance Dashboard lineage', async () => {
  const manifest = createManifest(input);
  const current = { ...manifest.previous, currentDeploymentId: manifest.previous.deploymentId,
    observedAt: new Date().toISOString(), ...tradeFxRuntimeProfileBinding(manifest) };
  let calls = 0;
  const github = { pages: async () => {
    calls++;
    return ['release.prepared', 'promote.result', 'live.passed', 'release.complete'].map((event, sequence) => ({
      id: sequence + 1, payload: { event, sequence, releaseId: WEEKLY_OUTCOME_RELEASE.releaseId,
        manifestHash: 'a'.repeat(64), data: { deploymentId: current.deploymentId } },
    }));
  } };
  await assert.rejects(readVerifiedReporterPredecessor({ github, manifest, current }), /ORDINARY_APP_REPORTER_PREDECESSOR_UNVERIFIED/);
  assert.equal(calls, 1);
});
