import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { executeSharedMirror } from './sync-salesforce-shared-repository.mjs';
import { deveeSourceProof } from './salesforce-workflow-state.mjs';
import { git, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { assertPermanentHandover, githubClient } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { verifyStemFixedBundle } from './lib/rapid-release/stem-fixed-bundle-readback.mjs';
import { qualifyStemFixedDeveeSource, stemFixedValidation, withCandidateSource } from './lib/rapid-release/stem-fixed-devee-preparation.mjs';
import { restoreStemFixedPromotionState } from './lib/rapid-release/stem-fixed-promotion-state.mjs';
import { inspectMirrorRecovery, mirrorRecovery as p, originalMirrorJournal, recoveredMirrorData,
  verifyMirrorRecoveryRun } from './lib/rapid-release/stem-fixed-mirror-recovery.mjs';

async function verifyDeveeAndMirror(env, records) {
  const temp = mkdtempSync(join(env.RUNNER_TEMP, 'stem-mirror-recovery-'));
  try {
    console.log('Rechecking the exact candidate source, live identity, DEVEE jobs and mirror');
    await withCandidateSource(process.cwd(), async ({ candidate, candidateDirectory }) => {
      const response = await fetch(targets().origin + '/app-version.json',
        { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000) });
      check(response.ok && (await response.json()).commit === candidate.parent, 'STEM_FIXED_MIRROR_BASELINE_CHANGED');
      console.log('Candidate and live identity verified');
      const commandEnvironment = authenticateHostedSalesforce({
        directory: temp, cwd: candidateDirectory, env: { ...env, HOME: temp }, onlyDeveeForPreparation: true,
      });
      const native = cliSalesforceProvider({ cwd: candidateDirectory, commandEnvironment });
      const validation = records[1].payload.data.job;
      const deployment = records[4].payload.data.job;
      check(deployment.id === p.deploymentJobId, 'STEM_FIXED_MIRROR_DEPLOYMENT_CHANGED');
      const state = await restoreStemFixedPromotionState({
        preparation: { validationJobId: validation.id, deploymentJobId: deployment.id, deploymentMethod: deployment.method,
          validationSubmittedAt: validation.submittedAt, deploymentSubmittedAt: deployment.submittedAt,
          sourceTreeHash: stemFixedValidation.sourceTreeHash, mirrorCommit: p.mirrorCommit, mirrorPullRequest: p.pullRequest },
        checkpoints: [],
        readNativeJob(environment, id) {
          native.verifyIdentity(environment);
          return native.report(environment, id);
        },
      });
      const sourceRoot = join(candidateDirectory, 'force-app/main/default');
      verifyStemFixedBundle({ environment: fcosSalesforceEnvironment('devee'), sourceRoot, commandEnvironment });
      const proof = deveeSourceProof(state);
      console.log('DEVEE job reports and bundle verified');
      executeSharedMirror({ mode: 'check', metadataRoot: sourceRoot,
        expectedHead: { pullRequest: p.pullRequest, commit: p.mirrorCommit },
        proofResolver(inventory) {
          check(inventory.sourceTreeHash === proof.sourceTreeHash, 'STEM_FIXED_MIRROR_SOURCE_CHANGED');
          return proof;
        },
      });
    });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function execute(env) {
  const revision = env.GITHUB_SHA, runId = Number(env.GITHUB_RUN_ID);
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_RUN_ATTEMPT === '1'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_WORKFLOW_SHA === revision && isSha(revision)
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true' && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(p.handoverId)
    && git(process.cwd(), ['rev-parse', 'HEAD']) === revision
    && !git(process.cwd(), ['status', '--porcelain', '--untracked-files=no']), 'STEM_FIXED_MIRROR_PROTECTED_DISPATCH_REQUIRED');
  check(git(process.cwd(), ['rev-parse', '--is-shallow-repository']) === 'false', 'STEM_FIXED_MIRROR_HISTORY_REQUIRED');
  await qualifyStemFixedDeveeSource(process.cwd());
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: p.dispatcher, actions: true });
  const { user, repo } = await github.identity();
  check(user.id === p.botId && repo.id === p.repositoryId && repo.owner.id === p.ownerId
    && repo.default_branch === 'main', 'STEM_FIXED_MIRROR_REPO_MISMATCH');
  const api = '/repos/' + targets().repository;
  const [handover, originalJob] = await Promise.all([
    github.read(api + '/deployments/' + p.handoverId),
    verifyMirrorRecoveryRun(github, { runId: p.originalRunId, revision: p.dispatcher, original: true, completed: true }),
  ]);
  const active = assertPermanentHandover(handover, { controllerSha: p.dispatcher }, p.ownerId);
  const journal = originalMirrorJournal(github);
  await withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    const verifyCurrent = async () => {
      const [branch] = await Promise.all([github.read(api + '/branches/main'),
        verifyMirrorRecoveryRun(github, { runId, revision, completed: false }),
        verifyNativeHandoverDatabase(db, active)]);
      check(branch.protected && branch.commit.sha === revision, 'STEM_FIXED_MIRROR_CONTROLLER_CHANGED');
    };
    await verifyCurrent();
    const records = await journal.read();
    const inspect = rows => inspectMirrorRecovery(rows, stemFixedValidation.fingerprint);
    const { intent, receipt } = inspect(records);
    check(Date.parse(records[5].created_at) <= Date.parse(originalJob.completed_at), 'STEM_FIXED_MIRROR_INTENT_TIME_MISMATCH');
    check(!receipt, 'STEM_FIXED_MIRROR_ALREADY_RECONCILED');
    await journal.assertNoUnresolvedOtherRelease();
    console.log('Native approval, active handover and pending intent verified');
    await verifyDeveeAndMirror(env, records);
    await verifyCurrent();
    const data = recoveredMirrorData(intent, { runId, revision });
    try {
      await journal.append('salesforce.checkpoint', data, { expectedPreviousHash: p.previousHash });
    } catch {
      // Read back the original intent if the append outcome is uncertain.
    }
    const resolved = inspect(await journal.read()).receipt;
    check(resolved?.payload.data.evidenceDigest === data.evidenceDigest, 'STEM_FIXED_MIRROR_RECEIPT_UNVERIFIED');
    console.log(JSON.stringify({ receiptId: resolved.id, providerWrites: 0 }));
  });
}

execute(process.env).catch(error => {
  console.error(error.code || 'STEM_FIXED_MIRROR_RECOVERY_STOPPED');
  process.exitCode = 1;
});
