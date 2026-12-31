import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { promisify } from 'node:util';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { disputeSenderFixtureVersion, disputeSenderMigrationName, releaseAuditMigrationName, releaseAuditReplayFixture } from '../scripts/fixtures/release-audit-migration-replay.mjs';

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
  const start = workflow.match(/id: start-supabase\s+run: supabase start -x ([^\s]+)\n\s+working-directory: (.+)/u);
  const stop = workflow.match(/run: supabase stop --no-backup\n\s+working-directory: (.+)/u);
  assert.ok(start && stop, 'Supabase start and stop must specify the runner fixture directory.');
  assert.ok(start[1].split(',').includes('mailpit'), 'Database replay must exclude the unused mail service.');
  assert.equal(start[2], '${{ runner.temp }}/fcos-ci-migration-replay/fcos');
  assert.equal(stop[1], start[2]);
});

test('a busy CI replay port is rejected before modifying the fixture', async () => {
  const server = createServer();
  server.listen(0, '0.0.0.0');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    await assert.rejects(promisify(execFile)(process.execPath, ['scripts/prepare-ci-supabase-replay.mjs'], {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, GITHUB_ACTIONS: 'true', RUNNER_TEMP: '/unused-on-port-conflict', FCOS_CI_REPLAY_DB_PORT: String(port) },
    }), error => error.stderr.includes(`Disposable CI database port ${port} is unavailable (EADDRINUSE).`));
    assert.equal(server.listening, true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('fresh CI bootstrap injects the digest-bound sender precondition and preserves every source migration byte', async () => {
  const runner = await mkdtemp(join(tmpdir(), 'fcos-ci-replay-fixture-'));
  const target = join(runner, 'fcos-ci-migration-replay', 'fcos', 'supabase');
  const server = createServer();
  server.listen(0, '0.0.0.0');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  try {
    await mkdir(target, { recursive: true });
    await writeFile(join(target, 'config.toml'), '[db]\nport = 54322\n');
    await promisify(execFile)(process.execPath, ['scripts/prepare-ci-supabase-replay.mjs'], {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, GITHUB_ACTIONS: 'true', RUNNER_TEMP: runner, FCOS_CI_REPLAY_DB_PORT: String(port) },
    });
    const copiedDirectory = join(target, 'migrations');
    const copied = (await readdir(copiedDirectory)).filter(name => name.endsWith('.sql')).sort();
    const source = (await readdir(directory)).filter(name => name.endsWith('.sql')).sort();
    for (const name of source) {
      assert.deepEqual(await readFile(join(copiedDirectory, name)), await readFile(new URL(name, directory)));
    }
    const fixtureName = disputeSenderFixtureVersion + '_disposable_dispute_sender_fixture.sql';
    assert.equal(copied.indexOf(disputeSenderMigrationName), copied.indexOf(fixtureName) + 1);
    assert.equal(copied.length, source.length + 2);
    assert.equal(await readFile(join(copiedDirectory, fixtureName), 'utf8'),
      releaseAuditReplayFixture({ name: disputeSenderMigrationName, sql: read(disputeSenderMigrationName) }));
    assert.equal(await readFile(join(target, 'config.toml'), 'utf8'), '[db]\nport = ' + port + '\n');
  } finally {
    await rm(runner, { recursive: true, force: true });
  }
});
