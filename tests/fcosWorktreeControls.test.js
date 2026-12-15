import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { profileForConnection, verifyCodexControls } from '../.codex/control-validation.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), 'fcos-controls-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = join(folder, 'source');
  for (const name of ['package.json', 'AGENTS.md', '.codex/setup.mjs', '.codex/config.toml',
    '.codex/control-validation.mjs', '.codex/control-policy.json', '.codex/README.md']) {
    cpSync(join(root, name), join(source, name));
  }
  return source;
}

test('profile pins reject a valid name on the wrong connection', t => {
  const source = fixture(t);
  const file = join(source, '.codex/control-policy.json');
  const policy = JSON.parse(readFileSync(file, 'utf8'));
  const pins = verifyCodexControls(source).chromeRemoteProfiles;
  assert.equal(profileForConnection(pins, 'github'), 'Otto');
  assert.equal(profileForConnection(pins, 'salesforce.production'), 'Vincent');
  assert.equal(profileForConnection(pins, 'outlook.pilot.other@example.invalid'), undefined);
  assert.equal(profileForConnection(pins, 'constructor'), undefined);
  policy.chromeRemoteProfiles.github = 'Vincent';
  writeFileSync(file, JSON.stringify(policy));
  assert.throws(() => verifyCodexControls(source), /does not match the connection/);
});

test('setup stops before writes on linked dependencies and locally edited controls', t => {
  const source = fixture(t);
  const target = join(source, '..', 'target');
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: source, stdio: 'pipe' });
  git('init', '-q');
  git('remote', 'add', 'origin', 'https://github.com/hocheunglai-oss/fcos.git');
  git('add', '-f', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture');
  git('worktree', 'add', '--detach', target);
  const check = (...args) => execFileSync(process.execPath, [join(source, '.codex/setup.mjs'), '--check-only', ...args], { cwd: target, stdio: 'pipe' });
  assert.match(check('--controls-only').toString(), /0 pending/);
  for (const name of ['node_modules', '.fcos-cli']) {
    const link = join(target, name);
    symlinkSync(join(source, 'missing'), link, 'dir');
    assert.throws(() => check(), /Expected a local directory/);
    rmSync(link);
  }
  const config = join(target, '.codex/config.toml');
  writeFileSync(config, '# unsaved local work');
  assert.throws(() => check('--controls-only'), /Conflicting local control edits/);
  assert.equal(readFileSync(config, 'utf8'), '# unsaved local work');
});
