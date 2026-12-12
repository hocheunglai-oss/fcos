import test from 'node:test';
import assert from 'node:assert/strict';
import { assertStaffPaymentBootstrapCheckpoint } from '../scripts/lib/rapid-release/staff-payment-bootstrap-adoption.mjs';
import { recoverReviewedDeveeBootstrap } from '../scripts/lib/rapid-release/salesforce-reviewed-adapter.mjs';
import { isStaffPaymentBootstrapLocator, staffPaymentBootstrapPin } from '../scripts/lib/rapid-release/staff-payment-cutover-policy.mjs';
import { staffPaymentBootstrapOriginal } from '../scripts/lib/rapid-release/staff-payment-bootstrap-recovery.mjs';

test('staff Payment successor locator selects only the original known DEVEE job and one closure receipt', () => {
  const locator = { jobId: staffPaymentBootstrapPin.deveeJob, receiptId: 123 };
  assert.ok(isStaffPaymentBootstrapLocator(locator));
  for (const update of [{ jobId: '0AfHF000007NAnR0AW' }, { receiptId: 0 }, { receiptId: '123' }, { runId: 456 }]) {
    assert.equal(isStaffPaymentBootstrapLocator({ ...locator, ...update }), false);
  }
});

test('the generic bootstrap recovery route stops before any read for the staff Payment job', async () => {
  const noRead = () => assert.fail('a generic path tried to read the staff Payment job');
  await assert.rejects(recoverReviewedDeveeBootstrap({ adoption: { jobId: staffPaymentBootstrapPin.deveeJob, receiptId: 123 },
    manifest: { releaseId: 'unrelated-release' }, provider: { report: noRead }, github: { read: noRead } }),
  { code: 'STAFF_PAYMENT_BOOTSTRAP_EXACT_ADOPTION_REQUIRED' });
  await assert.rejects(recoverReviewedDeveeBootstrap({ adoption: { jobId: '0AfHF000007NAnR0AW', receiptId: 123 },
    manifest: { releaseId: staffPaymentBootstrapPin.successorReleaseId }, provider: { report: noRead }, github: { read: noRead } }),
  { code: 'STAFF_PAYMENT_BOOTSTRAP_EXACT_ADOPTION_REQUIRED' });
});

test('a resumed staff Payment promotion requires its original resolved DEVEE job binding', () => {
  const job = { id: staffPaymentBootstrapPin.deveeJob, validationId: null, packageSha256: staffPaymentBootstrapOriginal.deveePackage,
    submittedAt: staffPaymentBootstrapOriginal.deveeSubmittedAt };
  const reviewed = { fingerprint: staffPaymentBootstrapOriginal.salesforceFingerprint };
  const checkpoint = { stage: 'devee', operation: 'bootstrap', outcome: 'resolved', job,
    fingerprint: reviewed.fingerprint, evidenceDigest: 'a'.repeat(64) };
  const input = { checkpoint, reviewed, history: { job } };
  assert.doesNotThrow(() => assertStaffPaymentBootstrapCheckpoint(input));
  for (const update of [{ stage: 'qat' }, { operation: 'validation' }, { outcome: 'pending' }, { fingerprint: 'b'.repeat(64) }, { evidenceDigest: null },
    { job: { ...job, id: '0AfHF000007NAnR0AW' } }, { job: { ...job, packageSha256: 'b'.repeat(64) } },
    { job: { ...job, submittedAt: '2026-12-06T10:21:03.229Z' } }, { job: { ...job, validationId: job.id } }]) {
    assert.throws(() => assertStaffPaymentBootstrapCheckpoint({ ...input, checkpoint: { ...checkpoint, ...update } }),
      { code: 'STAFF_PAYMENT_BOOTSTRAP_CURRENT_CHECKPOINT_CHANGED' });
  }
});
