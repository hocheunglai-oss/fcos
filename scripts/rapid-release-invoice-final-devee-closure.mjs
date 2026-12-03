import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { cliSalesforceProvider, loadReviewedSalesforcePlan } from './deploy-salesforce-reviewed-manifest.mjs';
import { reviewedCheckpointInventory, verifyReviewedOrgInventory } from './lib/salesforce-reviewed-release.mjs';
import { assertNativeHandoverState, nativeCompatibilityReader } from './lib/rapid-release/compatibility.mjs';
import { digest, git, requireCondition as check, targets, validateManifest } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations, validateChain } from './lib/rapid-release/journal.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { verifySandboxPromotionJobs } from './lib/rapid-release/salesforce-reviewed-adapter.mjs';

export const invoiceFinalDeveeOriginal = Object.freeze({
  id: 47133244797, jobId: 144354628082, handoverId: 8259716825,
  dispatcher: '3c9dbbc71c3313f5789f52718f31f0b77c27d4a0',
  controller: '3c9dbbc71c3313f5789f52718f31f0b77c27d4a0',
  candidate: '20e5035ca645e20eeffb08614baa32de7c004aaf',
  manifestHash: '033489d7449595bc518fc20196ce583d0dd8ba4fca48c1f7a3fcd742ae39d608',
  releaseId: 'rapid-20e5035c-fx-uat-native-invoice-replacement-bootstrap-recovery',
  journalHead: '00a37f6fc136778a4070ea6795602c0f600f3b86dec4895c74210acc72f5771a',
  fingerprint: '48e3ca4e239df286ed2745775f698f44beb5e3d857fae5b1e1c0ce9353fac8fa',
});
const original = invoiceFinalDeveeOriginal;
const originalRecords = [8259826263, 8259826666, 8259834015, 8259835877, 8260000323, 8260093872, 8260101162, 8260130544, 8260155052, 8260178061,
  8260201334, 8260204778, 8260239033, 8260241265, 8260454201, 8260492516, 8260494204, 8260499756, 8260516720, 8260517259];
const deveeCheckpoints = Object.freeze([8260130544, 8260454201, 8260499756]);
export const invoiceFinalDeveeSuccessorReleaseId = original.releaseId + '-devee-recovery';
const checkout = 'original-application';
const workflow = '.github/workflows/fcos-rapid-invoice-final-devee-closure.yml';
const title = 'Close FCOS invoice final DEVEE 47133244797';
const repository = '/repos/' + targets().repository;
const environment = 'fcos-production-release';
const environmentId = 23178773471;
const repositoryId = 1278654816;
const ownerId = 265701760;
const actionsId = 41898282;
const owner = user => user?.id === ownerId && user.login === targets().account;
const approved = reviews => reviews.some(review => review.state === 'approved' && owner(review.user)
  && review.environments?.some(row => row.id === environmentId && row.name === environment));
const operationId = original.releaseId + '-prerequisites';
const result = evidenceDigest => ({ operationId, outcome: 'devee_verified_mirror_not_published',
  originalRunId: original.id, restorationCheckpointId: 8260516720, salesforceFingerprint: original.fingerprint, deveeCheckpoints, evidenceDigest });

export function verifyInvoiceFinalDeveeClosure({ run, jobs, approvals, records, mirrorRequests }) {
  check(run?.id === original.id && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'failure'
    && run.head_sha === original.dispatcher && run.repository?.id === repositoryId && run.event === 'workflow_dispatch'
    && owner(run.actor) && owner(run.triggering_actor) && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml',
  'INVOICE_FINAL_DEVEE_CLOSURE_ORIGINAL_RUN_MISMATCH');
  check(jobs.jobs.some(job => job.id === original.jobId && job.run_id === original.id && job.run_attempt === 1
    && job.name === 'go-live' && job.status === 'completed' && job.conclusion === 'failure') && approved(approvals),
  'INVOICE_FINAL_DEVEE_CLOSURE_ORIGINAL_APPROVAL_MISMATCH');
  const own = records.filter(row => row.payload?.releaseId === original.releaseId);
  const chain = validateChain(own, original.manifestHash, original.releaseId);
  const checkpoint = chain[18]?.payload.data;
  const completed = deveeCheckpoints.map(id => chain.find(row => row.id === id));
  check(chain.length === own.length && [originalRecords.length, originalRecords.length + 1].includes(chain.length)
    && originalRecords.every((id, index) => chain[index]?.id === id && chain[index]?.sha === original.candidate
      && chain[index]?.creator?.id === actionsId && chain[index]?.creator?.login === 'github-actions[bot]')
    && chain[19]?.payload.recordHash === original.journalHead && chain[6]?.payload.data.operationId === operationId
    && completed.every((row, index) => row?.payload.data.stage === 'devee' && row.payload.data.outcome === 'resolved'
      && row.payload.data.operation === ['bootstrap', 'validation', 'deployment'][index]
      && row.payload.data.job.id === ['0AfHF000007MVSZ0A4', '0AfHF000007MbuY0AS', '0AfHF000007MbOJ0A0'][index])
    && checkpoint?.stage === 'production' && checkpoint.operation === 'restoration-checkpoint' && checkpoint.outcome === 'evidence'
    && checkpoint.fingerprint === original.fingerprint
    && !mirrorRequests.some(row => row.payload?.manifestHash === original.manifestHash),
  'INVOICE_FINAL_DEVEE_CLOSURE_JOURNAL_CHANGED');
  const manifest = chain[0].payload.data.manifest;
  check(validateManifest(manifest) === original.manifestHash && manifest.controllerSha === original.controller
    && manifest.candidate.sha === original.candidate && manifest.prerequisites.plan.salesforceFingerprint === original.fingerprint
    && !manifest.selection.database && chain[5].payload.data.runId === original.id, 'INVOICE_FINAL_DEVEE_CLOSURE_MANIFEST_CHANGED');
  const receipt = chain[originalRecords.length];
  const pending = pendingOperations(chain);
  if (receipt) {
    check(owner(receipt.creator) && receipt.payload.event === 'prerequisites.result' && pending.length === 0
      && /^[0-9a-f]{64}$/u.test(receipt.payload.data.evidenceDigest || '')
      && digest(receipt.payload.data) === digest(result(receipt.payload.data.evidenceDigest)), 'INVOICE_FINAL_DEVEE_CLOSURE_RECEIPT_CHANGED');
  } else {
    check(pending.length === 1 && pending[0].event === 'prerequisites.intent'
      && pending[0].data.operationId === operationId, 'INVOICE_FINAL_DEVEE_CLOSURE_PENDING_OPERATIONS_CHANGED');
  }
  return { manifest, receipt, completed };
}

export async function readInvoiceFinalDeveeClosure(github) {
  const path = `${repository}/actions/runs/${original.id}`;
  const [run, jobs, approvals, records, mirrorRequests] = await Promise.all([
    github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'), github.read(path + '/approvals'),
    ...['fcos-release-journal-v1', 'fcos-release-mirror-handoff-v1'].map(name => github.pages(
      `${repository}/deployments?environment=${name}&sha=${original.candidate}&per_page=100`)),
  ]);
  return verifyInvoiceFinalDeveeClosure({ run, jobs, approvals, records, mirrorRequests });
}

export async function verifyInvoiceFinalDeveeExecution(env, github, { readHead = () => git(process.cwd(), ['rev-parse', 'HEAD']), wait = delay } = {}) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '')
    && env.GITHUB_RUN_ATTEMPT === '1', 'INVOICE_FINAL_DEVEE_CLOSURE_HOSTED_OWNER_REQUIRED');
  const { user, repo } = await github.identity();
  check(owner(user) && repo.id === repositoryId && repo.default_branch === 'main' && repo.permissions?.admin === true,
    'INVOICE_FINAL_DEVEE_CLOSURE_GITHUB_OWNER_MISMATCH');
  const runId = Number(env.GITHUB_RUN_ID);
  const path = `${repository}/actions/runs/${runId}`;
  const statuses = ['queued', 'in_progress', 'waiting', 'requested', 'pending'];
  for (let sample = 0; sample < 4; sample += 1) {
    const [run, ...activeWork] = await Promise.all([github.read(path), ...statuses.map(status =>
      github.read(`${repository}/actions/runs?status=${status}&per_page=100`))]);
    check(run.id === runId && run.run_attempt === 1 && run.event === 'workflow_dispatch'
      && owner(run.actor) && owner(run.triggering_actor) && run.repository?.id === repositoryId
      && nativeWorkflowPath(run) === workflow && run.display_title === title && run.head_branch === 'main'
      && run.head_sha === env.GITHUB_SHA, 'INVOICE_FINAL_DEVEE_CLOSURE_NATIVE_RUN_MISMATCH');
    check(activeWork.every(page => Number.isSafeInteger(page.total_count) && Array.isArray(page.workflow_runs)
      && page.total_count === page.workflow_runs.length && page.total_count < 100),
    'INVOICE_FINAL_DEVEE_CLOSURE_QUEUE_INCOMPLETE');
    const exclusive = activeWork.every(page => page.workflow_runs.every(row => row.id === runId));
    if (run.status === 'in_progress' && run.conclusion == null && exclusive) break;
    check(run.conclusion == null && statuses.includes(run.status), 'INVOICE_FINAL_DEVEE_CLOSURE_NATIVE_RUN_STOPPED');
    if (sample === 3) {
      check(exclusive, 'INVOICE_FINAL_DEVEE_CLOSURE_COMPETING_WORKFLOW');
      check(false, 'INVOICE_FINAL_DEVEE_CLOSURE_NATIVE_RUN_NOT_LIVE');
    }
    await wait(5000);
  }
  const [reviews, gate, branch, handover, enabled] = await Promise.all([
    github.read(path + '/approvals'), github.read(`${repository}/environments/${environment}`),
    github.read(repository + '/branches/main'), github.read(repository + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
    github.read(repository + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
  ]);
  check(gate.id === environmentId && gate.name === environment && gate.can_admins_bypass === false
    && gate.protection_rules?.find(rule => rule.type === 'required_reviewers')?.reviewers?.some(row => owner(row.reviewer))
    && approved(reviews), 'INVOICE_FINAL_DEVEE_CLOSURE_REVIEW_MISMATCH');
  check(branch.protected && branch.commit.sha === env.GITHUB_SHA && readHead() === env.GITHUB_SHA
    && handover.value === String(original.handoverId) && enabled.value === 'true',
  'INVOICE_FINAL_DEVEE_CLOSURE_PROTECTED_SOURCE_MISMATCH');
}

export function verifyInvoiceClosureBaseline(live, previous) {
  const baseline = { sha: live.sha, deploymentId: live.currentDeploymentId,
    configurationDigest: live.configurationDigest, schemaDigest: live.schemaDigest };
  check(baseline.sha === previous.sha && baseline.deploymentId === previous.deploymentId
    && baseline.configurationDigest === previous.configurationDigest && baseline.schemaDigest === previous.schemaDigest,
  'INVOICE_FINAL_DEVEE_CLOSURE_LIVE_BASELINE_CHANGED');
  return baseline;
}

async function preimage({ env, github, manifest, completed }) {
  const handover = assertPermanentHandover(await github.read(`${repository}/deployments/${original.handoverId}`), manifest, ownerId);
  const provider = vercelProvider({ manifest, env });
  const [live] = await Promise.all([
    nativeCompatibilityReader({ provider, env })({ manifest }),
    assertNativeHandoverState({ handover, env }),
    assertFrozenWorkflow({ github, controllerSha: original.controller, dispatcherSha: original.dispatcher }),
  ]);
  const baseline = verifyInvoiceClosureBaseline(live, manifest.previous);
  const cwd = join(process.cwd(), checkout);
  check(git(cwd, ['rev-parse', 'HEAD']) === original.candidate && !git(cwd, ['status', '--porcelain']),
    'INVOICE_FINAL_DEVEE_CLOSURE_APPLICATION_SOURCE_CHANGED');
  const policy = FCOS_CONNECTION_POLICY.providers.find(row => row.id === 'salesforce');
  const locator = manifest.prerequisites.plan;
  const plan = loadReviewedSalesforcePlan({ cwd, policy, manifestPath: locator.salesforceManifestPath, reviewPath: locator.salesforceReviewPath });
  check(plan.fingerprint === original.fingerprint && plan.binding.sourceTreeHash === locator.salesforceSourceTreeHash,
    'INVOICE_FINAL_DEVEE_CLOSURE_SALESFORCE_SOURCE_CHANGED');
  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'invoice-profile-readback-'));
  try {
    const commandEnvironment = authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory }, requireMirrorCredential: false });
    const salesforce = cliSalesforceProvider({ cwd, policy, commandEnvironment });
    const jobs = await verifySandboxPromotionJobs({ receipt: { id: original.id, sha: original.candidate,
      environment: 'fcos-release-journal-v1', payload: { kind: 'fcos_rapid_release_event', releaseId: original.releaseId,
        manifestHash: original.manifestHash } }, references: deveeCheckpoints, originals: completed,
      reviewed: plan, provider: salesforce, now: () => new Date() });
    const inventories = [];
    for (const target of policy.environments.slice(1)) {
      const proof = await verifyReviewedOrgInventory({ provider: salesforce, environment: target, plan,
        expected: reviewedCheckpointInventory(plan, {}, target.key) });
      inventories.push({ stage: target.key, evidenceDigest: proof.evidenceSha256 });
    }
    return { baseline, devee: jobs.map(job => job.record.recoveredEvidenceDigest), inventories };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function main(env) {
  const github = githubClient({
    token: env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN, candidateSha: original.candidate, actions: false,
    fetchImpl: (url, options) => options.method === 'GET'
      ? fetch(url, { ...options, cache: 'no-store' })
      : fetch(url, options),
  });
  await verifyInvoiceFinalDeveeExecution(env, github);
  const before = await readInvoiceFinalDeveeClosure(github);
  if (before.receipt) return { originalRunId: original.id, receiptId: before.receipt.id, providerWrites: 0 };
  const proof = await preimage({ env, github, manifest: before.manifest, completed: before.completed });
  await verifyInvoiceFinalDeveeExecution(env, github);
  const checked = await readInvoiceFinalDeveeClosure(github);
  if (checked.receipt) return { originalRunId: original.id, receiptId: checked.receipt.id, providerWrites: 0 };
  const journal = new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.manifestHash,
    actorIds: [ownerId, actionsId] });
  const closure = result(digest(proof));
  try { await journal.append('prerequisites.result', closure, { expectedPreviousHash: original.journalHead }); }
  catch { /* Reconcile the original append by readback only. */ }
  const { receipt } = await readInvoiceFinalDeveeClosure(github);
  check(receipt && digest(receipt.payload.data) === digest(closure), 'INVOICE_FINAL_DEVEE_CLOSURE_APPEND_UNCERTAIN');
  return { originalRunId: original.id, receiptId: receipt.id, providerWrites: 0 };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.env).then(value => console.log(JSON.stringify(value))).catch(error => {
    const code = error?.code || error?.message;
    console.error(/^(?:INVOICE_FINAL_DEVEE_CLOSURE|JOURNAL|GITHUB|SALESFORCE)_[A-Z_]+$/u.test(code)
      ? code : 'INVOICE_FINAL_DEVEE_CLOSURE_READBACK_FAILED');
    process.exitCode = 1;
  });
}
