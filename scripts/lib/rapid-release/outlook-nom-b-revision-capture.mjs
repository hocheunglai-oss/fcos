import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { nomBRevisionDeveeAdmission as scope } from './outlook-nom-b-revision-devee-admission.mjs';
import { assertSignedNomBRevisionCases } from './outlook-nom-b-revision-stage-evidence.mjs';

const kinds = ['body', 'attachment'];
const sources = { body: 'email_body', attachment: 'pdf_attachment' };
const captureId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const deploymentId = /^dpl_[a-zA-Z0-9]+$/u;
const refuse = 'NOM_B_REVISION_SIGNED_CAPTURE_UNVERIFIED';

// The operator must read the private relay, whose capture POST verifies the
// Microsoft pilot token before committing each artifact. Browser text and
// manually supplied hashes are never the source of capture authorization.
export function verifyNomBRevisionCapture({ active, relay, pins, now = Date.now() }) {
  check(active?.applicationSha === scope.applicationSha && deploymentId.test(active.deploymentId ?? '')
    && typeof active.operationId === 'string' && isDigest(active.artifactDigest)
    && active.nativeScopeVerified === true && active.rollbackOnly === true
    && Number.isSafeInteger(active.openedAt) && Number.isSafeInteger(active.expiresAt)
    && active.openedAt <= now && now < active.expiresAt && active.expiresAt - active.openedAt <= 35 * 60_000
    && relay?.ok === true && relay.closed === false && Array.isArray(relay.captures) && relay.captures.length === 2, refuse);
  const received = kinds.map(kind => {
    const rows = relay.captures.filter(row => row?.kind === kind);
    const [row] = rows;
    const pin = pins[kind];
    const capturedAt = Date.parse(row?.capturedAt);
    check(rows.length === 1 && captureId.test(row.id) && pin?.name === row.name && pin.sha256 === row.sha256
      && Number.isSafeInteger(pin.size) && pin.size > 0 && pin.size <= 4096 && isDigest(pin.sha256)
      && Number.isFinite(capturedAt) && capturedAt >= active.openedAt && capturedAt <= now
      && typeof row.base64 === 'string' && row.base64.length === 4 * Math.ceil(pin.size / 3), refuse);
    const bytes = Buffer.from(row.base64, 'base64');
    check(bytes.length === pin.size && bytes.toString('base64') === row.base64
      && bytes.subarray(0,5).toString('ascii') === '%PDF-' && digest(bytes) === row.sha256, refuse);
    return { source:sources[kind], captureId:row.id, capturedAt:row.capturedAt, pdfDigest:row.sha256 };
  });
  check(new Set(received.map(row => row.captureId)).size === 2 && new Set(received.map(row => row.pdfDigest)).size === 2, refuse);
  const { deploymentId: deployment, operationId, artifactDigest, expiresAt } = active;
  return {
    applicationSha:scope.applicationSha, signedMailboxVerified:true, synthetic:true, expiresAt,
    captureDigest:digest({ applicationSha:scope.applicationSha, deployment, operationId, artifactDigest, expiresAt, received }),
    received,
  };
}

export function readNomBRevisionHostedResult({ capture, execution, expectedLeaseDigest, validHostedProof }) {
  check(capture?.applicationSha === scope.applicationSha && capture.signedMailboxVerified === true
    && isDigest(capture.captureDigest) && isDigest(expectedLeaseDigest)
    && execution?.state === 'succeeded' && execution.leaseDigest === expectedLeaseDigest
    && typeof validHostedProof === 'function' && validHostedProof(execution.proof) === true, refuse);
  const cases = execution.proof.cases.map(row => row.revisionCase);
  assertSignedNomBRevisionCases(cases);
  check(cases.every(row => capture.received.some(source => source.source === row.source && source.pdfDigest === row.pdfDigest))
    && execution.proof.unrelatedRefused === true && execution.proof.swappedRefused === true, refuse);
  return {
    applicationSha:scope.applicationSha, salesforceSha:scope.salesforceSha, captureDigest:capture.captureDigest,
    unrelatedRecordDenied:true, swappedSourceDenied:true, cases,
  };
}
