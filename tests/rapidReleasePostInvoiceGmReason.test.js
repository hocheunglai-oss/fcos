import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { canReadBackReleaseListMigration } from '../scripts/rapid-release.mjs';
import { createManifest, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import {
  applyReviewedPrerequisites, postInvoiceGmReasonMigration, readPostInvoiceGmReasonCatalog,
} from '../scripts/lib/rapid-release/post-invoice-gm-reason-adapter.mjs';
import {
  carriesTermsPilot, dedicatedReporterSchemaDigest, POST_INVOICE_GM_REASON_PREREQUISITES,
  POST_INVOICE_GM_REASON_RELEASE, STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const manifestInputs = {
  ...POST_INVOICE_GM_REASON_RELEASE,
  moduleInventory: [
    ...DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'xero_portal'),
    { id: 'terms_management', path: '/terms-management' },
  ],
  controllerSha: 'a'.repeat(40),
  prerequisites: POST_INVOICE_GM_REASON_PREREQUISITES,
  runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE,
  reportingActorHash: STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,
  reporterConfigDigest: STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest,
  publicEnvironment: {
    VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_pr555_test_key',
  },
};

test('post-invoice admission binds the exact candidate and requires original migration readback before alias promotion', () => {
  const manifest = createManifest(manifestInputs);
  assert.ok(carriesTermsPilot(manifest));
  assert.deepEqual(manifest.prerequisites.plan.migrations, [postInvoiceGmReasonMigration]);
  const hash = digest(manifest);
  const baseline = manifest.previous.schemaDigest;
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'stage', hash), baseline);
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'pre-prerequisites', hash), baseline);
  assert.throws(() => dedicatedReporterSchemaDigest(manifest, 'promote', hash), /SCHEMA_READBACK_REQUIRED/);
  const prerequisite = {
    outcome: 'applied',
    operationId: `${manifest.releaseId}-prerequisites`,
    result: {
      manifestHash: hash,
      passed: true,
      backwardCompatible: true,
      database: { readbackVerified: true, destructiveRollback: false, schemaDigest: 'f'.repeat(64) },
    },
  };
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'promote', hash, prerequisite), 'f'.repeat(64));

  assert.throws(() => createManifest({
    ...manifestInputs, paths: [...manifestInputs.paths, 'src/pages/Settings.jsx'].sort(),
  }), /POST_INVOICE_GM_REASON_REPORTER_SCOPE_INVALID/);
  const prerequisites = structuredClone(manifest.prerequisites);
  prerequisites.plan.migrations[0].digest = '0'.repeat(64);
  assert.throws(() => createManifest({ ...manifestInputs, prerequisites }), /POST_INVOICE_GM_REASON_REPORTER_SCOPE_INVALID/);
});

test('post-invoice migration cannot open a database writer during stage', async () => {
  const manifest = createManifest(manifestInputs);
  await assert.rejects(applyReviewedPrerequisites({
    manifest, plan: manifest.prerequisites.plan,
  }, { connect: () => assert.fail('stage attempted to open a writer') }),
  /POST_INVOICE_GM_REASON_MIGRATION_PROTECTED_WRITER_REQUIRED/);
});

test('uncertain post-invoice submission admits only readback of its original operation', () => {
  const manifest = createManifest(manifestInputs);
  const manifestHash = digest(manifest);
  const current = { ...manifest.previous, currentDeploymentId: manifest.previous.deploymentId };
  const staged = { id: 'dpl_PostInvoiceStage', sha: manifest.candidate.sha, buildId: manifest.build.buildId };
  const operationId = `${manifest.releaseId}-prerequisites`;
  const request = { planDigest: digest(manifest.prerequisites), candidateSha: manifest.candidate.sha };
  const journal = [
    ['approval.accepted', { nativeReviewVerified: true, reviewer: targets().account, environment: 'fcos-production-release',
      manifestHash, candidateSha: staged.sha, deploymentId: staged.id, buildId: staged.buildId,
      previousDeploymentId: current.currentDeploymentId }],
    ['prerequisites.intent', { operationId, requestHash: digest(request), request }],
    ['prerequisites.database_submitting', { operationId, operationDigest: digest({ manifestHash, operationId, request }) }],
  ];
  const records = journal.map(([event, data], sequence) => ({
    payload: { event, data, sequence, manifestHash, releaseId: manifest.releaseId },
  }));
  const recovery = { phase: 'pre-prerequisites', manifest, manifestHash, records, current, staged };
  assert.equal(canReadBackReleaseListMigration(recovery), true);
  assert.equal(canReadBackReleaseListMigration({ ...recovery, phase: 'promote' }), false);
  assert.equal(canReadBackReleaseListMigration({ ...recovery, records: records.slice(0, 2) }), false);
  const mismatched = structuredClone(records);
  mismatched[2].payload.data.operationDigest = '0'.repeat(64);
  assert.equal(canReadBackReleaseListMigration({ ...recovery, records: mismatched }), false);
});

test('post-invoice catalog verifies the installed preimage and rejects leaked execution grants', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table public.user_profiles(id uuid primary key, email text, active boolean, user_type text);
    create table public.collaboration_roles(user_id uuid, role text, active boolean);
  `);
  for (const file of [
    '20260807163729_ship_agent_final_charges.sql',
    '20260818145155_variable_charges_two_stage_cutover.sql',
    '20260904160812_variable_charge_resolution_optional_reference.sql',
  ]) {
    const sql = await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8');
    await db.exec(sql.replace('create extension if not exists pgcrypto;', ''));
  }
  assert.equal((await readPostInvoiceGmReasonCatalog(db)).state, 'baseline');
  await db.exec(`grant execute on function public.resolve_variable_charge_post_invoice_change(
    text,text,text,text,bigint,uuid,text,uuid,text,text
  ) to authenticated`);
  await assert.rejects(readPostInvoiceGmReasonCatalog(db), /POST_INVOICE_GM_REASON_MIGRATION_ROLE_OR_FUNCTION_DRIFT/);
});
