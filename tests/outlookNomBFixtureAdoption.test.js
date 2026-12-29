import assert from 'node:assert/strict';
import test from 'node:test';
import { targets } from '../scripts/lib/rapid-release/contract.mjs';
import {
  fixtureAdoption as original, fixtureAdoptionResult, verifyFixtureAdoptionEvidence, verifyFixtureAdoptionRun,
} from '../scripts/lib/rapid-release/outlook-nom-b-fixture-adoption.mjs';
import { readOriginalFixtureNativeEvidence } from '../scripts/lib/rapid-release/outlook-nom-b-fixture-adoption-native.mjs';
import { originalNomBStore } from '../scripts/lib/rapid-release/outlook-nom-b-oidc-recovery.mjs';

function originalRun() {
  const owner = { id: 265701760, login: targets().account };
  const run = {
    id: original.runId, run_attempt: 1, status: 'completed', conclusion: 'failure',
    head_sha: original.dispatcher, head_branch: 'main', repository: { id: 1278654816 },
    event: 'workflow_dispatch', actor: owner, triggering_actor: owner,
    path: '.github/workflows/fcos-outlook-nom-b-protected-fixture.yml',
    display_title: 'FCOS NOM B protected fixture recovery ' + originalNomBStore.run
      + ' ' + originalNomBStore.requestHash + ' ' + original.controller,
  };
  const jobs = [[162592851727, 'preflight', 'success'], [162593187390, 'rehearse', 'failure']]
    .map(([id, name, conclusion]) => ({ id, name, conclusion, status: 'completed', run_attempt: 1, run_id: run.id }));
  const approvals = [{ state: 'approved', user: owner,
    environments: [{ id: 23178773471, name: 'fcos-production-release' }] }];
  return { run, jobs: { total_count: 2, jobs }, pending: [], approvals };
}

test('adoption refuses a different attempt, owner review or unfinished job', () => {
  const original = originalRun();
  verifyFixtureAdoptionRun(original);
  assert.throws(() => verifyFixtureAdoptionRun({ ...original, run: { ...original.run, run_attempt: 2 } }), /ADOPTION_RUN_CHANGED/);
  assert.throws(() => verifyFixtureAdoptionRun({ ...original, approvals: [] }), /ADOPTION_REVIEW_CHANGED/);
  assert.throws(() => verifyFixtureAdoptionRun({ ...original, pending: [{ id: 1 }] }), /ADOPTION_RUN_CHANGED/);
  original.jobs.jobs[1].status = 'in_progress';
  assert.throws(() => verifyFixtureAdoptionRun(original), /ADOPTION_JOBS_CHANGED/);
});

test('adoption requires fresh readback showing both untouched sources and grants closed', () => {
  const now = Date.parse('2026-12-29T16:45:29.629Z');
  const evidence = {
    status: 'original_effect_verified_journal_pending', checkedAt: new Date(now).toISOString(),
    runId: original.runId, attempt: 1, originalIntent: original.intentId, tailReceipt: original.tailId,
    operationId: original.operationId, planHash: original.planHash, adoptionEvidenceDigest: original.evidenceDigest,
    sourcesVerified: ['email_body','pdf_attachment'], activeGrants: 0, filingReceipts: 0, fileLinks: 0, providerWrites: 0,
  };
  verifyFixtureAdoptionEvidence(evidence, now);
  for (const changed of [{ fileLinks: 1 }, { activeGrants: 1 }, { filingReceipts: 1 }, { providerWrites: 1 },
    { sourcesVerified: ['email_body','email_body'] }, { originalIntent: 1 }, { adoptionEvidenceDigest: '0'.repeat(64) }]) {
    assert.throws(() => verifyFixtureAdoptionEvidence({ ...evidence, ...changed }, now), /ADOPTION_EVIDENCE_CHANGED/);
  }
  assert.throws(() => verifyFixtureAdoptionEvidence(evidence, now + 300_001), /ADOPTION_EVIDENCE_CHANGED/);
  const result = fixtureAdoptionResult();
  assert.equal(result.outcome, 'terminal_adopted_without_filing');
  assert.equal(Object.hasOwn(result, 'pairDigest'), false);
});

test('native adoption stops before running SOQL for a mismatched Salesforce login', () => {
  const calls = [];
  const run = (_command, args) => {
    calls.push(args.slice(0, 2));
    return JSON.stringify({ status: 0, result: {
      id: 'wrong-org', instanceUrl: 'https://wrong.invalid', username: 'another-user@example.invalid',
    } });
  };
  assert.throws(() => readOriginalFixtureNativeEvidence({ command: 'sf', cwd: '/private/tmp', env: {}, run }),
    /ADOPTION_NATIVE_ORG_CHANGED/);
  assert.deepEqual(calls, [['org','display']]);
});
