import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { applyExactReviewedMetadata } from '../scripts/lib/rapid-release/exact-reviewed-metadata-operations.mjs';

const hash = value => value.repeat(64);
const sha = value => value.repeat(40);
const fingerprint = hash('a');
const packageSha256 = hash('b');
const before = hash('c');
const jobId = '0AfBh000006qmYAKAY';
const time = new Date('2026-12-10T09:38:20.000Z');
function durableJournal() {
  const records = [];
  const gh = {
    candidateSha: sha('a'),
    async write(_, { payload }) { records.push({ sha: gh.candidateSha, id: records.length + 1, creator: { id: 41898282 }, payload }); },
    async pages() { return records.slice().reverse(); },
  };
  return new DeploymentJournal({ github: gh, releaseId: 'routine-metadata-release-check', manifestHash: fingerprint,
    actorIds: [41898282] });
}
function harness(report) {
  const journal = durableJournal();
  const calls = { validation: 0, deployment: 0 };
  const provider = {
    verifyIdentity() {},
    prepareValidation() {
      return { packageSha256, submit() { calls.validation++; return { id: jobId }; }, cleanup() {} };
    },
    report(_, id, options) {
      assert.equal(id, jobId);
      assert.equal(options.allowTerminalValidation, true);
      return report;
    },
    deploy() { calls.deployment++; },
  };
  const manifest = ['ApexClass:SimpleTest'];
  const parameters = { journal, provider, environment: { key: 'qat' }, expected: manifest,
    plan: { manifest, binding: { testPlan: { level: 'RunSpecifiedTests', tests: ['SimpleTest'], minimumTests: 1 } } },
    packageSha256, beforeDigest: before, afterDigest: hash('d'), fingerprint, assertOwner: () => hash('e'),
    readInventory: () => before, now: () => time, reportTerminalValidation: true };
  return { journal, calls, parameters, run: () => applyExactReviewedMetadata(parameters) };
}
const terminal = {
  id: jobId, status: 'Failed', done: true, success: false, checkOnly: true, rollbackOnError: true,
  createdDate: '2026-12-10T09:38:20.000Z', completedDate: '2026-12-10T09:38:21.000Z',
};

test('records a verified failed check-only job as terminal and reuses its original ID on resume', async () => {
  const { journal, calls, run } = harness(terminal);
  await assert.rejects(run, /RELEASE_VALIDATION_FAILED/);
  const chain = await journal.read();
  assert.equal(chain.length, 3);
  assert.equal(pendingOperations(chain).length, 0);
  assert.deepEqual(chain.at(-1).payload.data.validationTerminal, { status: 'Failed', reportDigest: digest(terminal) });
  assert.equal(chain.at(-1).payload.data.job.packageSha256, packageSha256);
  await assert.rejects(run, /RELEASE_VALIDATION_FAILED/);
  assert.equal((await journal.read()).length, 3);
  assert.deepEqual(calls, { validation: 1, deployment: 0 });
});

test('an unrelated or effectful result leaves the original operation pending and forbids a duplicate', async () => {
  const { journal, calls, run } = harness({ ...terminal, checkOnly: false });
  await assert.rejects(run, /TERMINAL_VALIDATION_UNVERIFIED/);
  assert.equal(pendingOperations(await journal.read()).length, 1);
  await assert.rejects(run, /TERMINAL_VALIDATION_UNVERIFIED/);
  assert.deepEqual(calls, { validation: 1, deployment: 0 });
});

test('durably records the exact existing draft locator before a mirror publication', async () => {
  const journal = durableJournal();
  const locator = { pullRequest: 9, branch: 'codex/salesforce-metadata-sync-dev', parent: sha('b'),
    changedPathsDigest: hash('f') };
  const checkpoint = await journal.checkpoint({ fingerprint, stage: 'shared_mirror', operation: 'publication',
    record: { status: 'submitting', mirrorIntent: locator } });
  assert.deepEqual(checkpoint.payload.data.mirrorIntent, locator);
  assert.equal(pendingOperations(await journal.read()).length, 1);
  await assert.rejects(journal.checkpoint({ fingerprint, stage: 'shared_mirror', operation: 'publication',
    record: { status: 'submitting', mirrorIntent: { ...locator, branch: 'codex/../wrong' } } }), /LOCATOR_INVALID/);
  assert.equal((await journal.read()).length, 1);
});

test('stale validation and mirror movement both stop before Quick Deploy intent', async () => {
  const successful = { ...terminal, status: 'Succeeded', success: true, numberComponentErrors: 0,
    numberComponentsDeployed: 1, numberComponentsTotal: 1, numberTestErrors: 0,
    numberTestsTotal: 1, numberTestsCompleted: 1, details: {
      componentSuccesses: [{ componentType: 'ApexClass', fullName: 'SimpleTest', deleted: false, success: true }],
      runTestResult: { successes: [{ name: 'SimpleTest' }], codeCoverageWarnings: [] },
    } };
  const { parameters, run, calls, journal } = harness(successful);
  parameters.beforeQuickDeploy = () => { throw new Error('MIRROR_CHANGED'); };
  await assert.rejects(run, /MIRROR_CHANGED/);
  parameters.beforeQuickDeploy = () => {};
  parameters.now = () => new Date(Date.parse(successful.completedDate) + 10 * 86400000);
  await assert.rejects(run, /FRESH_VALIDATION_REQUIRED/);
  assert.deepEqual(calls, { validation: 1, deployment: 0 });
  assert.equal((await journal.read()).length, 3);
});

test('a shared routine package owns cleanup and each target records its validation', async () => {
  const { parameters, calls, run, journal } = harness(terminal);
  const prepare = parameters.provider.prepareValidation;
  parameters.provider.prepareValidation = () => {
    const { packageSha256, submit } = prepare();
    return { packageSha256, submit };
  };
  await assert.rejects(run, /RELEASE_VALIDATION_FAILED/);
  assert.equal((await journal.read()).at(-1).payload.data.validationTerminal.status, 'Failed');
  assert.deepEqual(calls, { validation: 1, deployment: 0 });
});

test('an individually prepared validation still cleans up once, including on submission failure', async () => {
  const { parameters, run } = harness(terminal);
  let cleanups = 0;
  parameters.provider.prepareValidation = () => ({
    packageSha256,
    submit() { throw new Error('submission interrupted'); },
    cleanup() { cleanups++; },
  });
  await assert.rejects(run, /submission interrupted/);
  assert.equal(cleanups, 1);
});

test('protected adoption records the original validation once and never submits a replacement validation', async () => {
  const report = { ...terminal, status:'Succeeded', success:true, numberComponentErrors:0,
    numberComponentsDeployed:1, numberComponentsTotal:1, numberTestErrors:0, numberTestsTotal:1,
    numberTestsCompleted:1, details:{
      componentSuccesses:[{componentType:'ApexClass',fullName:'SimpleTest',deleted:false,success:true}],
      runTestResult:{successes:[{name:'SimpleTest'}],codeCoverageWarnings:[]},
    } };
  const { parameters, journal, calls, run } = harness(report);
  const evidence = { id:jobId,submittedAt:report.createdDate,packageSha256,
    originalArchiveSha256:hash('6'),nativeReportDigest:hash('7') };
  parameters.environment.key = 'devee';
  parameters.adoptValidation = async () => evidence;
  parameters.now = () => new Date('2026-12-10T09:39:20.000Z');
  parameters.beforeQuickDeploy = () => { throw Error('STOP_BEFORE_WRITE'); };
  await assert.rejects(run, /STOP_BEFORE_WRITE/u);
  const first = await journal.readSalesforceCheckpoints(fingerprint);
  assert.equal(first.length,1);
  assert.deepEqual(first[0].job,{id:jobId,validationId:null,submittedAt:report.createdDate,packageSha256});
  assert.deepEqual(first[0].validationAdoption,{originalArchiveSha256:hash('6'),nativeReportDigest:hash('7')});
  await assert.rejects(run, /STOP_BEFORE_WRITE/u);
  assert.equal((await journal.read()).length,1);
  parameters.adoptValidation = async () => ({...evidence,nativeReportDigest:hash('8')});
  await assert.rejects(run, /VALIDATION_ADOPTION_CONFLICT/u);
  assert.deepEqual(calls,{validation:0,deployment:0});
});

test('an expired adopted validation still recovers a completed DEVEE deployment', async () => {
  const validation = { ...terminal, status: 'Succeeded', success: true, numberComponentErrors: 0,
    numberComponentsDeployed: 1, numberComponentsTotal: 1, numberTestErrors: 0,
    numberTestsTotal: 1, numberTestsCompleted: 1, details: {
      componentSuccesses: [{ componentType: 'ApexClass', fullName: 'SimpleTest', deleted: false, success: true }],
      runTestResult: { successes: [{ name: 'SimpleTest' }], codeCoverageWarnings: [] },
    } };
  const deployment = { ...validation, id: '0AfHF000006qmYAKAY', checkOnly: false,
    createdDate: '2026-12-10T09:39:20.000Z', completedDate: '2026-12-10T09:39:21.000Z' };
  const { parameters, journal, calls, run } = harness(validation);
  parameters.environment.key = 'devee';
  parameters.adoptValidation = async () => ({
    id: jobId, submittedAt: validation.createdDate, packageSha256,
    originalArchiveSha256: hash('6'), nativeReportDigest: digest(validation),
  });
  parameters.now = () => new Date('2026-12-10T09:39:20.000Z');
  parameters.provider.deploy = () => {
    calls.deployment++;
    return { id: deployment.id };
  };
  parameters.provider.report = (_, id) => id === jobId ? validation : deployment;
  parameters.readInventory = when => when === 'before' ? before : parameters.afterDigest;
  assert.equal((await run()).deploymentJob, deployment.id);

  parameters.now = () => new Date(Date.parse(validation.completedDate) + 11 * 86400000);
  assert.equal((await run()).deploymentJob, deployment.id);
  assert.equal((await journal.readSalesforceCheckpoints(fingerprint)).length, 2);
  assert.deepEqual(calls, { validation: 0, deployment: 1 });
});

test('an adopted package mismatch stops before creating a checkpoint', async () => {
  const { parameters, journal, calls, run } = harness(terminal);
  parameters.environment.key = 'devee';
  parameters.adoptValidation = async () => ({ id:jobId,submittedAt:terminal.createdDate,
    packageSha256:hash('1'),originalArchiveSha256:hash('6'),nativeReportDigest:hash('7') });
  await assert.rejects(run,/VALIDATION_ADOPTION_INVALID/u);
  assert.deepEqual(await journal.read(),[]);
  assert.deepEqual(calls,{validation:0,deployment:0});
});
