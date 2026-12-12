import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { bindComponentValidation } from '../scripts/lib/rapid-release/salesforce-component-validation.mjs';

const now = Date.parse('2026-12-09T07:04:02.000Z');
const jobId = '0AfBh000006qPzmKAE';
const testClass = 'FcosTradeCurrencyExtraCostControllerTest';
const intent = { environment: 'qat', candidate: 'a'.repeat(40), sourceTreeHash: 'b'.repeat(64), scopeDigest: 'c'.repeat(64),
  bundle: 'fcbStemExtraCosts', packageSha256: 'd'.repeat(64), jobId, submittedAt: '2026-12-09T07:03:52.000Z',
  testPlan: { level: 'RunSpecifiedTests', minimumTests: 1, tests: [testClass] } };
const report = {
  id: jobId, status: 'Succeeded', done: true, success: true, checkOnly: true, rollbackOnError: true,
  createdDate: '2026-12-09T07:03:53.000Z', completedDate: '2026-12-09T07:04:01.000Z',
  numberComponentsTotal: 1, numberComponentsDeployed: 1, numberComponentErrors: 0,
  numberTestsTotal: 1, numberTestsCompleted: 1, numberTestErrors: 0,
  details: {
    componentSuccesses: [
      { componentType: 'LightningComponentBundle', fullName: intent.bundle, success: true },
      { componentType: '', fullName: 'package.xml', success: true },
    ],
    runTestResult: { successes: [{ name: testClass, methodName: 'verifiesReviewedBehavior' }] },
  },
};
const qat = fcosSalesforceEnvironment('qat');
const verified = overrides => bindComponentValidation({ intent, observedEnvironment: qat, report, now, ...overrides });

test('binds one exact component validation to its native target, candidate and converted package', () => {
  const receipt = verified();
  assert.equal(receipt.member, 'LightningComponentBundle:fcbStemExtraCosts');
  assert.equal(receipt.targetOrgId, qat.orgId);
  assert.equal(receipt.jobId, jobId);
  assert.equal(receipt.packageSha256, intent.packageSha256);
  assert.equal(receipt.expiresAt, '2026-12-19T07:03:53.000Z');
  assert.notEqual(verified({ intent: { ...intent, packageSha256: 'e'.repeat(64) } }).intentDigest, receipt.intentDigest);
});

test('rejects another environment, stale validation, write mode and unrelated metadata', () => {
  assert.throws(() => verified({ observedEnvironment: fcosSalesforceEnvironment('production') }));
  assert.throws(() => verified({ now: Date.parse('2026-12-19T07:03:53.000Z') }));
  assert.throws(() => verified({ report: { ...report, checkOnly: false } }));
  assert.throws(() => verified({ intent: { ...intent, jobId: '0AfBh000006AAAAKAE' } }));
  const extras = structuredClone(report);
  extras.details.componentSuccesses.push({ componentType: 'Layout', fullName: 'Payment__c-Payment Layout', success: true });
  assert.throws(() => verified({ report: extras }), { code: 'SALESFORCE_COMPONENT_VALIDATION_UNVERIFIED' });
});
