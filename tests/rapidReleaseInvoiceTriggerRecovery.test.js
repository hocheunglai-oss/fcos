import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertInvoiceTriggerJournal,
  invoiceTriggerRecovery as anchor,
  isInvoiceTriggerOriginal,
  refuseInvoiceTriggerDeveeResubmit,
  withInvoiceTriggerNativeReadback,
} from '../scripts/lib/rapid-release/invoice-trigger-devee-recovery.mjs';

const scope = { ...anchor, convertedPackageSha256: anchor.packageSha256 };
const ids = [8857704649, 8857711233, 8857711811, 8857713812, 8857721057, 8857721779];
function record(id, operation, outcome, job) {
  return { id, payload: { event: 'salesforce.checkpoint',
    data: { stage: 'devee', fingerprint: anchor.reviewedFingerprint, operation, outcome, job } } };
}
function originalChain() {
  const validation = { id: anchor.validationJob, packageSha256: anchor.packageSha256 };
  const deployment = { id: anchor.deploymentJob, validationId: anchor.validationJob };
  const first = { id: ids[0], payload: { event: 'release.prepared', data: { runId: anchor.runId, dispatcherSha: anchor.dispatcherSha } } };
  const pending = record(ids[5], 'deployment', 'pending', deployment);
  pending.payload.recordHash = anchor.pendingHash;
  return [first, record(ids[1], 'validation', 'pending', {id:null}),
    record(ids[2], 'validation', 'pending', validation), record(ids[3], 'validation', 'resolved', validation),
    record(ids[4], 'deployment', 'pending', {id:null}), pending];
}

describe('original InvoiceTrigger sandbox recovery', () => {
  it('admits only the immutable original manifest and pending event', () => {
    assert.equal(isInvoiceTriggerOriginal(scope), true);
    assert.doesNotThrow(() => assertInvoiceTriggerJournal(originalChain(), scope));
    assert.throws(() => assertInvoiceTriggerJournal(originalChain(), { ...scope, manifestHash: 'a'.repeat(64) }), /ORIGINAL_JOURNAL_CHANGED/);
    const chain = originalChain();
    chain[5].payload.data.job.id = '0AfHF000007SbtR0AS';
    assert.throws(() => assertInvoiceTriggerJournal(chain, scope), /ORIGINAL_JOURNAL_CHANGED/);
  });

  it('allows resolution of the original deployment once and rejects a second DEVEE operation', () => {
    const chain = originalChain();
    const resolved = record(9000000001, 'deployment', 'resolved', {
      id: anchor.deploymentJob, validationId: anchor.validationJob,
    });
    chain.push(resolved);
    assert.doesNotThrow(() => assertInvoiceTriggerJournal(chain, scope));
    chain.push(record(9000000002, 'validation', 'pending', { id: anchor.validationJob }));
    assert.throws(() => assertInvoiceTriggerJournal(chain, scope), /RECOVERY_JOURNAL_CHANGED/);
  });

  it('rejects any new DEVEE submit and any unreviewed native body', () => {
    assert.throws(refuseInvoiceTriggerDeveeResubmit, /DEVEE_REDEPLOY_FORBIDDEN/);
    assert.throws(() => withInvoiceTriggerNativeReadback({ fingerprint: 'a'.repeat(64) }, scope), /SERIALIZATION_SCOPE_CHANGED/);
    assert.throws(() => withInvoiceTriggerNativeReadback({ fingerprint: anchor.reviewedFingerprint,
      finalInventory: { files: { 'classes/InvoiceTriggerHandlerTest.cls': { sha256: 'a'.repeat(64), size: 3316 } } } },
    scope), /SERIALIZATION_SCOPE_CHANGED/);
  });
});
