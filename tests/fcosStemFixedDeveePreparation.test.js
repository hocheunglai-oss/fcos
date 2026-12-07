import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assertPreparationRun } from '../scripts/release-stem-fixed-devee-preparation.mjs';
import { authenticateHostedSalesforce } from '../scripts/lib/rapid-release/salesforce-hosted-auth.mjs';

function native() {
  const dispatcher = 'a'.repeat(40), runId = 5, ownerId = 8, repositoryId = 1278654816;
  const environment = { id: 23178773471, name: 'fcos-production-release' };
  const owner = { id: ownerId };
  return {
    dispatcher, runId, now: Date.parse('2026-12-07T07:20:00Z'),
    repository: { owner, id: repositoryId, default_branch: 'main' },
    run: {
      id: runId, run_attempt: 1, event: 'workflow_dispatch', status: 'in_progress',
      path: '.github/workflows/fcos-stem-fixed-devee-preparation.yml@refs/heads/main',
      head_branch: 'main', head_sha: dispatcher, repository: { id: repositoryId }, actor: owner, triggering_actor: owner,
      created_at: '2026-12-07T07:00:00Z',
    },
    jobs: { total_count: 2, jobs: [
      { name: 'qualify', status: 'completed', conclusion: 'success', run_id: runId, run_attempt: 1 },
      { name: 'prepare-devee-and-mirror', status: 'in_progress', run_id: runId, run_attempt: 1 },
    ] },
    gate: {
      ...environment, can_admins_bypass: false,
      protection_rules: [{ type: 'required_reviewers', reviewers: [{ reviewer: owner }] }],
    },
    reviews: [{ user: owner, state: 'approved', environments: [environment] }],
  };
}

test('admission requires the exact workflow, run attempt, qualification and protected reviewer', () => {
  const input = native();
  assert.deepEqual(assertPreparationRun(input), { runId: 5, attempt: 1, expiresAt: '2026-12-07T07:25:00.000Z' });
  assert.throws(() => assertPreparationRun({ ...input, run: { ...input.run, event: 'pull_request' } }), /RUN_MISMATCH/);
  assert.throws(() => assertPreparationRun({ ...input, run: { ...input.run, run_attempt: 2 } }), /RUN_MISMATCH/);
  assert.throws(() => assertPreparationRun({ ...input, jobs: { total_count: 3, jobs: input.jobs.jobs } }), /JOB_MISMATCH/);
  assert.throws(() => assertPreparationRun({ ...input, reviews: [] }), /REVIEW_REQUIRED/);
  assert.throws(() => assertPreparationRun({ ...input, gate: { ...input.gate, can_admins_bypass: true } }), /REVIEW_REQUIRED/);
  assert.throws(() => assertPreparationRun({ ...input, now: input.now + 86_400_000 }), /EXPIRED/);
});

test('the DEVEE-only Salesforce authenticating mode cannot combine with Production', () => {
  const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' };
  assert.throws(() => authenticateHostedSalesforce({
    env, onlyDeveeForPreparation: true, onlyProductionForSigningRead: true,
  }), /SALESFORCE_HOSTED_SCOPE_CONFLICT/);
  assert.throws(() => authenticateHostedSalesforce({ env, onlyDeveeForPreparation: true }),
    /SALESFORCE_HOSTED_CREDENTIAL_REQUIRED_DEVEE/);
});

test('GitHub preparation shares the Production release lock and exposes only DEVEE Salesforce credentials', () => {
  const workflow = readFileSync(new URL('../.github/workflows/fcos-stem-fixed-devee-preparation.yml', import.meta.url), 'utf8');
  const [qualification, prepare] = workflow.split('\n  prepare:\n');
  assert.doesNotMatch(qualification, /secrets\.|environment: fcos-production-release/);
  assert.match(qualification, /'fcos-production-release'/);
  assert.match(prepare, /environment: fcos-production-release/);
  assert.match(prepare, /FCOS_RAPID_SALESFORCE_DEVEE_PRIVATE_KEY/);
  assert.doesNotMatch(prepare, /FCOS_RAPID_SALESFORCE_(QAT|PRODUCTION)/);
});

test('protected staging reads the exact completed preparation and rejects display-only or drifted evidence', async () => {
  const { createStemFixedPreparationJournal, verifyStemFixedPreparation, stemFixedPreparationWorkflow } =
    await import('../scripts/lib/rapid-release/stem-fixed-preparation-receipt.mjs');
  const { stemFixedSourceIdentity } = await import('../scripts/lib/rapid-release/stem-fixed-source.mjs');
  const { stemFixedValidation } = await import('../scripts/lib/rapid-release/stem-fixed-devee-preparation.mjs');
  const repo = { id: 1278654816, default_branch: 'main', full_name: 'hocheunglai-oss/fcos',
    owner: { id: 8, login: 'hocheunglai-oss' } };
  const user = { id: 10, login: 'github-actions[bot]' };
  const dispatcher = 'a'.repeat(40);
  const run = {
    id: 22, repository: repo, head_sha: dispatcher, head_branch: 'main',
    actor: repo.owner, triggering_actor: repo.owner, status: 'completed', conclusion: 'success',
    event: 'workflow_dispatch', run_attempt: 1, path: stemFixedPreparationWorkflow,
  };
  const rows = [];
  const github = {
    async identity() { return { repo, user }; },
    async pages() { return rows; },
    async read() { return run; },
    async write(_, body) {
      rows.push({ id: rows.length + 1, creator: user, sha: body.ref, ref: body.ref, payload: body.payload });
    },
  };
  const handoverId = 7;
  const journal = createStemFixedPreparationJournal({ github, dispatcher, handoverId, botId: user.id, ownerId: repo.owner.id });
  const candidate = stemFixedSourceIdentity;
  const manifest = { controllerSha: dispatcher, candidate: { sha: candidate.sha }, previous: { sha: candidate.parent } };
  await journal.append('release.prepared', { runId: run.id, attempt: 1, dispatcher, handoverId, candidateSha: candidate.sha });
  const { fingerprint, jobId } = stemFixedValidation, submittedAt = '2026-12-07T07:00:00.000Z';
  await journal.checkpoint({ fingerprint, stage: 'devee', operation: 'validation',
    record: { status: 'Succeeded', jobId, validationJobId: null, submittedAt } });
  const deploymentJobId = '0AfHF000007NDrl0AG';
  await journal.checkpoint({ fingerprint, stage: 'devee', operation: 'deployment',
    record: { status: 'Succeeded', jobId: deploymentJobId, validationJobId: jobId, submittedAt } });
  await journal.checkpoint({ fingerprint, stage: 'shared_mirror', operation: 'publication',
    record: { status: 'submitting' } });
  const verify = () => verifyStemFixedPreparation({ github, manifest, handoverId });
  await assert.rejects(verify(), /PREPARATION_UNRESOLVED/);
  const commit = 'c'.repeat(40);
  await journal.checkpoint({ fingerprint, stage: 'shared_mirror', operation: 'publication',
    record: { status: 'Succeeded', result: { commit, pullRequest: { number: 9, headRefOid: commit } } } });
  const verified = await verify();
  assert.equal(verified.deploymentJobId, deploymentJobId);
  assert.equal(verified.mirrorCommit, commit);
  assert.equal(verified.mirrorReceiptId, 5);
  run.status = 'in_progress';
  await assert.rejects(verify(), /PREPARATION_RUN_INCOMPLETE/);
  run.status = 'completed';
  await assert.rejects(verifyStemFixedPreparation({ github, manifest, handoverId: 8 }), /JOURNAL_RECORD_INVALID/);
});
