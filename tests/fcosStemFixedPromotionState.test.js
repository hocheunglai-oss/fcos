import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { restoreStemFixedPromotionState } from '../scripts/lib/rapid-release/stem-fixed-promotion-state.mjs';
import { stemFixedValidation } from '../scripts/lib/rapid-release/stem-fixed-devee-preparation.mjs';
import { deveeSourceProof, validationResumeDisposition } from '../scripts/salesforce-workflow-state.mjs';

const validationJobId = stemFixedValidation.jobId;
const deploymentJobId = '0AfHF000007NDrl0AG';
const qatJobId = '0AfHF000007NEcX0AW';
const submittedAt = '2026-12-07T07:00:00.000Z';
const now = new Date('2026-12-07T07:30:00.000Z');
const preparation = {
  validationJobId, deploymentJobId, validationSubmittedAt: submittedAt, deploymentSubmittedAt: submittedAt,
  deploymentMethod: 'sandbox_run_local_tests',
  sourceTreeHash: stemFixedValidation.sourceTreeHash, mirrorCommit: 'e'.repeat(40), mirrorPullRequest: 9,
};
const report = (id, checkOnly, tests) => ({
  id, status: 'Succeeded', success: true, done: true, checkOnly, rollbackOnError: true,
  numberComponentsDeployed: 1, numberComponentsTotal: 1, numberComponentErrors: 0, numberTestErrors: 0,
  numberTestsCompleted: tests, numberTestsTotal: tests, completedDate: '2026-12-07T07:10:00.000Z',
  details: { componentSuccesses: [{ success: true, componentType: 'LightningComponentBundle', fullName: 'fcbStemExtraCosts' }] },
});
const checkpoint = { stage: 'qat', operation: 'validation', fingerprint: stemFixedValidation.fingerprint, outcome: 'pending',
  job: { id: qatJobId, validationId: null, submittedAt } };

test('verified preparation restores DEVEE and the mirror and resumes the original pending QAT job', async () => {
  const calls = [];
  const state = await restoreStemFixedPromotionState({
    preparation, checkpoints: [checkpoint], now,
    readNativeJob: async (environment, id) => {
      assert.equal(environment.key, 'devee');
      calls.push(id);
      return id === validationJobId ? report(id, true, 772) : report(id, false, 772);
    },
  });
  assert.deepEqual(calls, [validationJobId, deploymentJobId]);
  assert.equal(deveeSourceProof(state, now).deploymentJobId, deploymentJobId);
  assert.equal(state.publication.commit, preparation.mirrorCommit);
  assert.equal(state.environments.devee.deployment.method, 'sandbox_run_local_tests');
  assert.equal(state.environments.qat.validation.jobId, qatJobId);
  assert.equal(validationResumeDisposition(state.environments.qat.validation, state), 'resume');
  assert.equal(state.environments.production.validation, null);
});

test('a missing or mismatched original QAT job stops restore before any new action', async () => {
  const readNativeJob = async (_, id) => report(id, id === validationJobId, 772);
  const restore = (entry) => restoreStemFixedPromotionState({ preparation, checkpoints: [entry], now, readNativeJob });
  await assert.rejects(restore({ ...checkpoint, job: { ...checkpoint.job, id: null } }), /ORIGINAL_JOB_READBACK_REQUIRED/);
  await assert.rejects(restore({ ...checkpoint, fingerprint: 'd'.repeat(64) }), /ORIGINAL_JOB_READBACK_REQUIRED/);
  await assert.rejects(restore({ ...checkpoint, operation: 'deployment' }), /JOB_LINK_REQUIRED/);
  await assert.rejects(restoreStemFixedPromotionState({
    preparation, checkpoints: [], now, readNativeJob: async () => undefined,
  }), /COMPLETED_JOB_REQUIRED/);
});

test('the normal sandbox deployment cannot reuse quick-deploy evidence without its own tests', async () => {
  await assert.rejects(restoreStemFixedPromotionState({
    preparation, checkpoints: [], now,
    readNativeJob: async (_, id) => report(id, id === validationJobId, id === validationJobId ? 772 : 0),
  }), /SANDBOX_TESTED_DEPLOYMENT_REQUIRED/);
});

test('the downstream adapter is qualified by its content and rejects an unbound production approval', async () => {
  const { applyReviewedPrerequisites } = await import('../scripts/lib/rapid-release/stem-fixed-complete-source.mjs');
  const { digest } = await import('../scripts/lib/rapid-release/contract.mjs');
  const registry = JSON.parse(readFileSync(new URL('../config/rapid-release-adapters.json', import.meta.url), 'utf8'));
  const entry = registry.adapters.find(item => item.id === 'stem-fixed-complete-source');
  assert.equal(entry.status, 'qualified');
  assert.equal(entry.sourceDigest, digest(readFileSync(new URL('../' + entry.path, import.meta.url))));
  await assert.rejects(applyReviewedPrerequisites({
    manifest: { runtimeProfile: 'eur-hkd-dedicated-reporter-v1', prerequisites: { plan: { staffPaymentCarryForward: true } } },
    approval: { nativeReviewVerified: false },
    plan: { salesforceFingerprint: stemFixedValidation.fingerprint, salesforceSourceTreeHash: stemFixedValidation.sourceTreeHash,
      stemFixedMirrorReceiptId: 7 },
  }), /STEM_FIXED_PROMOTION_SCOPE_INVALID/);
});

test('Salesforce bundle readback permits only the known final LF difference', async () => {
  const { verifyStemFixedBundleResources } = await import('../scripts/lib/rapid-release/stem-fixed-bundle-readback.mjs');
  const files = ['.css', '.html', '.js', '.js-meta.xml'].map(ext => 'fcbStemExtraCosts' + ext);
  const records = files.map(file => ({ FilePath: 'lwc/fcbStemExtraCosts/' + file, Source: 'expected' }));
  const exact = read => verifyStemFixedBundleResources(records, read);
  assert.match(exact(() => 'expected\n'), /^[a-f0-9]{64}$/u);
  assert.throws(() => exact(() => 'expected \n'), /NATIVE_BUNDLE_DIFFERS/);
  assert.throws(() => verifyStemFixedBundleResources(records.slice(1), () => 'expected'), /NATIVE_BUNDLE_INCOMPLETE/);
});
