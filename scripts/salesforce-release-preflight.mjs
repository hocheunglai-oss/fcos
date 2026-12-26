#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, delimiter, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { fcosConnectionProvider, fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { providerRuntime } from './fcos-connections.mjs';
import { digest, targets } from './lib/rapid-release/contract.mjs';

const exec = promisify(execFile);
const repository = '/repos/' + targets().repository;
const mirror = fcosConnectionProvider('salesforce').publication;
const environmentNames = { sandbox: 'fcos-salesforce-sandbox-release', production: 'fcos-production-release' };
const mirrorSecret = 'FCOS_RAPID_SALESFORCE_MIRROR_TOKEN';
const routine = fileURLToPath(new URL('./prepare-salesforce-release.mjs', import.meta.url));

function verify(value, code) {
  if (!value) throw new Error(code);
}

async function readCli(runtime, args, env = runtime.env) {
  const { stdout } = await exec(runtime.command, args, { env, timeout: 35_000, maxBuffer: 8 << 20 });
  return JSON.parse(stdout);
}

export function mirrorCredentialStatus({ receipt, slot, environment, environmentId, now, minimumRunwayMs }) {
  if (!receipt) return { status: 'receipt_missing' };
  const expiresAt = Date.parse(receipt.expiresAt);
  if (!(receipt.verified === true && receipt.actor === targets().account
    && receipt.repository === targets().repository && receipt.sharedRepository === mirror.repository
    && receipt.name === mirrorSecret && slot.name === mirrorSecret && receipt.environment === environment
    && receipt.environmentId === environmentId && receipt.updatedAt === slot.updated_at
    && Number.isFinite(Date.parse(receipt.updatedAt)) && Number.isFinite(expiresAt)
    && expiresAt > Date.parse(receipt.updatedAt))) {
    return { status: 'receipt_mismatch' };
  }
  const runwaySeconds = Math.floor((expiresAt - now) / 1000);
  return { status: expiresAt <= now ? 'expired' : expiresAt - now < minimumRunwayMs ? 'short_runway' : 'verified',
    expiresAt: new Date(expiresAt).toISOString(), runwaySeconds };
}

const settle = async (fn, unavailable) => {
  try { return await fn(); } catch { return { status: unavailable }; }
};

async function orgConfig(runtime, key) {
  const org = fcosSalesforceEnvironment(key);
  const read = async (...args) => (await readCli(runtime, [...args, '--target-org', org.alias, '--json'])).result;
  const local = await settle(() => read('org', 'display'), 'local_sign_in_unavailable');
  if (local.status === 'local_sign_in_unavailable') return local;
  if (local.id !== org.orgId || local.username !== org.username || local.instanceUrl !== org.instanceUrl) {
    return { status: 'local_identity_mismatch' };
  }
  const records = async soql => (await read('data', 'query', '--query', soql)).records;
  return settle(async () => {
    const organizations = await records('SELECT Id, IsSandbox FROM Organization');
    if (organizations.length !== 1 || organizations[0].Id !== org.orgId || organizations[0].IsSandbox !== true) {
      return { status: 'org_identity_mismatch' };
    }
    // Only existence is inspected. Testing the route or querying its token is outside this preflight.
    const config = await records("SELECT DeveloperName FROM Upload_Vessel_Report__mdt WHERE DeveloperName='Bearer_Token' LIMIT 2");
    return { status: 'verified', movementMetadata: config.length === 1 ? 'present' : config.length ? 'ambiguous' : 'missing' };
  }, 'metadata_read_unavailable');
}

async function main(argv) {
  const { values } = parseArgs({ args: argv, options: {
    phase: { type: 'string' }, 'mirror-receipt': { type: 'string' },
    manifest: { type: 'string' }, candidate: { type: 'string' },
  } });
  verify(Object.hasOwn(environmentNames, values.phase) && Boolean(values.manifest) === Boolean(values.candidate),
    'USAGE: --phase sandbox|production [--mirror-receipt file] [--manifest file --candidate checkout]');
  const environment = environmentNames[values.phase];
  const github = providerRuntime('github');
  const sf = providerRuntime('salesforce');
  const env = { ...github.env, GH_PROMPT_DISABLED: '1', GODEBUG: 'netdns=go' };
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) delete env[key];
  const get = path => readCli(github, ['api', path], env);
  const [user, repo] = await Promise.all([get('/user'), get(repository)]);
  verify(user.login === targets().account && user.id === mirror.requiredAccountId
    && repo.id === 1278654816 && repo.full_name === targets().repository && repo.owner?.id === user.id, 'GITHUB_IDENTITY_MISMATCH');

  const [mirrorCredential, devee, qat, release] = await Promise.all([
    settle(async () => {
      const [gate, slot] = await Promise.all([
        get(repository + '/environments/' + environment),
        get(repository + '/environments/' + environment + '/secrets/' + mirrorSecret),
      ]);
      verify(gate.name === environment && Number.isSafeInteger(gate.id) && slot.name === mirrorSecret, 'MIRROR_SLOT_MISMATCH');
      const receipt = values['mirror-receipt'] && JSON.parse(readFileSync(values['mirror-receipt'], 'utf8'));
      return mirrorCredentialStatus({ receipt, slot, environment, environmentId: gate.id,
        now: Date.now(), minimumRunwayMs: 30 * 60_000 });
    }, 'credential_read_unavailable'),
    orgConfig(sf, 'devee'),
    orgConfig(sf, 'qat'),
    values.manifest ? settle(async () => {
      const manifest = JSON.parse(readFileSync(values.manifest, 'utf8'));
      const { stdout } = await exec(process.execPath, [routine, 'status', resolve(values.manifest), resolve(values.candidate)], {
        env: { ...env, PATH: dirname(github.command) + delimiter + (env.PATH ?? '') }, timeout: 100_000,
      });
      const status = JSON.parse(stdout);
      if (!status.sandboxReceiptId) return status;
      const record = await get(repository + '/deployments/' + status.sandboxReceiptId);
      const data = record.payload?.data;
      const manifestHash = manifest.adoptedSandbox?.manifestHash ?? digest(manifest);
      verify(record.id === status.sandboxReceiptId && record.sha === manifest.candidateSha
        && record.environment === 'fcos-release-journal-v1' && record.payload?.manifestHash === manifestHash
        && record.payload.event === 'release.waiting' && data?.state === 'salesforce_metadata_awaiting_production',
      'SANDBOX_RECEIPT_MISMATCH');
      return { ...status, priorProof: { deveeJob: data.devee.deploymentJob, mirrorCommit: data.mirror.commit, qatJob: data.qat.deploymentJob } };
    }, 'release_status_unverified') : { status: 'manifest_not_supplied' },
  ]);
  const findings = [];
  if (mirrorCredential.status !== 'verified') findings.push('Mirror credential: ' + mirrorCredential.status);
  for (const [key, org] of [['DEVEE', devee], ['QAT', qat]]) {
    if (org.status !== 'verified') findings.push(key + ': ' + org.status);
    else if (org.movementMetadata !== 'present') findings.push(key + ' Movement metadata: ' + org.movementMetadata);
  }
  if (['release_status_unverified', 'original_run_requires_reconciliation', 'dispatch_pending_original_readback'].includes(release.status)) {
    findings.push('Release evidence: ' + release.status);
  }
  console.log(JSON.stringify({ phase: values.phase, mirrorCredential, orgs: { devee, qat }, release, findings }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(/^(?:USAGE:|GITHUB_IDENTITY_MISMATCH$)/u.test(error.message) ? error.message : 'SALESFORCE_PREFLIGHT_UNAVAILABLE');
    process.exitCode = 1;
  });
}
