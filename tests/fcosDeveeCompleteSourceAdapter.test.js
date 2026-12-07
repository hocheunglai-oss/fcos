import assert from 'node:assert/strict';
import test from 'node:test';
import { createDeveeCompleteSourceAdapter } from '../scripts/lib/rapid-release/devee-complete-source-adapter.mjs';

const fingerprint = 'a'.repeat(64);
const orgId = '00D1m0000008kioEAA';
const validationJobId = '0AfHF000007NIeY0AW';
const sourceTreeHash = 'b'.repeat(64);
const receipt = { fingerprint, sourceTreeHash, orgId, jobId: validationJobId, testLevel: 'RunLocalTests' };
const scope = { fingerprint, orgId, stage: 'devee' };

function build(verifyExecution, checkpoints = [], readValidationReceipt = () => receipt) {
  const events = [];
  const adapter = createDeveeCompleteSourceAdapter({
    fingerprint, orgId, validationJobId, runId: 1, attempt: 1, verifyExecution, readValidationReceipt,
    journal: {
      async assertNoUnresolvedOtherRelease() { events.push('checked release journal'); },
      async checkpoint(entry) { events.push(entry); },
      async readSalesforceCheckpoints() { return checkpoints; },
    },
  });
  return { adapter, events };
}

const active = () => ({ runId: 1, attempt: 1, expiresAt: new Date(Date.now() + 60_000).toISOString() });

test('reuses only the bound DEVEE validation and journals publication in the shared mirror stage', async () => {
  const { adapter, events } = build(active);
  await adapter.journal.checkpoint({
    ...scope, operation: 'validation', record: { status: 'Succeeded', checkOnly: true, jobId: validationJobId },
  });
  const proof = await adapter.ownership.assert({ ...scope, operation: 'deployment' });
  assert.match(proof.receiptId, /^[a-f0-9]{64}$/);
  assert.equal(events[1], 'checked release journal');
  await adapter.journal.checkpoint({
    ...scope, operation: 'shared-publication', record: { status: 'submitting' },
  });
  assert.equal(events[2].stage, 'shared_mirror');
  assert.equal(events[2].operation, 'publication');
});

test('rejects QAT, Production, a new validation and a different validation job', async () => {
  const { adapter, events } = build(active);
  for (const stage of ['qat', 'production']) {
    await assert.rejects(adapter.ownership.assert({ ...scope, stage, operation: 'deployment' }), /SCOPE_MISMATCH/);
  }
  await assert.rejects(adapter.ownership.assert({ ...scope, operation: 'validation' }), /SCOPE_MISMATCH/);
  await assert.rejects(adapter.journal.checkpoint({
    ...scope, operation: 'deployment', record: { checkOnly: false, validationJobId: '0AfHF000007NDrl0AG' },
  }), /VALIDATION_MISMATCH/);
  assert.deepEqual(events, []);
});

test('expired protected execution cannot authorize a deployment or journal a write', async () => {
  const { adapter, events } = build(() => ({ ...active(), expiresAt: new Date(0).toISOString() }));
  await assert.rejects(adapter.ownership.assert({ ...scope, operation: 'deployment' }), /EXECUTION_REQUIRED/);
  await assert.rejects(adapter.journal.checkpoint({
    ...scope, operation: 'shared-publication', record: { status: 'submitting' },
  }), /EXECUTION_REQUIRED/);
  assert.deepEqual(events, ['checked release journal']);
});

test('rejects admission for a different attempt', async () => {
  const { adapter } = build(() => ({ ...active(), attempt: 2 }));
  await assert.rejects(adapter.ownership.assert({ ...scope, operation: 'deployment' }), /EXECUTION_REQUIRED/);
});

test('a pending mirror publication requires original readback', async () => {
  const { adapter } = build(active, [{ stage: 'shared_mirror', operation: 'publication', outcome: 'pending' }]);
  await assert.rejects(adapter.ownership.assert({ ...scope, operation: 'shared-publication' }), /ORIGINAL_OPERATION_PENDING/);
});

test('reads the original validation only under admission and binds the complete source', async () => {
  const { adapter } = build(active);
  assert.deepEqual(await adapter.adoptValidation({ ...scope, sourceTreeHash }), receipt);
  await assert.rejects(adapter.adoptValidation({ ...scope, sourceTreeHash: 'c'.repeat(64) }), /VALIDATION_MISMATCH/);
  const wrongJob = build(active, [], () => ({ ...receipt, jobId: '0AfHF000007NDrl0AG' }));
  await assert.rejects(wrongJob.adapter.adoptValidation({ ...scope, sourceTreeHash }), /VALIDATION_MISMATCH/);
});
