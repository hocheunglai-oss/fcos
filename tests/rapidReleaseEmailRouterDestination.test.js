import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { readEmailRouterDestinationCatalog } from '../scripts/lib/rapid-release/email-router-destination-adapter.mjs';

test('Email Router release requires the exact three validated checks and the ordered ledger', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(String.raw`
    create schema emailrouter;
    create table emailrouter.destinations (
      display_name text check (display_name is null or char_length(btrim(display_name)) between 1 and 255),
      email_address text check (email_address is null or (
        email_address = lower(btrim(email_address))
        and email_address ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
      provider_directory_id text check (provider_directory_id is null or char_length(btrim(provider_directory_id)) between 1 and 512)
    );
    create schema supabase_migrations;
    create table supabase_migrations.schema_migrations (version text primary key);
    insert into supabase_migrations.schema_migrations values ('20261216000100');
  `);
  const exact = await readEmailRouterDestinationCatalog(db);
  assert.equal(exact.state, 'unchanged');
  const mismatch = { code: 'EMAIL_ROUTER_DESTINATION_MIGRATION_CATALOG_MISMATCH' };

  await db.exec("insert into supabase_migrations.schema_migrations values ('20261213144000')");
  await assert.rejects(readEmailRouterDestinationCatalog(db), mismatch);
  await db.exec("delete from supabase_migrations.schema_migrations where version = '20261213144000'");
  await db.exec("insert into supabase_migrations.schema_migrations values ('20261216103000')");
  assert.deepEqual(await readEmailRouterDestinationCatalog(db), exact);
  await db.exec("insert into supabase_migrations.schema_migrations values ('20261216103100')");
  await assert.rejects(readEmailRouterDestinationCatalog(db), mismatch);
  await db.exec("delete from supabase_migrations.schema_migrations where version = '20261216103100'");

  await db.exec(`
    alter table emailrouter.destinations drop constraint destinations_display_name_check;
    alter table emailrouter.destinations add constraint destinations_display_name_check
      check (display_name is null or char_length(btrim(display_name)) between 1 and 255) not valid;
  `);
  await assert.rejects(readEmailRouterDestinationCatalog(db), mismatch);
  await db.exec('alter table emailrouter.destinations validate constraint destinations_display_name_check');
  assert.deepEqual(await readEmailRouterDestinationCatalog(db), exact);
  await db.exec(`
    alter table emailrouter.destinations drop constraint destinations_display_name_check;
    alter table emailrouter.destinations add constraint destinations_display_name_check check (true);
  `);
  await assert.rejects(readEmailRouterDestinationCatalog(db), mismatch);
});
