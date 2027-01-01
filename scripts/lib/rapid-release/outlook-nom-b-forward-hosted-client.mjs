import { createPrivateKey } from 'node:crypto';
import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { emptyNomBSnapshotDigest } from './outlook-nom-b-live-fixture-proof.mjs';
import { createIsolatedNomBJwtClient } from './outlook-nom-b-isolated-jwt-client.mjs';

const refused = 'NOM_B_FORWARD_HOSTED_CASE_CHANGED';
const denialEvent = 'outlook_nom_b_live_rehearsal.denials';
const intentEvent = 'outlook_nom_b_live_rehearsal.intent';
const rollbackResource = '/services/apexrest/fcos/nom-b-live-rollback/v1';

export async function bindNomBForwardHostedCases({ expected, identity, cases, fixtureCli, plan,
  readPilotAccess, fixtureDigest, captureDigest, journal, assertExclusive, readHost,
  operatorSigner, automationAccess, salesforceSigning, fetchImpl, now = Date.now, recoveryOnly }) {
  check(isDigest(captureDigest) && isDigest(fixtureDigest) && Array.isArray(cases) && cases.length === 2
    && digest(cases.map(row => [row.nominationId, row.review.pdfDigest])) === fixtureDigest, refused);
  const approved = new Map(cases.map(({ review, nominationId }) => [review.source, { ...review, nominationId }]));
  const key = sourceKind => digest({ ...identity, operation: sourceKind });
  const nativeGuard = fixtureCli.caseGuard({ expected, readActorAccess: readPilotAccess });
  const protectedHost = async () => {
    await assertExclusive(identity);
    const host = await readHost();
    check(host?.id === identity.deployment && host.state === 'READY' && host.productionAlias === false
      && host.protectionVerified === true && host.switchedOff === true && host.rollbackEnvironment === 'devee'
      && host.rollbackReviewDigest === identity.reviewDigest, refused);
    return { ...host, originalPreviewsProtected: 2, filingOff: true };
  };
  const scopeBase = { ...identity, org: expected.org, actor: expected.actor,
    mailbox: 'fcos-outlook-pilot@cosulich.com.hk', expiresAt: plan.expiresAt, installedReceipt: 8975974812 };
  const validateExact = ({ expected: submitted, scope, sourceKind, operationId, pdfDigest }) => {
    const reviewed = approved.get(sourceKind);
    check(reviewed && operationId === key(sourceKind) && reviewed.pdfDigest === pdfDigest
      && digest(submitted) === digest(expected)
      && Object.entries(scopeBase).every(([field, value]) => scope?.[field] === value)
      && Array.isArray(scope?.cases) && scope.cases.length === cases.length
      && scope.cases.every((entry, index) => entry.source === cases[index].review.source
        && entry.nominationId === cases[index].nominationId && entry.pdfDigest === cases[index].review.pdfDigest), refused);
  };

  async function readDenialProof({ operationId, entry }) {
    const sourceKind = entry?.review?.source;
    check(approved.has(sourceKind) && operationId === key(sourceKind), refused);
    const rows = (await journal.read()).filter(({ payload }) => payload.event === denialEvent
      && payload.data.operationId === operationId);
    check(rows.length === 1 && rows[0].payload.data.reviewDigest === identity.reviewDigest
      && rows[0].payload.data.deployment === identity.deployment && rows[0].payload.data.fixtureDigest === fixtureDigest
      && rows[0].payload.data.unrelatedRecordDenied === true && rows[0].payload.data.swappedSourceDenied === true, refused);
    return rows[0].payload.data;
  }

  async function assertBoundRollbackCase(input) {
    check(!recoveryOnly, refused);
    validateExact(input);
    await nativeGuard(input);
    // Exercise the same outbound gate with the other reviewed destination and
    // an unrelated synthetic record ID. Neither tuple goes to Salesforce.
    const { sourceKind, operationId, scope } = input;
    const index = scope.cases.findIndex(item => item.source === sourceKind);
    const other = scope.cases[1 - index].nominationId;
    const unrelated = native.account.id;
    check(/^001[A-Za-z0-9]{15}$/u.test(unrelated), refused);
    for (const nominationId of [unrelated, other]) {
      const changed = { ...scope, cases: scope.cases.map((entry, n) => n === index ? { ...entry, nominationId } : entry) };
      let denied = false;
      try { validateExact({ ...input, scope: changed }); }
      catch (error) { if (error.message !== refused) throw error; denied = true; }
      check(denied, refused);
    }
    const chain = await journal.read();
    check(chain.filter(({ payload }) => payload.event === intentEvent
      && payload.data.operationId === operationId && payload.data.reviewDigest === identity.reviewDigest).length === 1
      && !chain.some(({ payload }) => payload.event === denialEvent && payload.data.operationId === operationId), refused);
    await assertExclusive(identity);
    await journal.append(denialEvent, { ...identity, operationId, fixtureDigest,
      unrelatedRecordDenied: true, swappedSourceDenied: true, proofType: 'protected_outbound_tuple_guard' },
    { expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null });
  }

  const host = await protectedHost();
  // Recovery uses the original hosted receipt. It never needs a fresh native
  // snapshot after the exact fixture has already been removed.
  const native = recoveryOnly ? null : await fixtureCli.readInventory();
  const rollbackScope = { ...scopeBase, cases: cases.map(row => {
    const checked = native?.cases.find(item => item.nomination.id === row.nominationId);
    const review = row.review;
    return { ...approved.get(review.source), sourceId: digest({ captureDigest, source: review.source }),
      expectedSnapshot: checked ? emptyNomBSnapshotDigest(checked.nomination, checked.stem) : null };
  }) };
  check(recoveryOnly || rollbackScope.cases.every(item => isDigest(item.expectedSnapshot)), refused);
  const signer = operatorSigner?.type === 'private' ? operatorSigner : createPrivateKey(operatorSigner);
  check(signer.asymmetricKeyType === 'ed25519', refused);
  const hosted = createIsolatedNomBJwtClient({
    owner: { readProtectedDeployment: protectedHost, assertBoundRollbackCase },
    hostname: host.hostname, deployment: host.id, qualificationDigest: host.qualificationDigest,
    signer, automationAccess, rollbackReviewDigest: identity.reviewDigest, deveeSalesforceSigning: salesforceSigning,
    fetchImpl, now,
  });
  async function readWindow(input) {
    check(input?.operationId === key('window') && Object.entries(identity).every(([field, value]) => input[field] === value), refused);
    await assertExclusive(identity);
    const rows = (await journal.read()).filter(({ payload }) => payload.event === intentEvent
      && payload.data.operationId === input.operationId && payload.data.reviewDigest === identity.reviewDigest
      && payload.data.deployment === identity.deployment && payload.data.controllerReceipt === identity.controllerReceipt);
    check(rows.length === 1, refused);
    return { operationId: input.operationId, terminal: true, proof: {
      openedAt: plan.issuedAt, expiresAt: plan.expiresAt, captureDigest, fixtureDigest, mailbox: scopeBase.mailbox,
    } };
  }

  return {
    hosted, rollbackScope, readDenialProof, readWindow,
    async open(input) {
      // Window creation is the durable local intent. The two signed hosted
      // claims can start only after this window is tied to the native fixture.
      check(!recoveryOnly && native && Date.parse(plan.issuedAt) <= now()
        && now() < Date.parse(plan.expiresAt), refused);
      await readWindow(input);
    },
    async verifyClosedPreimage() {
      check(!recoveryOnly && native?.complete === true && native.derivedFiles === 0
        && native.filingReceipts === null, refused);
      await assertExclusive(identity);
    },
    async readRollbackCapability() {
      const access = await readPilotAccess();
      check(access?.actor === expected.actor && access.actorActive === true && access.rollbackClassAccess === true
        && access.committingClassAccess === false && access.noBroadAccountAccess === true
        && access.sessionClosed === true && access.rollbackWrapperVerified === true,
      refused);
      await protectedHost();
      const evidence = { ...identity, org: expected.org, actor: expected.actor, salesforceEnvironment: 'devee',
        resource: rollbackResource, rollbackOnly: true, serverSavepointVerified: true,
        directBridgePostDenied: true, actorHasAccountAccess: false,
      };
      return { ...evidence, nativeProofDigest: digest(evidence) };
    },
    async verifyMailboxRetryDenied({ receipt }) {
      const fresh = await hosted.readSwitchOff(expected);
      return digest(fresh) === digest(receipt) && fresh.pendingClaims === 0
        && fresh.newRequestsRejected === true && fresh.lateEnrollmentDenied === true;
    },
  };
}
