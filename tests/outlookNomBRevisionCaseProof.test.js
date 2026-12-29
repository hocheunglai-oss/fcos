import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { readNomBRevisionCaseProof } from '../scripts/lib/rapid-release/outlook-nom-b-revision-case-proof.mjs';
import { assertSignedNomBRevisionCases } from '../scripts/lib/rapid-release/outlook-nom-b-revision-stage-evidence.mjs';

function fixture(source, suffix) {
  const nominationId='a00000000000000AA'+suffix;
  const contentDocumentId='069000000000000AA'+suffix;
  const contentVersionId='068000000000000AA'+suffix;
  const pdfDigest=digest(source);
  const docDigest=digest(Buffer.from('document:'+contentDocumentId));
  const entry={receipt:{ recordId:nominationId, sha256:pdfDigest, slot:'NOM B', mock:false,slotVerified:true,
    receivedVerified:true,receivedStatus:'🟢',versionNumber:2,contentDocumentId,contentVersionId },
    snapshot:{versionNumber:2,documentId:contentDocumentId,versionId:contentVersionId}};
  return {review:{source,pdfDigest},nominationId,signedCapture:{mailboxVerified:true,synthetic:true,source,pdfDigest},
    result:{rolledBack:true,noResidue:true,receipt:entry,readback:structuredClone(entry),
      transition:{initialVersion:1,newVersion:2,duplicateVersion:2,historicalReceiptVerified:true,
        documentDigest:docDigest,revisionDocumentDigest:docDigest}}};
}

test('binds signed source, exact reviewed bytes and same-document transition with no fixture IDs in the receipt',()=>{
  const body=fixture('email_body','1');
  const pdf=fixture('pdf_attachment','2');
  const cases=[readNomBRevisionCaseProof(body),readNomBRevisionCaseProof(pdf)];
  assertSignedNomBRevisionCases(cases);
  assert.equal(JSON.stringify(cases).includes(body.nominationId),false);
  assert.equal(JSON.stringify(cases).includes(body.result.receipt.receipt.contentDocumentId),false);
});

test('rejects unsigned sources, legacy rollback-only proofs and inconsistent native revisions',()=>{
  const data=fixture('pdf_attachment','2');
  const expected=/NOM_B_REVISION_CASE_PROOF_UNVERIFIED/u;
  assert.throws(()=>readNomBRevisionCaseProof({...data,signedCapture:{...data.signedCapture,mailboxVerified:false}}),expected);
  assert.throws(()=>readNomBRevisionCaseProof({...data,result:{...data.result,transition:undefined}}),expected);
  assert.throws(()=>readNomBRevisionCaseProof({...data,result:{...data.result,noResidue:false}}),expected);
  data.result.readback.receipt.sha256='0'.repeat(64);
  assert.throws(()=>readNomBRevisionCaseProof(data),expected);
});
