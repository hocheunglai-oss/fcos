import { digest, requireCondition as check, targets } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { originalNomBStore } from './outlook-nom-b-oidc-recovery.mjs';

const intentEvent = 'outlook_nom_b_production_fixture.intent';
const resultEvent = 'outlook_nom_b_production_fixture.result';

export const fixtureAdoption = Object.freeze({
  runId: 52550948730,
  dispatcher: '29ea2b74a7eb8c195a2b8c83eee801621fd21c6a',
  controller: 'b613b1677f6104cea0781bc698abfb3597836ae9',
  intentId: 8934553346,
  intentHash: '670cd5adfef038c34b376f299700c8da9f5b964f25e7b9501dd21f2b672b0676',
  tailId: 8934574912,
  tailHash: '66fb2da7380539f986cfe372fff154ead6e53762ebabc682d25ccd376bd969f7',
  operationId: '036a9b077f7321166a06e81c6870e00f57884a8959306200c51af0042496e57f',
  planHash: 'abe13d8880f31bca8ef4f26f403b0be48f06fa2eb8995d922fbc50b500d0e4f4',
  evidenceDigest: 'dacf5a26cc13801cf33e92a951e5c125f8d1b29df44eb7e8d0ceecc302df0c2a',
});

const p = fixtureAdoption;
const owner = user => user?.id === 265701760 && user.login === targets().account;

export function verifyFixtureAdoptionRun({ run, jobs, pending, approvals }) {
  check(run?.id === p.runId && run.run_attempt === 1 && run.status === 'completed'
    && run.conclusion === 'failure' && run.head_sha === p.dispatcher && run.head_branch === 'main'
    && run.repository?.id === 1278654816 && run.event === 'workflow_dispatch'
    && owner(run.actor) && owner(run.triggering_actor)
    && run.path?.split('@')[0] === '.github/workflows/fcos-outlook-nom-b-protected-fixture.yml'
    && run.display_title === 'FCOS NOM B protected fixture recovery ' + originalNomBStore.run
      + ' ' + originalNomBStore.requestHash + ' ' + p.controller
    && Array.isArray(pending) && pending.length === 0, 'NOM_B_FIXTURE_ADOPTION_RUN_CHANGED');
  check(Array.isArray(approvals) && approvals.length === 1 && approvals[0].state === 'approved'
    && owner(approvals[0].user) && approvals[0].environments?.length === 1
    && approvals[0].environments[0].id === 23178773471
    && approvals[0].environments[0].name === 'fcos-production-release', 'NOM_B_FIXTURE_ADOPTION_REVIEW_CHANGED');
  check(jobs?.total_count === 2 && jobs.jobs?.length === 2
    && [[162592851727, 'preflight', 'success'], [162593187390, 'rehearse', 'failure']].every(([id, name, conclusion]) =>
      jobs.jobs.some(job => job.id === id && job.name === name && job.conclusion === conclusion
        && job.status === 'completed' && job.run_attempt === 1 && job.run_id === p.runId)),
  'NOM_B_FIXTURE_ADOPTION_JOBS_CHANGED');
}

export function verifyFixtureAdoptionEvidence(evidence, now = Date.now()) {
  const age = now - Date.parse(evidence?.checkedAt);
  check(age >= 0 && age <= 5 * 60_000 && evidence.runId === p.runId && evidence.attempt === 1
    && evidence.status === 'original_effect_verified_journal_pending'
    && evidence.originalIntent === p.intentId && evidence.tailReceipt === p.tailId
    && evidence.operationId === p.operationId && evidence.planHash === p.planHash
    && evidence.adoptionEvidenceDigest === p.evidenceDigest
    && digest(evidence.sourcesVerified) === digest(['email_body', 'pdf_attachment'])
    && evidence.activeGrants === 0 && evidence.filingReceipts === 0 && evidence.fileLinks === 0
    && evidence.providerWrites === 0, 'NOM_B_FIXTURE_ADOPTION_EVIDENCE_CHANGED');
}

export function fixtureAdoptionResult() {
  return {
    operationId: p.operationId, planHash: p.planHash, originalRunId: p.runId,
    originalIntentId: p.intentId, outcome: 'terminal_adopted_without_filing', evidenceDigest: p.evidenceDigest,
  };
}

export function verifyFixtureAdoptionChain(records) {
  const chain = validateChain(records, originalNomBStore.requestHash, originalNomBStore.releaseId);
  const intent = chain[10], tail = chain[12], result = chain[13];
  check([13, 14].includes(chain.length) && records.length === chain.length
    && chain.every(row => row.sha === originalNomBStore.controller && row.creator?.id === 41898282)
    && intent.id === p.intentId && intent.payload.recordHash === p.intentHash
    && intent.payload.event === intentEvent && intent.payload.data.operationId === p.operationId
    && intent.payload.data.planHash === p.planHash
    && tail.id === p.tailId && tail.payload.recordHash === p.tailHash
    && tail.payload.event === 'outlook_nom_b_fixture_operator.revoke.result', 'NOM_B_FIXTURE_ADOPTION_CHAIN_CHANGED');
  const pending = pendingOperations(chain);
  check(result ? result.payload.event === resultEvent && digest(result.payload.data) === digest(fixtureAdoptionResult())
    && pending.length === 0
    : pending.length === 1 && pending[0].event === intentEvent && pending[0].data.operationId === p.operationId,
  'NOM_B_FIXTURE_ADOPTION_RESULT_CHANGED');
  return result;
}

// Called by an authorized recovery runner holding the shared release locks.
// The native reader must independently query the original Salesforce records.
export async function recordOriginalFixtureAdoption({ journal, readOriginalRun, readNativeEvidence, assertExclusive }) {
  await assertExclusive();
  verifyFixtureAdoptionRun(await readOriginalRun());
  const existing = verifyFixtureAdoptionChain(await journal.read());
  if (existing) return existing;

  verifyFixtureAdoptionEvidence(await readNativeEvidence());
  await assertExclusive();
  const result = await journal.append(resultEvent, fixtureAdoptionResult(), {
    expectedPreviousHash: p.tailHash, idempotent: true,
  });
  const verified = verifyFixtureAdoptionChain(await journal.read());
  check(verified?.id === result?.id, 'NOM_B_FIXTURE_ADOPTION_APPEND_UNCERTAIN');
  return verified;
}
