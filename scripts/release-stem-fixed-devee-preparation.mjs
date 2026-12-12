#!/usr/bin/env node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { materializeStemFixedSource } from './lib/rapid-release/stem-fixed-source.mjs';
import { createStemFixedPreparationJournal, stemFixedPreparationWorkflow, verifyFailedStemFixedPreparation } from './lib/rapid-release/stem-fixed-preparation-receipt.mjs';
import { prepareStemFixedDevee, qualifyStemFixedDeveeSource, stemFixedValidation } from './lib/rapid-release/stem-fixed-devee-preparation.mjs';
import { assertPermanentHandover, githubClient } from './lib/rapid-release/providers.mjs';
import { git, requireCondition, targets } from './lib/rapid-release/contract.mjs';
import { pendingOperations } from './lib/rapid-release/journal.mjs';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { verifyStemFixedQuickClosure } from './release-stem-fixed-devee-quick-closure.mjs';

const preparationJob = 'prepare-devee-and-mirror';
const protectedEnvironment = 'fcos-production-release';

export function assertPreparationRun({ run, jobs, gate, reviews, repository, dispatcher, runId, now = Date.now() }) {
  const ownerId = repository.owner.id;
  requireCondition(run.id === runId && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.status === 'in_progress' && run.path?.split('@')[0] === stemFixedPreparationWorkflow
    && run.head_branch === repository.default_branch && run.head_sha === dispatcher
    && run.repository?.id === repository.id && run.actor?.id === ownerId && run.triggering_actor?.id === ownerId,
  'STEM_FIXED_NATIVE_RUN_MISMATCH');
  requireCondition(jobs.total_count === 2 && jobs.jobs?.length === 2
    && jobs.jobs.every(job => job.run_id === runId && job.run_attempt === 1)
    && jobs.jobs.some(job => job.name === 'qualify' && job.status === 'completed' && job.conclusion === 'success')
    && jobs.jobs.some(job => job.name === preparationJob && job.status === 'in_progress'),
  'STEM_FIXED_NATIVE_JOB_MISMATCH');
  requireCondition(gate.name === protectedEnvironment && gate.can_admins_bypass === false
    && gate.protection_rules?.some(rule => rule.type === 'required_reviewers'
      && rule.reviewers?.some(entry => entry.reviewer?.id === ownerId))
    && reviews.some(review => review.state === 'approved' && review.user?.id === ownerId
      && review.environments?.some(entry => entry.id === gate.id && entry.name === gate.name)),
  'STEM_FIXED_NATIVE_REVIEW_REQUIRED');
  const started = Date.parse(run.created_at);
  requireCondition(Number.isFinite(started) && started <= now && started + 86_400_000 > now,
    'STEM_FIXED_NATIVE_REVIEW_EXPIRED');
  return { runId, attempt: 1, expiresAt: new Date(Math.min(started + 86_400_000, now + 300_000)).toISOString() };
}

async function assertLive(parent, env) {
  const response = await fetch(targets().origin + '/app-version.json', {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000),
  });
  requireCondition(response.ok && (await response.json()).commit === parent
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true', 'STEM_FIXED_LIVE_BASELINE_CHANGED');
}

async function execute(env = process.env) {
  const directory = process.cwd(), dispatcher = env.GITHUB_SHA;
  const runId = Number(env.GITHUB_RUN_ID), handoverId = Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  requireCondition(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_RUN_ATTEMPT === '1' && env.GITHUB_WORKFLOW_SHA === dispatcher
    && Number.isSafeInteger(runId) && runId > 0 && Number.isSafeInteger(handoverId) && handoverId > 0
    && git(directory, ['rev-parse', 'HEAD']) === dispatcher && !git(directory, ['status', '--porcelain', '--untracked-files=no']),
  'STEM_FIXED_PROTECTED_DISPATCH_REQUIRED');
  const candidate = materializeStemFixedSource(directory);
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: dispatcher, actions: true });
  const { user, repo: repository } = await github.identity();
  requireCondition(repository.id === 1278654816 && repository.owner.login === targets().account
    && user.login === 'github-actions[bot]', 'STEM_FIXED_REPOSITORY_MISMATCH');
  const api = '/repos/' + repository.full_name;
  const runPath = api + '/actions/runs/' + runId;
  const handover = await github.read(api + '/deployments/' + handoverId);
  requireCondition(handover.id === handoverId, 'STEM_FIXED_HANDOVER_MISMATCH');
  const active = assertPermanentHandover(handover, { controllerSha: dispatcher }, repository.owner.id);
  const setup = await github.read(api + '/contents/' + active.nativeReview.workflowPath + '?ref=' + dispatcher);
  requireCondition(setup.type === 'file' && setup.sha === active.nativeReview.workflowBlobSha,
    'STEM_FIXED_HANDOVER_WORKFLOW_MISMATCH');
  const journal = createStemFixedPreparationJournal({ github, dispatcher, handoverId, botId: user.id, ownerId: repository.owner.id });

  await withPinnedReadOnlyDatabase({ env, lockStage: true }, async database => {
    const verifyExecution = async () => {
      const [run, jobs, gate, reviews] = await Promise.all([
        github.read(runPath), github.read(runPath + '/attempts/1/jobs?per_page=100'),
        github.read(api + '/environments/' + protectedEnvironment), github.read(runPath + '/approvals'),
      ]);
      const current = assertPreparationRun({ run, jobs, gate, reviews, repository, dispatcher, runId });
      await verifyNativeHandoverDatabase(database, active);
      await assertLive(candidate.parent, env);
      return current;
    };
    await verifyExecution();
    await verifyFailedStemFixedPreparation({ github, repository, botId: user.id });
    await verifyStemFixedQuickClosure({ github });
    const previous = await journal.read();
    requireCondition(!pendingOperations(previous).length && !previous.some(entry =>
      entry.payload.event === 'salesforce.checkpoint' && entry.payload.data.operation !== 'validation'),
    'STEM_FIXED_PREPARATION_REQUIRES_ORIGINAL_READBACK');
    await journal.assertNoUnresolvedOtherRelease();
    const prepared = previous.find(entry => entry.payload.event === 'release.prepared');
    if (prepared) {
      requireCondition(prepared.payload.data.runId === runId, 'STEM_FIXED_PREPARATION_REQUIRES_ORIGINAL_READBACK');
    } else {
      await journal.append('release.prepared', { runId, attempt: 1, dispatcher, handoverId, candidateSha: candidate.sha },
        { expectedPreviousHash: null });
    }
    const keyDirectory = mkdtempSync(join(tmpdir(), 'fcos-stem-fixed-jwt-'));
    let commandEnvironment;
    try {
      commandEnvironment = authenticateHostedSalesforce({ directory: keyDirectory, cwd: directory, env, onlyDeveeForPreparation: true });
    } finally {
      rmSync(keyDirectory, { recursive: true, force: true });
    }
    await prepareStemFixedDevee({ controllerDirectory: directory, runId, attempt: 1, verifyExecution, journal, commandEnvironment });
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv[2] === 'qualify') {
      const candidate = await qualifyStemFixedDeveeSource(process.cwd());
      console.log(JSON.stringify({ candidate, validation: stemFixedValidation, desktopReopen: 'skipped' }));
    } else {
      requireCondition(process.argv[2] === 'prepare', 'STEM_FIXED_MODE_REQUIRED');
      await execute();
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
