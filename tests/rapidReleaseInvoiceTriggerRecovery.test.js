import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertInvoiceTriggerJournal,
  assertInvoiceTriggerNativeOriginal,
  invoiceTriggerRecovery as anchor,
  isInvoiceTriggerOriginal,
  refuseInvoiceTriggerDeveeResubmit,
  withInvoiceTriggerNativeReadback,
  verifyInvoiceTriggerOriginal,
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

const workflow = '.github/workflows/fcos-salesforce-metadata-release.yml';
const phaseTitle = 'FCOS Salesforce metadata sandbox ' + anchor.manifestHash;
const actor = { id: 265701760, login: 'hocheunglai-oss' };
const originalRun = { id: anchor.runId, repository: { id: 1278654816 }, head_sha: anchor.dispatcherSha,
  head_branch: 'main', event: 'workflow_dispatch', run_attempt: 1, status: 'completed',
  conclusion: 'failure', display_title: phaseTitle, path: workflow, actor, triggering_actor: actor };
const originalJobs = [{ name:'sandbox', run_id: anchor.runId, run_attempt: 1, status: 'completed', conclusion: 'failure' }];
const successor = { ...originalRun, id: anchor.runId + 1, status: 'in_progress', conclusion: null };
const linkedJobs = { id: anchor.deploymentJob, validationId: anchor.validationJob };
const sandboxReceiptId = 9000000200;
const productionChain = () => [...originalChain(), record(9000000001, 'deployment', 'resolved', linkedJobs),
  { id: sandboxReceiptId, payload: { event: 'release.waiting', data: { runId: successor.id } } }];

function nativeGithub(runs) {
  return { async read(path) {
    if (path.endsWith('/' + anchor.runId)) return originalRun;
    if (path.includes('/jobs?')) return { jobs: originalJobs };
    if (path.endsWith('/approvals') || path.endsWith('/pending_deployments')) return [];
    if (path.includes('/runs?')) return { total_count: runs.length, workflow_runs: runs };
    if (path.includes('/contents/')) return { type: 'file', sha: 'a'.repeat(40) };
    throw new Error('Unexpected test read');
  } };
}

describe('native recovery dispatch and hosted verification', () => {
  it('accepts the terminal original run before any continuation exists', () => {
    const proof = { run: originalRun, jobs: originalJobs, reviews: [], pending: [], workflow, title: phaseTitle };
    assert.doesNotThrow(() => assertInvoiceTriggerNativeOriginal(proof));
    assert.throws(() => assertInvoiceTriggerNativeOriginal({ ...proof, reviews: [{state:'approved'}] }), /ORIGINAL_RUN_CHANGED/);
  });

  it('uses the current sandbox continuation and rejects a duplicate dispatch', async () => {
    const args = { scope: { ...scope, phase: 'sandbox' }, chain: originalChain(), workflow, runId: successor.id };
    await verifyInvoiceTriggerOriginal({ ...args, github: nativeGithub([originalRun, successor]) });
    await assert.rejects(verifyInvoiceTriggerOriginal({ ...args,
      github: nativeGithub([originalRun, successor, { ...successor, id: successor.id + 1 }]) }), /RECOVERY_DISPATCH_AMBIGUOUS/);
  });

  it('uses the exact sandbox receipt during Production evidence and rejects a substituted receipt', async () => {
    const args = { github: nativeGithub([originalRun, successor]), scope: { ...scope, phase: 'production', sandboxReceiptId },
      chain: productionChain(), workflow, runId: successor.id + 2 };
    await verifyInvoiceTriggerOriginal(args);
    await assert.rejects(verifyInvoiceTriggerOriginal({ ...args, scope: { ...args.scope, sandboxReceiptId: sandboxReceiptId + 1 } }),
      /RECOVERY_DISPATCH_AMBIGUOUS/);
  });
});
