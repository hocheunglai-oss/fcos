import { readHostedDeveeDiagnostic } from './lib/rapid-release/outlook-devee-hosted-diagnostic.mjs';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { digest, git, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { advanceProtectedDeveeRollback, pr542DeveeRehearsal, rollbackOwnerScope,
  withProtectedDeveeRollbackOwner } from './lib/rapid-release/outlook-devee-rollback-owner.mjs';
import { readDeveeRollbackArchives } from './lib/rapid-release/outlook-devee-rollback-metadata.mjs';
import { readExactDeveeRollbackPdfs, readDeveeRollbackJwt } from './lib/rapid-release/outlook-devee-rollback-inputs.mjs';
import { createDeveeRollbackNative } from './lib/rapid-release/outlook-devee-rollback-native.mjs';
import { createRollbackFixtureOperations } from './lib/rapid-release/outlook-devee-rollback-operations.mjs';
import { createHostedDeveeBinding, DEVEE_HOSTED_ENDPOINT, requestHostedDeveeRehearsal, verifyHostedDeveeReceipt } from './lib/rapid-release/outlook-devee-hosted-request.mjs';
import { callHostedDeveeOperator, signHostedDeveeOperator } from './lib/rapid-release/outlook-devee-hosted-operator.mjs';
import { createJwtBearerAssertion } from '../api/_salesforce.js';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
const devee = fcosSalesforceEnvironment('devee');
const signDeveeRollbackAssertion = signer => createJwtBearerAssertion({
  ...signer, username: 'fcos-nom-b-filing@cosulich.com.hk.devee', loginUrl: devee.instanceUrl,
});
import { runTimedDeveeRehearsal } from './lib/rapid-release/outlook-devee-timed-rehearsal.mjs';
import { providerRuntime } from './fcos-connections.mjs';
import { verifyNomBProductionFilingOff } from './lib/rapid-release/outlook-nom-b-production-pilot-proof.mjs';
import { pr542DeveeRehearsalLive } from './lib/rapid-release/outlook-devee-rehearsal-baseline.mjs';

const readPrivate = path => {
  check(isAbsolute(path ?? ''), 'DEVEE_ROLLBACK_PRIVATE_INPUT_REQUIRED');
  const stat = lstatSync(path);
  check(stat.isFile() && stat.uid === process.getuid() && !(stat.mode & 0o077), 'DEVEE_ROLLBACK_PRIVATE_INPUT_REQUIRED');
  return readFileSync(path, 'utf8');
};

async function hostedLease({ github, cwd, inputs, initialize = false }) {
  const leaseId = inputs.hosted?.leaseReceipt;
  check(Number.isSafeInteger(leaseId) && leaseId > 0, 'DEVEE_PR542_HOSTED_LEASE_REQUIRED');
  const base = '/repos/' + targets().repository;
  const [receipt, pr] = await Promise.all([
    github.read(base + '/deployments/' + leaseId), github.read(base + '/pulls/542'),
  ]);
  const lease = receipt.payload;
  check(receipt.id === leaseId && receipt.sha === pr542DeveeRehearsal.applicationSha
    && receipt.creator?.id === 265701760 && receipt.environment === 'fcos-nom-b-pr542-devee-hosted-lease-v1'
    && pr.head?.sha === receipt.sha && pr.head?.repo?.id === 1278654816
    && lease?.kind === 'fcos-nom-b-pr542-devee-hosted-lease/v1'
    && lease.controllerSha === git(cwd, ['rev-parse', 'HEAD'])
    && lease.mailbox === pr542DeveeRehearsal.mailbox
    && lease.vercelProject === 'prj_dviygOrSrbDYtWgIJdkSUYr18ekr'
    && /^dpl_[A-Za-z0-9]+$/u.test(lease.vercelDeployment ?? '')
    && Number.isSafeInteger(lease.expiresAt) && lease.expiresAt > Date.now()
    && lease.caseDigest === digest(rollbackOwnerScope.cases), 'DEVEE_PR542_HOSTED_LEASE_UNVERIFIED');
  const probe = new URL(DEVEE_HOSTED_ENDPOINT);
  const vercel = providerRuntime('vercel');
  check(vercel.credentialAvailable, 'DEVEE_PR542_VERCEL_READBACK_REQUIRED');
  const team = targets().teamId;
  const getVercel = async path => {
    const response = await fetch('https://api.vercel.com' + path + '?teamId=' + encodeURIComponent(team), {
      headers: { authorization: 'Bearer ' + vercel.env.VERCEL_TOKEN },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    check(response.ok, 'DEVEE_PR542_VERCEL_READBACK_REQUIRED');
    return response.json();
  };
  const [project, alias, deployment] = await Promise.all([
    getVercel('/v9/projects/' + lease.vercelProject),
    getVercel('/v4/aliases/' + probe.hostname),
    getVercel('/v13/deployments/' + lease.vercelDeployment),
  ]);
  check(project.id === lease.vercelProject && project.accountId === team && alias.alias === probe.hostname
    && alias.deploymentId === lease.vercelDeployment && alias.projectId === project.id
    && deployment.id === lease.vercelDeployment && deployment.projectId === project.id
    && deployment.readyState === 'READY', 'DEVEE_PR542_HOSTED_DEPLOYMENT_UNVERIFIED');
  if (initialize) return lease;
  const response = await fetch(probe, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000) });
  check(response.ok, 'DEVEE_PR542_HOSTED_ADAPTER_NOT_READY');
  const observed = await response.json();
  check(observed?.leaseReceipt === leaseId && observed?.deploymentId === lease.vercelDeployment
    && observed?.applicationSha === receipt.sha && observed?.controllerSha === lease.controllerSha,
  'DEVEE_PR542_HOSTED_DEPLOYMENT_UNVERIFIED');
  return lease;
}

async function main() {
  const [mode, path] = process.argv.slice(2);
  check(process.argv.length === 4 && ['rehearse', 'cleanup', 'timed-pr542', 'cleanup-pr542', 'preflight-pr542', 'initialize-pr542'].includes(mode),
    'DEVEE_ROLLBACK_COMMAND_INVALID');
  const inputs = JSON.parse(readPrivate(path));
  const pr542 = mode.endsWith('-pr542');
  const env = { ...process.env };
  check(typeof env.GH_CONFIG_DIR === 'string' && isAbsolute(env.GH_CONFIG_DIR), 'DEVEE_ROLLBACK_PROJECT_CLI_REQUIRED');
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  const token = execFileSync('gh', ['auth', 'token', '--hostname', 'github.com'], {
    env, timeout: 15000, encoding: 'utf8', stdio: ['ignore','pipe','pipe'],
  }).trim();
  const github = githubClient({ token, candidateSha: rollbackOwnerScope.candidateSha, actions: false });
  const cwd = process.cwd();
  if (mode === 'initialize-pr542') {
    await verifyNomBProductionFilingOff(pr542DeveeRehearsalLive.sha);
    const identity = await github.identity();
    check(identity.user?.id === 265701760 && identity.repo?.id === 1278654816, 'DEVEE_PR542_GITHUB_IDENTITY_REQUIRED');
    const lease = await hostedLease({ github, cwd, inputs, initialize: true });
    const { privateKey } = readDeveeRollbackJwt(inputs.jwt);
    const descriptor = { leaseReceipt: inputs.hosted.leaseReceipt, deploymentId: lease.vercelDeployment,
      applicationSha: pr542DeveeRehearsal.applicationSha, controllerSha: lease.controllerSha, expiresAt: lease.expiresAt };
    const result = await callHostedDeveeOperator({ action: 'initialize', value: descriptor, privateKey });
    check(result.initialized === true, 'DEVEE_PR542_HOSTED_ADAPTER_NOT_READY');
    return { state: 'isolated_worker_initialized', deploymentId: descriptor.deploymentId, leaseReceipt: descriptor.leaseReceipt };
  }
  if (mode === 'preflight-pr542') {
    await verifyNomBProductionFilingOff(pr542DeveeRehearsalLive.sha);
    const identity = await github.identity();
    check(identity.user?.id === 265701760 && identity.repo?.id === 1278654816, 'DEVEE_PR542_GITHUB_IDENTITY_REQUIRED');
    const response = await fetch(DEVEE_HOSTED_ENDPOINT, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000) });
    check(response.ok, 'DEVEE_PR542_HOSTED_ADAPTER_NOT_READY');
    await hostedLease({ github, cwd, inputs });
    return withProtectedDeveeRollbackOwner({ env, cwd, github, pr542, async run() {
      return { state: 'protected_host_ready', productionFilingOff: true, bothPreviewsProtected: true };
    } });
  }
  let lease;
  let assertionUntil;
  const localSigner = pr542 ? readDeveeRollbackJwt(inputs.jwt) : undefined;
  if (mode === 'timed-pr542') {
    const identity = await github.identity();
    check(identity.user?.id === 265701760 && identity.repo?.id === 1278654816, 'DEVEE_PR542_GITHUB_IDENTITY_REQUIRED');
    await verifyNomBProductionFilingOff(pr542DeveeRehearsalLive.sha);
    lease = await hostedLease({ github, cwd, inputs });
    const proof = await callHostedDeveeOperator({
      action: 'mailbox', value: { leaseReceipt: inputs.hosted.leaseReceipt }, privateKey: localSigner.privateKey,
    });
    check(proof?.ok === true && Number.isSafeInteger(proof.expiresAt)
      && proof.expiresAt > Date.now(), 'DEVEE_PR542_SIGNED_MAILBOX_REQUIRED');
    assertionUntil = proof.expiresAt;
  }
  return withProtectedDeveeRollbackOwner({ env, cwd, github, pr542, async run(owner) {
    const metadata = createDeveeRollbackNative({ cwd, env });
    metadata.verifyIdentity();
    const archives = readDeveeRollbackArchives(inputs.archives);
    const { journal, assertOwner, scopeHash } = owner;
    let prepareDeadline = Infinity;
    const fixtures = createRollbackFixtureOperations({ native: metadata, journal, planHash: scopeHash,
      assertOwner, historicalCleanup: owner.historicalCleanup, freshFixture: pr542,
      beforePreparationWrite: () => check(Date.now() < prepareDeadline, 'DEVEE_ROLLBACK_REHEARSAL_WINDOW_CLOSED'),
    });
    if (pr542) {
      const files = mode === 'timed-pr542' ? readExactDeveeRollbackPdfs(inputs.pdfs) : undefined;
      const hosted = ({ enrollment, files, operationDigest, deadline }) => {
        const scope = { ...enrollment, isSandbox: true, operationDigest, expiresAt: Date.parse(enrollment.expiresAt) };
        return requestHostedDeveeRehearsal({
          enrollment: scope,
          files, delegatedAssertion: signDeveeRollbackAssertion(localSigner),
          getOperatorAssertion: binding => signHostedDeveeOperator({ action: 'file', value: binding, privateKey: localSigner.privateKey }),
          verifyLease: async binding => {
            await assertOwner({ kind: 'scenario', planHash: scopeHash });
            const fresh = await hostedLease({ github, cwd, inputs });
            check(digest(fresh) === digest(lease) && binding.applicationSha === pr542DeveeRehearsal.applicationSha
              && binding.scopeHash === scopeHash && binding.expiresAt <= lease.expiresAt && Date.now() < deadline,
            'DEVEE_PR542_HOSTED_LEASE_UNVERIFIED');
            const seed = await callHostedDeveeOperator({ action: 'seed', value: binding, privateKey: localSigner.privateKey });
            return seed.seeded === true && Date.now() < deadline;
          },
        }).catch(async error => {
          if (error.message !== 'DEVEE_HOSTED_OUTCOME_UNKNOWN') throw error;
          try {
            const binding = createHostedDeveeBinding(scope, scope.expiresAt - 1);
            const diagnostic = readHostedDeveeDiagnostic(await callHostedDeveeOperator({
              action: 'read-diagnostic', value: binding, privateKey: localSigner.privateKey,
            }));
            if (diagnostic) error.diagnostic = diagnostic;
          } catch { /* No protected diagnostic was verified. Reconcile the original result. */ }
          throw error;
        });
      };
      const hostedRead = async ({ enrollment, operationDigest }) => {
        const expiresAt = Date.parse(enrollment.expiresAt);
        const binding = createHostedDeveeBinding({ ...enrollment, isSandbox: true, operationDigest, expiresAt }, expiresAt - 1);
        const receipt = await callHostedDeveeOperator({ action: 'read', value: binding, privateKey: localSigner.privateKey });
        return verifyHostedDeveeReceipt(binding, receipt, [3454, 618]);
      };
      const event = 'outlook_devee_rollback_rehearsal.started';
      const current = await journal.read();
      const original = current.find(record => record.payload.event === event);
      check(original || mode !== 'cleanup-pr542', 'DEVEE_PR542_ORIGINAL_REHEARSAL_REQUIRED');
      if (!original) {
        check(Math.min(assertionUntil, lease.expiresAt) > Date.now() + 5 * 60000, 'DEVEE_PR542_HOSTED_WINDOW_TOO_SHORT');
      }
      const start = original ?? await journal.append(event, { startedAt: Date.now(),
        applicationSha: pr542DeveeRehearsal.applicationSha, leaseReceipt: inputs.hosted.leaseReceipt },
      { expectedPreviousHash: current.at(-1)?.payload.recordHash ?? null, idempotent: true });
      check(mode === 'cleanup-pr542' || start.payload.data.leaseReceipt === inputs.hosted.leaseReceipt,
        'DEVEE_PR542_ORIGINAL_LEASE_REQUIRED');
      return runTimedDeveeRehearsal({
        originalStartedAt: start.payload.data.startedAt,
        initialMode: mode === 'cleanup-pr542' ? 'cleanup' : 'rehearse',
        preflight: async () => {
          await owner.assertFilingOff();
          if (mode === 'timed-pr542') {
            check(Math.min(assertionUntil, lease.expiresAt) > Date.now() + 5 * 60000,
              'DEVEE_PR542_HOSTED_WINDOW_TOO_SHORT');
          }
        },
        advance: (phase, timing, diagnostics) => {
          prepareDeadline = mode === 'timed-pr542'
            ? Math.min(timing.prepareDeadline, assertionUntil - 300000, lease.expiresAt - 300000) : timing.prepareDeadline;
          return advanceProtectedDeveeRollback({
            mode: phase, owner, metadata, fixtures, archives, files, hosted, hostedRead, prepareDeadline, diagnostics,
            filingDeadline: mode === 'timed-pr542'
              ? Math.min(timing.prepareDeadline + 300000, assertionUntil, lease.expiresAt) : timing.deadline,
          });
        },
        progress: state => console.error(JSON.stringify(state)),
      });
    }
    const files = mode === 'rehearse' ? readExactDeveeRollbackPdfs(inputs.pdfs) : undefined;
    const jwtCredentials = mode === 'rehearse' ? readDeveeRollbackJwt(inputs.jwt) : undefined;
    return advanceProtectedDeveeRollback({ mode, owner, metadata, fixtures, archives, files, jwtCredentials });
  } });
}

main().then(result => {
  console.log(JSON.stringify(result));
  if (result.status && result.status !== 'passed'
    && !(process.argv[2] === 'cleanup-pr542' && result.cleanupVerified)) process.exitCode = 1;
}).catch(error => {
  const code = error?.code || error?.message;
  console.error(/^[A-Z0-9_]+$/u.test(code ?? '') ? code : 'DEVEE_PROTECTED_ROLLBACK_REFUSED');
  process.exitCode = 1;
});
