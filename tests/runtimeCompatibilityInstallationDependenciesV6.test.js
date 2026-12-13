import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  assertBoundSource, cleanGitEnvironment, FIXTURE_ROOT, hash, installationControlSource,
  installationDependenciesV6, installationDependenciesV6Bytes, SOURCE_ROOT, validateInstallationDependenciesV6,
} from './helpers/runtimeCompatibilitySuccessorPortable.mjs';

const pack = readFileSync(join(FIXTURE_ROOT, installationDependenciesV6.pack.path));

test('the current dependency pins retain the historical manifest and lock and reject same-length drift', () => {
  for (const pin of installationDependenciesV6.sources) {
    const current = readFileSync(join(SOURCE_ROOT, pin.path));
    assert.equal(hash(current), pin.currentSha256);
    const historical = installationControlSource(pin.path, current);
    assertBoundSource(pin.path, historical);
    assert.notEqual(hash(historical), pin.currentSha256);
    assert.deepEqual(installationControlSource(pin.path, historical), historical);

    const changed = Buffer.from(current);
    changed[changed.length - 1] ^= 1;
    assert.throws(() => installationControlSource(pin.path, changed), /Unreviewed current installation control/);
    historical[0] ^= 1;
    assertBoundSource(pin.path, installationControlSource(pin.path, current));
    assert.equal(hash(readFileSync(join(SOURCE_ROOT, pin.path))), pin.currentSha256);
  }
});

test('a changed supplement or retained lock pack is refused', () => {
  const changedManifest = JSON.parse(installationDependenciesV6Bytes);
  changedManifest.sources[0].path = 'vercel.json';
  assert.throws(() => validateInstallationDependenciesV6(Buffer.from(JSON.stringify(changedManifest)), pack),
    /Installation dependency supplement differs/);

  const changedPack = Buffer.from(pack);
  changedPack[changedPack.length - 1] ^= 1;
  assert.throws(() => validateInstallationDependenciesV6(installationDependenciesV6Bytes, changedPack),
    /Installation dependency pack differs/);
  assert.throws(() => validateInstallationDependenciesV6(installationDependenciesV6Bytes, pack.subarray(0, -1)),
    /Installation dependency pack length differs/);
});

test('the non-thin pack contains only the bound historical lockfile blob', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fcos-v6-installation-pack-'));
  const git = (args, input) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd: directory, input, env: cleanGitEnvironment(), stdio: ['pipe', 'pipe', 'pipe'],
  });
  try {
    git(['-c', 'init.templateDir=', 'init', '--bare', '--quiet']);
    git(['index-pack', '--stdin'], pack);
    const [lock] = installationDependenciesV6.retainedSources;
    const objects = git(['cat-file', '--batch-all-objects', '--batch-check=%(objectname) %(objecttype)']);
    assert.equal(objects.toString().trim(), `${lock.oid} blob`);
    assertBoundSource('package-lock.json', git(['cat-file', 'blob', lock.oid]));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
