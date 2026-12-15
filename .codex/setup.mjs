#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyCodexControls } from './control-validation.mjs';

const sourceRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const targetRoot = process.cwd();
const args = new Set(process.argv.slice(2));
if ([...args].some((arg) => !['--check-only', '--controls-only'].includes(arg))) {
  throw new Error('Supported options: --check-only, --controls-only');
}
const checkOnly = args.has('--check-only');
const controlsOnly = args.has('--controls-only');
const digest = (data) => createHash('sha256').update(data).digest('hex');
const controlPolicy = verifyCodexControls(sourceRoot);

function git(root, ...argv) {
  const result = spawnSync('git', ['-C', root, ...argv], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error('FCOS Git identity check failed.');
  return result.stdout.trim();
}

const sourceCommon = git(sourceRoot, 'rev-parse', '--path-format=absolute', '--git-common-dir');
const targetCommon = git(targetRoot, 'rev-parse', '--path-format=absolute', '--git-common-dir');
if (sourceCommon !== targetCommon || git(targetRoot, 'rev-parse', '--show-toplevel') !== targetRoot) {
  throw new Error('Run setup at the root of the canonical FCOS checkout or one of its worktrees.');
}
const origin = git(targetRoot, 'remote', 'get-url', 'origin');
if (!['https://github.com/hocheunglai-oss/fcos.git', 'https://github.com/hocheunglai-oss/fcos', 'git@github.com:hocheunglai-oss/fcos.git'].includes(origin)) {
  throw new Error('FCOS repository identity mismatch.');
}
const packageData = JSON.parse(readFileSync(path.join(targetRoot, 'package.json'), 'utf8'));
if (packageData.name !== 'fcos') throw new Error('FCOS package identity mismatch.');
if (Number(process.versions.node.split('.')[0]) !== controlPolicy.nodeMajor) throw new Error('Use Node.js 24; FCOS dependency and CI proofs require the pinned major.');

// Reject both dangling and connected links before any setup writes.
function requireLocal(relative, kind) {
  const entry = lstatSync(path.join(targetRoot, relative), { throwIfNoEntry: false });
  if (entry && !(kind === 'directory' ? entry.isDirectory() : entry.isFile())) {
    throw new Error(`Expected a local ${kind} at ${relative}. No setup changes made.`);
  }
}
requireLocal('.codex', 'directory');
requireLocal('.codex/environments', 'directory');
if (!controlsOnly) {
  for (const name of ['node_modules', '.fcos-cli']) requireLocal(name, 'directory');
  for (const name of ['node_modules/.package-lock.json', '.fcos-cli/codex-dependencies.json']) requireLocal(name, 'file');
}

// Only these two reviewed, immutable revision-5 templates may be upgraded.
// Dirty files, including edits hidden by assume-unchanged, never qualify.
const reviewedTemplates = new Set([
  '9b24bac56eefd39c51101b88c4f003cda68c97be', // protected main 11995fde
  '4f9e10903a86fe4be6b4580c8555cd5e2d0526cc', // app bef66450
]);
const template = git(targetRoot, 'ls-tree', 'HEAD', '--', '.codex').split(/\s+/)[2];
const reviewed = sourceRoot !== targetRoot && reviewedTemplates.has(template);
const controls = ['AGENTS.md', '.codex/config.toml', '.codex/setup.mjs', '.codex/control-validation.mjs', '.codex/control-policy.json', '.codex/README.md'];
const environmentDirectory = path.join(sourceRoot, '.codex/environments');
if (existsSync(environmentDirectory)) {
  controls.push(...readdirSync(environmentDirectory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.toml'))
    .map((entry) => `.codex/environments/${entry.name}`));
}

const pending = [];
for (const relative of controls) {
  requireLocal(relative, 'file');
  const from = path.join(sourceRoot, relative);
  const to = path.join(targetRoot, relative);
  if (!lstatSync(from).isFile() || (existsSync(to) && !lstatSync(to).isFile())) throw new Error(`FCOS control is not a regular file: ${relative}.`);
  const data = readFileSync(from);
  if (existsSync(to) && readFileSync(to).equals(data)) continue;
  const status = git(targetRoot, 'status', '--porcelain', '--', relative);
  const unchanged = existsSync(to) && (reviewed || relative === 'AGENTS.md') &&
    git(targetRoot, 'hash-object', '--no-filters', '--', relative) === git(targetRoot, 'rev-parse', 'HEAD:' + relative);
  if (status || (existsSync(to) && !unchanged)) {
    throw new Error(`Conflicting local control edits: ${relative}. Review them before setup.`);
  }
  pending.push({ to, data });
}
// Complete every conflict check before writing any control file.
if (!checkOnly) {
  for (const { to, data } of pending) {
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, data);
  }
}
console.log(`FCOS controls ${checkOnly ? 'checked' : 'synchronized'} (${pending.length} ${checkOnly ? 'pending' : 'copied'} files).`);
if (controlsOnly) process.exit(0);

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npmVersion = spawnSync(npmCommand, ['--version'], { encoding: 'utf8' });
if (npmVersion.status !== 0) throw new Error('npm is unavailable.');
const installSettings = spawnSync(npmCommand, ['config', 'get', 'omit', 'include', 'ignore-scripts', 'legacy-peer-deps', 'install-links', 'bin-links', 'install-strategy'], { encoding: 'utf8' });
if (installSettings.status !== 0) throw new Error('Cannot verify npm installation settings.');
const fingerprint = digest(Buffer.concat([
  readFileSync(path.join(targetRoot, 'package.json')),
  readFileSync(path.join(targetRoot, 'package-lock.json')),
  readFileSync(fileURLToPath(import.meta.url)),
  readFileSync(path.join(sourceRoot, '.codex/control-policy.json')),
  Buffer.from(`${process.version}/${npmVersion.stdout.trim()}/${process.platform}/${process.arch}/${process.env.NODE_ENV || ''}/${installSettings.stdout}/--include=dev`),
]));
const stateDirectory = path.join(targetRoot, '.fcos-cli');
const stamp = path.join(stateDirectory, 'codex-dependencies.json');
const installedLock = path.join(targetRoot, 'node_modules/.package-lock.json');
let state = null;
try { state = JSON.parse(readFileSync(stamp, 'utf8')); } catch { /* missing or invalid cache evidence */ }
const ready = existsSync(installedLock) && state?.fingerprint === fingerprint &&
  state?.installedLockSha256 === digest(readFileSync(installedLock));
if (ready) {
  console.log('Locked dependencies already match; installation skipped.');
} else if (checkOnly) {
  console.log('Locked dependencies need npm ci; check-only made no changes.');
} else {
  const installed = spawnSync(npmCommand, ['ci', '--include=dev', '--no-audit', '--no-fund'], { cwd: targetRoot, stdio: 'inherit' });
  if (installed.status !== 0) process.exit(installed.status || 1);
  if (!existsSync(installedLock)) throw new Error('Dependency install did not produce npm lock evidence.');
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
  writeFileSync(stamp, `${JSON.stringify({ fingerprint, installedLockSha256: digest(readFileSync(installedLock)) })}\n`, { mode: 0o600 });
  console.log('Locked dependencies installed. Full verification remains a separate action.');
}
