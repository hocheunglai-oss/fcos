import { createPrivateKey, createPublicKey } from 'node:crypto';
import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { sendOperatorCommand } from './devee-pair/operator.mjs';
import { revisionFixtureHashes } from './outlook-devee-wire.mjs';
import { verifyNomBRevisionCapture } from './outlook-nom-b-revision-capture.mjs';
import { readNomBRevisionActiveHost } from './outlook-nom-b-revision-host-proof.mjs';

const refused = 'NOM_B_FORWARD_OUTLOOK_CAPTURE_CHANGED';
const mailbox = 'fcos-outlook-pilot@cosulich.com.hk';
const pins = {
  body: { name: 'NOM B email body.pdf', size: 3454, sha256: revisionFixtureHashes[0] },
  attachment: { name: 'FCOS-DEVEE-synthetic-NOM-B.pdf', size: 618, sha256: revisionFixtureHashes[1] },
};

// The signed Outlook reviewer and isolated JWT worker use separate hosts.
// The original relay proves the bytes and mailbox, not permission to file.
export function createNomBForwardCaptureReader({ github, getVercel, lease, controllerSha, operatorKey,
  assertExclusive, fetchImpl, now = Date.now }) {
  const privateKey = operatorKey?.type === 'private' ? operatorKey : createPrivateKey(operatorKey);
  check(privateKey.asymmetricKeyType === 'ed25519' && typeof assertExclusive === 'function', refused);
  const operatorPublicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
  const active = () => readNomBRevisionActiveHost({ github, getVercel, lease, controllerSha,
    operatorPublicKey, now: now() });
  return async identity => {
    check(/^dpl_[A-Za-z0-9]+$/u.test(identity?.deployment ?? '') && identity.deployment !== lease.deploymentId
      && isDigest(identity.reviewDigest) && Number.isSafeInteger(identity.controllerReceipt) && identity.controllerReceipt > 0, refused);
    await assertExclusive(identity);
    const first = await active();
    const relay = await sendOperatorCommand({ action: 'read', deploymentId: first.deploymentId,
      operationId: first.operationId, privateKey, fetchImpl });
    const captured = verifyNomBRevisionCapture({ active: first, relay, pins, now: now() });
    check(digest(await active()) === digest(first), refused);
    await assertExclusive(identity);
    const cases = captured.received.map(({ source, pdfDigest }) => ({ source, pdfDigest }));
    const captureDigest = digest({ identity, captureDigest: captured.captureDigest });
    const receipt = {
      deployment: identity.deployment, mailbox, mailboxVerified: true, synthetic: true,
      expiresAt: new Date(captured.expiresAt).toISOString(), captureDigest, cases,
    };
    const reviewed = new Map(captured.received.map((item, index) => {
      const file = relay.captures.find(row => row.id === item.captureId);
      return [cases[index].source, Buffer.from(file.base64, 'base64')];
    }));
    return {
      receipt,
      readApprovedPdf(source) {
        const bytes = reviewed.get(source);
        check(bytes && now() < captured.expiresAt
          && digest(bytes) === cases.find(item => item.source === source)?.pdfDigest, refused);
        return Buffer.from(bytes);
      },
    };
  };
}
