import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const sourceKinds = ['email_body', 'pdf_attachment'];
const hash = /^[0-9a-f]{64}$/u;
const nativeId = /^[A-Za-z0-9]{18}$/u;
const fail = (test, code) => assert.ok(test, code);

export function verifyClosedBaseline(current, expected) {
  for (const key of ['org', 'actor', 'mailbox', 'controller', 'liveDeployment', 'stagedDeployment']) {
    fail(expected[key] && current[key] === expected[key], 'PILOT_BASELINE_CHANGED:' + key);
  }
  fail(current.liveDeployment !== current.stagedDeployment && current.filingOff === true
    && current.originalPreviewsProtected === 2 && current.pilotGrants === 0
    && current.actorSessions === 0 && current.actorHasAccountAccess === false, 'PILOT_BASELINE_NOT_CLOSED');
}

export function bindPreparedNominations({ reviewed, nativeRows, preparedParents, fixtureIntent, org, nominationPrefix }) {
  fail(typeof fixtureIntent === 'string' && hash.test(fixtureIntent), 'MISSING_PROTECTED_FIXTURE_INTENT');
  fail(/^[A-Za-z0-9]{3}$/u.test(nominationPrefix) && /^00D[A-Za-z0-9]{15}$/u.test(org), 'INVALID_NATIVE_TARGET');
  fail(reviewed.length === 2 && nativeRows.length === 2 && preparedParents.length === 2, 'PILOT_EXACT_PAIR_REQUIRED');
  fail(new Set(nativeRows.map(row => row.id)).size === 2
    && new Set(preparedParents.map(row => row.stem)).size === 2
    && new Set(reviewed.map(row => row.reviewedPdfSha256)).size === 2, 'PILOT_DISTINCT_PAIR_REQUIRED');

  return sourceKinds.map(sourceKind => {
    const [proof, row, parent] = [reviewed, nativeRows, preparedParents].map(records => {
      const matching = records.filter(item => item.sourceKind === sourceKind);
      fail(matching.length === 1, 'PILOT_WRONG_SOURCE_KIND');
      return matching[0];
    });
    fail(hash.test(proof.reviewedPdfSha256) && proof.recordType === 'Buyer' && proof.slot === 'NOM B'
      && Number.isSafeInteger(proof.bytes) && proof.bytes > 0, 'PILOT_INVALID_SIGNED_PDF_PROOF');
    fail([row.id, parent.stem, parent.account].every(value => nativeId.test(value))
      && row.id.startsWith(nominationPrefix) && row.org === org && parent.org === org
      && parent.fixtureIntent === fixtureIntent && row.stem === parent.stem && row.account === parent.account
      && row.name === proof.name && row.recordType === 'Buyer' && row.deprecated === false
      && row.received === false && row.contentLinks === 0 && row.filingReceipts === 0
      && row.stemStatusRows === 1 && row.activeActorGrant === false, 'PILOT_NATIVE_FIXTURE_MISMATCH');
    return { sourceKind, id: row.id, stem: parent.stem, account: parent.account,
      slot: 'NOM B', bytes: proof.bytes, pdfSha256: proof.reviewedPdfSha256 };
  });
}

export function digestPair(pair) {
  return createHash('sha256').update(JSON.stringify(pair)).digest('hex');
}

export function verifyHostedJwt(proof, expected) {
  fail(expected.stagedDeployment && expected.org && expected.actor && hash.test(expected.manifestHash)
    && proof.deployment === expected.stagedDeployment
    && proof.manifestHash === expected.manifestHash && proof.org === expected.org && proof.actor === expected.actor
    && proof.filingOff === true && proof.rollbackTargetPreserved === true && proof.sessionRevoked === true
    && proof.actorSessionsAfter === 0 && proof.oauthIdentityVerified === true
    && proof.onlyReceiptStatusRead === true && proof.receiptCommitted === false && proof.businessWrites === 0,
  'PILOT_HOSTED_JWT_UNVERIFIED');
}

export function verifyRollback(before, after, reviewedPair) {
  verifyClosedBaseline(after, before);
  fail(reviewedPair.length === 2 && after.fixtureDigest === digestPair(reviewedPair)
    && after.journalReconciled === true && after.publicLinks === 0 && after.activeRecordingLease === false
    && after.receiptHistoryPreserved === true && after.pairSnapshotsRestored === true, 'PILOT_ROLLBACK_UNVERIFIED');
}
