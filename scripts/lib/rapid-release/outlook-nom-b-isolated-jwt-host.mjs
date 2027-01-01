import { importSPKI, jwtVerify } from 'jose';
import { digest, isDigest, requireCondition as check } from './outlook-devee-wire.mjs';
import { isolatedNomBJwtScope } from './outlook-nom-b-isolated-jwt-scope.mjs';
import { createOutlookPilotJwtReadback } from './outlook-nom-b-pilot-jwt-transport.mjs';
import { createNomBHostedRollback, isRollbackAction } from './outlook-nom-b-hosted-rollback.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';

export const nomBProbePath = '/api/outlook/nom-b-isolated-jwt';
export const nomBProbeIssuer = 'fcos-protected-outlook-fixture-owner';
export const nomBProbeAudience = 'fcos-outlook-nom-b-jwt-readback';
const sources = ['email_body', 'pdf_attachment'];
const nativeId = /^[A-Za-z0-9]{18}$/u;
const deployment = /^dpl_[A-Za-z0-9]+$/u;
const hostname = /^[a-z0-9-]+\.vercel\.app$/u;
const actorId = /^005[A-Za-z0-9]{15}$/u;
const allowedActions = ['ready', 'ready-receipt', 'probe', 'receipt'];
const exact = (object, names) => object && typeof object === 'object' && !Array.isArray(object)
  && Object.keys(object).length === names.length && names.every(name => Object.hasOwn(object, name));
const response = (status, body) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

async function limitedJson(request, maximum) {
  const reader = request.body?.getReader();
  check(reader, 'NOM_B_HOST_BODY_REQUIRED');
  let length = 0;
  const chunks = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maximum) {
        await reader.cancel();
        check(false, 'NOM_B_HOST_BODY_TOO_LARGE');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

function parseScope(input, nominationPrefix) {
  const ready = ['ready', 'ready-receipt'].includes(input?.action);
  const fields = ready ? ['action', 'planHash']
    : ['action', 'planHash', 'pairDigest', 'sourceKind', 'recordId', 'key', 'requestHash'];
  check(exact(input, fields) && allowedActions.includes(input.action) && isDigest(input.planHash), 'NOM_B_HOST_SCOPE_INVALID');
  if (!ready) {
    check(isDigest(input.pairDigest) && sources.includes(input.sourceKind)
      && nativeId.test(input.recordId) && input.recordId.startsWith(nominationPrefix)
      && isDigest(input.key) && isDigest(input.requestHash), 'NOM_B_HOST_TUPLE_INVALID');
  }
  return input;
}

export function createIsolatedNomBJwtHost({ env, claimStore, rollbackStore, rollbackArtifactEnvironment = null, createRollbackTransport,
  createTransport = createOutlookPilotJwtReadback, now = Date.now }) {
  const configuredRollback = env.FCOS_NOM_B_ROLLBACK_ENVIRONMENT;
  const devee = rollbackArtifactEnvironment === 'devee';
  const org = fcosSalesforceEnvironment(devee ? 'devee' : 'production');
  const host = env.VERCEL_URL;
  const deploymentId = env.VERCEL_DEPLOYMENT_ID;
  const qualificationDigest = env.FCOS_NOM_B_PROBE_QUALIFICATION_DIGEST;
  const publicKey = env.FCOS_NOM_B_PROBE_PUBLIC_KEY;
  const nominationPrefix = env.FCOS_NOM_B_PROBE_NOMINATION_PREFIX;
  const actor = devee ? env.FCOS_NOM_B_DEVEE_SALESFORCE_USER_ID : env.FCOS_NOM_B_SALESFORCE_USER_ID;
  const username = devee ? env.FCOS_NOM_B_DEVEE_SALESFORCE_USERNAME : env.FCOS_NOM_B_SALESFORCE_USERNAME;
  const identityOnly = env.FCOS_NOM_B_PROBE_IDENTITY_ONLY;
  const rollbackMode = env.FCOS_NOM_B_ROLLBACK_REVIEW_DIGEST !== undefined;
  const liveDeployment = env.FCOS_NOM_B_PROBE_LIVE_DEPLOYMENT;
  const identityExpiresAt = Date.parse(env.FCOS_NOM_B_PROBE_EXPIRES_AT ?? '');
  check(env.VERCEL === '1' && env.VERCEL_ENV === 'production'
    && env.FCOS_ENABLE_NOMINATION_FILING === 'false' && hostname.test(host) && deployment.test(deploymentId)
    && (rollbackMode ? (devee ? configuredRollback === 'devee'
      : rollbackArtifactEnvironment === 'production' && configuredRollback === undefined)
      && deployment.test(liveDeployment) && identityOnly === undefined
      : rollbackArtifactEnvironment === null && configuredRollback === undefined
      && liveDeployment === isolatedNomBJwtScope.liveDeployment)
    && deploymentId !== liveDeployment
    && !['fcos-hgo4knxz9-hocheunglai-6535s-projects.vercel.app',
      'fcos-af0lyscxt-hocheunglai-6535s-projects.vercel.app'].includes(host)
    && qualificationDigest === isolatedNomBJwtScope.qualificationDigest && /^[A-Za-z0-9]{3}$/u.test(nominationPrefix)
    && typeof publicKey === 'string' && publicKey.length <= 1024 && publicKey.startsWith('-----BEGIN PUBLIC KEY-----')
    && actorId.test(actor) && typeof username === 'string' && username !== org.username
    && (identityOnly === undefined || (identityOnly === 'true' && Number.isFinite(identityExpiresAt)
      && identityExpiresAt - now() <= 900_000))
    && typeof claimStore?.claim === 'function' && typeof claimStore.complete === 'function'
    && typeof claimStore.read === 'function', 'NOM_B_HOST_RUNTIME_SCOPE_REFUSED');
  const endpoint = 'https://' + host + nomBProbePath;
  let publicKeyPromise;
  const transport = () => createTransport({ env, expected: {
    org: org.orgId, actor, username, stagedHostname: host,
  } });
  // Check the dedicated connection configuration without authenticating.
  if (!rollbackMode) transport();
  const runRollback = rollbackMode ? createNomBHostedRollback({ env, store: rollbackStore,
    liveDeployment, now, createTransport: createRollbackTransport }) : null;

  async function authorize(request, scope) {
    const bearer = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/u.exec(request.headers.get('authorization') ?? '')?.[1];
    check(bearer && bearer.length <= 4096, 'NOM_B_HOST_ASSERTION_REQUIRED');
    publicKeyPromise ??= importSPKI(publicKey, 'EdDSA');
    const seconds = Math.floor(now() / 1000);
    const { payload } = await jwtVerify(bearer, await publicKeyPromise, {
      issuer: nomBProbeIssuer, audience: nomBProbeAudience, algorithms: ['EdDSA'],
      requiredClaims: ['iat', 'exp', 'sub'], maxTokenAge: '90s', currentDate: new Date(seconds * 1000),
    });
    check(payload.sub === deploymentId && payload.qualificationDigest === qualificationDigest
      && payload.releaseReceipt === isolatedNomBJwtScope.installedReceipt && payload.scopeDigest === digest(scope)
      && Number.isSafeInteger(payload.iat) && Number.isSafeInteger(payload.exp)
      && payload.iat <= seconds && payload.exp > seconds && payload.exp - payload.iat <= 90,
    'NOM_B_HOST_ASSERTION_SCOPE_CHANGED');
    check(identityOnly !== 'true' || scope.action === 'ready-receipt' || payload.exp * 1000 <= identityExpiresAt,
      'NOM_B_HOST_IDENTITY_LEASE_EXPIRED');
  }

  return async request => {
    let scope;
    try {
      check(request.url === endpoint && request.method === 'POST'
        && request.headers.get('content-type') === 'application/json', 'NOM_B_HOST_REQUEST_REFUSED');
      const body = await limitedJson(request, rollbackMode ? 8192 : 2048);
      check(rollbackMode === isRollbackAction(body?.action), 'NOM_B_HOST_REQUEST_REFUSED');
      scope = rollbackMode ? body : parseScope(body, nominationPrefix);
      check(identityOnly !== 'true' || ['ready', 'ready-receipt'].includes(scope.action),
        'NOM_B_HOST_IDENTITY_ONLY');
      check(identityOnly !== 'true' || scope.action === 'ready-receipt' || now() < identityExpiresAt,
        'NOM_B_HOST_IDENTITY_LEASE_EXPIRED');
      await authorize(request, scope);
    } catch {
      return response(403, { code: 'NOM_B_HOST_REQUEST_REFUSED' });
    }
    if (runRollback) {
      try {
        const result = await runRollback(scope);
        return result ? response(200, result) : response(404, { code: 'NOM_B_HOST_ROLLBACK_RECEIPT_ABSENT' });
      } catch {
        return response(409, { code: 'NOM_B_HOST_ROLLBACK_ORIGINAL_REQUIRES_READBACK' });
      }
    }
    const binding = { deployment: deploymentId, manifestHash: scope.planHash, org: org.orgId, actor,
      releaseReceipt: isolatedNomBJwtScope.installedReceipt, qualificationDigest, filingOff: true, identityOnly:identityOnly === 'true',
      ...(identityOnly === 'true' && {identityExpiresAt:new Date(identityExpiresAt).toISOString()}) };
    const readiness = ['ready', 'ready-receipt'].includes(scope.action);
    const tuple = readiness ? null : { recordId: scope.recordId, key: scope.key, requestHash: scope.requestHash };
    const lease = readiness ? { ...binding, sourceKind: 'readiness' }
      : { ...binding, sourceKind: scope.sourceKind, pairDigest: scope.pairDigest, tupleDigest: digest(tuple) };
    // Each deployment has one readiness claim and one claim per reviewed case.
    // Recovery only reads the original receipt, even after a lost response.
    if (['ready-receipt', 'receipt'].includes(scope.action)) {
      try {
        const saved = await claimStore.read(lease);
        return saved ? response(200, saved) : response(404, { code: 'NOM_B_HOST_RECEIPT_ABSENT' });
      } catch {
        return response(409, { code: 'NOM_B_HOST_RECEIPT_UNAVAILABLE' });
      }
    }
    let claim;
    try {
      claim = await claimStore.claim(lease);
    } catch {
      return response(409, { code: 'NOM_B_HOST_CLAIM_OUTCOME_UNRESOLVED' });
    }
    const client = transport();
    try {
      try {
        const user = await client.verifyIdentity();
        check(user.org === binding.org && user.actor === binding.actor, 'NOM_B_HOST_JWT_TARGET_CHANGED');
        if (!readiness) {
          const result = await client.readReceiptStatus(tuple);
          check(exact(result, ['committed']) && result.committed === false, 'NOM_B_HOST_RECEIPT_NOT_EMPTY');
        }
      } finally {
        await client.close();
      }
      const probe = readiness ? { supportsScopedReceiptReadback: true, hasDedicatedCredentials: true }
        : { onlyReceiptStatusRead: true, receiptCommitted: false };
      const proof = { ...lease, oauthIdentityVerified: true, ...probe, sessionRevoked: true, businessWrites: 0 };
      await claimStore.complete(lease, claim, proof);
      return response(200, proof);
    } catch {
      return response(409, { code: 'NOM_B_HOST_PROBE_OUTCOME_UNRESOLVED' });
    }
  };
}
