import { execFile } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { fcosConnectionIdentifier, fcosConnectionProvider } from '../config/fcosConnections.js';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const account = fcosConnectionIdentifier('github', 'Required account');
const repository = fcosConnectionIdentifier('github', 'Repository');
const mirrorRepository = fcosConnectionIdentifier('salesforce', 'Shared Salesforce repository');
const project = fcosConnectionIdentifier('supabase', 'Project ref');
const environment = 'fcos-production-release';
const base = `/repos/${repository}`;
const now = Date.now();
const day = 24 * 60 * 60 * 1000;
const activeStatuses = ['queued', 'in_progress', 'waiting', 'pending', 'requested'];
const checks = [];

const { values: options } = parseArgs({
  options: {
    handover: { type: 'boolean' },
    'salesforce-mirror': { type: 'boolean' },
    inventory: { type: 'string' },
    'setup-receipt': { type: 'string' },
    'mirror-receipt': { type: 'string' },
    'original-run': { type: 'string', multiple: true },
    help: { type: 'boolean', short: 'h' },
  },
});
if (options.help) {
  console.log('Usage: node .codex/release-preflight.mjs [--original-run ID] [--handover --inventory PATH --setup-receipt PATH] [--salesforce-mirror --mirror-receipt PATH]');
  process.exit(0);
}

const originalRuns = [...new Set(options['original-run'] ?? [])];
if (originalRuns.length > 10 || originalRuns.some(id => !/^[1-9][0-9]{0,14}$/.test(id))) {
  throw Error('Supply up to 10 numeric GitHub run IDs.');
}

function check(name, status, detail, evidence = {}) {
  checks.push({ name, status, detail, ...evidence });
}

function readReceipt(path) {
  if (!path) return null;
  try {
    const file = lstatSync(path);
    if (!file.isFile() || file.size > 2 * 1024 * 1024) return null;
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

const ghEnvironment = {
  ...process.env,
  GH_CONFIG_DIR: join(root, fcosConnectionProvider('github').configPath),
  GH_HOST: 'github.com',
  GH_PROMPT_DISABLED: '1',
};
for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) {
  delete ghEnvironment[name];
}

async function get(path) {
  const { stdout } = await exec('gh', ['api', '--method', 'GET', path], {
    cwd: root, env: ghEnvironment, timeout: 20000, maxBuffer: 8 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

function inventoryFreshness() {
  const receipt = readReceipt(options.inventory);
  const report = receipt?.applicationInventoryReport ?? receipt;
  const collected = Date.parse(report?.collectedAt);
  if (report?.schemaVersion !== 1 || report?.mode !== 'administrator-reviewed-native'
      || report?.source !== 'github_repository_settings_and_configure_pages'
      || report?.scope !== 'all_repository_installations'
      || report?.account !== account || report?.repository !== repository
      || !Array.isArray(report.entries) || !report.entries.length || !/^[a-f0-9]{64}$/.test(report.evidenceDigest ?? '')
      || !Number.isFinite(collected) || collected > now || new Date(collected).toISOString() !== report.collectedAt) {
    return check('handover-inventory', 'blocker', 'Supply the reviewed inventory for the pinned GitHub account and repository.');
  }
  const expiresAt = new Date(collected + day).toISOString();
  return check('handover-inventory', now >= collected + day ? 'blocker' : 'ok',
    now >= collected + day ? 'The 24-hour inventory has expired.' : 'Inventory is within 24 hours. The controller still validates its contents.',
    { collectedAt: report.collectedAt, expiresAt });
}

async function credentialFreshness(kind) {
  const mirror = kind === 'mirror';
  const name = mirror ? 'FCOS_RAPID_SALESFORCE_MIRROR_TOKEN' : 'FCOS_RAPID_SUPABASE_ACCESS_TOKEN';
  const receipt = readReceipt(options[`${kind}-receipt`]);
  const targetMatches = mirror
    ? receipt?.verified === true && receipt.actor === account && receipt.repository === repository
      && receipt.sharedRepository === mirrorRepository && receipt.name === name
    : receipt?.project === project && receipt.secret === name;
  const updated = Date.parse(receipt?.updatedAt);
  if (receipt?.environment !== environment || !targetMatches || !Number.isFinite(updated) || updated > now) {
    return check(`${kind}-credential`, 'blocker', 'Supply a credential receipt for the pinned target and protected environment.');
  }
  const expiry = Date.parse(receipt.expiresAt);
  if (Number.isFinite(expiry) && expiry <= now) {
    return check(`${kind}-credential`, 'blocker', 'The recorded credential has expired.', {
      expiresAt: new Date(expiry).toISOString(),
    });
  }
  if (mirror && !Number.isFinite(expiry)) {
    return check('mirror-credential', 'blocker', 'The mirror receipt does not establish credential expiry.');
  }
  const secret = await get(`${base}/environments/${environment}/secrets/${name}`);
  if (secret.name !== name || Date.parse(secret.updated_at) !== updated) {
    return check(`${kind}-credential`, 'blocker', 'The receipt does not match the current GitHub secret metadata.');
  }
  return check(`${kind}-credential`, Number.isFinite(expiry) ? 'ok' : 'review',
    Number.isFinite(expiry) ? 'The receipt matches live metadata and the recorded expiry is in the future.'
      : 'The receipt matches live metadata. It contains no provider expiry evidence.',
    { updatedAt: new Date(updated).toISOString(), ...(Number.isFinite(expiry) && { expiresAt: new Date(expiry).toISOString() }) });
}

async function activeRuns(repoId) {
  const pages = await Promise.all(activeStatuses.map(status =>
    get(`${base}/actions/runs?status=${status}&per_page=100`)));
  if (pages.some(page => !Array.isArray(page.workflow_runs) || !Number.isSafeInteger(page.total_count)
    || page.total_count !== page.workflow_runs.length)) {
    throw Error('Incomplete run listing.');
  }
  const runs = new Map();
  for (const run of pages.flatMap(page => page.workflow_runs)) {
    if (run.repository?.id !== repoId) throw Error('Run returned for the wrong repository.');
    if (/(?:release|handover|go-live|devee-preparation|devee-quick-closure)/i.test(run.path)) {
      runs.set(run.id, { id: run.id, status: run.status, attempt: run.run_attempt });
    }
  }
  return check('release-queue', runs.size ? 'blocker' : 'ok',
    runs.size ? 'Reconcile the active release-related runs before a new submission.'
      : 'No active release-related workflow runs appeared in the GitHub queue.', { runs: [...runs.values()] });
}

async function originalRun(id, repoId) {
  const run = await get(`${base}/actions/runs/${id}`);
  if (String(run.id) !== id || run.repository?.id !== repoId) throw Error('Original run identity mismatch.');
  return check(`original-run-${id}`, run.status === 'completed' ? 'review' : 'blocker',
    run.status === 'completed' ? 'Terminal. Reconcile its provider effects and journal before any replacement.'
      : 'The original run is still nonterminal. Continue original-operation readback.',
    { statusOnGitHub: run.status, conclusion: run.conclusion, attempt: run.run_attempt });
}

async function observe(name, read) {
  try {
    await read();
  } catch {
    check(name, 'blocker', 'Readback failed, was incomplete, or did not match the pinned target.');
  }
}

async function preflight() {
  const actor = await get('/user');
  if (actor.login !== account) throw Error('CLI account mismatch.');
  const repo = await get(base);
  if (repo.full_name !== repository || !Number.isSafeInteger(repo.id) || repo.id < 1) {
    throw Error('Repository mismatch.');
  }
  check('github-identity', 'ok', 'CLI account and repository match the project.', { repositoryId: repo.id });
  if (options.handover || options.inventory) inventoryFreshness();
  if (!options.handover && !options.inventory) {
    check('handover-inventory', 'skipped', 'Use --handover for a controller handover.');
  }
  await Promise.all([
    observe('release-queue', () => activeRuns(repo.id)),
    ...originalRuns.map(id => observe(`original-run-${id}`, () => originalRun(id, repo.id))),
    options.handover || options['setup-receipt']
      ? observe('setup-credential', () => credentialFreshness('setup'))
      : check('setup-credential', 'skipped', 'Use --handover to check the setup receipt.'),
    options['salesforce-mirror'] || options['mirror-receipt']
      ? observe('mirror-credential', () => credentialFreshness('mirror'))
      : check('mirror-credential', 'skipped', 'Use --salesforce-mirror when hosted mirror publication is required.'),
  ]);
}

await observe('github-identity', preflight);
const blocked = checks.some(item => item.status === 'blocker');
const review = checks.some(item => item.status === 'review');
console.log(JSON.stringify({
  mode: 'read-only',
  status: blocked ? 'blocked' : review ? 'review-required' : 'no-preflight-blockers',
  observedAt: new Date(now).toISOString(),
  checks: checks.sort((left, right) => left.name.localeCompare(right.name)),
}, null, 2));
process.exitCode = blocked ? 2 : review ? 3 : 0;
