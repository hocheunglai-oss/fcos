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
