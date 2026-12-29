import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const digest = value => createHash('sha256').update(value).digest('hex');
const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);

function hashFromWrapper(documentId) {
  return digest(Buffer.from('document:' + documentId,'utf8'));
}

export function readNomBRevisionCaseProof({ result, review, signedCapture, nominationId }) {
  const receipt = result?.receipt?.receipt;
  const readback = result?.readback?.receipt;
  const snapshot = result?.receipt?.snapshot;
  const transition = result?.transition;
  const shape = row => row && typeof row === 'object' && !Array.isArray(row);
  const verified = shape(review) && ['email_body','pdf_attachment'].includes(review.source)
    && isDigest(review.pdfDigest) && signedCapture?.mailboxVerified === true && signedCapture.synthetic === true
    && signedCapture.source === review.source && signedCapture.pdfDigest === review.pdfDigest
    && typeof nominationId === 'string' && /^[a-zA-Z0-9]{18}$/u.test(nominationId)
    && result?.rolledBack === true && result.noResidue === true && shape(transition) && shape(receipt) && shape(readback)
    && shape(snapshot) && isDeepStrictEqual(receipt, readback) && isDeepStrictEqual(snapshot, result.readback.snapshot)
    && receipt.recordId === nominationId && receipt.sha256 === review.pdfDigest && receipt.slot === 'NOM B'
    && receipt.mock === false && receipt.slotVerified === true && receipt.receivedVerified === true
    && receipt.receivedStatus === '🟢' && receipt.versionNumber === 2 && snapshot.versionNumber === 2
    && /^[a-zA-Z0-9]{18}$/u.test(receipt.contentDocumentId ?? '') && snapshot.documentId === receipt.contentDocumentId
    && snapshot.versionId === receipt.contentVersionId
    && transition.initialVersion === 1 && transition.newVersion === 2 && transition.duplicateVersion === 2
    && transition.historicalReceiptVerified === true && transition.documentDigest === hashFromWrapper(receipt.contentDocumentId)
    && transition.revisionDocumentDigest === transition.documentDigest;
  if (!verified) throw new Error('NOM_B_REVISION_CASE_PROOF_UNVERIFIED');
  return {
    source:review.source, signedMailboxVerified:true, synthetic:true, nominationDigest:digest(nominationId),
    pdfDigest:review.pdfDigest, documentDigest:transition.documentDigest, revisionDocumentDigest:transition.revisionDocumentDigest,
    initialVersion:1, newVersion:2, duplicateVersion:2, historicalReceiptVerified:true, rolledBack:true,
  };
}
