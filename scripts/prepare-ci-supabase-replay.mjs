import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve, sep } from 'node:path';
import { disputeSenderFixtureVersion, disputeSenderMigrationName, releaseAuditFixtureVersion, releaseAuditMigrationName, releaseAuditReplayFixture } from './fixtures/release-audit-migration-replay.mjs';

const runner = process.env.RUNNER_TEMP;
if (process.env.GITHUB_ACTIONS !== 'true' || !runner) throw new Error('Disposable GitHub runner required.');
const target = resolve(runner, 'fcos-ci-migration-replay', 'fcos');
const databasePort = Number(process.env.FCOS_CI_REPLAY_DB_PORT);
if (!Number.isInteger(databasePort) || databasePort < 1024 || databasePort > 65535) {
  throw new Error('A valid unprivileged disposable database port is required.');
}
const server = createServer();
await new Promise((resolve, reject) => {
  server.once('error', error => {
    reject(new Error(`Disposable CI database port ${databasePort} is unavailable (${error.code}).`));
  });
  server.listen(databasePort, '0.0.0.0', () => server.close(error => error ? reject(error) : resolve()));
});
const configPath = join(target, 'supabase', 'config.toml');
const config = await readFile(configPath, 'utf8');
const defaultDatabasePort = /^(\[db\]\r?\n(?:(?:#.*)?\r?\n)*)port = 54322$/mu;
if (!defaultDatabasePort.test(config)) throw new Error('Unexpected Supabase-generated database port setting.');
await writeFile(configPath, config.replace(defaultDatabasePort, (_match, section) => `${section}port = ${databasePort}`));
const source = new URL('../supabase/migrations/', import.meta.url);
const files = (await readdir(source)).filter(name => name.endsWith('.sql'));
const fixtureSources = [
  { version: releaseAuditFixtureVersion, name: releaseAuditMigrationName, suffix: 'disposable_release_audit_fixture' },
  { version: disputeSenderFixtureVersion, name: disputeSenderMigrationName, suffix: 'disposable_dispute_sender_fixture' },
];
const fixtures = await Promise.all(fixtureSources.map(async ({ version, name, suffix }) => {
  if (files.some(file => file.startsWith(version + '_'))) {
    throw new Error('Disposable replay fixture version collides with a source migration.');
  }
  const sql = await readFile(new URL(name, source), 'utf8');
  return { filename: version + '_' + suffix + '.sql', sql: releaseAuditReplayFixture({ name, sql }) };
}));
const migrationDirectory = join(target, 'supabase', 'migrations');
await mkdir(migrationDirectory, { recursive: true, mode: 0o700 });
await Promise.all(files.map(name => copyFile(new URL(name, source), migrationDirectory + sep + name)));
await Promise.all(fixtures.map(fixture => writeFile(join(migrationDirectory, fixture.filename), fixture.sql, { flag: 'wx' })));
