export const buyerReceivableRecoveryPin = Object.freeze({
  controller:'ba96bcf988393399127aecaf204148df3f82d10e',
  dispatcher:'899562f47e82a2001875465585e414140d8eaef7',
  manifest:'359e8cf7640a8fd2945175049101b512883c70bd591895b755fbe368dfd8d9b2',
  candidate:'163e32fb499a451e1360d289ac406d6e76b37d41',
  release:'private-buyer-receivables-final-invoice-priority-v1',
  run:52913317248,
  mirror:'92457f8d8f2c2e20286f901f31448592e0ad5b0d',
  intent:8978307730,
  intentHash:'bf6b0664cd97e11602a4547e836a9b9009c4c75311ff56a954d818a880856045',
  validationReceipt:8978290612,
  deploymentReceipt:8978301107,
  validation:'0AfHF000007Tkpq0AC',
  deployment:'0AfHF000007Tl9B0AS',
});
const pin=buyerReceivableRecoveryPin;

// Call with an already validated hash-linked journal chain.
export function isOriginalBuyerReceivableMirrorIntent(chain) {
  const last=chain.at(-1);
  return chain.length===8 && chain.every(row=>row.creator?.id===41898282 && row.sha===pin.candidate)
    && last.id===pin.intent && last.payload.recordHash===pin.intentHash && last.payload.releaseId===pin.release
    && last.payload.manifestHash===pin.manifest && chain[0].payload.data.runId===pin.run
    && chain[3].id===pin.validationReceipt && chain[3].payload.data.job?.id===pin.validation
    && chain[6].id===pin.deploymentReceipt && chain[6].payload.data.job?.id===pin.deployment;
}
