import assert from 'node:assert/strict';
import test from 'node:test';
import {
  invoiceFinalDeveeOriginal,
  verifyInvoiceFinalDeveeExecution,
} from '../scripts/rapid-release-invoice-final-devee-closure.mjs';

const owner = { id: 265701760, login: 'hocheunglai-oss' };
const repository = 'hocheunglai-oss/fcos';
const environment = { id: 23178773471, name: 'fcos-production-release' };
const sha = 'a'.repeat(40);
const env = {
  GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_REPOSITORY: repository,
  GITHUB_RUN_ID: '1234', GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: sha,
};
const run = {
  id: 1234, status: 'in_progress', conclusion: null, run_attempt: 1, event: 'workflow_dispatch',
  actor: owner, triggering_actor: owner, repository: { id: 1278654816 },
  path: '.github/workflows/fcos-rapid-invoice-final-devee-closure.yml',
  display_title: 'Close FCOS invoice final DEVEE 47133244797', head_branch: 'main', head_sha: sha,
};

function harness({ samples = [run], otherRun = () => false, hasApproval = true, branchSha = sha, incomplete = false } = {}) {
  let reads = 0;
  let waits = 0;
  const routes = {
    '/actions/runs/1234/approvals': hasApproval ? [{ state: 'approved', user: owner, environments: [environment] }] : [],
    '/environments/fcos-production-release': {
      ...environment, can_admins_bypass: false,
      protection_rules: [{ type: 'required_reviewers', reviewers: [{ reviewer: owner }] }],
    },
    '/branches/main': { protected: true, commit: { sha: branchSha } },
    '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID': { value: String(invoiceFinalDeveeOriginal.handoverId) },
    '/actions/variables/FCOS_RAPID_RELEASE_ENABLED': { value: 'true' },
  };
  const github = {
    identity: async () => ({ user: owner, repo: { id: 1278654816, default_branch: 'main', permissions: { admin: true } } }),
    read: async path => {
      const route = path.replace('/repos/' + repository, '');
      if (route === '/actions/runs/1234') return samples[Math.min(reads++, samples.length - 1)];
      if (route.startsWith('/actions/runs?status=')) {
        const workflow_runs = otherRun(reads) ? [{ id: 5678 }] : [];
        return { total_count: incomplete ? 100 : workflow_runs.length, workflow_runs };
      }
      assert.ok(Object.hasOwn(routes, route), route);
      return routes[route];
    },
  };
  const options = { readHead: () => sha, wait: async () => { waits += 1; } };
  return { execute: () => verifyInvoiceFinalDeveeExecution(env, github, options), waits: () => waits };
}

test('closure waits for a live exact run and an exclusive complete queue', async () => {
  const check = harness({ samples: [{ ...run, status: 'waiting' }, run], otherRun: sample => sample === 1 });
  await check.execute();
  assert.equal(check.waits(), 1);
});

test('closure stops for persistent overlap and incomplete queue evidence', async () => {
  const overlap = harness({ otherRun: () => true });
  await assert.rejects(overlap.execute, /INVOICE_FINAL_DEVEE_CLOSURE_COMPETING_WORKFLOW/);
  assert.equal(overlap.waits(), 3);
  const incomplete = harness({ incomplete: true });
  await assert.rejects(incomplete.execute, /INVOICE_FINAL_DEVEE_CLOSURE_QUEUE_INCOMPLETE/);
  assert.equal(incomplete.waits(), 0);
});

test('closure still requires native approval and a matching protected checkout after liveness checks', async () => {
  await assert.rejects(harness({ hasApproval: false }).execute, /INVOICE_FINAL_DEVEE_CLOSURE_REVIEW_MISMATCH/);
  await assert.rejects(harness({ branchSha: 'b'.repeat(40) }).execute, /INVOICE_FINAL_DEVEE_CLOSURE_PROTECTED_SOURCE_MISMATCH/);
  const stopped = harness({ samples: [{ ...run, status: 'completed', conclusion: 'failure' }] });
  await assert.rejects(stopped.execute, /INVOICE_FINAL_DEVEE_CLOSURE_NATIVE_RUN_STOPPED/);
  assert.equal(stopped.waits(), 0);
});
