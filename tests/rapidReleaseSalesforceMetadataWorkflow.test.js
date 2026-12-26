import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assertFrozenWorkflow } from '../scripts/lib/rapid-release/providers.mjs';
import { elektraSandboxRecovery as elektra } from '../scripts/lib/rapid-release/salesforce-metadata-release-plan.mjs';
import { assertRetiredSalesforceProduction, salesforceMetadataDecision, salesforceMetadataWorkflow, verifySalesforceMetadataNativeDecision } from
  '../scripts/lib/rapid-release/salesforce-metadata-release-owner.mjs';

const sha = character => character.repeat(40);
const hash = character => character.repeat(64);
const controller = sha('a'), dispatcher = sha('b'), movedMain = sha('c'), blob = sha('d');
const gateId = 23178773471, gateName = 'fcos-production-release';
const repository = 'hocheunglai-oss/fcos';
const operator = { id: 265701760, login: 'hocheunglai-oss' };

test('harmless protected-main movement can keep the same active workflow and controller', async () => {
  const github = { read: async path => ({ type: 'file', path: path.split('/contents/')[1].split('?')[0], sha: blob }) };
  const initial = await assertFrozenWorkflow({ github, controllerSha: controller, dispatcherSha: dispatcher, path: salesforceMetadataWorkflow });
  const later = await assertFrozenWorkflow({ github, controllerSha: controller, dispatcherSha: movedMain, path: salesforceMetadataWorkflow });
  assert.equal(initial.controllerSha, later.controllerSha);
  assert.equal(initial.blobSha, later.blobSha);
  const changed = { read: async path => ({ type: 'file', sha: path.endsWith(movedMain) ? sha('e') : blob }) };
  await assert.rejects(assertFrozenWorkflow({ github: changed, controllerSha: controller, dispatcherSha: movedMain,
    path: salesforceMetadataWorkflow }), /DISPATCHER_WORKFLOW_CHANGED/);
});

test('Salesforce release reports the shared journal barrier without including provider details', () => {
  const controllerSource = readFileSync(new URL('../scripts/release-salesforce-metadata.mjs', import.meta.url), 'utf8');
  const allowlist = controllerSource.match(/const ownershipCodes = new Set\(\[([\s\S]+?)\]\);/u)?.[1];
  assert.ok(allowlist);
  assert.match(allowlist, /'EARLIER_RELEASE_OUTCOME_UNRESOLVED'/u);
  assert.match(controllerSource, /ownershipCodes\.has\(owned\)/u);
});

test('Production decision binds the exact successful sandbox receipt', () => {
  const decision = salesforceMetadataDecision({ phase: 'production', manifestHash: hash('a'), sandboxReceiptId: 42 });
  const runId = 99;
  const run = { id: runId, repository: { id: 1278654816, full_name: repository }, head_sha: dispatcher, head_branch: 'main',
    run_attempt: 1, event: 'workflow_dispatch', status: 'in_progress', display_title: decision.title,
    path: salesforceMetadataWorkflow + '@refs/heads/main', actor: operator, triggering_actor: operator };
  const completed = name => ({ name, run_id: runId, run_attempt: 1, status: 'completed', conclusion: 'success' });
  const jobs = { jobs: [completed('preflight'), completed('sandbox-evidence'),
    { name: 'production', run_id: runId, run_attempt: 1, status: 'in_progress' }] };
  const branch = { protected: true, commit: { sha: movedMain } };
  const gate = { id: gateId, name: gateName, can_admins_bypass: false, deployment_branch_policy: { protected_branches: true },
    protection_rules: [{ type: 'required_reviewers', reviewers: [{ reviewer: operator }] }] };
  const approved = { state: 'approved', user: operator, comment: decision.comment, environments: [{ id: gateId, name: gateName }] };
  const input = { run, jobs, branch, gate, reviews: [approved], runId, dispatcherSha: dispatcher, decision };
  assert.match(verifySalesforceMetadataNativeDecision(input), /^[a-f0-9]{64}$/u);
  assert.throws(() => verifySalesforceMetadataNativeDecision({ ...input, decision:
    salesforceMetadataDecision({ phase: 'production', manifestHash: hash('a'), sandboxReceiptId: 43 }) }), /EXACT_REVIEW_REQUIRED/);
  for (const replacement of [null, { run_id: runId + 1 }, { run_attempt: 2 }, { conclusion: 'failure' }, { conclusion: 'skipped' }]) {
    const modified = replacement ? [{ ...jobs.jobs[1], ...replacement }] : [];
    assert.throws(() => verifySalesforceMetadataNativeDecision({ ...input,
      jobs: { jobs: [jobs.jobs[0], ...modified, jobs.jobs[2]] } }), /NATIVE_EVIDENCE_REQUIRED/);
  }
  const evidenceDecision = { ...decision, environment: 'fcos-salesforce-sandbox-release', job: 'sandbox-evidence' };
  const sandboxGate = { ...gate, id: 45, name: evidenceDecision.environment, protection_rules: [] };
  assert.match(verifySalesforceMetadataNativeDecision({ ...input, decision: evidenceDecision, reviews: [], gate: sandboxGate,
    jobs: { jobs: [jobs.jobs[0], { ...jobs.jobs[1], status: 'in_progress', conclusion: null }] } }), /^[a-f0-9]{64}$/u);
});

test('workflow isolates source and controller and exposes Production credentials only in the final phase', () => {
  const text = readFileSync(new URL('../' + salesforceMetadataWorkflow, import.meta.url), 'utf8');
  const [beforeApply, apply] = text.split('\n  apply:');
  const [preflight, evidence] = beforeApply.split('\n  sandbox-evidence:');
  assert.doesNotMatch(beforeApply, /concurrency:/);
  assert.match(apply, /concurrency:\s+group: fcos-production-release\s+cancel-in-progress: false\s+queue: max/);
  assert.doesNotMatch(preflight, /secrets\./u);
  assert.match(preflight, /path: controller/u);
  assert.match(preflight, /path: candidate/u);
  assert.doesNotMatch(text, /working-directory: candidate/u);
  assert.match(evidence, /inputs.phase == 'production' && needs.preflight.result == 'success'/u);
  assert.match(evidence, /environment: fcos-salesforce-sandbox-release/u);
  assert.match(evidence, /actions: read/u);
  assert.doesNotMatch(evidence, /deployments: write|SALESFORCE_PRODUCTION_|DATABASE_|SUPABASE_ACCESS_TOKEN|VERCEL_TOKEN/u);
  assert.match(evidence, /--verify-sandbox-evidence/u);
  assert.match(evidence, /jq -er -s/u);
  assert.match(evidence, /\[a-f0-9\]\{64\}/u);
  assert.match(evidence, /FCOS_RAPID_SALESFORCE_DEVEE_PRIVATE_KEY/u);
  assert.match(evidence, /FCOS_RAPID_SALESFORCE_QAT_PRIVATE_KEY/u);
  assert.match(evidence, /FCOS_RAPID_SALESFORCE_MIRROR_TOKEN/u);
  assert.match(apply, /needs: \[preflight, sandbox-evidence\]/u);
  assert.match(apply, /!cancelled\(\).*needs.preflight.result == 'success'/u);
  assert.doesNotMatch(apply, /always\(\)/u);
  assert.match(apply, /inputs.phase == 'sandbox' && needs.sandbox-evidence.result == 'skipped'/u);
  assert.match(apply, /inputs.phase == 'production' && needs.sandbox-evidence.result == 'success'/u);
  assert.match(apply, /FCOS_METADATA_SANDBOX_EVIDENCE: \$\{\{ needs.sandbox-evidence.outputs.proof \}\}/u);
  assert.match(apply, /environment:.*'fcos-production-release'.*'fcos-salesforce-sandbox-release'/u);
  const [sandbox, production] = apply.split("if: inputs.phase == 'production'");
  assert.doesNotMatch(sandbox, /SALESFORCE_PRODUCTION_|SUPABASE_ACCESS_TOKEN/u);
  assert.match(production, /SALESFORCE_PRODUCTION_PRIVATE_KEY/u);
  assert.doesNotMatch(production, /SUPABASE_ACCESS_TOKEN|VERCEL_TOKEN/u);
});

test('sandbox owner dispatch uses the isolated protected environment without a Production decision', () => {
  const decision = salesforceMetadataDecision({ phase: 'sandbox', manifestHash: hash('a'), sandboxReceiptId: null });
  const runId = 77;
  const run = { id: runId, repository: { id: 1278654816, full_name: repository }, head_sha: dispatcher, head_branch: 'main',
    run_attempt: 1, event: 'workflow_dispatch', status: 'in_progress', display_title: decision.title,
    path: salesforceMetadataWorkflow + '@refs/heads/main', actor: operator, triggering_actor: operator };
  const jobs = { jobs: [{ name: 'sandbox', run_id: runId, run_attempt: 1, status: 'in_progress' }] };
  const gate = { id: 45, name: 'fcos-salesforce-sandbox-release', can_admins_bypass: false,
    deployment_branch_policy: { protected_branches: true }, protection_rules: [] };
  const input = { run, jobs, branch: { protected: true, commit: { sha: dispatcher } }, gate, reviews: [],
    runId, dispatcherSha: dispatcher, decision };
  assert.match(verifySalesforceMetadataNativeDecision(input), /^[a-f0-9]{64}$/u);
  assert.throws(() => verifySalesforceMetadataNativeDecision({ ...input, gate: { ...gate, id: gateId, name: gateName } }),
    /PROTECTION_CHANGED/);
  assert.throws(() => verifySalesforceMetadataNativeDecision({ ...input, run: { ...run, actor: { id: 1, login: 'another-user' } } }),
    /NATIVE_OWNER_CHANGED/);
});

test('ELEKTRA retirement requires an unapproved attempt with no Production steps', () => {
  const decision = salesforceMetadataDecision({ phase: 'production', manifestHash: elektra.retiredManifestHash,
    sandboxReceiptId: elektra.sandboxReceiptId });
  const run = { id: elektra.retiredProductionRunId, repository: { id: 1278654816, full_name: repository },
    head_sha: elektra.originalDispatcherSha, head_branch: 'main', run_attempt: 1, event: 'workflow_dispatch',
    status: 'completed', conclusion: 'cancelled', display_title: decision.title,
    path: salesforceMetadataWorkflow + '@refs/heads/main', actor: operator, triggering_actor: operator };
  const job = { name: 'production', run_id: run.id, run_attempt: 1, status: 'completed', conclusion: 'cancelled', steps: [] };
  const input = { recovery: elektra, run, jobs: [job], reviews: [], pending: [] };
  assert.doesNotThrow(() => assertRetiredSalesforceProduction(input));
  for (const change of [
    { run: { ...run, run_attempt: 2 } },
    { run: { ...run, status: 'waiting' } },
    { reviews: [{ state: 'approved', user: operator }] },
    { pending: [{ environment: { id: gateId } }] },
    { jobs: [] },
    { jobs: [{ ...job, steps: [{ name: 'Set up job' }] }] },
  ]) assert.throws(() => assertRetiredSalesforceProduction({ ...input, ...change }), /RETIRED_RUN_NOT_PROVEN/);
});
