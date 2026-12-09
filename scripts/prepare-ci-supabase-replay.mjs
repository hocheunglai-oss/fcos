import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { releaseAuditFixtureVersion, releaseAuditMigrationName, releaseAuditReplayFixture } from './fixtures/release-audit-migration-replay.mjs';

const runner = process.env.RUNNER_TEMP;
if (process.env.GITHUB_ACTIONS !== 'true' || !runner) throw new Error('Disposable GitHub runner required.');
const target = resolve(runner, 'fcos-ci-migration-replay', 'fcos');
const source = new URL('../supabase/migrations/', import.meta.url);
const files = (await readdir(source)).filter(name => name.endsWith('.sql'));
if (files.some(name => name.startsWith(releaseAuditFixtureVersion + '_'))) {
  throw new Error('Disposable release-audit fixture version collides with a source migration.');
}
const fixture = releaseAuditReplayFixture({
  name: releaseAuditMigrationName,
  sql: await readFile(new URL(releaseAuditMigrationName, source), 'utf8'),
});
const migrationDirectory = join(target, 'supabase', 'migrations');
await mkdir(resolve(runner, 'fcos-ci-migration-replay'), { mode: 0o700 });
await mkdir(migrationDirectory, { recursive: true, mode: 0o700 });
await Promise.all(files.map(name => copyFile(new URL(name, source), migrationDirectory + sep + name)));
await writeFile(join(migrationDirectory, releaseAuditFixtureVersion + '_disposable_release_audit_fixture.sql'), fixture, { flag: 'wx' });
