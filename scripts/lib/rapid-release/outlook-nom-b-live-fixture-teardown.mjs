import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { assertNoForeignFixtureDependencies } from './outlook-devee-rollback-native-data.mjs';
import { revisionFixtureHashes } from './outlook-devee-wire.mjs';
import { planNomBRollbackEnrollment, readOriginalNomBRollbackEnrollment } from './outlook-nom-b-live-fixture-enrollment.mjs';
import { assertNomBWrapperCleanupWitness } from './outlook-nom-b-wrapper-receipt-proof.mjs';

const refused = 'NOM_B_ROLLBACK_TEARDOWN_PREIMAGE_REFUSED';

export async function readNomBRollbackTeardown({ native, journal, plan, closure, wrapperWitness, assertExclusive }) {
  check(digest(plan) === digest(planNomBRollbackEnrollment(plan)) && typeof assertExclusive === 'function', refused);
  assertNomBWrapperCleanupWitness({ witness: wrapperWitness, closure });
  check(closure.reviewDigest === plan.reviewDigest && closure.terminal === true && closure.unresolvedRequests === 0
    && closure.newRequestsRejected === true && closure.lateEnrollmentDenied === true && closure.mailboxRetryDenied === true, refused);

  const operationId = plan.operation, planHash = digest(plan);
  const owns = phase => assertExclusive({ org: plan.org, operator: plan.operator, actor: plan.actor, operationId, planHash, phase });
  async function verifyEnrollment() {
    const records = (await journal.read()).filter(({ payload }) => payload.data.operationId === operationId
      && payload.event.startsWith('outlook_nom_b_production_fixture.'));
    check(records.length === 2, refused);
    const [intent, completed] = records.map(({ payload }) => payload);
    check(intent.event === 'outlook_nom_b_production_fixture.intent' && completed.event === 'outlook_nom_b_production_fixture.result'
      && intent.data.planHash === planHash && completed.data.planHash === planHash && completed.data.outcome === 'verified'
      && isDigest(completed.data.idsDigest) && isDigest(intent.data.apexDigest)
      && completed.data.apexDigest === intent.data.apexDigest && isDigest(completed.recordHash), refused);
    return completed;
  }
  async function query(soql) {
    const result = await native.query(soql);
    check(result?.done === true && Array.isArray(result.records) && result.totalSize === result.records.length, refused);
    return result.records;
  }

  await owns('fixture-teardown-preimage');
  const enrollment = await verifyEnrollment();
  const fixture = await readOriginalNomBRollbackEnrollment({ plan, native, assertExclusive });
  const ids = fixture.ids;
  check(fixture.state === 'verified' && digest(ids) === enrollment.data.idsDigest
    && closure.fixtureDigest === digest(ids.nominations.map((nomination, index) => [nomination, revisionFixtureHashes[index]]))
    && closure.cases.length === ids.nominations.length
    && closure.cases.every((row, index) => row.nominationId === ids.nominations[index]), refused);

  const groups = new Map([
    ['Account', [ids.account]], ['Port__c', [ids.port]], ['STEM__c', ids.stems],
    ['Nomination__c', ids.nominations], ['Stem_Status__c', fixture.statusIds], ['FCOS_NomB_Pilot_Scope__c', ids.grants],
  ]);
  await assertNoForeignFixtureDependencies({ describe: type => native.describe(type), query }, groups, {
    // Only this inaccessible relationship is covered by the installed wrapper.
    // Its signed closure proves both exact nomination receipts were rolled back.
    acceptsRelationship: (type, relationship) => type === 'Nomination__c'
      && relationship.childSObject === 'FCOS_Nomination_Filing__c' && relationship.field === 'Nomination__c',
  });
  const sessions = await query(`SELECT Id FROM AuthSession WHERE UsersId='${plan.actor}' LIMIT 1`);
  check(sessions.length === 0, refused);
  const identity = await native.verifyIdentity();
  check(identity?.org === plan.org && identity.userId === plan.operator && identity.isSandbox === (plan.environment === 'devee'), refused);
  check((await verifyEnrollment()).recordHash === enrollment.recordHash, refused);
  await owns('fixture-teardown-preimage');
  const evidence = {
    operationId, planHash, enrollmentReceiptHash: enrollment.recordHash, fixtureDigest: closure.fixtureDigest,
    closedAt: closure.closedAt, ids, statusIds: fixture.statusIds,
  };
  return { ...evidence, preimageDigest: digest(evidence) };
}
