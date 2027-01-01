import { execFileSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, writeSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fcosConnectionIdentifier as pin } from '../config/fcosConnections.js';
import { providerRuntime } from './fcos-connections.mjs';
import { digest, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { githubRequestDiagnostic } from './lib/rapid-release/github-request-diagnostic.mjs';
import { readHandoverArtifactArchive } from './lib/rapid-release/handover-adapter.mjs';
import { readDeveeRollbackJwt } from './lib/rapid-release/outlook-devee-rollback-inputs.mjs';
import { closeNomBForwardDeveeAbsentEnrollment, closeNomBForwardDeveeAbsentFixture,
  prepareNomBForwardDeveeHost, runProtectedNomBForwardDevee } from './lib/rapid-release/outlook-nom-b-forward-devee-owner.mjs';
import { readNomBForwardStagingJournal } from './lib/rapid-release/outlook-nom-b-forward-staging-proof.mjs';
import { verifyNomBProductionFilingOff } from './lib/rapid-release/outlook-nom-b-production-pilot-proof.mjs';
import { githubClient, vercelProvider } from './lib/rapid-release/providers.mjs';

const refused = 'NOM_B_FORWARD_DEVEE_HOST_INPUT_REFUSED';
const invoke = (command, args, env) => execFileSync(command, args,
  { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 }).trim();

function readPrivateFile(filename) {
  check(isAbsolute(filename ?? ''), refused);
  const stat = lstatSync(filename);
  check(stat.isFile() && stat.uid === process.getuid() && stat.nlink === 1 && (stat.mode & 0o077) === 0
    && stat.size > 0 && stat.size <= 16_384, refused);
  return readFileSync(filename, 'utf8');
}

async function main() {
  const [mode, filename] = process.argv.slice(2);
  check(process.argv.length === 4 && ['preflight', 'provision', 'rehearse', 'cleanup-original', 'close-enrollment'].includes(mode)
    && process.env.GITHUB_ACTIONS !== 'true', refused);
  const { handoverId, hostPlan, directory, signerPublicKey, qualification, coordinatorCaPath, rehearsal, cleanup } =
    JSON.parse(readPrivateFile(filename));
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
  const owner = { github, vercel, verifyFilingOff: verifyNomBProductionFilingOff, controllerSha, handoverId, env };
  if (mode === 'cleanup-original' || mode === 'close-enrollment') {
    check(cleanup && !rehearsal, refused);
    const sf = providerRuntime('salesforce');
    const close = mode === 'close-enrollment' ? closeNomBForwardDeveeAbsentEnrollment : closeNomBForwardDeveeAbsentFixture;
    return close(owner, { ...cleanup, command: sf.command,
      cliEnv: { ...sf.env, SF_DISABLE_LOG_FILE: 'true' } });
  }
  const transport = { hostPlan, directory, signerPublicKey, vercelEnv: vercelRuntime.env, executeVercel };
  if (mode !== 'rehearse') {
    return prepareNomBForwardDeveeHost(owner, { ...transport, qualification, provision: mode === 'provision' });
  }

  check(rehearsal?.request && rehearsal.runtime && rehearsal.fixture && rehearsal.captureLease && rehearsal.accessConfig, refused);
  const diagnostics = openSync(filename + '.diagnostics.jsonl',
    constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  const appendDiagnostic = record => {
    writeSync(diagnostics, JSON.stringify({ ...record, at: new Date().toISOString() }) + '\n');
    fsyncSync(diagnostics);
  };
  const diagnose = record => {
    try { appendDiagnostic(record); }
    catch {
      try { process.stderr.write(JSON.stringify({ diagnosticStorage: 'unavailable', ...record }) + '\n'); }
      catch { /* A diagnostic sink must not interrupt reconciliation. */ }
    }
  };
  try {
    const stat = fstatSync(diagnostics);
    check(stat.isFile() && stat.uid === process.getuid() && stat.nlink === 1 && (stat.mode & 0o077) === 0, refused);
    appendDiagnostic({ phase: 'diagnostics', status: 'ready' });
    return await runProtectedNomBForwardDevee(owner, {
      ...transport, request: rehearsal.request, runtime: rehearsal.runtime,
      diagnose,
      async connect() {
        // Called only after the exact controller, host result and release locks
        // have been verified. The private keys stay in the local signer.
        const sf = providerRuntime('salesforce');
        const operatorSigner = createPrivateKey(readPrivateFile(rehearsal.hostOperatorKeyPath));
        const publicKey = createPublicKey(operatorSigner);
        check(operatorSigner.asymmetricKeyType === 'ed25519'
          && digest(publicKey.export({ type: 'spki', format: 'der' })) === hostPlan.signerDigest, refused);
        const salesforceSigning = readDeveeRollbackJwt(rehearsal.salesforceSigning);
        check(digest(salesforceSigning.clientId) === '740dffb16c9166021279f02cb49a4dd803abef2dfdfdad0af6ed49f20efa00df', refused);
        const automationAccess = readPrivateFile(rehearsal.automationAccessPath).trim();
        check(/^[\x21-\x7e]{8,2048}$/u.test(automationAccess), refused);
        const captureLease = rehearsal.captureLease;
        const routes = new Set(['/v9/projects/prj_dviygOrSrbDYtWgIJdkSUYr18ekr',
          '/v4/aliases/fcos-outlook-startup-pilot.vercel.app', '/v13/deployments/' + captureLease.deploymentId]);
        check(/^dpl_[A-Za-z0-9]+$/u.test(captureLease.deploymentId ?? ''), refused);
        const getVercel = async path => {
          check(routes.has(path), refused);
          return JSON.parse(invoke(vercelRuntime.command, ['api', path + '?teamId=' + targets().teamId,
            '--method', 'GET', '--raw', '--scope', targets().team, '--no-color'], vercelRuntime.env));
        };
        return {
          access: { config: rehearsal.accessConfig },
          captureConnection: { lease: captureLease, operatorKey: readPrivateFile(rehearsal.captureOperatorKeyPath), getVercel },
          fixture: { ...rehearsal.fixture, command: sf.command, env: { ...sf.env, SF_DISABLE_LOG_FILE: 'true' } },
          hostAccess: { operatorSigner, automationAccess, salesforceSigning },
        };
      },
    });
  } finally {
    closeSync(diagnostics);
  }
}

try {
  console.log(JSON.stringify(await main()));
} catch (error) {
  const code = /^[A-Z][A-Z_0-9]{4,}$/u.test(error?.message ?? '') ? error.message : refused;
  const diagnostic = githubRequestDiagnostic(error);
  console.error(JSON.stringify({ code, ...(diagnostic ? { diagnostic } : {}) }));
  process.exitCode = 1;
}
