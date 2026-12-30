import { SignJWT } from 'jose';
import { digest, isDigest, requireCondition as check } from './outlook-devee-wire.mjs';
import { isolatedNomBJwtScope } from './outlook-nom-b-isolated-jwt-scope.mjs';
import { nomBProbeAudience, nomBProbeIssuer, nomBProbePath } from './outlook-nom-b-isolated-jwt-host.mjs';

export function createIsolatedNomBJwtClient({ owner, hostname, deployment, qualificationDigest, signer,
  automationAccess, fetchImpl = fetch, now = Date.now }) {
  check(/^[a-z0-9-]+\.vercel\.app$/u.test(hostname) && /^dpl_[A-Za-z0-9]+$/u.test(deployment)
    && qualificationDigest === isolatedNomBJwtScope.qualificationDigest && signer && typeof automationAccess === 'string' && automationAccess
    && ['readProtectedDeployment', 'assertBoundFixtureTuple', 'readHostedActorState'].every(name => typeof owner?.[name] === 'function'),
  'NOM_B_HOST_CLIENT_CONFIGURATION_INVALID');
  const endpoint = 'https://' + hostname + nomBProbePath;

  async function request(expected, scope) {
    check(expected.stagedDeployment === deployment && isDigest(expected.manifestHash), 'NOM_B_HOST_CLIENT_PLAN_CHANGED');
    const hosted = await owner.readProtectedDeployment();
    check(hosted.id === deployment && hosted.hostname === hostname && hosted.qualificationDigest === qualificationDigest
      && hosted.productionAlias === false && hosted.protectionVerified === true && hosted.originalPreviewsProtected === 2
      && hosted.filingOff === true, 'NOM_B_HOST_CLIENT_DEPLOYMENT_CHANGED');
    const time = Math.floor(now() / 1000);
    const assertion = await new SignJWT({ qualificationDigest, releaseReceipt: isolatedNomBJwtScope.installedReceipt,
      scopeDigest: digest(scope) }).setProtectedHeader({ alg: 'EdDSA' }).setIssuer(nomBProbeIssuer)
      .setAudience(nomBProbeAudience).setSubject(deployment).setIssuedAt(time).setExpirationTime(time + 60).sign(signer);
    const result = await fetchImpl(endpoint, { method: 'POST', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(70_000), headers: { 'content-type': 'application/json', authorization: 'Bearer ' + assertion,
        'x-vercel-protection-bypass': automationAccess }, body: JSON.stringify(scope) });
    check(result.status === 200 && !result.redirected, 'NOM_B_HOST_CLIENT_OUTCOME_REQUIRES_READBACK');
    const proof = await result.json();
    check(proof.deployment === deployment && proof.manifestHash === expected.manifestHash
      && proof.org === expected.org && proof.actor === expected.actor && proof.filingOff === true
      && proof.qualificationDigest === qualificationDigest && proof.releaseReceipt === isolatedNomBJwtScope.installedReceipt,
    'NOM_B_HOST_CLIENT_RESPONSE_CHANGED');
    return proof;
  }

  const read = async (action, { expected, pairDigest, recordId, key, requestHash }) => {
    const tuple = { recordId, key, requestHash };
    // The native owner identifies the case and matches it to the reviewed pair.
    const found = await owner.assertBoundFixtureTuple({ expected, pairDigest, ...tuple });
    check(found?.recordId === recordId && found.pairDigest === pairDigest
      && ['email_body', 'pdf_attachment'].includes(found.sourceKind), 'NOM_B_HOST_CLIENT_OUTSIDE_BOUND_PAIR');
    check(await owner.readHostedActorState(expected) === 0, 'NOM_B_HOST_CLIENT_PRIOR_SESSION_OR_SCOPE');
    const proof = await request(expected, { action, planHash: expected.manifestHash, pairDigest, sourceKind: found.sourceKind, ...tuple });
    check(proof.tupleDigest === digest(tuple) && proof.pairDigest === pairDigest && proof.sourceKind === found.sourceKind
      && proof.oauthIdentityVerified === true && proof.onlyReceiptStatusRead === true && proof.receiptCommitted === false
      && proof.sessionRevoked === true && proof.businessWrites === 0, 'NOM_B_HOST_CLIENT_PROBE_NOT_VERIFIED');
    const after = await owner.readHostedActorState(expected);
    check(after === 0, 'NOM_B_HOST_CLIENT_SESSION_OR_SCOPE_REMAINS');
    return { ...proof, actorSessionsAfter: after, rollbackTargetPreserved: true };
  };

  const verifyReadiness = async (proof, expected) => {
    check(proof.sourceKind === 'readiness' && proof.supportsScopedReceiptReadback === true
      && proof.hasDedicatedCredentials === true && proof.oauthIdentityVerified === true
      && proof.sessionRevoked === true && proof.businessWrites === 0,
    'NOM_B_HOST_CLIENT_NOT_READY');
    check(await owner.readHostedActorState(expected) === 0, 'NOM_B_HOST_CLIENT_SESSION_OR_SCOPE_REMAINS');
    return { ...proof, actorSessionsAfter:0, protectionVerified:true };
  };

  return {
    async readPreflight(expected) {
      check(await owner.readHostedActorState(expected) === 0, 'NOM_B_HOST_CLIENT_PRIOR_SESSION_OR_SCOPE');
      const scope = { planHash: expected.manifestHash };
      let proof;
      try {
        proof = await request(expected, { ...scope, action: 'ready' });
      } catch {
        proof = await request(expected, { ...scope, action: 'ready-receipt' });
      }
      return verifyReadiness(proof, expected);
    },
    async readOriginalPreflight(expected) {
      check(await owner.readHostedActorState(expected) === 0, 'NOM_B_HOST_CLIENT_PRIOR_SESSION_OR_SCOPE');
      const proof = await request(expected, { planHash:expected.manifestHash, action:'ready-receipt' });
      return verifyReadiness(proof, expected);
    },
    readReceiptStatus: input => read('probe', input),
    reconcileReceiptStatus: input => read('receipt', input),
  };
}
