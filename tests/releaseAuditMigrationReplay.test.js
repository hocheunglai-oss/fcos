import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { releaseAuditMigrationName, releaseAuditReplayFixture } from '../scripts/fixtures/release-audit-migration-replay.mjs';

const directory = new URL('../supabase/migrations/', import.meta.url);
const read = name => readFileSync(new URL(name, directory), 'utf8');
const sql = read(releaseAuditMigrationName);
const fixture = releaseAuditReplayFixture({ name: releaseAuditMigrationName, sql });

async function withLabelTable(run) {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    await db.exec(read('20261128180654_fcos_release_labels.sql'));
    await run(db);
  } finally {
    await db.close();
  }
}

test('audit replay seeds only the exact immutable migration', () => {
  assert.equal(releaseAuditReplayFixture({ name: 'other.sql', sql }), null);
  assert.throws(() => releaseAuditReplayFixture({ name: releaseAuditMigrationName, sql: sql + '\n' }), /changed migration/u);
});

test('audit backfill still fails with missing or drifted receipts', async () => {
  await withLabelTable(async db => {
    await assert.rejects(db.exec(sql), /First dated release receipt must match/u);
    await db.exec(fixture);
    await db.exec("update public.fcos_release_labels set build_id = repeat('1', 64) where deployment_id = 'dpl_2niA89uicrZgQ22NZoxtjmoXg1TC'");
    await assert.rejects(db.exec(sql), /Version Audit Trail release receipt must match/u);
  });
});

test('disposable fixtures let the immutable backfill publish both expected notes', async () => {
  await withLabelTable(async db => {
    await db.exec(fixture);
    const identitySql = 'select deployment_id, build_id, commit_sha, activated_at, released_at from public.fcos_release_labels order by released_at';
    const { rows: identity } = await db.query(identitySql);
    await db.exec(sql);
    assert.deepEqual((await db.query(identitySql)).rows, identity);
    assert.deepEqual((await db.query("select notes->>'title' as title from public.fcos_release_labels order by released_at")).rows,
      [{ title: 'Hong Kong release labels' }, { title: 'Version Audit Trail' }]);
  });
});

test('quality starts and stops Supabase in the same disposable replay directory', () => {
  const workflow = readFileSync(new URL('../.github/workflows/quality.yml', import.meta.url), 'utf8');
  const start = workflow.match(/id: start-supabase\s+run: supabase start[^\n]*\n\s+working-directory: (.+)/u);
  const stop = workflow.match(/run: supabase stop --no-backup\n\s+working-directory: (.+)/u);
  assert.ok(start && stop, 'Supabase start and stop must specify the runner fixture directory.');
  assert.equal(start[1], '${{ runner.temp }}/fcos-ci-migration-replay/fcos');
  assert.equal(stop[1], start[1]);
});
