import { createPrivateKey } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createJwtBearerAssertion } from '../api/_salesforce.js';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { providerRuntime } from './fcos-connections.mjs';
import { digest, git, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { pair, pairHash } from './lib/rapid-release/outlook-devee-pair.mjs';
import { assertDeveePairCaptureAbsent, assertDeveePairEnrollmentWindow, bindDeveePairCapture, pairCleanupReserveMs,
  readDeveePairCaptureBinding, readDeveePairCaptureRequest } from './lib/rapid-release/outlook-devee-pair-capture.mjs';
import { advanceProtectedDeveeRollback, withProtectedDeveeRollbackOwner } from './lib/rapid-release/outlook-devee-rollback-owner.mjs';
import { readDeveeRollbackArchives, verifyDeveeRollbackMetadataReport } from './lib/rapid-release/outlook-devee-rollback-metadata.mjs';
import { readExactDeveeRollbackPdfs, readDeveeRollbackJwt } from './lib/rapid-release/outlook-devee-rollback-inputs.mjs';
import { createDeveeRollbackNative } from './lib/rapid-release/outlook-devee-rollback-native.mjs';
import { createRollbackFixtureOperations } from './lib/rapid-release/outlook-devee-rollback-operations.mjs';
import { runTimedDeveeRehearsal } from './lib/rapid-release/outlook-devee-timed-rehearsal.mjs';
import { checkProviders, verifyLeaseInputs } from './lib/rapid-release/devee-pair/lease.mjs';
import { asHostedOwnerProof, sendHostedExecution, sendOperatorCommand } from './lib/rapid-release/devee-pair/operator.mjs';
import { hashText, hostedLeaseDigest, kinds } from './lib/rapid-release/devee-pair/protocol.mjs';

const devee = fcosSalesforceEnvironment('devee');
const read = path => {
  check(isAbsolute(path ?? ''), 'DEVEE_PAIR_INPUT_REQUIRED');
  const stat = lstatSync(path);
  check(stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid() && !(stat.mode & 0o077), 'DEVEE_PAIR_INPUT_REQUIRED');
  return readFileSync(path, 'utf8');
};
const json = path => JSON.parse(read(path));

async function connect({ github, inputs, cwd }) {
  const files = readExactDeveeRollbackPdfs(inputs.pdfs);
  const { lease } = json(inputs.lease);
  const active = json(inputs.active), capture = json(inputs.capture), descriptor = json(inputs.descriptor);
  const signer = readDeveeRollbackJwt(inputs.jwt);
  const key = createPrivateKey(read(inputs.operatorKey));
  const controllerSha = git(cwd, ['rev-parse', 'HEAD']);
  const pilotUserId = inputs.pilotUserId;
  const clientIdSha256 = hashText(signer.clientId);
  const deadline = verifyLeaseInputs({ lease, active, descriptor, capture, files, key, pilotUserId });
  const vercel = providerRuntime('vercel');
  check(vercel.credentialAvailable && clientIdSha256 === pair.clientIdSha256, 'DEVEE_PAIR_IDENTITY_UNVERIFIED');
  const getVercel = async path => {
    const response = await fetch('https://api.vercel.com' + path + '?teamId=' + encodeURIComponent(targets().teamId), {
      headers: { authorization: 'Bearer ' + vercel.env.VERCEL_TOKEN }, redirect:'error', cache:'no-store',
      signal: AbortSignal.timeout(15000),
    });
    check(response.ok, 'DEVEE_PAIR_HOST_UNVERIFIED');
    return response.json();
  };
  const operator = { deploymentId: lease.candidateAlias, operationId: descriptor.operationId, privateKey: key };
  const inspect = async () => {
    await checkProviders({ github, lease, descriptor, controllerSha, getVercel });
    const result = await sendOperatorCommand({ ...operator, action: 'read' });
    check(!result.closed && result.captures?.length === 2 && kinds.every((kind,i) => {
      const row = result.captures.find(item => item.kind === kind);
      const review = capture.reviews[i];
      return row?.id === review.submissionId && row.capturedAt === review.capturedAt && row.name === files[i].filename
        && row.sha256 === pair.cases[i] && row.base64 === files[i].bytes.toString('base64');
    }), 'DEVEE_PAIR_CURRENT_MAILBOX_REQUIRED');
  };
  const invoke = async ({ enrollment, operationDigest, deadline: filingDeadline = deadline }, send) => {
    const scope = { controllerSha, pilotUserId, clientIdSha256, filingSourceSha256: pair.workerSha256,
      expiresAt: Math.min(Date.parse(enrollment.expiresAt), deadline, filingDeadline),
      unrelatedNominationId: enrollment.unrelatedNominationId,
      nominations: enrollment.nominationIds.map((nominationId,i) => ({ nominationId, sha256: pair.cases[i] })) };
    const wire = { ...operator, scope };
    const leaseDigest = hostedLeaseDigest(wire);
    const status = () => sendOperatorCommand({ ...operator, action:'status' });
    if (send) {
      await inspect();
      check(scope.expiresAt >= Date.now() + 75_000 && (await status()).execution?.state === 'ready'
        && scope.expiresAt >= Date.now() + 75_000, 'DEVEE_PAIR_WINDOW_CLOSED');
      const assertion = createJwtBearerAssertion({ ...signer, username: 'fcos-nom-b-filing@cosulich.com.hk.devee',
        loginUrl: devee.instanceUrl });
      // A lost reply is recovered by reading the original claim. Never repeat the delegated assertion.
      try {
        await sendHostedExecution({ ...wire, assertion, clientId: signer.clientId, leaseDigest });
      } catch { /* Read the signed operation's durable status below. */ }
    }
    if (!send) await checkProviders({ github, lease, descriptor, controllerSha, getVercel });
    const { execution } = await status();
    if (execution?.state === 'failed' && execution.leaseDigest === leaseDigest) {
      const { code, diagnostic: { stage, httpStatus } = {} } = execution.error ?? {};
      console.error(JSON.stringify({ phase:'hosted', stage: /^[a-z-]{2,40}$/.test(stage) ? stage : 'unknown',
        code: /^[A-Z_]{4,55}$/.test(code) ? code : 'FAILED', ...(Number.isInteger(httpStatus) && { httpStatus }) }));
    }
    const proof = asHostedOwnerProof(execution, { ...wire, orgId: devee.orgId, actorId: pair.actorId });
    return { ...proof, receiptDigest: digest(execution), traceDigest: digest({operationDigest, leaseDigest}) };
  };
  return { files, inspect, deadline, openedAt: Date.parse(active.verifiedAt),
    binding: digest({ lease, descriptor, openedAt: active.verifiedAt, capture: digest(capture), controllerSha, clientIdSha256 }),
    hosted: args => invoke(args,true), hostedRead: args => invoke(args,false) };
}

async function main() {
  const [mode, path] = process.argv.slice(2);
  check(process.argv.length === 4 && ['preflight', 'rehearse', 'cleanup'].includes(mode), 'DEVEE_PAIR_MODE_REQUIRED');
  const inputs = json(path);
  check(inputs && Object.keys(inputs).length === 2 && Object.hasOwn(inputs, 'archives')
    && typeof inputs.captureRequest === 'string' && isAbsolute(inputs.captureRequest), 'DEVEE_PAIR_CAPTURE_INPUT_REQUIRED');
  if (mode !== 'cleanup') assertDeveePairCaptureAbsent(inputs.captureRequest);
  const cwd = process.cwd(), env = { ...process.env };
  const runtime = providerRuntime('github');
  check(isAbsolute(runtime.env.GH_CONFIG_DIR ?? ''), 'DEVEE_ROLLBACK_PROJECT_CLI_REQUIRED');
  const token = execFileSync(runtime.command, ['auth', 'token', '--hostname', 'github.com'], {
    env: runtime.env, timeout: 15000, encoding:'utf8', stdio:['ignore','pipe','pipe'],
  }).trim();
  const github = githubClient({ token, candidateSha: pair.applicationSha, actions:false });
  return withProtectedDeveeRollbackOwner({ github, cwd, env, pr578:true, async run(owner) {
    const sf = providerRuntime('salesforce');
    const metadata = createDeveeRollbackNative({ cwd, command:sf.command, env:sf.env, planHash:pairHash });
    const { journal, assertOwner } = owner;
    metadata.verifyIdentity();
    await owner.assertFilingOff();
    const archives = readDeveeRollbackArchives(inputs.archives, pairHash);
    const current = await journal.read();
    const event = 'outlook_devee_rollback_rehearsal.started';
    const prior = current.find(row => row.payload.event === event);
    if (mode === 'cleanup') check(prior, 'DEVEE_PAIR_ORIGINAL_REQUIRED');
    else {
      check(!current.length, 'DEVEE_PAIR_RECONCILE_ORIGINAL');
      metadata.assertNoDeployments();
      metadata.assertInstalled(false);
      const id = pair.metadata.qualifiedInstallJob;
      const verified = verifyDeveeRollbackMetadataReport(metadata.report(id), {
        id, kind:'install-validation', submittedAt:pair.metadata.checkedAt,
      });
      check(verified === pair.metadata.validationDigest, 'DEVEE_PAIR_VALIDATION_DRIFT');
      if (mode === 'preflight') return { state:'preflight', qualifiedInstall:id, scope:pairHash };
    }
    const progress = state => console.error(JSON.stringify(state));
    const start = prior ?? await journal.append(event, { startedAt:Date.now(), applicationSha:pair.applicationSha },
      {expectedPreviousHash:null,idempotent:true});
    let worker;
    // Recover an already submitted request by status only. Expired or missing host
    // credentials must never prevent native cleanup.
    if (mode === 'cleanup') {
      try {
        const binding = readDeveePairCaptureBinding({ chain: current, planHash: pairHash, startHash: start.payload.recordHash });
        if (binding && Date.now() < binding.filingDeadline) {
          const request = readDeveePairCaptureRequest(inputs.captureRequest);
          const observed = request && await connect({ github, inputs: request, cwd });
          if (observed?.binding === binding.binding && observed.deadline === binding.leaseDeadline) {
            worker = { ...observed, filingDeadline: binding.filingDeadline };
          }
        }
      } catch { /* The native owner waits for grant expiry before assessing any unknown outcome. */ }
    }
    let prepareDeadline;
    const fixtures = createRollbackFixtureOperations({ native:metadata, journal, planHash:pairHash, assertOwner,
      freshFixture:true, beforePreparationWrite: () => check(worker && Date.now() < Math.min(prepareDeadline,
        worker.filingDeadline - pairCleanupReserveMs), 'DEVEE_ROLLBACK_REHEARSAL_WINDOW_CLOSED') });
    const readHostedStatus = args => worker?.hostedRead({ ...args, deadline: worker.filingDeadline });
    return runTimedDeveeRehearsal({
      originalStartedAt:start.payload.data.startedAt, initialMode:mode === 'cleanup' ? 'cleanup' : 'rehearse',
      preflight:owner.assertFilingOff,
      advance: (phase,timing,diagnostics) => {
        prepareDeadline = timing.prepareDeadline;
        return advanceProtectedDeveeRollback({ mode:phase, owner, metadata, fixtures, archives, diagnostics,
          hostedRead: readHostedStatus, prepareDeadline, filingDeadline: timing.deadline,
          ...(phase === 'rehearse' && { capturePrepared: async () => {
            worker ??= await bindDeveePairCapture({ path: inputs.captureRequest, journal, planHash: pairHash,
              startHash: start.payload.recordHash, timing, progress,
              assertOwner: () => assertOwner({ kind: 'scenario', planHash: pairHash }),
              openCapture: request => connect({ github, inputs: request, cwd }) });
            return { ...worker, hostedRead: readHostedStatus,
              beforeEnrollment: () => assertDeveePairEnrollmentWindow(worker.filingDeadline, prepareDeadline) };
          } }),
        });
      },
      progress,
    });
  } });
}
main().then(result => {
  console.log(JSON.stringify(result));
  if (result.status && result.status !== 'passed' && !(process.argv[2] === 'cleanup' && result.cleanupVerified))
    process.exitCode = 1;
}).catch(error => {
  const code = error?.code || error?.message;
  console.error(/^[A-Z0-9_]{3,90}$/.test(code ?? '') ? code : 'DEVEE_PAIR_REFUSED');
  process.exitCode = 1;
});
