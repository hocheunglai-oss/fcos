import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, validateManifest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import {
  AUTOMATION_REPORTER_RELEASE, BACKLOG_APP_QUALIFICATION_ID, BACKLOG_APP_REPORTER_RELEASE,
  dedicatedReporterSchemaDigest, isBacklogAppReporterContinuation, isReleaseListReporterContinuation,
  requireTradeFxRuntimeAdmission, requiresMonthlyOfficeWorkbookSmoke, requiresReleaseListSmoke,
  requiresStaffPaymentStageBinding, STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const { reportingActorHash, reporterConfigDigest } = STAFF_PAYMENT_REPORTER_PREDECESSOR;
const common = {
  controllerSha: 'a'.repeat(40),
  publicEnvironment: { VITE_SUPABASE_URL: 'https://' + targets().supabaseProject + '.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only' },
  moduleInventory: DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'xero_portal'),
};
const input = { ...common, ...BACKLOG_APP_REPORTER_RELEASE, reportingActorHash, reporterConfigDigest,
  runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE };

test('backlog controller qualifies the unchanged live source only', async () => {
  const options = { ...common, previous: input.previous, candidate: AUTOMATION_REPORTER_RELEASE.candidate,
    paths: [], releaseId: BACKLOG_APP_QUALIFICATION_ID };
  const manifest = createManifest(options);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  for (const phase of ['stage', 'production']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase }), /QUALIFICATION_ONLY/);
  }
  assert.throws(() => createManifest({ ...options, candidate: input.candidate }));
  assert.throws(() => createManifest({ ...options, paths: input.paths }));
});

test('lock transition retains all authenticated checks and Release List smoke without migration', () => {
  const manifest = createManifest(input);
  assert.equal(validateManifest(manifest).length, 64);
  assert.equal(isBacklogAppReporterContinuation(manifest), true);
  assert.equal(isReleaseListReporterContinuation(manifest), false);
  assert.equal(requiresReleaseListSmoke(manifest, false), true);
  assert.equal(requiresMonthlyOfficeWorkbookSmoke(manifest), true);
  assert.equal(requiresStaffPaymentStageBinding(manifest), true);
  assert.equal(manifest.selection.modules.length, 17);
  assert.equal(manifest.selection.normalRole, true);
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(manifest.prerequisites, null);
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'promote'), input.previous.schemaDigest);
});

test('backlog refuses drift in release source, actor, active environment, module coverage and scope', () => {
  const { candidate, previous, paths } = input;
  for (const changes of [
    { releaseId: input.releaseId + '-other' }, { runtimeProfile: undefined },
    { reportingActorHash: 'c'.repeat(64) }, { reporterConfigDigest: 'b'.repeat(64) },
    ...Object.keys(candidate).map(key => ({ candidate: { ...candidate, [key]: 'b'.repeat(candidate[key].length) } })),
    ...Object.keys(previous).map(key => ({ previous: { ...previous, [key]: 'e'.repeat(previous[key].length) } })),
    { paths: paths.slice(1) }, { paths: [...paths, paths[0]] }, { paths: [...paths, 'api/other.js'] },
    { moduleInventory: common.moduleInventory.slice(1) }, { prerequisites: { adapter: 'release-list-migration' } },
  ]) assert.throws(() => createManifest({ ...input, ...changes }), JSON.stringify(changes));
});
