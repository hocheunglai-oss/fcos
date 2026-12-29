import assert from 'node:assert/strict';
import { verifyHostedJwt } from './outlook-nom-b-pilot-admission.mjs';

// The protected owner supplies native deployment identity and a source-bound
// transport. This module neither exposes an HTTP route nor provisions access.
export async function probeHostedJwt({ owner, expected, transport, absentTuple }) {
  const admission = await owner.readAdmission();
  assert.deepEqual(admission, {
    deployment: expected.stagedDeployment, manifestHash: expected.manifestHash,
    liveDeployment: expected.liveDeployment, filingOff: true, originalPreviewsProtected: 2,
    actor: expected.actor, org: expected.org, activeActorScopes: 0, actorSessions: 0,
  }, 'HOSTED_JWT_ADMISSION_CHANGED');
  assert.match(absentTuple.recordId, /^[A-Za-z0-9]{18}$/u);
  for (const value of [absentTuple.key, absentTuple.requestHash]) assert.match(value, /^[0-9a-f]{64}$/u);
  await owner.assertSyntheticTupleAbsent(absentTuple);
  let identity, status;
  try {
    identity = await transport.verifyIdentity();
    assert.deepEqual(identity, { org: expected.org, actor: expected.actor }, 'HOSTED_JWT_IDENTITY_CHANGED');
    status = await transport.readReceiptStatus(absentTuple);
    assert.deepEqual(status, { committed: false }, 'HOSTED_JWT_NEGATIVE_RECEIPT_CHANGED');
  } finally {
    await transport.close();
  }
  const closed = await owner.readAdmission();
  assert.deepEqual(closed, admission, 'HOSTED_JWT_CLEANUP_CHANGED');
  const proof = {
    deployment: closed.deployment, manifestHash: closed.manifestHash, org: identity.org, actor: identity.actor,
    filingOff: closed.filingOff, rollbackTargetPreserved: closed.liveDeployment === expected.liveDeployment,
    sessionRevoked: true, actorSessionsAfter: closed.actorSessions, oauthIdentityVerified: true,
    onlyReceiptStatusRead: true, receiptCommitted: status.committed, businessWrites: 0,
  };
  verifyHostedJwt(proof, expected);
  return proof;
}
