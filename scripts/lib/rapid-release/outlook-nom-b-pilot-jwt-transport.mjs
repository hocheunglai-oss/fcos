import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { requestSalesforceJwtToken } from '../../../api/_salesforceJwt.js';
import { exchangeDeveeRollbackAssertion } from './outlook-devee-jwt-rollback-client.mjs';
import { digest, isDigest, requireCondition as check, revisionFixtureHashes } from './outlook-devee-wire.mjs';

const rollbackSources = [
  { source: 'email_body', name: 'NOM B email body.pdf', size: 3454 },
  { source: 'pdf_attachment', name: 'FCOS-DEVEE-synthetic-NOM-B.pdf', size: 618 },
];

export const deveeRollbackPrincipal = Object.freeze({
  actor: '005HF000006agBlYAI', username: 'fcos-nom-b-filing@cosulich.com.hk.devee',
});
const { actor: deveeActor, username: deveeUsername } = deveeRollbackPrincipal;

function createOutlookPilotJwtSession({ env, expected, fetchImpl = fetch, requestToken = requestSalesforceJwtToken, delegated }, environment = 'production') {
  const org = fcosSalesforceEnvironment(environment);
  const devee = environment === 'devee';
  const username = devee ? env.FCOS_NOM_B_DEVEE_SALESFORCE_USERNAME : env.FCOS_NOM_B_SALESFORCE_USERNAME;
  const userId = devee ? env.FCOS_NOM_B_DEVEE_SALESFORCE_USER_ID : env.FCOS_NOM_B_SALESFORCE_USER_ID;
  const clientId = devee ? delegated?.clientId : env.FCOS_NOM_B_SALESFORCE_CLIENT_ID;
  const privateKey = devee ? undefined : env.FCOS_NOM_B_SALESFORCE_PRIVATE_KEY;
  const hostname = env.VERCEL_URL;
  check(env.VERCEL === '1' && env.VERCEL_ENV === 'production' && expected.org === org.orgId
    && hostname === expected.stagedHostname && /^[a-z0-9-]+\.vercel\.app$/u.test(hostname)
    && env.FCOS_ENABLE_NOMINATION_FILING === 'false'
    && (devee ? env.FCOS_NOM_B_ROLLBACK_ENVIRONMENT === 'devee' && org.isSandbox
      && username === deveeUsername && userId === deveeActor
      && clientId !== env.FCOS_NOM_B_SALESFORCE_CLIENT_ID && env.FCOS_NOM_B_DEVEE_SALESFORCE_PRIVATE_KEY === undefined
      && typeof delegated?.assertion === 'string' && delegated.assertion.length <= 2048
      : env.FCOS_NOM_B_ROLLBACK_ENVIRONMENT === undefined && !org.isSandbox && delegated === undefined
        && typeof privateKey === 'string' && privateKey.startsWith('-----BEGIN ') && privateKey !== env.SALESFORCE_JWT_PRIVATE_KEY)
    && username === expected.username && username !== org.username && userId === expected.actor
    && /^005[A-Za-z0-9]{15}$/u.test(userId)
    && typeof clientId === 'string' && clientId.length > 20 && clientId !== env.SALESFORCE_JWT_CLIENT_ID,
  'OUTLOOK_NOM_B_HOSTED_RUNTIME_ADMISSION_FAILED');
  let bearer, verified = false, used = false, closed = false;
  const request = (route, options) => fetchImpl(org.instanceUrl + route, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  const get = route => request(route, { method: 'GET', headers: { Authorization: 'Bearer ' + bearer } });
  return {
    async verifyIdentity() {
      check(!closed && !bearer, 'OUTLOOK_NOM_B_JWT_ALREADY_OPENED');
      const result = devee
        ? await exchangeDeveeRollbackAssertion({ assertion: delegated.assertion, clientId, fetchImpl, signal: AbortSignal.timeout(12000) })
        : await requestToken({ clientId, username, privateKey, loginUrl: org.instanceUrl, fetchImpl, signal: AbortSignal.timeout(12000) });
      if (typeof result.access_token === 'string' && /^[\x21-\x7e]{1,8192}$/u.test(result.access_token)) bearer = result.access_token;
      const idPath = '/id/' + org.orgId + '/' + userId;
      check(bearer && !result.refresh_token && result.instance_url === org.instanceUrl
        && [org.instanceUrl + idPath, (devee ? 'https://test.salesforce.com' : 'https://login.salesforce.com') + idPath].includes(result.id),
      'OUTLOOK_NOM_B_JWT_TARGET_MISMATCH');
      const response = await get('/services/oauth2/userinfo');
      check(response.ok, 'OUTLOOK_NOM_B_JWT_USERINFO_FAILED');
      const identity = await response.json();
      check(identity.organization_id === org.orgId && identity.user_id === userId && identity.preferred_username === username,
        'OUTLOOK_NOM_B_JWT_IDENTITY_MISMATCH');
      verified = true;
      return { org: org.orgId, actor: userId };
    },
    async readReceiptStatus({ recordId, key, requestHash }) {
      check(verified && !used && !closed && /^[A-Za-z0-9]{18}$/u.test(recordId)
        && /^[a-f0-9]{64}$/u.test(key) && /^[a-f0-9]{64}$/u.test(requestHash), 'OUTLOOK_NOM_B_JWT_READ_REFUSED');
      used = true;
      const response = await get('/services/apexrest/fcos/nomination-filing/v1/receipt-status?' +
        new URLSearchParams({ recordId, key, requestHash }));
      check(response.ok, 'OUTLOOK_NOM_B_JWT_RECEIPT_READ_FAILED');
      return response.json();
    },
    async submitRollback(payload) {
      check(verified && !used && !closed, 'OUTLOOK_NOM_B_JWT_ROLLBACK_REFUSED');
      used = true;
      return request('/services/apexrest/fcos/nom-b-live-rollback/v1', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + bearer, 'content-type': 'application/json',
          'X-FCOS-NOM-B-REHEARSAL-MODE': 'revision' },
        body: JSON.stringify(payload),
      });
    },
    async close() {
      closed = true;
      const token = bearer;
      bearer = undefined;
      if (!token) return;
      const response = await request('/services/oauth2/revoke', {
        method: 'POST', body: new URLSearchParams({ token }),
      });
      check(response.ok, 'OUTLOOK_NOM_B_JWT_REVOCATION_FAILED');
    },
  };
}

export function createOutlookPilotJwtReadback(input) {
  const { verifyIdentity, readReceiptStatus, close } = createOutlookPilotJwtSession(input);
  return { verifyIdentity, readReceiptStatus, close };
}

// A separate factory for the protected rehearsal owner. The ordinary receipt
// probe has no way to submit this operation or supply a provider URL.
export function createOutlookPilotJwtRollback(input) {
  return createPilotRollback(input, 'production');
}

export function createOutlookDeveePilotJwtRollback(input) {
  return createPilotRollback(input, 'devee');
}

function createPilotRollback({ scope, expected, env, assertExclusive, fetchImpl, requestToken, delegated, now = Date.now }, environment) {
  const refused = 'OUTLOOK_NOM_B_JWT_ROLLBACK_SCOPE_REFUSED';
  const expiresAt = Date.parse(scope?.expiresAt);
  const subject = /^[A-Za-z0-9]{18}$/u;
  const { cases } = scope ?? {};
  const target = fcosSalesforceEnvironment(environment);
  check(typeof assertExclusive === 'function' && expected?.scopeDigest === digest(scope ?? null)
    && expected.org === target.orgId
    && (environment === 'devee' ? scope?.org === target.orgId && expected.actor === deveeActor && expected.username === deveeUsername
      && env.FCOS_NOM_B_ROLLBACK_ENVIRONMENT === 'devee'
      && typeof delegated?.clientId === 'string' && typeof delegated?.assertion === 'string'
      && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u.test(delegated.assertion)
      && delegated.assertion.length <= 2048 && delegated.clientId.length <= 256
      : env.FCOS_NOM_B_ROLLBACK_ENVIRONMENT === undefined && delegated === undefined)
    && env.VERCEL_DEPLOYMENT_ID === scope?.deployment && /^dpl_[A-Za-z0-9]+$/u.test(scope.deployment)
    && scope.deployment !== expected.liveDeployment && /^dpl_[A-Za-z0-9]+$/u.test(expected.liveDeployment)
    && scope.actor === expected.actor && scope.mailbox === 'fcos-outlook-pilot@cosulich.com.hk'
    && scope.installedReceipt === 8975974812 && Number.isFinite(expiresAt) && expiresAt > now() && expiresAt - now() <= 300_000
    && Array.isArray(cases) && cases.length === 2
    && cases.every((item,index) => item?.source === rollbackSources[index].source
      && subject.test(item.nominationId ?? '') && item.pdfDigest === revisionFixtureHashes[index]
      && isDigest(item.sourceId) && isDigest(item.expectedSnapshot))
    && cases[0].nominationId.slice(0, 15) !== cases[1].nominationId.slice(0, 15), refused);
  const reviewed = cases.map(item => ({ ...item }));
  const scopeDigest = expected.scopeDigest;
  let used = false;
  return async ({ source, bytes, operationId }) => {
    const index = reviewed.findIndex(item => item.source === source);
    const item = reviewed[index];
    check(!used && item && now() < expiresAt && isDigest(operationId) && Buffer.isBuffer(bytes)
      && bytes.length === rollbackSources[index].size && bytes.subarray(0, 5).toString() === '%PDF-'
      && digest(bytes) === item.pdfDigest, refused);
    const payload = {
      requestKey: operationId,
      requestHash: digest({ operationId, scopeDigest, source }),
      destination: { recordId: item.nominationId, slot: 'NOM B', environment },
      salesforceUserId: expected.actor,
      expectedSnapshot: item.expectedSnapshot,
      file: { id: 'nom-b-' + item.pdfDigest, mime: 'application/pdf', sourceId: item.sourceId,
        name: rollbackSources[index].name,
        size: bytes.length, sha256: item.pdfDigest, base64: bytes.toString('base64') },
    };
    used = true;
    const client = createOutlookPilotJwtSession({ expected, env, fetchImpl, requestToken, delegated }, environment);
    try {
      await assertExclusive({ scopeDigest, operationId, phase: 'before-jwt' });
      await client.verifyIdentity();
      await assertExclusive({ scopeDigest, operationId, phase: 'before-rollback' });
      check(now() < expiresAt, refused);
      const response = await client.submitRollback(payload);
      check(response.status === 200 && !response.redirected, 'OUTLOOK_NOM_B_JWT_ROLLBACK_READBACK_REQUIRED');
      return await response.json();
    } catch {
      throw Error('OUTLOOK_NOM_B_JWT_ROLLBACK_READBACK_REQUIRED');
    } finally {
      try { await client.close(); }
      catch { throw Error('OUTLOOK_NOM_B_JWT_ROLLBACK_REVOCATION_UNVERIFIED'); }
    }
  };
}
