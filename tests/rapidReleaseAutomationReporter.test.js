import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createManifest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import {
  AUTOMATION_QUALIFICATION_ID, AUTOMATION_LIVE_SOURCE, AUTOMATION_MIGRATION_PIN,
  AUTOMATION_REPORTER_RELEASE, STAFF_PAYMENT_REPORTER_PREDECESSOR,
  TRADE_FX_DEDICATED_REPORTER_PROFILE, isReleaseListControllerQualification,
  isReleaseListReporterContinuation, requiresStaffPaymentStageBinding, requiresMonthlyOfficeWorkbookSmoke,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const publicEnvironment = {
  VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only',
};
const controllerSha = 'a'.repeat(40);
const { adapter, adapterDigest, migrationPath, migrationDigest } = AUTOMATION_MIGRATION_PIN;
const migration = { path: migrationPath, digest: migrationDigest };
const prerequisites = { adapter, adapterDigest, plan: { migrations: [migration] } };
const { reportingActorHash, reporterConfigDigest } = STAFF_PAYMENT_REPORTER_PREDECESSOR;
const input = { ...AUTOMATION_REPORTER_RELEASE, controllerSha, publicEnvironment, prerequisites,
  runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE, reportingActorHash, reporterConfigDigest };

test('automation handover qualifies only the unchanged Markets deployment', () => {
  const qualification = { releaseId: AUTOMATION_QUALIFICATION_ID, controllerSha, publicEnvironment,
    candidate: AUTOMATION_LIVE_SOURCE, paths: [], previous: input.previous };
  assert.ok(isReleaseListControllerQualification(createManifest(qualification)));
  assert.throws(() => createManifest({ ...qualification, candidate: input.candidate }));
  assert.throws(() => createManifest({ ...qualification, prerequisites }));
});

test('automation binds only the registered database adapter and preserves reporter checks', () => {
  const manifest = createManifest(input);
  const registry = JSON.parse(readFileSync('config/rapid-release-adapters.json')).adapters.filter(row => row.id === adapter);
  assert.equal(registry.length, 1);
  assert.equal(registry[0].sourceDigest, adapterDigest);
  assert.equal(createHash('sha256').update(readFileSync(registry[0].path)).digest('hex'), adapterDigest);
  assert.equal(manifest.selection.salesforce, false);
  assert.ok(manifest.selection.database && manifest.selection.normalRole);
  assert.ok(isReleaseListReporterContinuation(manifest));
  assert.ok(requiresStaffPaymentStageBinding(manifest));
  assert.ok(requiresMonthlyOfficeWorkbookSmoke(manifest));
  for (const change of [
    { candidate: { ...input.candidate, sourceDigest: 'e'.repeat(64) } },
    { previous: { ...input.previous, deploymentId: 'dpl_different' } },
    { reporterConfigDigest: 'e'.repeat(64) },
    { paths: input.paths.slice(1) },
    { prerequisites: null },
    { prerequisites: { ...prerequisites, adapterDigest: 'e'.repeat(64) } },
    { prerequisites: { ...prerequisites, plan: { migrations: [{ ...migration, digest: 'e'.repeat(64) }] } } },
    { prerequisites: { ...prerequisites, plan: { migrations: [migration, migration] } } },
  ]) assert.throws(() => createManifest({ ...input, ...change }));
});
