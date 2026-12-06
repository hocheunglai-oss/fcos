import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { assertReviewedJobReport, reviewedJobExpectations, verifyReviewedOrgInventory } from '../salesforce-reviewed-release.mjs';
import { assertAuthorization, digest, isDigest, isSha, requireCondition as check, targets, validateManifest } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';
import { staffPaymentBootstrapPin } from './staff-payment-cutover-policy.mjs';

export const staffPaymentBootstrapOriginal = Object.freeze({
  ...staffPaymentBootstrapPin,
  runId: 47634518415,
  attempt: 2,
  originalGoLiveJobId: 146035086083,
  goLiveJobId: 146043155634,
  workflowBlob: '0d6989e63a908e1d1c617a96d251dc80bb80fa18',
  repoId: 1278654816,
  ownerId: 265701760,
  botId: 41898282,
  activePointer: 8323684349,
  environmentId: 23178773471,
  intentId: 8324113754,
  approvalDigest: 'bd9827ba7f1d771d44a2c783e6b055dfe53e96ff2ec3676e0e8fcf98d4e62964',
  chainHead: '49ab2adca4d246f10881c822fad003fdd79928d2e31ab0e41d9f8b4168469a86',
  chainIds: Object.freeze([8323730513, 8323730677, 8323733592, 8323734480, 8323793735, 8323870289, 8324108763,
    8324113754, 8324123640, 8324345542, 8324353987, 8324363216, 8324375740, 8324376555, 8324378173, 8324383630]),
  deveeCheckpoint: 8324378173,
  deveePackage: 'ef304254f897791e62a71958caf2f08ad7f895a5a413056c5b8c99543c8a994b',
  deveeSubmittedAt: '2026-12-06T10:20:03.229Z',
  deveeCompletedAt: '2026-12-06T10:20:11.000Z',
  deveeObservedInventory: 'da091ab714e8a806e4d1834ebf5bfed8234ab08cbd7ee3493342472befadec08',
  deveeProjectedInventory: '7866a447fef316ea8edf8ab7bae496249c0743f2ab0520ba1d2ea5c6d7a61328',
  formulaValidation: '0AfHF000007NAnR0AW',
  stagedDeployment: 'dpl_9hJCyxUASynAcASAqHwqscnMPiBH',
  sourceTreeHash: '57f8a8f58881896565229c061f3451dcb5ec9f6f79208245381c6713fc33d862',
  salesforceFingerprint: '78f342612c60278290572b211811f0e7820e3c75059c15db8284656c4639f372',
});
const original = staffPaymentBootstrapOriginal;
const originalWorkflow = '.github/workflows/fcos-rapid-release.yml';
export const staffPaymentBootstrapClosureWorkflow = '.github/workflows/fcos-rapid-staff-payment-bootstrap-closure.yml';
export const staffPaymentBootstrapClosureTitle = 'Close FCOS staff payment bootstrap 47634518415 attempt 2';
export const staffPaymentBootstrapClosureJob = 'close-staff-payment-bootstrap';
export const staffPaymentBootstrapClosureAppendStep = 'Verify ownership and append the original prerequisite result';
export const staffPaymentBootstrapClosureEnvironment = 'fcos-production-release';
const repoPath = '/repos/' + targets().repository;
const operationId = original.releaseId + '-prerequisites';
const receiptEvidence = ['alias', 'deveeReport', 'deveeInventory', 'deveeObservedInventory', 'qatInventory', 'productionInventory', 'formulaReport'];
const formulaClass = 'FcosStaffCash476345ReadOnlyFormulaTest';
const formulaMethod = 'deployedStatusFormulaRetainsBlankVsZero';
export const staffPaymentBootstrapOwner = user => user?.id === original.ownerId && user.login === targets().account;
const approved = item => item.state === 'approved' && staffPaymentBootstrapOwner(item.user)
  && item.environments?.some(env => env.id === original.environmentId && env.name === staffPaymentBootstrapClosureEnvironment);

export function staffPaymentBootstrapClosure(evidence, writer) {
  check(evidence && Object.keys(evidence).length === receiptEvidence.length + 1
    && receiptEvidence.every(key => isDigest(evidence[key])) && Number.isFinite(Date.parse(evidence.observedAt))
    && evidence.deveeObservedInventory === original.deveeObservedInventory
    && writer && Object.keys(writer).length === 3 && Number.isSafeInteger(writer.runId) && writer.runId > 0
    && writer.runAttempt === 1 && isSha(writer.source),
  'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_EVIDENCE_INVALID');
  return {
    operationId, outcome: 'devee_bootstrap_verified_before_promotion',
    originalRunId: original.runId, originalRunAttempt: original.attempt, originalGoLiveJobId: original.goLiveJobId,
    originalIntentId: original.intentId, originalBootstrapCheckpoint: original.deveeCheckpoint,
    originalSalesforceJobId: original.deveeJob, salesforceFingerprint: original.salesforceFingerprint,
    salesforceSourceTreeHash: original.sourceTreeHash, writer, evidence, evidenceDigest: digest(evidence),
  };
}

export async function verifyStaffPaymentClosureWriter(github, writer, { running = false } = {}) {
  const path = repoPath + '/actions/runs/' + writer.runId;
  const [run, jobs, approvals] = await Promise.all([
    github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'), github.read(path + '/approvals'),
  ]);
  const job = jobs.jobs?.[0];
  check(run.id === writer.runId && run.run_attempt === writer.runAttempt && run.repository?.id === original.repoId
    && run.repository.full_name === targets().repository && run.event === 'workflow_dispatch' && run.head_branch === 'main'
    && run.head_sha === writer.source && staffPaymentBootstrapOwner(run.actor) && staffPaymentBootstrapOwner(run.triggering_actor)
    && nativeWorkflowPath(run) === staffPaymentBootstrapClosureWorkflow && run.display_title === staffPaymentBootstrapClosureTitle
    && jobs.total_count === 1 && jobs.jobs?.length === 1 && job.run_id === run.id && job.run_attempt === 1
    && job.name === staffPaymentBootstrapClosureJob && approvals.filter(approved).length === 1,
  'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_WRITER_CHANGED');
  const step = job.steps?.find(item => item.name === staffPaymentBootstrapClosureAppendStep);
  check(running ? run.status === 'in_progress' && job.status === 'in_progress'
    : run.status === 'completed' && ['success', 'failure', 'cancelled'].includes(run.conclusion)
      && job.status === 'completed' && step?.status === 'completed'
      && ['success', 'failure', 'cancelled'].includes(step.conclusion), 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_WRITER_CHANGED');
  return { run, job, step };
}

export function assertStaffPaymentOriginalJournal(records) {
  const selected = records.filter(row => row.payload?.releaseId === original.releaseId);
  const chain = validateChain(selected, original.manifestHash, original.releaseId);
  const length = original.chainIds.length;
  check(selected.length === chain.length && [length, length + 1].includes(chain.length)
    && original.chainIds.every((id, i) => chain[i].id === id && chain[i].sha === original.candidate
      && chain[i].environment === 'fcos-release-journal-v1' && chain[i].creator?.id === original.botId
      && chain[i].creator.login === 'github-actions[bot]')
    && chain[length - 1].payload.recordHash === original.chainHead, 'STAFF_PAYMENT_BOOTSTRAP_ORIGINAL_HISTORY_CHANGED');
  const manifest = chain[0].payload.data.manifest;
  const stage = chain[3].payload.data.result;
  const approval = chain[6].payload.data;
  const intent = chain[7].payload.data;
  const job = chain[14].payload.data.job;
  const expectedJob = { id: original.deveeJob, validationId: null, submittedAt: original.deveeSubmittedAt,
    packageSha256: original.deveePackage };
  check(validateManifest(manifest) === original.manifestHash && manifest.controllerSha === original.controller
    && manifest.authorization.financialAuthority === false && manifest.selection.salesforce && !manifest.selection.database
    && manifest.prerequisites.plan.salesforceFingerprint === original.salesforceFingerprint
    && manifest.prerequisites.plan.salesforceSourceTreeHash === original.sourceTreeHash
    && manifest.prerequisites.plan.mirrorPublication === 'local-collaborator'
    && chain[7].id === original.intentId && intent.operationId === operationId && intent.requestHash === digest(intent.request)
    && chain[14].id === original.deveeCheckpoint && digest(job) === digest(expectedJob)
    && digest(chain[12].payload.data.job) === digest({ ...job, id: null })
    && digest(chain[13].payload.data.job) === digest(job)
    && stage.id === original.stagedDeployment && approval.runId === original.runId,
  'STAFF_PAYMENT_BOOTSTRAP_ORIGINAL_CHECKPOINT_CHANGED');

  const pending = pendingOperations(chain);
  const receipt = chain[length];
  if (receipt) {
    const { event, data } = receipt.payload;
    check(staffPaymentBootstrapOwner(receipt.creator) && receipt.sha === original.candidate
      && receipt.environment === 'fcos-release-journal-v1' && event === 'prerequisites.result'
      && digest(data) === digest(staffPaymentBootstrapClosure(data.evidence, data.writer))
      && data.evidence.alias === digest(manifest.previous) && pending.length === 0, 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_CHANGED');
  } else {
    check(pending.length === 1 && pending[0].event === 'prerequisites.intent'
      && digest(pending[0].data) === digest(intent), 'STAFF_PAYMENT_BOOTSTRAP_ORIGINAL_PENDING_SCOPE_CHANGED');
  }
  return { manifest, job, stage, receipt, approval };
}

export async function readStaffPaymentBootstrapHistory(github, { executingWriter } = {}) {
  const path = repoPath + '/actions/runs/' + original.runId;
  const candidateQuery = '&sha=' + original.candidate + '&per_page=100';
  const [run, first, second, firstJobs, secondJobs, reviews, records, mirror, workflow] = await Promise.all([
    github.read(path), github.read(path + '/attempts/1'), github.read(path + '/attempts/2'),
    github.read(path + '/attempts/1/jobs?per_page=100'), github.read(path + '/attempts/2/jobs?per_page=100'),
    github.read(path + '/approvals'), github.pages(repoPath + '/deployments?environment=fcos-release-journal-v1' + candidateQuery),
    github.pages(repoPath + '/deployments?environment=fcos-release-mirror-handoff-v1' + candidateQuery),
    assertFrozenWorkflow({ github, controllerSha: original.controller, dispatcherSha: original.dispatcher }),
  ]);
  const matchesRun = (row, attempt) => row.id === original.runId && row.run_attempt === attempt
    && row.repository?.id === original.repoId && row.repository.full_name === targets().repository
    && staffPaymentBootstrapOwner(row.actor) && staffPaymentBootstrapOwner(row.triggering_actor)
    && row.status === 'completed' && row.conclusion === 'failure' && row.event === 'workflow_dispatch'
    && row.head_branch === 'main' && row.head_sha === original.dispatcher && nativeWorkflowPath(row) === originalWorkflow
    && row.display_title === `FCOS rapid resume ${original.manifestHash} ${original.candidate}`;
  check(matchesRun(first, 1) && matchesRun(second, original.attempt) && matchesRun(run, original.attempt)
    && workflow.blobSha === original.workflowBlob, 'STAFF_PAYMENT_BOOTSTRAP_ORIGINAL_RUN_CHANGED');
  const attemptJobs = (response, attempt, goLiveId) => {
    check(response.total_count === 3 && response.jobs?.length === 3
      && response.jobs.every(job => job.run_id === original.runId && job.run_attempt === attempt && job.status === 'completed'),
    'STAFF_PAYMENT_BOOTSTRAP_ORIGINAL_JOBS_CHANGED');
    const jobs = Object.fromEntries(response.jobs.map(job => [job.name, job]));
    check(jobs['go-live']?.id === goLiveId && jobs['go-live'].conclusion === 'failure'
      && ['quality', 'stage-and-smoke'].every(name => jobs[name]?.conclusion === 'success'), 'STAFF_PAYMENT_BOOTSTRAP_ORIGINAL_JOBS_CHANGED');
    return jobs;
  };
  const initial = attemptJobs(firstJobs, 1, original.originalGoLiveJobId);
  const retry = attemptJobs(secondJobs, original.attempt, original.goLiveJobId);
  check(['quality', 'stage-and-smoke'].every(name => retry[name].started_at === initial[name].started_at
    && retry[name].completed_at === initial[name].completed_at)
    && reviews.filter(review => approved(review) && digest(review) === original.approvalDigest).length === 1,
  'STAFF_PAYMENT_BOOTSTRAP_ORIGINAL_APPROVAL_CHANGED');
  check(!mirror.some(row => row.payload?.runId === original.runId || row.payload?.manifestHash === original.manifestHash),
    'STAFF_PAYMENT_BOOTSTRAP_ORIGINAL_MIRROR_HISTORY_CHANGED');
  const { manifest, job, stage, receipt, approval } = assertStaffPaymentOriginalJournal(records);
  const terminal = retry['go-live'];
  check(Date.parse(terminal.started_at) <= Date.parse(job.submittedAt) && Date.parse(job.submittedAt) <= Date.parse(terminal.completed_at),
    'STAFF_PAYMENT_BOOTSTRAP_ORIGINAL_SUBMISSION_WINDOW_CHANGED');
  assertAuthorization(approval, manifest, stage, Date.parse(terminal.completed_at));
  if (receipt) {
    const writer = receipt.payload.data.writer;
    const running = Boolean(executingWriter && digest(writer) === digest(executingWriter));
    const { job: writingJob, step } = await verifyStaffPaymentClosureWriter(github, writer, { running });
    const observedAt = Date.parse(receipt.payload.data.evidence.observedAt);
    const createdAt = Date.parse(receipt.created_at);
    check(Date.parse(writingJob.started_at) <= observedAt && observedAt <= createdAt + 1000
      && (running || (Date.parse(step.started_at) <= observedAt && createdAt <= Date.parse(step.completed_at)
        && Date.parse(step.completed_at) <= Date.parse(writingJob.completed_at))),
    'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_WRITER_WINDOW_CHANGED');
  }
  return { manifest, job, stage, receipt, completedAt: terminal.completed_at };
}

const exactNativeComponents = (report, expected) => {
  const successes = [report.details?.componentSuccesses].flat();
  const descriptors = successes.filter(entry => entry?.componentType === '' && entry.fullName === 'package.xml'
    && entry.success === true && ['package.xml', 'zip/package.xml'].includes(entry.fileName));
  const components = successes.filter(entry => !descriptors.includes(entry));
  check(descriptors.length === 1 && components.every(item => item?.success === true)
    && digest(components.map(item => item.componentType + ':' + item.fullName).sort()) === digest([...expected].sort()),
  'STAFF_PAYMENT_BOOTSTRAP_COMPONENT_SCOPE_CHANGED');
  return components;
};

export function assertStaffPaymentDeveeBootstrapReport(report, { reviewed, history }) {
  const environment = fcosSalesforceEnvironment('devee');
  const proof = assertReviewedJobReport(report, { environment, jobId: original.deveeJob,
    ...reviewedJobExpectations(reviewed, environment, 'bootstrap') });
  const components = exactNativeComponents(report, reviewed.review.bootstrap.components);
  const completed = Date.parse(proof.completedAt);
  check(components.length === 8 && components.every(item => item.componentType === 'CustomField'
    && item.created === true && item.changed === true && item.deleted === false)
    && completed === Date.parse(original.deveeCompletedAt) && Date.parse(history.job.submittedAt) <= completed
    && completed <= Date.parse(history.completedAt), 'STAFF_PAYMENT_BOOTSTRAP_EFFECT_CHANGED');
  return proof;
}

export async function verifyStaffPaymentDeveeBootstrap({ history, reviewed, provider, now = () => new Date() }) {
  const reference = history.job;
  const environment = fcosSalesforceEnvironment('devee');
  const expected = reviewed.nativeInventories.devee.bootstrap;
  check(reviewed.fingerprint === original.salesforceFingerprint && reviewed.binding.sourceTreeHash === original.sourceTreeHash
    && reference.id === original.deveeJob && reference.submittedAt === original.deveeSubmittedAt
    && reference.packageSha256 === original.deveePackage && reference.validationId === null
    && reviewed.review.bootstrap.permissionSets?.length === 0 && expected.inventoryHash === original.deveeProjectedInventory
    && expected.projectedNativeInventory === true && expected.projectionPaths?.length === 8, 'STAFF_PAYMENT_BOOTSTRAP_REVIEW_CHANGED');
  await provider.verifyIdentity(environment);
  const prepared = await provider.prepareBootstrap(environment, reviewed);
  try {
    check(prepared.packageSha256 === reference.packageSha256, 'STAFF_PAYMENT_BOOTSTRAP_PACKAGE_CHANGED');
  } finally {
    await prepared.cleanup();
  }
  const report = await provider.report(environment, reference.id);
  const proof = assertStaffPaymentDeveeBootstrapReport(report, { reviewed, history });
  const inventory = await verifyReviewedOrgInventory({ provider, environment, plan: reviewed, expected, now });
  check(inventory.observedNativeInventoryHash === original.deveeObservedInventory, 'STAFF_PAYMENT_BOOTSTRAP_NATIVE_INVENTORY_CHANGED');
  const { files: _localPaths, ...native } = report;
  return { proof, inventory, reportFactsSha256: digest(native) };
}

export async function verifyStaffPaymentFormulaJob(provider) {
  const environment = fcosSalesforceEnvironment('devee');
  const report = await provider.report(environment, original.formulaValidation);
  const components = ['ApexClass:' + formulaClass];
  assertReviewedJobReport(report, { environment, jobId: original.formulaValidation, validation: true,
    testPlan: { level: 'RunSpecifiedTests', tests: [formulaClass], minimumTests: 1 }, expectedComponents: components });
  exactNativeComponents(report, components);
  const tests = [report.details.runTestResult.successes].flat();
  check(tests.length === 1 && tests[0].name === formulaClass && tests[0].methodName === formulaMethod,
    'STAFF_PAYMENT_BOOTSTRAP_FORMULA_CHECK_CHANGED');
  const { files: _localPaths, ...native } = report;
  return digest(native);
}
