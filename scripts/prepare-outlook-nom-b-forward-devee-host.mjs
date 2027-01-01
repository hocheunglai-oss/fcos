import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fcosConnectionIdentifier as pin } from '../config/fcosConnections.js';
import { providerRuntime } from './fcos-connections.mjs';
import { requireCondition as check } from './lib/rapid-release/contract.mjs';
import { githubRequestDiagnostic } from './lib/rapid-release/github-request-diagnostic.mjs';
import { readHandoverArtifactArchive } from './lib/rapid-release/handover-adapter.mjs';
import { prepareNomBForwardDeveeHost } from './lib/rapid-release/outlook-nom-b-forward-devee-owner.mjs';
import { readNomBForwardStagingJournal } from './lib/rapid-release/outlook-nom-b-forward-staging-proof.mjs';
import { verifyNomBProductionFilingOff } from './lib/rapid-release/outlook-nom-b-production-pilot-proof.mjs';
import { githubClient, vercelProvider } from './lib/rapid-release/providers.mjs';

const refused = 'NOM_B_FORWARD_DEVEE_HOST_INPUT_REFUSED';
const invoke = (command, args, env) => execFileSync(command, args,
  { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 }).trim();

function readPrivateInput(filename) {
  check(isAbsolute(filename ?? ''), refused);
  const stat = lstatSync(filename);
  check(stat.isFile() && stat.uid === process.getuid() && stat.nlink === 1 && (stat.mode & 0o077) === 0
    && stat.size > 0 && stat.size <= 16_384, refused);
  return JSON.parse(readFileSync(filename, 'utf8'));
}

async function main() {
  const [mode, filename] = process.argv.slice(2);
  check(process.argv.length === 4 && ['preflight', 'provision'].includes(mode)
    && process.env.GITHUB_ACTIONS !== 'true', refused);
  const { handoverId, hostPlan, directory, signerPublicKey, qualification, coordinatorCaPath } = readPrivateInput(filename);
  check(isAbsolute(coordinatorCaPath ?? ''), refused);
  const githubRuntime = providerRuntime('github');
  const vercelRuntime = providerRuntime('vercel');
  const token = invoke(githubRuntime.command, ['auth', 'token', '--hostname', 'github.com'], githubRuntime.env);
  const controllerSha = hostPlan?.controller;
  const native = githubClient({ token, candidateSha: controllerSha, actions: false });
  const { user, repo } = await native.identity();
  check(user.id === 265701760 && user.login === 'hocheunglai-oss'
    && repo.id === 1278654816 && repo.full_name === 'hocheunglai-oss/fcos', refused);
  const github = { ...native, archive: path => readHandoverArtifactArchive({ path, token }) };
  const { manifest } = await readNomBForwardStagingJournal({ github });

  const username = pin('supabase', 'Database release read-only user');
  const credential = invoke('/usr/bin/security', ['find-generic-password', '-a', username,
    '-s', 'com.fcos.rapid-release.readonly.' + pin('supabase', 'Project ref'), '-w'], process.env);
  const host = pin('supabase', 'Database session host');
  const url = credential.startsWith('postgresql:') ? credential
    : 'postgresql://' + encodeURIComponent(username) + ':' + encodeURIComponent(credential) + '@' + host + ':5432/postgres';
  const env = { FCOS_RAPID_DATABASE_URL: url, FCOS_RAPID_DATABASE_CA: coordinatorCaPath };
  const executeVercel = (_command, args, options) => execFileSync(vercelRuntime.command, args, options);
  const vercel = vercelProvider({ manifest, github, env: vercelRuntime.env, execute: executeVercel });
  return prepareNomBForwardDeveeHost({
    github, vercel, verifyFilingOff: verifyNomBProductionFilingOff, controllerSha, handoverId, env,
  }, {
    hostPlan, directory, signerPublicKey, qualification, provision: mode === 'provision',
    vercelEnv: vercelRuntime.env, executeVercel,
  });
}

try {
  console.log(JSON.stringify(await main()));
} catch (error) {
  const code = /^[A-Z][A-Z_0-9]{4,}$/u.test(error?.message ?? '') ? error.message : refused;
  const diagnostic = githubRequestDiagnostic(error);
  console.error(JSON.stringify({ code, ...(diagnostic ? { diagnostic } : {}) }));
  process.exitCode = 1;
}
