import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { fixturePromotion as fixture, runProformaFixturePromotion } from '../scripts/lib/rapid-release/hk2627965t-fixture-promotion.mjs';
import { fingerprint as originalFingerprint, scope as originalScope,
  sourceHash as originalSourceHash } from '../scripts/lib/rapid-release/hk2627965t-source.mjs';
import { DeploymentJournal, pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';

const originalQatJob = '0AfBh000006qXfeKAE';
const deveeJob = '0Af000000000000AAA';
const qatValidationJob = '0Af000000000000BAA';
const qatJob = '0Af000000000000CAA';
const originalSubmittedAt = '2026-12-09T13:24:45.000Z';
const submittedAt = '2026-12-09T13:45:00.000Z';
const newHead = 'f'.repeat(40);

function report({ id, components, checkOnly, createdDate = submittedAt, completedDate = submittedAt, failed = false }) {
  const testRows = checkOnly ? fixture.testMethods.map(methodName => ({
    name: fixture.testPlan.tests[0], methodName,
    ...(failed && { stackTrace: 'Class.MovementCompanyQueueable.getUploadToken: line 160, column 1' }),
  })) : [];
  return { id, createdDate, completedDate, checkOnly, done: true, success: !failed, status: failed ? 'Failed' : 'Succeeded',
    rollbackOnError: true, numberComponentsTotal: components.length, numberComponentsDeployed: components.length,
    numberComponentErrors: 0, numberTestsTotal: testRows.length, numberTestsCompleted: failed ? 0 : testRows.length,
    numberTestErrors: failed ? testRows.length : 0, details: {
      componentSuccesses: components.map(component => {
        const [componentType, fullName] = component.split(':');
        return { componentType, fullName, success: true };
      }),
      runTestResult: failed ? { failures: testRows } : { successes: testRows },
    } };
}

async function setup({ loseValidationSubmission = false, loseMirrorPublication = false, interruptValidationReport = false,
  failValidation = false, staleValidation = false } = {}) {
  let head = fixture.originalMirror.commit;
  const records = [], calls = [];
  const originalIds = [8410718081, 8410722003, 8410723615];
  const journal = new DeploymentJournal({ releaseId: 'sandbox-fixture-test', manifestHash: digest('manifest'), actorIds: [1],
    github: { candidateSha: 'test', pages: async () => records, write: async (_path, { payload }) => {
      records.push({ id: originalIds.shift() ?? 9000000000 + records.length, creator: { id: 1 }, payload });
    } } });
  await journal.checkpoint({ fingerprint: originalFingerprint, stage: 'shared_mirror', operation: 'publication',
    record: { status: 'Succeeded', result: { commit: head, pullRequest: { number: 9, headRefOid: head } } } });
  for (const jobId of [null, originalQatJob]) {
    await journal.checkpoint({ fingerprint: originalFingerprint, stage: 'qat', operation: 'validation', record: {
      status: jobId ? 'Submitted' : 'submitting', jobId, validationJobId: null, submittedAt: originalSubmittedAt,
      packageSha256: digest('original-package'),
    } });
  }
  const args = {
    journal, runId: 7, revision: 'a'.repeat(40), deveeReceiptId: 8, desktopReceiptId: 9,
    now: () => new Date(submittedAt), assertSource() {}, assertOwner: () => digest('owner'),
    native: {
      verifyIdentity(stage) { assert.ok(['devee', 'qat'].includes(stage)); },
      readInstalled: (stage, phase) => digest(`${stage}-${phase}`),
      deploy(stage, validationId) {
        assert.equal(validationId, stage === 'devee' ? fixture.deveeValidationId : qatValidationJob);
        calls.push(`deploy-${stage}`);
        return { id: stage === 'devee' ? deveeJob : qatJob };
      },
      prepareQatValidation() {
        return { packageSha256: digest('revised-package'), cleanup() {}, submit() {
          calls.push('validate-qat');
          if (loseValidationSubmission) throw Error('lost validation submission');
          return { id: qatValidationJob };
        } };
      },
      report(stage, id, { allowFailed = false } = {}) {
        if (id === originalQatJob) {
          assert.equal(allowFailed, true);
          return report({ id, components: [originalScope], checkOnly: true, failed: true,
            createdDate: originalSubmittedAt, completedDate: '2026-12-09T13:25:04.000Z' });
        }
        if (id === fixture.deveeValidationId) return report({ id, components: fixture.deveeComponents, checkOnly: true,
          createdDate: '2026-12-09T13:41:40.000Z', completedDate: fixture.deveeValidationCompletedAt });
        const checkOnly = id === qatValidationJob;
        if (checkOnly && interruptValidationReport) {
          interruptValidationReport = false;
          throw Error('lost validation report');
        }
        return report({ id, components: stage === 'devee' ? fixture.deveeComponents : fixture.qatComponents, checkOnly,
          createdDate: checkOnly && staleValidation ? originalSubmittedAt : submittedAt, failed: checkOnly && failValidation });
      },
    },
    mirror: {
      check(which, expectedHead, sourceDeploymentJobId) {
        assert.equal(expectedHead.commit, head);
        assert.equal(sourceDeploymentJobId, which === 'original' ? '0AfHF000007Nw480AC' : deveeJob);
        return { commit: head, pullRequest: { number: 9, headRefOid: head }, sourceDeploymentJobId,
          sourceTreeHash: which === 'original' ? originalSourceHash : fixture.sourceHash };
      },
      publish(expectedHead, devee) {
        assert.equal(expectedHead.commit, head);
        assert.equal(devee.deploymentJob, deveeJob);
        calls.push('publish');
        if (loseMirrorPublication) throw Error('lost mirror publication');
        head = newHead;
        return { changed: true, pullRequestNumber: 9, commit: head };
      },
    },
  };
  return { run: () => runProformaFixturePromotion(args), records, calls };
}

function assertOriginalValidationClosed(records) {
  assert.equal(records.filter(({ payload }) => payload.event === 'salesforce.checkpoint'
    && payload.data.fingerprint === originalFingerprint && payload.data.stage === 'qat'
    && payload.data.outcome === 'resolved').length, 1);
}

for (const interrupted of [false, true]) {
  test(interrupted ? 'reuses the submitted QAT validation after a report interruption' : 'quick deploys the original DEVEE validation before mirror and QAT', async () => {
    const { run, records, calls } = await setup({ interruptValidationReport: interrupted });
    if (interrupted) await assert.rejects(run(), /lost validation report/u);
    const result = await run();
    assert.equal(result.mirrorCommit, newHead);
    assert.deepEqual(calls, ['deploy-devee', 'publish', 'validate-qat', 'deploy-qat']);
    assert.equal(records.at(-1).payload.data.productionWrites, 0);
    assert.equal(pendingOperations(records).length, 0);
    assertOriginalValidationClosed(records);
  });
}

for (const [name, options, first, second, expectedCalls, pending] of [
  ['missing native job acknowledgement', { loseValidationSubmission: true }, /lost validation submission/u,
    /PROFORMA_FIXTURE_ORIGINAL_JOB_READBACK_REQUIRED/u, ['deploy-devee', 'publish', 'validate-qat'], 1],
  ['missing mirror publication acknowledgement', { loseMirrorPublication: true }, /lost mirror publication/u,
    /PROFORMA_FIXTURE_ORIGINAL_MIRROR_READBACK_REQUIRED/u, ['deploy-devee', 'publish'], 1],
  ['failed revised QAT validation', { failValidation: true }, /PROFORMA_FIXTURE_QAT_VALIDATION_FAILED/u,
    /PROFORMA_FIXTURE_QAT_VALIDATION_FAILED/u, ['deploy-devee', 'publish', 'validate-qat'], 0],
  ['QAT report outside the recorded submission window', { staleValidation: true }, /PROFORMA_FIXTURE_NATIVE_JOB_TIMING_CHANGED/u,
    /PROFORMA_FIXTURE_NATIVE_JOB_TIMING_CHANGED/u, ['deploy-devee', 'publish', 'validate-qat'], 1],
]) {
  test(`preserves ${name} without another provider submission`, async () => {
    const { run, records, calls } = await setup(options);
    await assert.rejects(run(), first);
    await assert.rejects(run(), second);
    assert.deepEqual(calls, expectedCalls);
    assert.equal(pendingOperations(records).length, pending);
    assertOriginalValidationClosed(records);
  });
}


test('fixture recovery admits only its immediate failed dispatcher and the ownership correction', async () => {
  const {assertFixtureDispatcher}=await import('../scripts/release-hk2627965t-fixture.mjs');
  const first='2aadaf02aae9d165305a0768b45d872bfa9ba915';
  const paths=['scripts/release-hk2627965t-fixture.mjs','tests/hk2627965tFixturePromotion.test.js'];
  assert.doesNotThrow(()=>assertFixtureDispatcher({parents:[first,'a'.repeat(40)],paths}));
  assert.throws(()=>assertFixtureDispatcher({parents:[first,'a'.repeat(40)],paths:[...paths,'.github/workflows/fcos-hk2627965t-sandbox.yml']}),/DISPATCHER_CHANGED/u);
  assert.throws(()=>assertFixtureDispatcher({parents:['b'.repeat(40),'a'.repeat(40)],paths}),/DISPATCHER_CHANGED/u);
});
