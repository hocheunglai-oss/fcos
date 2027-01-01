import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { revisionFixtureHashes } from './outlook-devee-wire.mjs';
import { verifyNomBRollbackInstallationReceipt } from './outlook-nom-b-rollback-actor-native.mjs';
import { readNomBRevisionCaseProof } from './outlook-nom-b-revision-case-proof.mjs';

const refused = 'NOM_B_WRAPPER_RECEIPT_PROOF_UNVERIFIED';
const sources = ['email_body', 'pdf_attachment'];
const verifiedWitnesses = new WeakMap();

function assertClosedWindow({ closure, window, scope, now }) {
  const opened = Date.parse(window?.openedAt);
  const expires = Date.parse(window?.expiresAt);
  const closed = Date.parse(closure?.closedAt);
  check(closure?.terminal === true && closure.unresolvedRequests === 0
    && closure.newRequestsRejected === true && closure.lateEnrollmentDenied === true
    && closure.mailboxRetryDenied === true && closure.deployment === scope.deployment
    && closure.reviewDigest === scope.reviewDigest && closure.fixtureDigest === scope.fixtureDigest
    && window?.deployment === scope.deployment && window.reviewDigest === scope.reviewDigest
    && expires > opened && expires - opened <= 300_000 && opened <= closed
    && (scope.environment === 'devee' || closed <= expires) && closed <= now,
  refused);
  return { opened, closed: Math.min(closed, expires) };
}

export function assertNomBWrapperReceiptCase({ row, entry, scope, operationId, opened, closed }) {
  const observed = Date.parse(row?.receiptObservedAt);
  check(row?.terminal === true && row.operationId === operationId && row.sourceKind === entry.review.source
    && row.deployment === scope.deployment && row.reviewDigest === scope.reviewDigest
    && row.controllerReceipt === scope.controllerReceipt && row.installedReceipt === scope.installedReceipt
    && row.serverSavepointVerified === true && row.sessionRevoked === true && observed >= opened && observed <= closed,
  refused);
  const proof = readNomBRevisionCaseProof({ ...entry, result: row.result });
  const { contentDocumentId: documentId, contentVersionId: versionId } = row.result.receipt.receipt;
  // Only exact rollback-generated IDs are supplied to the independent orphan check.
  check(/^069[A-Za-z0-9]{15}$/u.test(documentId) && /^068[A-Za-z0-9]{15}$/u.test(versionId), refused);
  return { nominationId: entry.nominationId, outcome: 'rolled-back', documentId, versionId, proof };
}

// Use the signed rollback operation's own pre/post receipt proof. This never
// queries private receipt fields or broadens the Salesforce operator's access.
// A missing case or uncertain claim is not evidence of absence.
export async function readNomBWrapperReceiptProof({ github, scope, window, closure, cases, readOriginal,
  assertExclusive, now = Date.now() }) {
  check(/^dpl_[A-Za-z0-9]+$/u.test(scope?.deployment ?? '') && isDigest(scope.reviewDigest)
    && isDigest(scope.fixtureDigest) && Number.isSafeInteger(scope.controllerReceipt) && scope.controllerReceipt > 0
    && scope.installedReceipt === 8975974812 && typeof readOriginal === 'function' && typeof assertExclusive === 'function'
    && Array.isArray(cases) && cases.length === sources.length && sources.every((source, index) =>
      cases[index]?.review?.source === source && cases[index].review.pdfDigest === revisionFixtureHashes[index])
    && digest(cases.map(item => [item.nominationId, item.review.pdfDigest])) === scope.fixtureDigest
    && new Set(cases.map(item => item.nominationId?.slice(0, 15))).size === cases.length,
  refused);
  const { opened, closed } = assertClosedWindow({ closure, window, scope, now });
  const owned = () => assertExclusive({ scope, action: 'verify-original-wrapper-receipts' });
  await owned();
  await verifyNomBRollbackInstallationReceipt(github);
  const unclaimed = scope.environment === 'devee' ? closure.unclaimedSources : [];
  check(Array.isArray(unclaimed) && unclaimed.every(source => sources.includes(source))
    && new Set(unclaimed).size === unclaimed.length, refused);
  const verified = [];
  for (const entry of cases) {
    const sourceKind = entry.review.source;
    const operationId = digest({ deployment: scope.deployment, reviewDigest: scope.reviewDigest,
      controllerReceipt: scope.controllerReceipt, operation: sourceKind });
    if (unclaimed.includes(sourceKind)) {
      verified.push({ nominationId: entry.nominationId, outcome: 'no-effect', documentId: null, versionId: null,
        proof: { source: sourceKind, operationId, disposition: 'sealed_without_claim' } });
      continue;
    }
    const row = await readOriginal({ deployment: scope.deployment, reviewDigest: scope.reviewDigest, sourceKind, operationId });
    verified.push(assertNomBWrapperReceiptCase({ row, entry, scope, operationId, opened, closed }));
  }
  const rolledBack = verified.filter(row => row.outcome === 'rolled-back');
  check(new Set(rolledBack.map(row => row.documentId)).size === rolledBack.length
    && new Set(rolledBack.map(row => row.versionId)).size === rolledBack.length, refused);
  await owned();
  const snapshotProofDigest = digest({ scope, closedAt: closure.closedAt, cases: verified.map(row => row.proof) });
  const witness = Object.freeze({ fixtureDigest: scope.fixtureDigest, installedReceipt: scope.installedReceipt, snapshotProofDigest,
    cases: Object.freeze(verified.map(({ nominationId, outcome, documentId, versionId }) =>
      Object.freeze({ nominationId, outcome, documentId, versionId }))) });
  verifiedWitnesses.set(witness, { reviewDigest: scope.reviewDigest, deployment: scope.deployment, closedAt: closure.closedAt });
  return witness;
}

export function assertNomBWrapperCleanupWitness({ witness, closure }) {
  const review = verifiedWitnesses.get(witness);
  check(review && review.reviewDigest === closure?.reviewDigest && review.deployment === closure.deployment
    && review.closedAt === closure.closedAt && witness.fixtureDigest === closure.fixtureDigest && isDigest(witness.snapshotProofDigest)
    && digest(witness?.cases ?? null) === digest(closure?.cases ?? null), refused);
}
