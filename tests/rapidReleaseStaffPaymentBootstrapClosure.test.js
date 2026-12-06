import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import {
  assertStaffPaymentDeveeBootstrapReport, assertStaffPaymentOriginalJournal, staffPaymentBootstrapClosure,
  staffPaymentBootstrapClosureAppendStep, staffPaymentBootstrapClosureEnvironment, staffPaymentBootstrapClosureJob,
  staffPaymentBootstrapClosureTitle, staffPaymentBootstrapClosureWorkflow, staffPaymentBootstrapOriginal as original,
  verifyStaffPaymentClosureWriter, verifyStaffPaymentDeveeBootstrap, verifyStaffPaymentFormulaJob,
} from '../scripts/lib/rapid-release/staff-payment-bootstrap-recovery.mjs';

const hash = 'c'.repeat(64);
const owner = { id: original.ownerId, login: targets().account };
const writer = { runId: 176, runAttempt: 1, source: 'a'.repeat(40) };
const evidence = {
  alias: hash, deveeReport: hash, deveeInventory: hash, qatInventory: hash, productionInventory: hash, formulaReport: hash,
  deveeObservedInventory: original.deveeObservedInventory, observedAt: '2026-12-06T10:30:00.000Z',
};
const packageXml = { componentType: '', fullName: 'package.xml', fileName: 'zip/package.xml', success: true };
const fields = [
  'Fcos_Trading_FX_Setting__c.Staff_Payment_FX_Enabled__c',
  'Payment__c.Cash_Valuation_Status__c',
  'Payment__c.Payment_Date_USD__c',
  'Payment__c.Payment_FX_Effective_From__c',
  'Payment__c.Payment_FX_Effective_To__c',
  'Payment__c.Staff_Cash_Key__c',
  'Payment__c.Staff_Cash_Recorded__c',
  'Payment__c.Staff_Cash_Sequence__c',
];
const job = { id: original.deveeJob, validationId: null, submittedAt: original.deveeSubmittedAt, packageSha256: original.deveePackage };
const history = { job, completedAt: '2026-12-06T10:20:47.000Z' };
const reviewed = {
  fingerprint: original.salesforceFingerprint,
  binding: { sourceTreeHash: original.sourceTreeHash },
  review: { bootstrap: { components: fields.map(field => 'CustomField:' + field), permissionSets: [] } },
  nativeInventories: { devee: { bootstrap: { inventoryHash: original.deveeProjectedInventory,
    projectedNativeInventory: true, projectionPaths: fields } } },
};
const report = () => ({
  id: original.deveeJob, completedDate: original.deveeCompletedAt, status: 'Succeeded', success: true, done: true,
  checkOnly: false, rollbackOnError: true, numberComponentsDeployed: 8, numberComponentsTotal: 8, numberTestsTotal: 0, numberTestsCompleted: 0,
  details: { componentSuccesses: [...fields.map(fullName => ({ componentType: 'CustomField', fullName, success: true,
    created: true, changed: true, deleted: false })), packageXml] },
});

test('closure records only the exact original prerequisite result and requires corrected native inventory', () => {
  const result = staffPaymentBootstrapClosure(evidence, writer);
  assert.equal(result.originalRunId, 47634518415);
  assert.equal(result.originalRunAttempt, 2);
  assert.equal(result.originalIntentId, original.intentId);
  assert.equal(result.originalBootstrapCheckpoint, original.deveeCheckpoint);
  assert.equal(result.evidenceDigest, digest(evidence));
  const intent = { payload: { event: 'prerequisites.intent', data: { operationId: result.operationId } } };
  const other = { payload: { event: 'promote.intent', data: { operationId: original.releaseId + '-promote' } } };
  assert.deepEqual(pendingOperations([intent, other, { payload: { event: 'prerequisites.result', data: result } }]),
    [other.payload]);
  assert.throws(() => staffPaymentBootstrapClosure({ ...evidence, deveeObservedInventory: hash }, writer), /EVIDENCE_INVALID/);
  assert.throws(() => staffPaymentBootstrapClosure({ ...evidence, formulaReport: undefined }, writer), /EVIDENCE_INVALID/);
  assert.throws(() => staffPaymentBootstrapClosure(evidence, { ...writer, runAttempt: 2 }), /EVIDENCE_INVALID/);
  assert.throws(() => assertStaffPaymentOriginalJournal([]), /ORIGINAL_HISTORY_CHANGED/);
});

test('original bootstrap must have created and changed exactly the eight fields inside the terminal attempt', () => {
  assert.equal(assertStaffPaymentDeveeBootstrapReport(report(), { reviewed, history }).jobId, original.deveeJob);
  for (const changes of [{ created: false }, { changed: false }, { deleted: true }]) {
    const invalid = report();
    Object.assign(invalid.details.componentSuccesses[0], changes);
    assert.throws(() => assertStaffPaymentDeveeBootstrapReport(invalid, { reviewed, history }), /EFFECT_CHANGED/);
  }
  const extra = report();
  extra.details.componentSuccesses.push({ componentType: 'PermissionSet', fullName: 'UnexpectedGrant', success: true });
  assert.throws(() => assertStaffPaymentDeveeBootstrapReport(extra, { reviewed, history }), /COMPONENT_SCOPE_CHANGED/);
  assert.throws(() => assertStaffPaymentDeveeBootstrapReport({ ...report(), checkOnly: true }, { reviewed, history }), /all-or-none/);
  assert.throws(() => assertStaffPaymentDeveeBootstrapReport(report(),
    { reviewed, history: { ...history, completedAt: original.deveeSubmittedAt } }), /EFFECT_CHANGED/);
});

test('bootstrap readback cleans up its local package and refuses a different package before reporting', async () => {
  const calls = [];
  const provider = {
    verifyIdentity: org => calls.push(['identity', org.key]),
    prepareBootstrap: () => ({ packageSha256: hash, cleanup: () => calls.push(['cleanup']) }),
    report: () => { throw new Error('Report must not be read.'); },
  };
  await assert.rejects(verifyStaffPaymentDeveeBootstrap({ history, reviewed, provider }), /PACKAGE_CHANGED/);
  assert.deepEqual(calls, [['identity', 'devee'], ['cleanup']]);
});

test('formula proof requires the original successful check-only class and method', async () => {
  const formulaClass = 'FcosStaffCash476345ReadOnlyFormulaTest';
  const formulaJob = {
    ...report(), id: original.formulaValidation, checkOnly: true, numberComponentsDeployed: 1, numberComponentsTotal: 1,
    numberTestsTotal: 1, numberTestsCompleted: 1, details: {
      componentSuccesses: [{ componentType: 'ApexClass', fullName: formulaClass, success: true }, packageXml],
      runTestResult: { successes: [{ name: formulaClass, methodName: 'deployedStatusFormulaRetainsBlankVsZero' }] },
    },
  };
  const provider = { report: (org, id) => {
    assert.equal(org.key, 'devee');
    assert.equal(id, original.formulaValidation);
    return formulaJob;
  } };
  assert.equal(await verifyStaffPaymentFormulaJob(provider), digest(formulaJob));
  formulaJob.details.runTestResult.successes[0].methodName = 'unrelatedMethod';
  await assert.rejects(verifyStaffPaymentFormulaJob(provider), /FORMULA_CHECK_CHANGED/);
});

test('closure adoption verifies exact protected native writer and its append step', async () => {
  const run = { id: writer.runId, run_attempt: 1, repository: { id: original.repoId, full_name: targets().repository },
    event: 'workflow_dispatch', head_branch: 'main', head_sha: writer.source, actor: owner, triggering_actor: owner,
    path: staffPaymentBootstrapClosureWorkflow, display_title: staffPaymentBootstrapClosureTitle, status: 'completed', conclusion: 'success' };
  const step = { name: staffPaymentBootstrapClosureAppendStep, status: 'completed', conclusion: 'success' };
  const job = { run_id: writer.runId, run_attempt: 1, name: staffPaymentBootstrapClosureJob, status: 'completed', steps: [step] };
  const review = { state: 'approved', user: owner,
    environments: [{ id: original.environmentId, name: staffPaymentBootstrapClosureEnvironment }] };
  const github = { read: async path => {
    if (path.endsWith('/approvals')) return [review];
    if (path.includes('/jobs?')) return { total_count: 1, jobs: [job] };
    return run;
  } };
  assert.equal((await verifyStaffPaymentClosureWriter(github, writer)).job, job);
  run.conclusion = step.conclusion = 'cancelled';
  assert.equal((await verifyStaffPaymentClosureWriter(github, writer)).step, step);
  step.conclusion = 'skipped';
  await assert.rejects(verifyStaffPaymentClosureWriter(github, writer), /WRITER_CHANGED/);
  run.status = job.status = 'in_progress';
  assert.equal((await verifyStaffPaymentClosureWriter(github, writer, { running: true })).run, run);
  review.user = { ...owner, id: original.botId };
  await assert.rejects(verifyStaffPaymentClosureWriter(github, writer, { running: true }), /WRITER_CHANGED/);
  review.user = owner;
  run.path = '.github/workflows/fcos-rapid-release.yml';
  await assert.rejects(verifyStaffPaymentClosureWriter(github, writer, { running: true }), /WRITER_CHANGED/);
});
