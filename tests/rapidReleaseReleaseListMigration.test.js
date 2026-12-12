import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { readReleaseListCatalog, runReleaseListMigration, releaseListMigration } from '../scripts/lib/rapid-release/release-list-migration-adapter.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';

const migrationPath = process.env.RELEASE_LIST_TEST_MIGRATION || new URL('./fixtures/rapid-release-release-list-migration.sql', import.meta.url);
test('reviewed catalog accepts exact baseline and migration; rejects drift', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role; create table public.permission_access_catalog(id text primary key,kind text not null)');
    assert.equal((await readReleaseListCatalog(db)).state, 'baseline');
    await db.query("insert into public.permission_access_catalog values ('release_list_qat_test','capability')");
    await assert.rejects(readReleaseListCatalog(db), { code: 'RELEASE_LIST_CATALOG_MISMATCH' });
    await db.query("delete from public.permission_access_catalog where id='release_list_qat_test'");
    const sql = await readFile(migrationPath); assert.equal(digest(sql), releaseListMigration.digest);
    await db.exec(sql.toString());
    assert.equal((await readReleaseListCatalog(db)).state, 'migrated');
    await db.query("insert into public.fcos_release_list_entries(title,targets,created_by,updated_by) values ('normal', '[{\"target\":\"fcos\",\"revision\":null}]', 'tester', 'tester')");
    assert.equal((await readReleaseListCatalog(db)).state, 'migrated');
    for (const change of [
      'alter table public.fcos_release_list_entries disable row level security',
      'alter table public.fcos_release_list_entries owner to service_role',
      'drop function public.fcos_release_list_submit_acceptance(uuid,text,text,text,text,text,text,timestamptz)',
      'grant select on public.fcos_release_list_entries to anon',
      'create policy unexpected on public.fcos_release_list_entries for select using (true)',
      'alter table public.fcos_release_list_entries add column unexpected text',
      'drop trigger fcos_release_list_entries_validate on public.fcos_release_list_entries',
      "update public.permission_access_catalog set kind='wrong' where id='release_list_qat_test'",
      "update public.fcos_release_list_entries set title='wrong' where id='1fd2548c-8936-4e44-bbb8-c323b85ea5e8'",
    ]) {
      await db.query('begin'); await db.query(change);
      await assert.rejects(readReleaseListCatalog(db), { code: 'RELEASE_LIST_CATALOG_MISMATCH' });
      await db.query('rollback');
    }
  } finally {
    await db.close();
  }
});
test('rejects altered bytes before connection or authorization', async () => {
  let calls = 0;
  await assert.rejects(runReleaseListMigration({ db: { query: async () => { calls++; } }, migrationBytes: [Buffer.from('different')], mode: 'apply', operationDigest: 'a'.repeat(64), baselineSchemaDigest: 'b'.repeat(64), assertConnection: async () => { calls++; }, assertWriteAuthorized: async () => { calls++; } }), { code: 'RELEASE_LIST_MIGRATION_MIGRATION_BYTES_CHANGED' });
  assert.equal(calls, 0);
});
