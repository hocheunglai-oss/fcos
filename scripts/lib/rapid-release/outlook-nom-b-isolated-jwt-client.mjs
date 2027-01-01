import { SignJWT } from 'jose';
import { createJwtBearerAssertion } from '../../../api/_salesforceJwt.js';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { deveeRollbackPrincipal } from './outlook-nom-b-pilot-jwt-transport.mjs';
import { digest, isDigest, requireCondition as check } from './outlook-devee-wire.mjs';
import { isolatedNomBJwtScope } from './outlook-nom-b-isolated-jwt-scope.mjs';
import { nomBProbeAudience, nomBProbeIssuer, nomBProbePath } from './outlook-nom-b-isolated-jwt-host.mjs';

export function createIsolatedNomBJwtClient({ owner, hostname, deployment, qualificationDigest, signer,
  automationAccess, rollbackReviewDigest, deveeSalesforceSigning, fetchImpl = fetch, now = Date.now }) {
  check(/^[a-z0-9-]+\.vercel\.app$/u.test(hostname) && /^dpl_[A-Za-z0-9]+$/u.test(deployment)
    && qualificationDigest === isolatedNomBJwtScope.qualificationDigest && signer && typeof automationAccess === 'string' && automationAccess
    && (rollbackReviewDigest === undefined
      ? ['readProtectedDeployment', 'assertBoundFixtureTuple', 'readHostedActorState']
      : ['readProtectedDeployment', 'assertBoundRollbackCase']).every(name => typeof owner?.[name] === 'function'),
  'NOM_B_HOST_CLIENT_CONFIGURATION_INVALID');
  check(rollbackReviewDigest === undefined || isDigest(rollbackReviewDigest), 'NOM_B_HOST_CLIENT_CONFIGURATION_INVALID');
  const endpoint = 'https://' + hostname + nomBProbePath;
  const devee = fcosSalesforceEnvironment('devee');
  const isDeveeRollback = deveeSalesforceSigning !== undefined;
  check(!isDeveeRollback || (isDigest(rollbackReviewDigest)
    && typeof deveeSalesforceSigning.clientId === 'string' && deveeSalesforceSigning.clientId.length > 20
    && typeof deveeSalesforceSigning.privateKey === 'string' && deveeSalesforceSigning.privateKey.startsWith('-----BEGIN ')),
  'NOM_B_HOST_CLIENT_DEVEE_SIGNER_INVALID');
  const deveeSigning = isDeveeRollback
    ? { clientId: deveeSalesforceSigning.clientId, privateKey: deveeSalesforceSigning.privateKey } : null;

  async function request(expected, scope) {
    check(expected.stagedDeployment === deployment && isDigest(expected.manifestHash), 'NOM_B_HOST_CLIENT_PLAN_CHANGED');
    const hosted = await owner.readProtectedDeployment();
    check(hosted.id === deployment && hosted.hostname === hostname && hosted.qualificationDigest === qualificationDigest
      && hosted.productionAlias === false && hosted.protectionVerified === true && hosted.originalPreviewsProtected === 2
      && hosted.filingOff === true && hosted.rollbackEnvironment === (isDeveeRollback ? 'devee' : undefined),
    'NOM_B_HOST_CLIENT_DEPLOYMENT_CHANGED');
    if (isDeveeRollback) {
      check(expected.org === devee.orgId && expected.actor === deveeRollbackPrincipal.actor
        && expected.username === deveeRollbackPrincipal.username, 'NOM_B_HOST_CLIENT_DEVEE_ACTOR_CHANGED');
    }
    if (isDeveeRollback && scope.action === 'rollback') {
      const assertion = createJwtBearerAssertion({
        ...deveeSigning, username: deveeRollbackPrincipal.username, loginUrl: devee.instanceUrl,
      });
      scope = { ...scope, delegated: { clientId: deveeSigning.clientId, assertion } };
    }
    const time = Math.floor(now() / 1000);
    const assertion = await new SignJWT({ qualificationDigest, releaseReceipt: isolatedNomBJwtScope.installedReceipt,
      scopeDigest: digest(scope) }).setProtectedHeader({ alg: 'EdDSA' }).setIssuer(nomBProbeIssuer)
      .setAudience(nomBProbeAudience).setSubject(deployment).setIssuedAt(time).setExpirationTime(time + 60).sign(signer);
    const result = await fetchImpl(endpoint, { method: 'POST', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(70_000), headers: { 'content-type': 'application/json', authorization: 'Bearer ' + assertion,
        'x-vercel-protection-bypass': automationAccess }, body: JSON.stringify(scope) });
    check(result.status === 200 && !result.redirected, 'NOM_B_HOST_CLIENT_OUTCOME_REQUIRES_READBACK');
    const proof = await result.json();
    if (rollbackReviewDigest !== undefined) return proof;
    check(proof.deployment === deployment && proof.manifestHash === expected.manifestHash
      && proof.org === expected.org && proof.actor === expected.actor && proof.filingOff === true
      && proof.qualificationDigest === qualificationDigest && proof.releaseReceipt === isolatedNomBJwtScope.installedReceipt,
    'NOM_B_HOST_CLIENT_RESPONSE_CHANGED');
    return proof;
  }

  if (rollbackReviewDigest !== undefined) {
    const send = (expected, body) => request(expected, { ...body, planHash: rollbackReviewDigest });
    const verifyRollback = (proof, expected, sourceKind, operationId) => {
      check(proof?.operationId === operationId && proof.sourceKind === sourceKind && proof.sessionRevoked === true
        && proof.serverSavepointVerified === true && proof.terminal === true && proof.deployment === deployment
        && proof.reviewDigest === rollbackReviewDigest && proof.controllerReceipt === expected.controllerReceipt
        && proof.installedReceipt === 8975974812, 'NOM_B_HOST_CLIENT_ROLLBACK_RECEIPT_CHANGED');
      return proof;
    };
    const verifyClose = result => {
      check(result?.switchedOff === true && Number.isSafeInteger(result.pendingClaims) && result.pendingClaims >= 0
        && result.deployment === deployment && result.reviewDigest === rollbackReviewDigest
        && Number.isFinite(Date.parse(result.closedAt)) && Date.parse(result.closedAt) <= now()
        && result.newRequestsRejected === true && result.lateEnrollmentDenied === (result.pendingClaims === 0)
        && (!isDeveeRollback || (Array.isArray(result.unclaimedSources)
          && result.unclaimedSources.every(source => ['email_body', 'pdf_attachment'].includes(source))
          && new Set(result.unclaimedSources).size === result.unclaimedSources.length
          && result.unclaimedSources.length + result.pendingClaims <= 2)),
      'NOM_B_HOST_CLIENT_ROLLBACK_CLOSE_UNVERIFIED');
      return result;
    };
    return {
      async runRollback(expected, { scope, sourceKind, operationId, bytes }) {
        check(typeof owner.assertBoundRollbackCase === 'function', 'NOM_B_HOST_CLIENT_ROLLBACK_OWNER_REQUIRED');
        check(Number.isSafeInteger(expected.controllerReceipt) && expected.controllerReceipt > 0
          && scope?.controllerReceipt === expected.controllerReceipt
          && (!isDeveeRollback || scope.org === devee.orgId && scope.actor === deveeRollbackPrincipal.actor),
        'NOM_B_HOST_CLIENT_PLAN_CHANGED');
        await owner.assertBoundRollbackCase({ expected, scope, sourceKind, operationId, pdfDigest: digest(bytes) });
        const proof = await send(expected, { action: 'rollback', scope, sourceKind, operationId, pdf: bytes.toString('base64') });
        return verifyRollback(proof, expected, sourceKind, operationId);
      },
      async readRollback(expected, { sourceKind, operationId }) {
        const proof = await send(expected, { action: 'rollback-receipt', sourceKind, operationId });
        return verifyRollback(proof, expected, sourceKind, operationId);
      },
      async switchOff(expected) {
        return verifyClose(await send(expected, { action: 'rollback-close' }));
      },
      async readSwitchOff(expected) {
        return verifyClose(await send(expected, { action: 'rollback-close-receipt' }));
      },
    };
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
