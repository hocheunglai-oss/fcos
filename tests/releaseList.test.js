import assert from 'node:assert/strict';
import test from 'node:test';
import { createReleaseListHandlers } from '../api/_releaseList.js';
import { projectReleaseEvidence } from '../api/_releaseListEvidence.js';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { SALESFORCE_RELEASE_LIST_ENVIRONMENT, SALESFORCE_RELEASE_LIST_TASK } from '../scripts/lib/salesforce-release-list-evidence.mjs';
import { fcosConnectionIdentifier, fcosSalesforceEnvironment } from '../config/fcosConnections.js';

const revision = 'a'.repeat(64);
const journalSha = 'b'.repeat(40);
const releaseId = 'c'.repeat(64);
const evidenceFingerprint = 'd'.repeat(64);
const id = '1fd2548c-8936-4e44-bbb8-c323b85ea5e8';
const target = { target: 'salesforce', revision, journalSha, releaseId };

function job(environment, letter) {
  return { orgId: fcosSalesforceEnvironment(environment).orgId, jobId: `0Af${letter.repeat(12)}`, status: 'Succeeded',
    checkOnly: false, rollbackOnError: true, inventoryEvidenceSha256: evidenceFingerprint };
}

function receipt(extra = {}) {
  const payload = { schemaVersion: 1, sourceTreeHash: revision, releaseId,
    devee: job('devee', 'g'), qat: job('qat', 'h'),
    mirror: { repository: fcosConnectionIdentifier('salesforce', 'Shared Salesforce repository'),
      commit: journalSha, sourceTreeHash: revision, deveeJobId: job('devee', 'g').jobId },
    ...extra };
  return { sha: journalSha, task: SALESFORCE_RELEASE_LIST_TASK, environment: SALESFORCE_RELEASE_LIST_ENVIRONMENT,
    creator: { id: 42 }, payload: { ...payload, evidenceHash: digest(payload) } };
}

test('Salesforce-only receipts require matching jobs, target, mirror and trusted publisher', () => {
  const actors = new Set([42]);
  const qat = projectReleaseEvidence([receipt()], target, actors);
  assert.equal(qat.evidence.length, 3);
  assert.equal(qat.released, false);
  assert.equal(projectReleaseEvidence([receipt({ qat: job('devee', 'x') })], target, actors), null);
  assert.equal(projectReleaseEvidence([receipt()], { ...target, revision: 'e'.repeat(64) }, actors), null);
  assert.equal(projectReleaseEvidence([receipt()], target, new Set([31])), null);
  const missingApproval = projectReleaseEvidence([receipt({ production: job('production', 'p') })], target, actors);
  assert.equal(missingApproval.released, false);
  const live = projectReleaseEvidence([receipt({ production: { ...job('production', 'p'), authorizationSha256: revision } })], target, actors);
  assert.equal(live.released, true);
  assert.equal(live.evidenceFingerprint, qat.evidenceFingerprint);
});

test('testers cannot edit, and QAT acceptance neither survives new evidence nor grants Production approval', async () => {
  const entry = { id, title: 'Invoice change', targets: [target] };
  const acceptance = { entry_id: id, target: target.target, revision, evidence_fingerprint: evidenceFingerprint, decision: 'accepted' };
  let currentFingerprint = evidenceFingerprint;
  let saved;
  const handlers = createReleaseListHandlers({
    canManage: profile => profile.admin === true,
    canTest: context => context.profile.tester === true,
    error: (message, status) => Object.assign(new Error(message), { status }),
    makeStore: () => ({ listEntries: async () => [entry], findEntry: async () => entry, listAcceptances: async () => [acceptance],
      submitAcceptance: async row => { saved = row; } }),
    makeEvidenceReader: () => async () => ({ evidenceFingerprint: currentFingerprint, evidence: [] }),
  });
  const tester = { profile: { id: 'tester', tester: true } };
  await assert.rejects(handlers.list({ profile: {} }), { status: 403 });
  await assert.rejects(handlers.save({}, tester), { status: 403 });
  assert.equal((await handlers.list(tester)).entries[0].targets[0].status, 'qat_accepted_production_hold');
  const request = { id, target: 'salesforce', revision, evidenceFingerprint, outcome: 'accepted' };
  await handlers.accept(request, tester);
  assert.equal(saved.testerId, 'tester');
  currentFingerprint = 'e'.repeat(64);
  assert.equal((await handlers.list(tester)).entries[0].targets[0].status, 'ready_for_testing');
  await assert.rejects(handlers.accept(request, tester), { status: 409 });
});
