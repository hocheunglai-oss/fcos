import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { cliSalesforceProvider, loadReviewedSalesforcePlan } from './deploy-salesforce-reviewed-manifest.mjs';
import { assertReviewedJobReport, reviewedCheckpointInventory, reviewedJobExpectations, verifyReviewedOrgInventory } from './lib/salesforce-reviewed-release.mjs';
import { assertNativeHandoverState, nativeCompatibilityReader } from './lib/rapid-release/compatibility.mjs';
import { digest, git, requireCondition as check, targets, validateManifest } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations, validateChain } from './lib/rapid-release/journal.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';

export const invoiceBootstrapOriginal = Object.freeze({
  id: 47087003946, jobId: 144190388890, handoverId: 8253228116,
  dispatcher: '9566de3106318f1b4d6d905ec0e2ccd522b85d3c',
  controller: '9566de3106318f1b4d6d905ec0e2ccd522b85d3c',
  candidate: '20e5035ca645e20eeffb08614baa32de7c004aaf',
  manifestHash: '2f70dc8443900b090564e632a7262cf34d4b57cd949472a2fc95da8292ee40d8',
  releaseId: 'rapid-20e5035c-fx-uat-native-invoice-replacement',
  journalHead: '22ef5d91bcb8eabf1224623d7736b090a5198cd06599236ab87914afd6c90937',
  fingerprint: '48e3ca4e239df286ed2745775f698f44beb5e3d857fae5b1e1c0ce9353fac8fa',
});
const original = invoiceBootstrapOriginal;
const originalRecords = [8253311523, 8253311890, 8253317972, 8253319288, 8253447640, 8253507298, 8253512674,
  8253538302, 8253554395, 8253573468, 8253598869, 8253600246, 8253603108, 8253613388, 8253613864];
export const invoiceBootstrapReference = Object.freeze({ id: '0AfHF000007MVSZ0A4', validationId: null,
  submittedAt: '2026-12-03T10:46:46.299Z', packageSha256: 'fb369d925441a25035ea32e1d153f71599ef98a6baa050297cc4bd0b9f2903fb' });
const checkout = 'original-application';
const workflow = '.github/workflows/fcos-rapid-invoice-post-bootstrap-closure.yml';
const title = 'Close FCOS invoice post-bootstrap 47087003946';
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
const result = evidenceDigest => ({ operationId, outcome: 'closed_after_verified_devee_bootstrap',
  originalRunId: original.id, restorationCheckpointId: 8253613388, bootstrapRecordId: 8253603108, bootstrapJobId: invoiceBootstrapReference.id, evidenceDigest });

export function verifyInvoiceBootstrapClosure({ run, jobs, approvals, records, mirrorRequests }) {
  check(run?.id === original.id && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'failure'
    && run.head_sha === original.dispatcher && run.repository?.id === repositoryId && run.event === 'workflow_dispatch'
    && owner(run.actor) && owner(run.triggering_actor) && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml',
  'INVOICE_BOOTSTRAP_CLOSURE_ORIGINAL_RUN_MISMATCH');
  check(jobs.jobs.some(job => job.id === original.jobId && job.run_id === original.id && job.run_attempt === 1
    && job.name === 'go-live' && job.status === 'completed' && job.conclusion === 'failure') && approved(approvals),
  'INVOICE_BOOTSTRAP_CLOSURE_ORIGINAL_APPROVAL_MISMATCH');
  const own = records.filter(row => row.payload?.releaseId === original.releaseId);
  const chain = validateChain(own, original.manifestHash, original.releaseId);
  const checkpoint = chain[13]?.payload.data;
  const submitted = chain[11]?.payload.data;
  const completed = chain[12]?.payload.data;
  const exactBootstrap = (entry, outcome) => entry?.stage === 'devee' && entry.operation === 'bootstrap'
    && entry.outcome === outcome && entry.fingerprint === original.fingerprint
    && digest(entry.job) === digest(invoiceBootstrapReference);
  check(chain.length === own.length && [originalRecords.length, originalRecords.length + 1].includes(chain.length)
    && originalRecords.every((id, index) => chain[index]?.id === id && chain[index]?.sha === original.candidate
      && chain[index]?.creator?.id === actionsId && chain[index]?.creator?.login === 'github-actions[bot]')
    && chain[14]?.payload.recordHash === original.journalHead && chain[6]?.payload.data.operationId === operationId
    && exactBootstrap(submitted, 'pending') && exactBootstrap(completed, 'resolved')
    && checkpoint?.stage === 'production' && checkpoint.operation === 'restoration-checkpoint' && checkpoint.outcome === 'evidence'
    && checkpoint.fingerprint === original.fingerprint
    && !mirrorRequests.some(row => row.payload?.manifestHash === original.manifestHash),
  'INVOICE_BOOTSTRAP_CLOSURE_JOURNAL_CHANGED');
  const manifest = chain[0].payload.data.manifest;
  check(validateManifest(manifest) === original.manifestHash && manifest.controllerSha === original.controller
    && manifest.candidate.sha === original.candidate && manifest.prerequisites.plan.salesforceFingerprint === original.fingerprint
    && !manifest.selection.database && chain[5].payload.data.runId === original.id, 'INVOICE_BOOTSTRAP_CLOSURE_MANIFEST_CHANGED');
  const receipt = chain[originalRecords.length];
  const pending = pendingOperations(chain);
  if (receipt) {
    check(owner(receipt.creator) && receipt.payload.event === 'prerequisites.result' && pending.length === 0
      && /^[0-9a-f]{64}$/u.test(receipt.payload.data.evidenceDigest || '')
      && digest(receipt.payload.data) === digest(result(receipt.payload.data.evidenceDigest)), 'INVOICE_BOOTSTRAP_CLOSURE_RECEIPT_CHANGED');
  } else {
    check(pending.length === 1 && pending[0].event === 'prerequisites.intent'
      && pending[0].data.operationId === operationId, 'INVOICE_BOOTSTRAP_CLOSURE_PENDING_OPERATIONS_CHANGED');
  }
  return { manifest, receipt };
}

export async function readInvoiceBootstrapClosure(github) {
  const path = `${repository}/actions/runs/${original.id}`;
  const [run, jobs, approvals, records, mirrorRequests] = await Promise.all([
    github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'), github.read(path + '/approvals'),
    ...['fcos-release-journal-v1', 'fcos-release-mirror-handoff-v1'].map(name => github.pages(
      `${repository}/deployments?environment=${name}&sha=${original.candidate}&per_page=100`)),
  ]);
  return verifyInvoiceBootstrapClosure({ run, jobs, approvals, records, mirrorRequests });
}

async function verifyExecution(env, github) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '')
    && env.GITHUB_RUN_ATTEMPT === '1', 'INVOICE_BOOTSTRAP_CLOSURE_HOSTED_OWNER_REQUIRED');
  const { user, repo } = await github.identity();
  const path = `${repository}/actions/runs/${env.GITHUB_RUN_ID}`;
  const [run, reviews, gate, branch, handover, enabled, activeWork] = await Promise.all([
    github.read(path), github.read(path + '/approvals'), github.read(`${repository}/environments/${environment}`),
    github.read(repository + '/branches/main'), github.read(repository + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
    github.read(repository + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
    Promise.all(['queued', 'in_progress', 'waiting', 'requested', 'pending'].map(status =>
      github.read(`${repository}/actions/runs?status=${status}&per_page=100`))),
  ]);
  check(owner(user) && repo.id === repositoryId && repo.default_branch === 'main' && repo.permissions?.admin
    && run.id === Number(env.GITHUB_RUN_ID) && run.status === 'in_progress' && run.run_attempt === 1
    && run.event === 'workflow_dispatch' && owner(run.actor) && owner(run.triggering_actor) && run.repository?.id === repositoryId
    && nativeWorkflowPath(run) === workflow && run.display_title === title && run.head_branch === 'main'
    && run.head_sha === env.GITHUB_SHA && branch.protected && branch.commit.sha === run.head_sha
    && git(process.cwd(), ['rev-parse', 'HEAD']) === run.head_sha
    && handover.value === String(original.handoverId) && enabled.value === 'true'
    && gate.id === environmentId && gate.name === environment && gate.can_admins_bypass === false
    && gate.protection_rules?.find(rule => rule.type === 'required_reviewers')?.reviewers?.some(row => owner(row.reviewer))
    && approved(reviews) && activeWork.every(page => page.total_count === page.workflow_runs.length
      && page.total_count < 100 && page.workflow_runs.every(row => row.id === run.id)),
  'INVOICE_BOOTSTRAP_CLOSURE_EXECUTION_NOT_APPROVED');
}

export function verifyInvoiceClosureBaseline(live, previous) {
  const baseline = { sha: live.sha, deploymentId: live.currentDeploymentId,
    configurationDigest: live.configurationDigest, schemaDigest: live.schemaDigest };
  check(baseline.sha === previous.sha && baseline.deploymentId === previous.deploymentId
    && baseline.configurationDigest === previous.configurationDigest && baseline.schemaDigest === previous.schemaDigest,
  'INVOICE_BOOTSTRAP_CLOSURE_LIVE_BASELINE_CHANGED');
  return baseline;
}

export async function verifyExistingInvoiceBootstrap({ provider, plan, environment, now = () => new Date() }) {
  check(environment.key === 'devee' && plan.fingerprint === original.fingerprint, 'INVOICE_BOOTSTRAP_CLOSURE_SOURCE_CHANGED');
  const reference = invoiceBootstrapReference;
  await provider.verifyIdentity(environment);
  const packageFiles = await provider.prepareBootstrap(environment, plan);
  try {
    check(packageFiles.packageSha256 === reference.packageSha256, 'INVOICE_BOOTSTRAP_CLOSURE_PACKAGE_CHANGED');
  } finally { await packageFiles.cleanup(); }
  const report = await provider.report(environment, reference.id);
  const proof = assertReviewedJobReport(report, { environment, jobId: reference.id,
    ...reviewedJobExpectations(plan, environment, 'bootstrap') });
  check(Date.parse(proof.completedAt) >= Date.parse(reference.submittedAt) - 30_000
    && Date.parse(proof.completedAt) <= now().getTime(), 'INVOICE_BOOTSTRAP_CLOSURE_JOB_TIME_INVALID');
  const inventory = await verifyReviewedOrgInventory({ provider, environment, plan, now,
    expected: reviewedCheckpointInventory(plan, { bootstrap: { status: 'Succeeded' } }, environment.key) });
  const verifiedAt = now().toISOString();
  return { ...proof, fingerprint: plan.fingerprint, validationJobId: null, submittedAt: reference.submittedAt,
    packageSha256: reference.packageSha256, verifiedAt, reconciledAt: verifiedAt,
    recoveredEvidenceDigest: digest({ bootstrapRecordId: 8253603108, report: proof.reportSha256, inventory: inventory.evidenceSha256 }) };
}

async function preimage({ env, github, manifest }) {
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
    'INVOICE_BOOTSTRAP_CLOSURE_APPLICATION_SOURCE_CHANGED');
  const policy = FCOS_CONNECTION_POLICY.providers.find(row => row.id === 'salesforce');
  const locator = manifest.prerequisites.plan;
  const plan = loadReviewedSalesforcePlan({ cwd, policy, manifestPath: locator.salesforceManifestPath, reviewPath: locator.salesforceReviewPath });
  check(plan.fingerprint === original.fingerprint && plan.binding.sourceTreeHash === locator.salesforceSourceTreeHash,
    'INVOICE_BOOTSTRAP_CLOSURE_SALESFORCE_SOURCE_CHANGED');
  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'invoice-profile-readback-'));
  try {
    const commandEnvironment = authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory }, requireMirrorCredential: false });
    const salesforce = cliSalesforceProvider({ cwd, policy, commandEnvironment });
    const bootstrap = await verifyExistingInvoiceBootstrap({ provider: salesforce, plan, environment: policy.environments[0] });
    const inventories = [];
    for (const target of policy.environments.slice(1)) {
      const proof = await verifyReviewedOrgInventory({ provider: salesforce, environment: target, plan,
        expected: reviewedCheckpointInventory(plan, {}, target.key) });
      inventories.push({ stage: target.key, evidenceDigest: proof.evidenceSha256 });
    }
    return { baseline, bootstrap: bootstrap.recoveredEvidenceDigest, inventories };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function main(env) {
  const github = githubClient({ token: env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN, candidateSha: original.candidate, actions: false });
  await verifyExecution(env, github);
  const before = await readInvoiceBootstrapClosure(github);
  if (before.receipt) return { originalRunId: original.id, receiptId: before.receipt.id, providerWrites: 0 };
  const proof = await preimage({ env, github, manifest: before.manifest });
  await verifyExecution(env, github);
  const checked = await readInvoiceBootstrapClosure(github);
  if (checked.receipt) return { originalRunId: original.id, receiptId: checked.receipt.id, providerWrites: 0 };
  const journal = new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.manifestHash,
    actorIds: [ownerId, actionsId] });
  const closure = result(digest(proof));
  try { await journal.append('prerequisites.result', closure, { expectedPreviousHash: original.journalHead }); }
  catch { /* Reconcile the original append by readback only. */ }
  const { receipt } = await readInvoiceBootstrapClosure(github);
  check(receipt && digest(receipt.payload.data) === digest(closure), 'INVOICE_BOOTSTRAP_CLOSURE_APPEND_UNCERTAIN');
  return { originalRunId: original.id, receiptId: receipt.id, providerWrites: 0 };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.env).then(value => console.log(JSON.stringify(value))).catch(error => {
    const code = error?.code || error?.message;
    console.error(/^(?:INVOICE_BOOTSTRAP_CLOSURE|JOURNAL|GITHUB|SALESFORCE)_[A-Z_]+$/u.test(code)
      ? code : 'INVOICE_BOOTSTRAP_CLOSURE_READBACK_FAILED');
    process.exitCode = 1;
  });
}
