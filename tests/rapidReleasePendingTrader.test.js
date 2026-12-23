import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createManifest, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { dashboardSelectedYearCandidate, dashboardSelectedYearLineageRecoveryId, reviewedRoutineReporterBlobs } from '../scripts/lib/rapid-release/routine-reporter-scope.mjs';
import { readVerifiedReporterPredecessor } from '../scripts/lib/rapid-release/monthly-office-reporter-lineage.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import { pendingTraderMigration, readPendingTraderCatalog } from '../scripts/lib/rapid-release/pending-trader-migration-adapter.mjs';
import {
  assertOutlookTermsPilotDeployment, carriesTermsPilot, dedicatedReporterSchemaDigest,
  PENDING_TRADER_LIVE, PENDING_TRADER_LIVE_SOURCE, PENDING_TRADER_PREREQUISITES, PENDING_TRADER_QUALIFICATION_ID, PENDING_TRADER_RELEASE,
  requireTradeFxRuntimeAdmission, STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE, tradeFxRuntimeProfileArgs,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const moduleInventory = [...DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'xero_portal'),
  { id: 'terms_management', path: '/terms-management' }];
const publicEnvironment = { VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only' };
const options = {
  ...PENDING_TRADER_RELEASE, moduleInventory, publicEnvironment, controllerSha: 'a'.repeat(40),
  runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE, prerequisites: PENDING_TRADER_PREREQUISITES,
  reportingActorHash: STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,
  reporterConfigDigest: STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest,
};

test('exact pending Trader release retains Terms and reporter through both schema phases', () => {
  const manifest = createManifest(options);
  const hash = digest(manifest);
  const baseline = PENDING_TRADER_LIVE.schemaDigest;
  assert.deepEqual(manifest.selection.modules, moduleInventory.map(({ id }) => id).sort());
  assert.equal(manifest.selection.database, true);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(carriesTermsPilot(manifest), true);
  const args = tradeFxRuntimeProfileArgs(manifest, hash);
  assert.ok(args.includes('FCOS_TERMS_MODE=pilot') && args.includes('FCOS_TRADE_FX_DEDICATED_REPORTER=true'));
  assertOutlookTermsPilotDeployment(manifest, { id: PENDING_TRADER_LIVE.deploymentId, env: ['FCOS_TERMS_MODE', 'FCOS_TERMS_MANAGER_SHA256'] });
  assert.throws(() => assertOutlookTermsPilotDeployment(manifest, {
    id: PENDING_TRADER_LIVE.deploymentId, env: [],
  }), /OUTLOOK_TERMS_PILOT_DEPLOYMENT_MISMATCH/);
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'stage', hash), baseline);
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'pre-prerequisites', hash), baseline);
  assert.throws(() => dedicatedReporterSchemaDigest(manifest, 'promote', hash), /SCHEMA_READBACK_REQUIRED/);
  const migrated = '0'.repeat(64);
  const result = { outcome: 'applied', operationId: manifest.releaseId + '-prerequisites', result: {
    manifestHash: hash, passed: true, backwardCompatible: true,
    database: { readbackVerified: true, destructiveRollback: false, schemaDigest: migrated },
  } };
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'promote', hash, result), migrated);
  assert.throws(() => dedicatedReporterSchemaDigest(manifest, 'promote', hash, {
    ...result, result: { ...result.result, database: { ...result.result.database, schemaDigest: baseline } },
  }), /SCHEMA_READBACK_REQUIRED/);
  assert.throws(() => createManifest({ ...options, previous: { ...options.previous, configurationDigest: '9'.repeat(64) } }), /PENDING_TRADER_REPORTER_SCOPE_INVALID/);
  assert.throws(() => createManifest({ ...options, prerequisites: { ...options.prerequisites, adapterDigest: '0'.repeat(64) } }), /PENDING_TRADER_REPORTER_SCOPE_INVALID/);
  assert.throws(() => createManifest({ ...options, paths: [...options.paths, 'src/pages/SettingsWorkspace.jsx'] }), /PENDING_TRADER_REPORTER_SCOPE_INVALID/);
  assert.throws(() => createManifest({ ...options, candidate: {
    ...options.candidate, sha: '9ace027e0f0d73026d398120835177b59179f1d2',
  } }), /PENDING_TRADER_REPORTER_SCOPE_INVALID/);
});

test('pending Trader controller qualification cannot enter ordinary staging/promotion', async () => {
  const input = { candidate: PENDING_TRADER_LIVE_SOURCE, previous: PENDING_TRADER_LIVE, publicEnvironment,
    paths: [], releaseId: PENDING_TRADER_QUALIFICATION_ID, controllerSha: 'a'.repeat(40) };
  assert.throws(() => createManifest(input), /PENDING_TRADER_QUALIFICATION_MODULES_INVALID/);
  const manifest = createManifest({ ...input, moduleInventory });
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'promote' }), /CONTROLLER_QUALIFICATION_ONLY/);
});

test('NOM B controller qualifies only against the complete live Pending Trader baseline', async () => {
  const { NOM_B_POST_PENDING_TRADER_LIVE: previous, NOM_B_POST_PENDING_TRADER_QUALIFICATION_ID: releaseId, NOM_B_CURRENT_PILOT_QUALIFICATION_ID } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const input = { candidate: PENDING_TRADER_RELEASE.candidate, previous, publicEnvironment, moduleInventory,
    paths: [], releaseId, controllerSha: 'a'.repeat(40) };
  const manifest = createManifest(input);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  for (const phase of ['stage', 'promote']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase }), /CONTROLLER_QUALIFICATION_ONLY/);
  }
  assert.throws(() => createManifest({ ...input, moduleInventory: moduleInventory.slice(1) }), /QUALIFICATION_MODULES_INVALID/);
  for (const key of ['schemaDigest', 'tradeFxReporterDigest', 'configurationDigest']) {
    assert.throws(() => createManifest({ ...input, previous: { ...previous, [key]: 'f'.repeat(64) } }), /QUALIFICATION_SCOPE_INVALID/);
  }
  assert.throws(() => createManifest({ ...input, paths: ['api/_pendingTraderAccess.js'] }), /QUALIFICATION_SCOPE_INVALID/);
  const { assertHandoverLiveBaseline } = await import('../scripts/lib/rapid-release/handover-adapter.mjs');
  const live = { id: previous.deploymentId, sha: previous.sha, tradeFxRuntimeDigest: previous.tradeFxRuntimeDigest,
    tradeFxReporterDigest: previous.tradeFxReporterDigest };
  const qualification = { plan: { previousProductionId: previous.deploymentId }, manifest, current: live };
  const pilot = createManifest({ ...input, releaseId: NOM_B_CURRENT_PILOT_QUALIFICATION_ID });
  assert.notEqual(pilot.releaseId, manifest.releaseId);
  await requireTradeFxRuntimeAdmission({ manifest: pilot, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: pilot, phase: 'promote' }), /CONTROLLER_QUALIFICATION_ONLY/);
  assert.throws(() => assertHandoverLiveBaseline({ ...qualification, manifest: pilot, current: { ...live, tradeFxRuntimeDigest: undefined } }),
    /HANDOVER_PRODUCTION_REPORTER_CHANGED/);
  assert.doesNotThrow(() => assertHandoverLiveBaseline(qualification));
  assert.throws(() => assertHandoverLiveBaseline({ ...qualification, current: { ...live, tradeFxReporterDigest: undefined } }),
    /HANDOVER_PRODUCTION_REPORTER_CHANGED/);
});

test('disabled NOM B filing controller has a separate journal identity and cannot promote or roll back', async () => {
  const { NOM_B_DISABLED_FILING_QUALIFICATION_ID: releaseId, NOM_B_SALESFORCE_PRODUCTION_QUALIFICATION_ID,
    NOM_B_POST_PENDING_TRADER_LIVE: previous } = await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const { collectRapidJournalState } = await import('../scripts/lib/rapid-release/handover-adapter.mjs');
  const input = { candidate: PENDING_TRADER_RELEASE.candidate, previous, publicEnvironment, moduleInventory,
    paths: [], controllerSha: 'a'.repeat(40) };
  const predecessor = createManifest({ ...input, releaseId: NOM_B_SALESFORCE_PRODUCTION_QUALIFICATION_ID });
  const manifest = createManifest({ ...input, releaseId });
  assert.notEqual(manifest.releaseId, predecessor.releaseId);
  const priorEntry = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: predecessor.releaseId,
    manifestHash: digest(predecessor), event: 'release.prepared', data: {}, sequence: 0, previousHash: null };
  const audit = await collectRapidJournalState({ manifest, actorIds: [1], pages: async () => [
    { creator: { id: 1 }, payload: { ...priorEntry, recordHash: digest(priorEntry) } },
  ] });
  assert.equal(audit.ignoredQualification.releaseId, releaseId);
  assert.equal(audit.unresolvedProduction, 0);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  for (const phase of ['stage', 'promote', 'rollback']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase }), /CONTROLLER_QUALIFICATION_ONLY/);
  }
  assert.throws(() => createManifest({ ...input, releaseId, previous: { ...previous, tradeFxReporterDigest: 'f'.repeat(64) } }),
    /QUALIFICATION_SCOPE_INVALID/);
});

test('selected-year controller qualification preserves live Pending Trader and permits handover staging only', async () => {
  const { DASHBOARD_SELECTED_YEAR_CONTROLLER_QUALIFICATION_ID: releaseId, NOM_B_POST_PENDING_TRADER_LIVE: previous } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const { assertHandoverLiveBaseline } = await import('../scripts/lib/rapid-release/handover-adapter.mjs');
  const input = { candidate: PENDING_TRADER_RELEASE.candidate, previous, publicEnvironment, moduleInventory,
    paths: [], releaseId, controllerSha: 'a'.repeat(40) };
  const manifest = createManifest(input);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  for (const phase of ['stage', 'promote', 'rollback']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase }), /CONTROLLER_QUALIFICATION_ONLY/);
  }
  assert.throws(() => createManifest({ ...input, previous: { ...previous, tradeFxReporterDigest: 'f'.repeat(64) } }),
    /QUALIFICATION_SCOPE_INVALID/);
  assert.throws(() => assertHandoverLiveBaseline({ plan: { previousProductionId: previous.deploymentId }, manifest,
    current: { id: previous.deploymentId, sha: previous.sha, tradeFxRuntimeDigest: previous.tradeFxRuntimeDigest } }),
  /HANDOVER_PRODUCTION_REPORTER_CHANGED/);
});

test('selected-year recovery admits only the reviewed app on the post-Pending-Trader baseline', async () => {
  const { isDashboardSelectedYearLineageRecovery, NOM_B_POST_PENDING_TRADER_LIVE: previous, tradeFxRuntimeProfileBinding } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const input = { ...options, previous, prerequisites: null, releaseId: dashboardSelectedYearLineageRecoveryId,
    paths: reviewedRoutineReporterBlobs['dashboard-selected-year'].map(([path]) => path),
    candidate: { sha: dashboardSelectedYearCandidate, sourceDigest: 'dc63919acc05b136a902c1528308a9c99f8f4ed77326352cb5fde7dccfe3b3b9',
      lockDigest: PENDING_TRADER_RELEASE.candidate.lockDigest } };
  const manifest = createManifest(input);
  assert.equal(isDashboardSelectedYearLineageRecovery(manifest), true);
  assert.equal(carriesTermsPilot(manifest), true);
  const args = tradeFxRuntimeProfileArgs(manifest, digest(manifest));
  assert.ok(args.includes('FCOS_TERMS_MODE=pilot'));
  assertOutlookTermsPilotDeployment(manifest, { id: previous.deploymentId, env: ['FCOS_TERMS_MODE', 'FCOS_TERMS_MANAGER_SHA256'] });
  assert.throws(() => assertOutlookTermsPilotDeployment(manifest, { id: previous.deploymentId, env: ['FCOS_TERMS_MODE'] }),
    /OUTLOOK_TERMS_PILOT_DEPLOYMENT_MISMATCH/);
  assert.throws(() => createManifest({ ...input, candidate: { ...input.candidate, sha: 'a'.repeat(40) } }),
    /DASHBOARD_SELECTED_YEAR_LINEAGE_SCOPE_INVALID/);
  assert.throws(() => createManifest({ ...input, previous: { ...previous, schemaDigest: '0'.repeat(64) } }),
    /DASHBOARD_SELECTED_YEAR_LINEAGE_SCOPE_INVALID/);
  assert.throws(() => createManifest({ ...input, paths: input.paths.slice(1) }), /DASHBOARD_SELECTED_YEAR_LINEAGE_SCOPE_INVALID/);
  const seen = [];
  const github = { pages: async route => { seen.push(route); return []; } };
  const current = { ...previous, currentDeploymentId: previous.deploymentId, observedAt: new Date().toISOString(),
    ...tradeFxRuntimeProfileBinding(manifest) };
  await assert.rejects(readVerifiedReporterPredecessor({ github, manifest, current }), /ORDINARY_APP_REPORTER_PREDECESSOR_UNVERIFIED/);
  assert.equal(seen.length, 1);
  assert.ok(seen[0].includes(previous.sha));
});

test('pending grant adapter digest and secret projection jointly bind only the new migration', async () => {
  const load = name => readFile(new URL('../' + name, import.meta.url), 'utf8');
  const registry = JSON.parse(await load('config/rapid-release-adapters.json'));
  const entry = registry.adapters.find(adapter => adapter.id === 'pending-trader-migration');
  const workflow = await load('.github/workflows/fcos-rapid-release.yml');
  assert.equal(entry.status, 'qualified');
  assert.equal(entry.databaseWrite, true);
  assert.equal(entry.salesforce, false);
  assert.equal(entry.sourceDigest, digest(await load(entry.path)));
  assert.equal(entry.sourceDigest, PENDING_TRADER_PREREQUISITES.adapterDigest);
  assert.deepEqual(PENDING_TRADER_PREREQUISITES.plan.migrations, [pendingTraderMigration]);
  const [beforeLive, goLive] = workflow.split('  go-live:\n');
  assert.doesNotMatch(beforeLive, /FCOS_RAPID_PENDING_TRADER_.*TOKEN/);
  for (const name of ['DB_ACCESS_TOKEN', 'GH_OWNER_TOKEN']) {
    const binding = goLive.split('\n').find(line => line.includes('FCOS_RAPID_PENDING_TRADER_' + name));
    assert.ok(binding.includes("prerequisites.adapter == 'pending-trader-migration'")
      && binding.includes("prerequisites.adapterDigest == '" + entry.sourceDigest + "'"));
  }
});

test('pending grant catalog rejects missing dependencies and partial provider application', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create table public.user_profiles(id uuid primary key);
      create table public.fcos_external_identity_links(id uuid primary key);
      create table public.fcos_external_identity_sessions(id uuid primary key);
      create table public.user_permission_groups(id uuid primary key);
      create table public.permission_groups(id text,label text,is_system bool,is_legacy bool);
      create function public.fcos_assert_access_administrator(uuid) returns void language sql as 'select';`);
    await assert.rejects(readPendingTraderCatalog(db), /DEPENDENCY_DRIFT/);
    await db.exec("insert into public.permission_groups values('operations','Trader',true,false)");
    assert.equal((await readPendingTraderCatalog(db)).state, 'baseline');
    await db.exec('create role service_role; create role anon; create role authenticated; create table public.fcos_pending_trader_grants(id uuid)');
    await assert.rejects(readPendingTraderCatalog(db), /CATALOG_DRIFT/);
  } finally { await db.close(); }
});

test('pending Trader catalog measures PostgreSQL volatility along with function bodies', async () => {
  const db = {
    query: async (sql, [names]) => {
      assert.match(sql, /encode\(sha256\(convert_to\(p\.prosrc,'UTF8'\)\),'hex'\),p\.provolatile::text/);
      assert.deepEqual(names.filter(name => name.endsWith('_identities')), [
        'fcos_pending_trader_admin_identities', 'fcos_pending_trader_reporting_identities',
      ]);
      return { rows: [{ dependencies: true, grantTable: null, functions: [] }] };
    },
  };
  assert.equal((await readPendingTraderCatalog(db)).state, 'baseline');
});

test('DEVEE rollback owner handover qualifies only the verified Dashboard baseline', async () => {
  const { NOM_B_DEVEE_ROLLBACK_DASHBOARD_SOURCE: candidate, NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE: previous,
    NOM_B_DEVEE_ROLLBACK_AFTER_DASHBOARD_QUALIFICATION_ID: releaseId } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const input = { candidate, previous, publicEnvironment, moduleInventory, paths: [], releaseId,
    controllerSha: 'c'.repeat(40) };
  const manifest = createManifest(input);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  for (const phase of ['stage', 'promote']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase }), /CONTROLLER_QUALIFICATION_ONLY/);
  }
  assert.throws(() => createManifest({ ...input, candidate: PENDING_TRADER_RELEASE.candidate }), /QUALIFICATION_SCOPE_INVALID/);
  assert.throws(() => createManifest({ ...input, previous: { ...previous, deploymentId: 'dpl_Different' } }),
    /QUALIFICATION_SCOPE_INVALID/);
});
