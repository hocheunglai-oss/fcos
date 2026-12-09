import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { main as promote } from './deploy-salesforce-environments.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest, git, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { verifyStemFixedBundle } from './lib/rapid-release/stem-fixed-bundle-readback.mjs';
import { stemFixedValidation, withCandidateSource } from './lib/rapid-release/stem-fixed-devee-preparation.mjs';
import { restoreStemFixedPromotionState } from './lib/rapid-release/stem-fixed-promotion-state.mjs';

const release = {
  runId: 48222728333, attempt: 2, handoverId: 8398921149, ownerId: 265701760, repositoryId: 1278654816,
  controller: '7a46d5003dcd9f0800078430eaefb4e706edb6c1',
  candidate: '958a485315cc24d7f056462eac659ebb4825e06e',
  manifest: '48eeec8a5ddcb2078139b10b31fa17c6a0c92689c9a8dd540b413424d7922c0b',
  journalTail: 'c24bf4af5663fcd9e4aa22bb7f1f34acd347000103f7b2b871574bce09b07680',
  releaseId: 'rapid-958a485315cc-stem-fixed-unit',
  validation: '0AfHF000007NIeY0AW', deployment: '0AfHF000007NnnB0AS',
  mirrorCommit: '9b39eadc17f09a0198199914eb779f5cca1ee8ae', mirrorPullRequest: 9,
};
const writeBoundary = new Error('READ_ONLY_QAT_WRITE_BOUNDARY');
const owner = user => user?.id === release.ownerId && user.login === targets().account;
const possibleCauses = [
  [/The live DEVEE identity|live DEVEE identity/u, 'DEVEE_DEPLOYMENT_PROOF_REFUSED'],
  [/not match the frozen DEVEE|proof changed during live verification/u, 'DEVEE_LOCAL_STATE_DRIFT'],
  [/Salesforce identity mismatch/u, 'SALESFORCE_CLI_IDENTITY_MISMATCH'],
  [/no matching open draft|must be open, draft/u, 'MIRROR_DRAFT_SELECTION_REFUSED'],
  [/GitHub App|isolated shared-repository GitHub|shared Salesforce repository identity/u, 'MIRROR_CREDENTIAL_OR_SCOPE_REFUSED'],
  [/mirror differs|does not match the authoritative|mirror manifest/u, 'MIRROR_OWNED_SOURCE_MISMATCH'],
  [/draft pull request head|draft pull request no longer matches|previously verified publication/u, 'MIRROR_DRAFT_HEAD_MISMATCH'],
  [/Salesforce org|NoAuthorization|keychain|secret service/u, 'SALESFORCE_CLI_AUTH_REFUSED'],
  [/HTTP (?:401|403|429)|API rate limit/u, 'PROVIDER_AUTH_OR_RATE_LIMIT'],
];

function diagnose(error) {
  let code = possibleCauses.find(([pattern]) => pattern.test(String(error?.message || '')))?.[1];
  if (!code && /^[A-Z][A-Z0-9_]{4,100}$/u.test(error?.code || '')) code = error.code;
  const location = String(error?.stack || '').split('\n').slice(1).flatMap(line =>
    [...line.matchAll(/\/scripts\/((?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.mjs):([0-9]+):([0-9]+)/gu)]
      .map(([, file, row, column]) => ({ file, row: Number(row), column: Number(column) }))).slice(0, 8);
  return { code: code || 'UNCLASSIFIED_PRE_QAT_ERROR', location };
}

async function readOriginal(env) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted' && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_RUN_ATTEMPT === '1'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA
    && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(release.handoverId)
    && git(process.cwd(), ['rev-parse', 'HEAD']) === env.GITHUB_SHA, 'DIAGNOSTIC_PROTECTED_DISPATCH_REQUIRED');
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: release.candidate, actions: true });
  const api = '/repos/' + targets().repository;
  const runPath = api + '/actions/runs/';
  const [original, branch, native, reviews, target] = await Promise.all([
    github.read(runPath + release.runId), github.read(api + '/branches/main'),
    github.read(runPath + env.GITHUB_RUN_ID), github.read(runPath + env.GITHUB_RUN_ID + '/approvals'), github.read(api),
  ]);
  check(target.id === release.repositoryId && owner(target.owner) && branch.protected && branch.commit.sha === env.GITHUB_SHA
    && native.status === 'in_progress' && native.run_attempt === 1 && native.head_sha === env.GITHUB_SHA
    && native.path?.split('@')[0] === '.github/workflows/fcos-stem-fixed-pre-qat-diagnosis.yml'
    && owner(native.actor) && owner(native.triggering_actor)
    && reviews.some(entry => entry.state === 'approved' && owner(entry.user)
      && entry.environments?.some(item => item.id === 23178773471 && item.name === 'fcos-production-release')),
  'DIAGNOSTIC_NATIVE_REVIEW_REQUIRED');
  check(original.head_sha === release.controller && original.run_attempt === release.attempt
    && original.status === 'completed' && original.conclusion === 'failure'
    && owner(original.actor) && owner(original.triggering_actor)
    && original.display_title === 'FCOS rapid resume ' + release.manifest + ' ' + release.candidate,
  'DIAGNOSTIC_ORIGINAL_RUN_CHANGED');
  const journal = new DeploymentJournal({ github, releaseId: release.releaseId, manifestHash: release.manifest, actorIds: [41898282, release.ownerId] });
  const records = await journal.read();
  const pending = pendingOperations(records);
  check(records.at(-1)?.payload.recordHash === release.journalTail
    && pending.length === 1 && pending[0].event === 'prerequisites.intent'
    && !records.some(({ payload: { event, data } }) => event.startsWith('promote.')
      || event === 'salesforce.checkpoint' && ['qat', 'production'].includes(data.stage)),
  'DIAGNOSTIC_ORIGINAL_JOURNAL_CHANGED');
  return records;
}

async function execute(env) {
  const records = await readOriginal(env);
  const jobs = ['validation', 'deployment'].map(operation => records.findLast(({ payload: { event, data } }) =>
    event === 'salesforce.checkpoint' && data.stage === 'devee' && data.operation === operation && data.outcome === 'resolved')?.payload.data.job);
  const [validation, deployment] = jobs;
  check(validation?.id === release.validation && deployment?.id === release.deployment
    && deployment.validationId === validation.id, 'DIAGNOSTIC_DEVEE_JOB_CHANGED');
  const temp = mkdtempSync(join(env.RUNNER_TEMP, 'stem-pre-qat-diagnosis-'));
  try {
    await withCandidateSource(process.cwd(), async ({ candidate, candidateDirectory }) => {
      check(candidate.sha === release.candidate, 'DIAGNOSTIC_SOURCE_MISMATCH');
      const commandEnvironment = authenticateHostedSalesforce({ directory: temp, cwd: candidateDirectory, env });
      const native = cliSalesforceProvider({ cwd: candidateDirectory, commandEnvironment });
      const state = await restoreStemFixedPromotionState({
        preparation: { validationJobId: validation.id, deploymentJobId: deployment.id, deploymentMethod: deployment.method,
          validationSubmittedAt: validation.submittedAt, deploymentSubmittedAt: deployment.submittedAt,
          sourceTreeHash: stemFixedValidation.sourceTreeHash, mirrorCommit: release.mirrorCommit, mirrorPullRequest: release.mirrorPullRequest },
        checkpoints: [],
        readNativeJob(environment, id) {
          native.verifyIdentity(environment);
          return native.report(environment, id);
        },
      });
      await promote(['--complete-owned-tree', '--resume'], {
        resumePrepared: {
          candidateDirectory, state, fingerprint: stemFixedValidation.fingerprint, sourceTreeHash: stemFixedValidation.sourceTreeHash,
          expectedMirrorHead: { pullRequest: release.mirrorPullRequest, commit: release.mirrorCommit },
          testedSandboxDeployment: true,
          adapter: {
            journal: { checkpoint({ stage, operation, record }) {
              check(stage === 'devee' && record.status === 'Succeeded', 'DIAGNOSTIC_PROVIDER_WRITE_REFUSED');
              console.log(JSON.stringify({ readback: stage, operation, status: record.status }));
            } },
            ownership: { assert(binding) {
              check(binding.stage === 'qat' && binding.operation === 'validation', 'DIAGNOSTIC_PROVIDER_WRITE_REFUSED');
              throw writeBoundary;
            } },
          },
          verifyDeployment({ environment, sourceRoot }) {
            check(environment.key === 'devee', 'DIAGNOSTIC_PROVIDER_WRITE_REFUSED');
            verifyStemFixedBundle({ environment: fcosSalesforceEnvironment('devee'), sourceRoot, commandEnvironment });
            console.log(JSON.stringify({ readback: 'devee', operation: 'bundle', status: 'verified' }));
          },
          authorizeProduction() { throw Error('DIAGNOSTIC_PROVIDER_WRITE_REFUSED'); },
        },
      });
      check(false, 'DIAGNOSTIC_EXPECTED_WRITE_BOUNDARY_NOT_REACHED');
    });
  } catch (error) {
    if (error !== writeBoundary) throw error;
    console.log(JSON.stringify({ readback: 'qat', operation: 'pre-validation', status: 'read-only boundary reached', providerWrites: 0 }));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

execute(process.env).catch(error => {
  console.error(JSON.stringify(diagnose(error)));
  process.exitCode = 1;
});
