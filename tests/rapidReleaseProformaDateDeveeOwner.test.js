import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { exactApprovalComment, runName, verifyProformaDateDeveeControllerSource, verifyProformaDateDeveeDecision,
  verifyProformaDateDeveeGithub, withProformaDateDeveeOwner, workflowPath
} from '../scripts/lib/rapid-release/proforma-date-devee-owner.mjs';

const repository = 'hocheunglai-oss/fcos';
const repositoryId = 1278654816;
const owner = { id: 265701760, login: 'hocheunglai-oss' };
const runId = 123;
const revision = '9'.repeat(40);
const environment = { id: 23178773471, name: 'fcos-production-release' };

function protectedRun() {
  return {
    runId, revision,
    run: { id: runId, run_attempt: 1, event: 'workflow_dispatch', status: 'in_progress',
      path: workflowPath + '@refs/heads/main', display_title: runName,
      repository: { id: repositoryId }, head_branch: 'main', head_sha: revision, actor: owner, triggering_actor: owner },
    jobs: { total_count: 2, jobs: [
      { name: 'preflight', run_id: runId, run_attempt: 1, status: 'completed', conclusion: 'success' },
      { name: 'devee', run_id: runId, run_attempt: 1, status: 'in_progress' },
    ] },
    branch: { protected: true, commit: { sha: revision } },
    gate: { ...environment, can_admins_bypass: false, deployment_branch_policy: { protected_branches: true },
      protection_rules: [{ type: 'required_reviewers', reviewers: [{ reviewer: owner }] }] },
    reviews: [{ user: owner, state: 'approved', comment: exactApprovalComment, environments: [environment] }],
  };
}

test('requires the exact DEVEE decision and both first-attempt native jobs', () => {
  const valid = protectedRun();
  assert.match(verifyProformaDateDeveeDecision(valid), /^[a-f0-9]{64}$/u);
  for (const [mutate, error] of [
    [data => { data.run.run_attempt = 2; }, /NATIVE_OWNER_CHANGED/u],
    [data => { data.run.path = '.github/workflows/fcos-hk2627965t-sandbox.yml'; }, /NATIVE_OWNER_CHANGED/u],
    [data => { data.branch.commit.sha = '8'.repeat(40); }, /NATIVE_OWNER_CHANGED/u],
    [data => { data.jobs.jobs[0].conclusion = 'skipped'; }, /NATIVE_JOB_CHANGED/u],
    [data => { data.gate.can_admins_bypass = true; }, /NATIVE_GATE_CHANGED/u],
    [data => { data.reviews[0].comment = 'approved'; }, /EXACT_DEVEE_REVIEW_REQUIRED/u],
  ]) {
    const altered = protectedRun();
    mutate(altered);
    assert.throws(() => verifyProformaDateDeveeDecision(altered), error);
  }
});

test('dispatches from the active revision or a protected merge with the identical qualified tree', () => {
  const controllerSha = '8'.repeat(40);
  const tree = '7'.repeat(40);
  const frozenBlob = '6'.repeat(40);
  const file = { type: 'file', path: workflowPath, sha: frozenBlob };
  const controllerCommit = { sha: controllerSha, tree: { sha: tree } };
  const dispatcherCommit = { sha: revision, tree: { sha: tree }, parents: [{ sha: '5'.repeat(40) }, { sha: controllerSha }] };
  const source = { revision, controllerSha, dispatcherCommit, controllerCommit,
    dispatcherTree: tree, controllerTree: tree, dispatcherWorkflow: file, controllerWorkflow: file, frozenBlob };
  verifyProformaDateDeveeControllerSource(source);
  verifyProformaDateDeveeControllerSource({ ...source, revision: controllerSha, dispatcherCommit: controllerCommit });
  assert.throws(() => verifyProformaDateDeveeControllerSource({ ...source, dispatcherTree: '4'.repeat(40) }), /CONTROLLER_TREE_CHANGED/u);
  assert.throws(() => verifyProformaDateDeveeControllerSource({ ...source, dispatcherCommit: { ...dispatcherCommit,
    parents: [{ sha: controllerSha }] } }), /CONTROLLER_TREE_CHANGED/u);
  assert.throws(() => verifyProformaDateDeveeControllerSource({ ...source, controllerWorkflow: { ...file,
    sha: '3'.repeat(40) } }), /FROZEN_WORKFLOW_CHANGED/u);
});

test('read-only preflight distinguishes repository owner from the Actions actor', async () => {
  const repo = { id: repositoryId, full_name: repository, default_branch: 'main', owner };
  const bot = { id: 41898282, login: 'github-actions[bot]' };
  const identity = user => ({ identity: async () => ({ user, repo }) });
  await verifyProformaDateDeveeGithub(identity(owner));
  await verifyProformaDateDeveeGithub(identity(bot), { actions: true });
  await assert.rejects(verifyProformaDateDeveeGithub(identity(bot)), /GITHUB_IDENTITY_CHANGED/u);
  await assert.rejects(verifyProformaDateDeveeGithub(identity(owner), { actions: true }), /GITHUB_IDENTITY_CHANGED/u);
});

test('refuses an unprotected or excess-credential invocation before opening the owner path', async () => {
  const execute = () => assert.fail('DEVEE callback must stay closed');
  const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_REPOSITORY: repository,
    GITHUB_REPOSITORY_ID: String(repositoryId), GITHUB_REF: 'refs/heads/main', GITHUB_REF_PROTECTED: 'true',
    GITHUB_WORKFLOW_REF: repository + '/' + workflowPath + '@refs/heads/main', GITHUB_SHA: revision,
    GITHUB_WORKFLOW_SHA: revision, GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: String(runId),
    FCOS_RAPID_RELEASE_HANDOVER_ID: '456', FCOS_RAPID_RELEASE_ENABLED: 'true',
    FCOS_RAPID_DATABASE_URL: 'postgresql://fcos_rapid_readonly.pjforfvchygdyqfcgpmw:fake@example.test:5432/postgres',
    FCOS_RAPID_DATABASE_CA: '/tmp/fake-ca.pem',
  };
  await assert.rejects(withProformaDateDeveeOwner({ env: { ...env, GITHUB_REF_PROTECTED: 'false' }, execute }),
    /PROTECTED_RUN_REQUIRED/u);
  for (const key of ['FCOS_RAPID_SALESFORCE_PRODUCTION_CLIENT_ID', 'FCOS_RAPID_SALESFORCE_QAT_PRIVATE_KEY',
    'FCOS_RAPID_SALESFORCE_MIRROR_TOKEN', 'FCOS_RAPID_SUPABASE_ACCESS_TOKEN']) {
    await assert.rejects(withProformaDateDeveeOwner({ env: { ...env, [key]: 'fake' }, execute }),
      /CREDENTIAL_SCOPE_CHANGED/u);
  }
  await assert.rejects(withProformaDateDeveeOwner({ env: { ...env,
    FCOS_RAPID_DATABASE_URL: 'postgresql://postgres:fake@example.test:5432/postgres' }, execute }), /CREDENTIAL_SCOPE_CHANGED/u);
});

test('workflow shares the protected release queue and maps only DEVEE and read-only coordinator secrets', () => {
  const source = readFileSync(new URL('../' + workflowPath, import.meta.url), 'utf8');
  assert.ok(source.includes('run-name: ' + runName + '\n'));
  assert.match(source, /group: fcos-production-release\n  cancel-in-progress: false\n  queue: max/u);
  const [preflight, devee] = source.split('\n  devee:\n');
  assert.match(preflight, /deployments: read/u);
  assert.doesNotMatch(preflight, /secrets\./u);
  assert.match(devee, /needs: preflight/u);
  assert.match(devee, /environment: fcos-production-release/u);
  assert.deepEqual([...devee.matchAll(/secrets\.([A-Z_]+)/gu)].map(match => match[1]), [
    'FCOS_RAPID_DATABASE_CA', 'FCOS_RAPID_READONLY_DATABASE_URL',
    'FCOS_RAPID_SALESFORCE_DEVEE_CLIENT_ID', 'FCOS_RAPID_SALESFORCE_DEVEE_PRIVATE_KEY',
  ]);
});
