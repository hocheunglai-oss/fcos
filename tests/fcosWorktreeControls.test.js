import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { realpathSync, mkdirSync, statSync, lstatSync, cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GUIDANCE_FILES, profileForConnection, verifyCodexControls } from '../.codex/control-validation.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), 'fcos-controls-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = join(folder, 'source');
  for (const name of ['package.json', '.codex/setup.mjs', '.codex/compact-dependencies.py', '.codex/config.toml',
    '.codex/control-validation.mjs', '.codex/control-policy.json', ...GUIDANCE_FILES]) {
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
  writeFileSync(config, readFileSync(join(source, '.codex/config.toml')));
  const localGuide = join(target, 'src/AGENTS.md');
  writeFileSync(localGuide, '# task-owned guide');
  assert.throws(() => check('--controls-only'), /Conflicting local control edits: src\/AGENTS.md/);
  rmSync(join(target, 'src'), { recursive: true });
  symlinkSync(join(source, 'src'), join(target, 'src'), 'dir');
  assert.throws(() => check('--controls-only'), /Expected a local directory at src/);
});

test('control verification rejects modified scoped instructions', t => {
  const source = fixture(t);
  writeFileSync(join(source, 'force-app/AGENTS.md'), '# modified Salesforce rules');
  assert.throws(() => verifyCodexControls(source), /FCOS control revision mismatch: force-app\/AGENTS.md/);
});

test('setup refuses a changed compaction helper before synchronization', t => {
  const source = fixture(t);
  const helper = join(source, '.codex/compact-dependencies.py');
  writeFileSync(helper, '# unexpected');
  execFileSync('git', ['init', '-q'], { cwd: source });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/hocheunglai-oss/fcos.git'], { cwd: source });
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'fixture'], { cwd: source });
  assert.throws(() => execFileSync(process.execPath, [join(source, '.codex/setup.mjs'), '--check-only', '--controls-only'],
    { cwd: source, stdio: 'pipe' }), /Unexpected compaction helper/);
});

test('Darwin compaction preserves independent writes, differing files, links and lock mismatches',
  { skip: process.platform !== 'darwin' }, t => {
    const source = fixture(t);
    const rootDir = join(source, '..', 'target');
    const make = (dir, name, data) => {
      const f = join(dir, 'node_modules', name);
      mkdirSync(join(dir, 'node_modules'), { recursive: true });
      writeFileSync(f, data);
      return f;
    };
    const helper = join(source, '.codex/compact-dependencies.py');
    const run = () => execFileSync('/usr/bin/python3', ['-I', '-S', helper, realpathSync(source), createHash('sha256').update('lock').digest('hex')],
      { cwd: rootDir, encoding: 'utf8' });
    const data = Buffer.alloc(65536, 77);
    make(source, '.package-lock.json', 'wrong');
    make(rootDir, '.package-lock.json', 'lock');
    const donor = make(source, 'same', data);
    const local = make(rootDir, 'same', data);
    make(source, 'different', Buffer.alloc(65536, 66));
    const diff = make(rootDir, 'different', data);
    const link = join(rootDir, 'node_modules/link');
    make(source, 'link', data);
    symlinkSync(donor, link);
    const previous = statSync(local);
    const before = statSync(diff);
    assert.equal(run(), '');
    assert.equal(statSync(local).ino, previous.ino);
    make(source, '.package-lock.json', 'lock');
    assert.match(run(), /independent clones: 1 /);
    assert.notEqual(statSync(local).ino, previous.ino);
    assert.notEqual(statSync(local).ino, statSync(donor).ino);
    assert.equal(statSync(local).mtimeMs, previous.mtimeMs);
    assert.equal(statSync(diff).ino, before.ino);
    assert.ok(lstatSync(link).isSymbolicLink());
    assert.deepEqual(readFileSync(local), data);
    writeFileSync(local, 'edited');
    assert.deepEqual(readFileSync(donor), data);
  });
