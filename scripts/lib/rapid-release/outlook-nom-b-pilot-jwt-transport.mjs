import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { requestSalesforceJwtToken } from '../../../api/_salesforceJwt.js';
import { requireCondition as check } from './outlook-devee-wire.mjs';

export function createOutlookPilotJwtReadback({ env, expected, fetchImpl = fetch, requestToken = requestSalesforceJwtToken }) {
  const org = fcosSalesforceEnvironment('production');
  const username = env.FCOS_NOM_B_SALESFORCE_USERNAME;
  const userId = env.FCOS_NOM_B_SALESFORCE_USER_ID;
  const clientId = env.FCOS_NOM_B_SALESFORCE_CLIENT_ID;
  const privateKey = env.FCOS_NOM_B_SALESFORCE_PRIVATE_KEY;
  const hostname = env.VERCEL_URL;
  check(env.VERCEL === '1' && env.VERCEL_ENV === 'production' && expected.org === org.orgId
    && hostname === expected.stagedHostname && /^[a-z0-9-]+\.vercel\.app$/u.test(hostname)
    && env.FCOS_ENABLE_NOMINATION_FILING === 'false'
    && username === expected.username && username !== org.username && userId === expected.actor
    && /^005[A-Za-z0-9]{15}$/u.test(userId)
    && typeof clientId === 'string' && clientId.length > 20 && clientId !== env.SALESFORCE_JWT_CLIENT_ID
    && typeof privateKey === 'string' && privateKey.startsWith('-----BEGIN ') && privateKey !== env.SALESFORCE_JWT_PRIVATE_KEY,
  'OUTLOOK_NOM_B_HOSTED_RUNTIME_ADMISSION_FAILED');
  let bearer, verified = false, used = false, closed = false;
  const request = (route, options) => fetchImpl(org.instanceUrl + route, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  const get = route => request(route, { method: 'GET', headers: { Authorization: 'Bearer ' + bearer } });
  return {
    async verifyIdentity() {
      check(!closed && !bearer, 'OUTLOOK_NOM_B_JWT_ALREADY_OPENED');
      const result = await requestToken({ clientId, username, privateKey, loginUrl: org.instanceUrl, fetchImpl,
        signal: AbortSignal.timeout(12000) });
      if (typeof result.access_token === 'string' && /^[\x21-\x7e]{1,8192}$/u.test(result.access_token)) bearer = result.access_token;
      const idPath = '/id/' + org.orgId + '/' + userId;
      check(bearer && !result.refresh_token && result.instance_url === org.instanceUrl
        && [org.instanceUrl + idPath, 'https://login.salesforce.com' + idPath].includes(result.id),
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
