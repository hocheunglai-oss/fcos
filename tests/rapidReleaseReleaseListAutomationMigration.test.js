import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { SCHEMA_FINGERPRINT_SQL } from '../scripts/lib/rapid-release/compatibility.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import {
  applyReviewedPrerequisites, readReleaseListAutomationCatalog, releaseListAutomationMigration, runReleaseListAutomationMigration,
} from '../scripts/lib/rapid-release/release-list-automation-migration-adapter.mjs';
import { releaseListMigration } from '../scripts/lib/rapid-release/release-list-migration-adapter.mjs';

// Exact fixture from the reviewed migration, including its trailing newline.
const sql = String.raw`-- Additive. Existing targets and append-only QAT decisions stay intact.
alter table public.fcos_release_list_entries
  add column test_steps text not null default '' check (length(test_steps) <= 2000),
  add column test_stem_id text check (test_stem_id ~ '^a0H[a-zA-Z0-9]{15}$'),
  add column tester_label text not null default '' check (length(tester_label) <= 120);

-- The first pass overlaps installation by 15 minutes. Never import all historical deployments.
create table public.fcos_release_list_sync (
  singleton boolean primary key default true check (singleton),
  checked_through timestamptz not null default clock_timestamp()
);
alter table public.fcos_release_list_sync enable row level security;
revoke all on public.fcos_release_list_sync from public, anon, authenticated, service_role;
grant select, update (checked_through) on public.fcos_release_list_sync to service_role;
insert into public.fcos_release_list_sync (singleton) values (true);
`;
const seedId = '1fd2548c-8936-4e44-bbb8-c323b85ea5e8';
const revision = 'a'.repeat(40);
const catalogMismatch = { code: 'RELEASE_LIST_AUTOMATION_CATALOG_MISMATCH' };

async function withReleaseList(callback) {
  const engine = new PGlite();
  try {
    const original = await readFile(new URL('./fixtures/rapid-release-release-list-migration.sql', import.meta.url));
    assert.equal(digest(original), releaseListMigration.digest);
    assert.equal(digest(sql), releaseListAutomationMigration.digest);
    await engine.exec(`create role anon; create role authenticated; create role service_role;
      create table public.permission_access_catalog(id text primary key, kind text not null);
      create schema supabase_migrations;
      create table supabase_migrations.schema_migrations(
        version text primary key, name text not null, idempotency_key text not null unique, statements text[] not null)`);
    await engine.exec(original.toString());
    // Match the driver's simple-query behavior for reviewed batches and its COMMIT tag.
    await callback({ async query(statement, parameters) {
      if (parameters) return engine.query(statement, parameters);
      const results = await engine.exec(statement);
      return { ...results.at(-1), command: statement === 'commit' ? 'COMMIT' : undefined };
    } });
  } finally {
    await engine.close();
  }
}

test('additive migration preserves the existing entry and acceptance, and recovers its exact ledger write', async () => {
  await withReleaseList(async db => {
    await db.query(`update public.fcos_release_list_entries set title='Updated existing release',
      targets=$2, updated_by='system sync' where id=$1`, [seedId, JSON.stringify([{ target: 'salesforce', revision }])]);
    const { rows: [before] } = await db.query('select * from public.fcos_release_list_entries where id=$1', [seedId]);
    const { rows: acceptances } = await db.query(`select * from public.fcos_release_list_submit_acceptance(
      $1,'salesforce',$2,$3,'reviewer','accepted','prior QAT proof',$4)`, [seedId, revision, 'b'.repeat(64), before.updated_at]);
    assert.equal(acceptances.length, 1);

    const { rows: [{ digest: baselineSchemaDigest }] } = await db.query(SCHEMA_FINGERPRINT_SQL);
    let authorizations = 0;
    const operation = { db, migrationBytes: [Buffer.from(sql)], operationDigest: 'c'.repeat(64), baselineSchemaDigest,
      assertConnection: async () => {}, assertWriteAuthorized: async () => { authorizations++; } };
    assert.equal((await runReleaseListAutomationMigration({ ...operation, mode: 'readback' })).state, 'absent');
    const applied = await runReleaseListAutomationMigration({ ...operation, mode: 'apply' });
    assert.equal(applied.state, 'applied');
    assert.equal(authorizations, 1);
    assert.deepEqual((await db.query('select * from public.fcos_release_list_entries where id=$1', [seedId])).rows,
      [{ ...before, test_steps: '', test_stem_id: null, tester_label: '' }]);
    assert.deepEqual((await db.query('select * from public.fcos_release_list_acceptances where entry_id=$1', [seedId])).rows,
      acceptances);
    assert.deepEqual((await db.query('select * from supabase_migrations.schema_migrations')).rows,
      [{ version: '20261212160000', name: 'release_list_automation', idempotency_key: `${operation.operationDigest}:${applied.schemaDigest}`, statements: [sql] }]);

    await db.query(`set role service_role; update public.fcos_release_list_sync
      set checked_through=checked_through + interval '1 minute'; reset role`);
    assert.deepEqual(await runReleaseListAutomationMigration({ ...operation, mode: 'readback' }), { ...applied, state: 'recovered' });
    await assert.rejects(runReleaseListAutomationMigration({ ...operation, mode: 'apply' }), { code: 'RELEASE_LIST_AUTOMATION_MIGRATION_BASELINE_CHANGED' });
    assert.equal(authorizations, 1);
  });
});

test('catalog refuses partial installation, weakened privileges or objects, and missing seed rows', async () => {
  await withReleaseList(async db => {
    assert.equal((await readReleaseListAutomationCatalog(db)).state, 'baseline');
    const rejectsDrift = async changes => {
      for (const change of changes) {
        await db.query('begin');
        try {
          await db.query(change);
          await assert.rejects(readReleaseListAutomationCatalog(db), catalogMismatch, change);
        } finally {
          await db.query('rollback');
        }
      }
    };
    await rejectsDrift([
      'alter table public.fcos_release_list_entries add column test_steps text',
      'create view public.fcos_release_list_sync as select true as singleton',
      "delete from public.permission_access_catalog where id='release_list_qat_test'",
      `delete from public.fcos_release_list_entries where id='${seedId}'`,
      'alter table public.fcos_release_list_entries disable trigger fcos_release_list_entries_validate',
      'grant update on public.fcos_release_list_acceptances to service_role',
      'grant execute on function public.fcos_release_list_validate_targets() to authenticated',
    ]);
    await db.query(sql);
    assert.equal((await readReleaseListAutomationCatalog(db)).state, 'migrated');
    await rejectsDrift([
      'alter table public.fcos_release_list_entries alter column test_steps drop default',
      'alter table public.fcos_release_list_entries drop constraint fcos_release_list_entries_test_stem_id_check',
      'alter table public.fcos_release_list_sync disable row level security',
      'grant update on public.fcos_release_list_sync to service_role',
      'grant select(checked_through) on public.fcos_release_list_sync to anon',
      'grant select on public.fcos_release_list_sync to public',
      'revoke update(checked_through) on public.fcos_release_list_sync from service_role',
      'create policy unexpected on public.fcos_release_list_sync for select using (true)',
      'delete from public.fcos_release_list_sync',
      "update public.fcos_release_list_sync set checked_through='infinity'",
    ]);
  });
});

test('adapter requires the exact migration and protected writer approval', async () => {
  const plan = { migrations: [releaseListAutomationMigration] };
  const manifest = {
    candidate: { sha: 'a'.repeat(40) }, paths: [releaseListAutomationMigration.path],
    selection: { database: true, salesforce: false, normalRole: true, modules: ['settings'] },
  };
  await assert.rejects(applyReviewedPrerequisites({ manifest, plan }), { code: 'RELEASE_LIST_AUTOMATION_MIGRATION_PROTECTED_WRITER_REQUIRED' });
  await assert.rejects(applyReviewedPrerequisites({ manifest, plan: { migrations: [releaseListMigration] } }),
    { code: 'RELEASE_LIST_AUTOMATION_MIGRATION_REVIEWED_PLAN_MISMATCH' });
  await assert.rejects(runReleaseListAutomationMigration({ migrationBytes: [Buffer.from(`${sql}\n`)] }),
    { code: 'RELEASE_LIST_AUTOMATION_MIGRATION_MIGRATION_BYTES_CHANGED' });
});
