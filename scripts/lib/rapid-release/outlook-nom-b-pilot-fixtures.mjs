import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { bindPreparedNominations, digestPair, verifyClosedBaseline, verifyRollback } from './outlook-nom-b-pilot-admission.mjs';

const prefix = 'outlook_nom_b_production_fixture';
const devee = () => fcosSalesforceEnvironment('devee').orgId;

export function assertOutlookPilotDeveeQualification(plan, proof) {
  check(proof?.org === devee() && /^0Af[A-Za-z0-9]{15}$/u.test(proof.jobId)
    && proof.checkOnly === true && proof.status === 'Succeeded' && proof.testsPassed >= 1
    && proof.normalTriggers === true && proof.fixtureCount === 2 && proof.backgroundJobs === 0
    && proof.businessWritesAfterRollback === 0 && proof.ordinaryStemStillQueuesMovement === true
    && proof.protectedOperatorVerified === true && proof.expiredAndDuplicateDenied === true
    && isDigest(proof.packageSha256) && proof.packageSha256 === plan.deveePackageSha256
    && digest(proof) === plan.nativeDeveeFixtureEvidence, 'OUTLOOK_NOM_B_DEVEE_FIXTURE_NOT_QUALIFIED');
}

// The provider must implement one atomic transaction, with the operation ID
// discoverable from native readback even if its response is lost.
export async function bindOutlookProductionFixtures({ owner, journal, provider, plan }) {
  const planHash = digest(plan);
  const operationId = digest({ planHash, action: 'create-isolated-outlook-pilot-fixtures' });
  check(isDigest(plan.nativeDeveeFixtureEvidence) && plan.transactionMode === 'all_or_none'
    && plan.reviewed.length === 2 && plan.parentMode === 'protected_fixture_factory'
    && plan.org === fcosSalesforceEnvironment('production').orgId
    && isDigest(plan.fixtureIntent) && /^[A-Za-z0-9]{3}$/u.test(plan.nominationPrefix)
    && new Set(plan.reviewed.map(caseProof => caseProof.reviewedPdfSha256)).size === 2
    && ['email_body', 'pdf_attachment'].every(kind => plan.reviewed.filter(proof => proof.sourceKind === kind
      && proof.recordType === 'Buyer' && proof.slot === 'NOM B' && isDigest(proof.reviewedPdfSha256)
      && Number.isSafeInteger(proof.bytes) && proof.bytes > 0).length === 1)
    && plan.baseline.org === plan.org, 'OUTLOOK_NOM_B_FIXTURE_PLAN_INCOMPLETE');
  await owner.assertExclusive({ planHash, phase: 'fixture-bind', org: plan.org });
  verifyClosedBaseline(await owner.readClosedState(), plan.baseline);
  assertOutlookPilotDeveeQualification(plan, await owner.readDeveeQualification(plan));
  const history = await journal.read();
  const find = event => history.filter(({ payload }) => payload.event === prefix + '.' + event);
  const intents = find('intent');
  const results = find('result');
  check(intents.length <= 1 && results.length <= 1 && results.length <= intents.length
    && [...intents, ...results].every(({ payload }) => payload.data.operationId === operationId
      && payload.data.planHash === planHash), 'OUTLOOK_NOM_B_FIXTURE_JOURNAL_CONFLICT');

  if (intents.length === 0) {
    check(await provider.readOriginal(operationId, plan) === null, 'OUTLOOK_NOM_B_FIXTURE_UNOWNED_EFFECT');
    await provider.verifyCreatePreimage({ operationId, plan });
    await journal.append(prefix + '.intent', { operationId, planHash }, {
      expectedPreviousHash: history.at(-1)?.payload.recordHash ?? null, idempotent: true,
    });
    await owner.assertExclusive({ planHash, phase: 'fixture-bind', org: plan.org });
    verifyClosedBaseline(await owner.readClosedState(), plan.baseline);
    await provider.createOnce({ operationId, plan });
  }

  // A retained intent always resumes by readback only. A timeout cannot
  // select a second transaction or change the parent allowlist.
  const current = await provider.readOriginal(operationId, plan);
  check(current?.outcome === 'applied' && current.operationId === operationId
    && current.fixtureIntent === plan.fixtureIntent && current.transactionMode === 'all_or_none',
  'OUTLOOK_NOM_B_FIXTURE_ORIGINAL_OUTCOME_UNRESOLVED');
  const pair = bindPreparedNominations({ ...plan, preparedParents: current.parents, nativeRows: current.rows });
  const pairDigest = digestPair(pair);
  verifyClosedBaseline(await owner.readClosedState(), plan.baseline);
  if (results.length) {
    check(results[0].payload.data.pairDigest === pairDigest, 'OUTLOOK_NOM_B_FIXTURE_BINDING_DRIFT');
  } else {
    await owner.assertExclusive({ planHash, phase: 'fixture-bind', org: plan.org });
    await journal.append(prefix + '.result', { operationId, planHash, pairDigest }, { idempotent: true });
  }
  return { pair, pairDigest };
}

export async function checkOutlookProductionRollback({ owner, plan, pair, hostedProof }) {
  const planHash = digest(plan);
  await owner.assertExclusive({ planHash, phase: 'rollback-readback', org: plan.org });
  const after = await owner.readRollbackState({ pairDigest: digestPair(pair), planHash });
  verifyRollback(plan.baseline, after, pair);
  check(hostedProof?.manifestHash === planHash && hostedProof.actorSessionsAfter === 0
    && hostedProof.filingOff === true && hostedProof.sessionRevoked === true,
  'OUTLOOK_NOM_B_ROLLBACK_HOSTED_PROOF_REQUIRED');
  return { pairDigest: digestPair(pair), filingOff: true, rollbackVerified: true };
}
