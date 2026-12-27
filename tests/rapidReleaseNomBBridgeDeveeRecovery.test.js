import assert from 'node:assert/strict';
import test from 'node:test';
import { originalNomBBridgeChain } from './fixtures/nom-b-bridge-original-journal.mjs';
import {
  assertNomBBridgeJournal, assertNomBBridgeNativeOriginal, isNomBBridgeOriginal, isOriginalNomBBridgePendingChain,
  nomBBridgeRecovery as anchor, refuseNomBBridgeDeveeResubmit, verifyNomBBridgeOriginal, withNomBBridgeNativeReadback,
} from '../scripts/lib/rapid-release/nom-b-bridge-devee-recovery.mjs';

const scope = { ...anchor, convertedPackageSha256: anchor.packageSha256 };
const workflow = '.github/workflows/fcos-salesforce-metadata-release.yml';
const title = 'FCOS Salesforce metadata sandbox ' + anchor.manifestHash;
const owner = { id: 265701760, login: 'hocheunglai-oss' };
const originalRun = { id: anchor.runId, repository: { id: 1278654816 }, head_sha: anchor.dispatcherSha,
  head_branch: 'main', event: 'workflow_dispatch', run_attempt: 1, status: 'completed',
  conclusion: 'failure', display_title: title, path: workflow, actor: owner, triggering_actor: owner };
const jobs = [{ name: 'sandbox', run_id: anchor.runId, run_attempt: 1, status: 'completed', conclusion: 'failure' }];
const successor = { ...originalRun, id: anchor.runId + 1, status: 'in_progress', conclusion: null };
const resolution = () => {
  const chain = originalNomBBridgeChain();
  const pending = chain.at(-1);
  return { ...pending, id: pending.id + 1, payload: { ...pending.payload, data: { ...pending.payload.data, outcome: 'resolved' } } };
};

test('admits only the six exact original journal records with preserved record hashes', () => {
  const chain = originalNomBBridgeChain();
  assert.ok(isNomBBridgeOriginal(scope));
  assert.ok(isOriginalNomBBridgePendingChain(chain));
  for (const changed of [
    chain.slice(1), [...chain].reverse(), [...chain, resolution()],
    chain.map(row => row.id === anchor.pendingId ? { ...row, id: row.id + 1 } : row),
  ]) assert.equal(isOriginalNomBBridgePendingChain(changed), false);
  chain[2].payload.data.job.packageSha256 = '0'.repeat(64);
  assert.equal(isOriginalNomBBridgePendingChain(chain), false);
  assert.throws(() => assertNomBBridgeJournal(originalNomBBridgeChain(), { ...scope, convertedPackageSha256: '0'.repeat(64) }),
    /ORIGINAL_JOURNAL_CHANGED/u);
});

test('allows one resolution of the original deployment and refuses resubmission', () => {
  assert.doesNotThrow(() => assertNomBBridgeJournal([...originalNomBBridgeChain(), resolution()], scope));
  assert.throws(() => assertNomBBridgeJournal([...originalNomBBridgeChain(), resolution(), resolution()], scope),
    /RECOVERY_JOURNAL_CHANGED/u);
  const stale = resolution();
  stale.payload.data.job.submittedAt = '2026-12-27T00:00:00Z';
  assert.throws(() => assertNomBBridgeJournal([...originalNomBBridgeChain(), stale], scope),
    /RECOVERY_JOURNAL_CHANGED/u);
  assert.throws(refuseNomBBridgeDeveeResubmit, /DEVEE_REDEPLOY_FORBIDDEN/u);
});

function github(runs) {
  return { async read(path) {
    if (path.endsWith('/' + anchor.runId)) return originalRun;
    if (path.includes('/jobs?')) return { jobs };
    if (path.endsWith('/approvals') || path.endsWith('/pending_deployments')) return [];
    if (path.includes('/runs?')) return { total_count: runs.length, workflow_runs: runs };
    if (path.includes('/contents/')) return { type: 'file', sha: 'a'.repeat(40) };
    throw Error(path);
  } };
}

test('checks the immutable attempt-one failure and exactly one owned continuation', async () => {
  const native = { run: originalRun, jobs, reviews: [], pending: [], workflow, title };
  assert.doesNotThrow(() => assertNomBBridgeNativeOriginal(native));
  assert.throws(() => assertNomBBridgeNativeOriginal({ ...native, run: { ...originalRun, run_attempt: 2 } }), /ORIGINAL_RUN_CHANGED/u);
  assert.throws(() => assertNomBBridgeNativeOriginal({ ...native, pending: [{}] }), /ORIGINAL_RUN_CHANGED/u);
  const request = { scope: { ...scope, phase: 'sandbox' }, chain: originalNomBBridgeChain(), workflow, runId: successor.id };
  await verifyNomBBridgeOriginal({ ...request, github: github([originalRun, successor]) });
  await assert.rejects(verifyNomBBridgeOriginal({ ...request, github: github([originalRun]) }), /RECOVERY_DISPATCH_AMBIGUOUS/u);
  await assert.rejects(verifyNomBBridgeOriginal({ ...request, github: github([originalRun, { ...successor, run_attempt: 2 }]) }),
    /RECOVERY_DISPATCH_AMBIGUOUS/u);
  await assert.rejects(verifyNomBBridgeOriginal({ ...request, github: github([originalRun, successor, { ...successor, id: successor.id + 1 }]) }),
    /RECOVERY_DISPATCH_AMBIGUOUS/u);
});

test('native substitution refuses unreviewed source and checks the complete projected DEVEE inventory', () => {
  const files = {
    'classes/FCOSNominationFilingRest.cls': { sha256: '58504812801575269270547a86e0cc4c690b1262aff3d7de04476be32f0339e7', size: 37258 },
    'classes/FCOSNominationFilingRestTest.cls': { sha256: 'aa5c35f2d872c50ad94effa5b5003a7f5013449735d29f069dbc58b4f2fcf8a1', size: 48002 },
  };
  const plan = { fingerprint: anchor.reviewedFingerprint, finalInventory: { files } };
  assert.throws(() => withNomBBridgeNativeReadback(plan, { ...scope, manifestHash: '0'.repeat(64) }), /SERIALIZATION_SCOPE_CHANGED/u);
  assert.throws(() => withNomBBridgeNativeReadback({ ...plan, finalInventory: { files: {} } }, scope), /SERIALIZATION_SCOPE_CHANGED/u);
});
