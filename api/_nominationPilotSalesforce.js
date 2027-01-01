import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { requireExternalActionGate } from './_externalActionGates.js';
import { filingError } from './_nominationFiling.js';
import { requestSalesforceJwtToken, salesforceServiceUrl } from './_salesforce.js';

const bridge = '/apexrest/fcos/nomination-filing/v1';
const rollbackCode = 'FCOS_FILING_ROLLED_BACK';
const environments = ['devee', 'production'];
const sharedUsernames = ['devee', 'qat', 'production'].map(key => fcosSalesforceEnvironment(key).username);

export function nominationPilotConnection(env = process.env) {
  const key = env.FCOS_NOMINATION_FILING_ENVIRONMENT;
  if (!environments.includes(key) || (env.VERCEL_ENV === 'production' && key !== 'production')) return null;
  const environment = fcosSalesforceEnvironment(key);
  const username = env.FCOS_NOM_B_SALESFORCE_USERNAME;
  const userId = env.FCOS_NOM_B_SALESFORCE_USER_ID;
  const clientId = env.FCOS_NOM_B_SALESFORCE_CLIENT_ID;
  const privateKey = env.FCOS_NOM_B_SALESFORCE_PRIVATE_KEY;
  if (!/^[^\s@]+@[^\s@]+$/.test(username || '') || !/^005[A-Za-z0-9]{15}$/.test(userId || '')
    || !clientId?.trim() || !privateKey?.trim()
    || [...sharedUsernames, env.SALESFORCE_JWT_USERNAME, env.SALESFORCE_USERNAME]
      .some(shared => shared?.trim().toLowerCase() === username.toLowerCase())
    || [env.SALESFORCE_JWT_CLIENT_ID, env.SALESFORCE_CLIENT_ID].some(shared => shared?.trim() === clientId.trim())
    || privateKey.trim() === env.SALESFORCE_JWT_PRIVATE_KEY?.trim()) return null;
  return { environment, username, userId, clientId, privateKey };
}

function verifiedRollback(result) {
  const error = Array.isArray(result) ? (result.length === 1 ? result[0] : null) : result;
  return (error?.errorCode === rollbackCode || error?.code === rollbackCode)
    && (error.errorCode === undefined || error.errorCode === rollbackCode)
    && (error.code === undefined || error.code === rollbackCode);
}

export function createNominationPilotTransport({
  env = process.env, fetchImpl = fetch, requestToken = requestSalesforceJwtToken,
} = {}) {
  const unavailable = () => filingError('NOMINATION_PILOT_SALESFORCE_UNAVAILABLE', 503);
  const config = nominationPilotConnection(env);
  if (!config) throw unavailable();
  const { environment } = config;
  const loginHost = environment.isSandbox ? 'https://test.salesforce.com' : 'https://login.salesforce.com';
  const identityPath = '/id/' + environment.orgId + '/' + config.userId;
  let accessToken;
  async function load() {
    try {
      const data = await requestToken({
        clientId: config.clientId, username: config.username, privateKey: config.privateKey,
        loginUrl: environment.instanceUrl, fetchImpl, signal: AbortSignal.timeout(12000),
      });
      if (![loginHost + identityPath, environment.instanceUrl + identityPath].includes(data.id)) throw unavailable();
      if (data.instance_url !== environment.instanceUrl || typeof data.access_token !== 'string' || !/^[\x21-\x7e]+$/.test(data.access_token)
        || data.access_token.length > 8192) throw unavailable();
      const identity = await fetchImpl(environment.instanceUrl + '/services/oauth2/userinfo', {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + data.access_token, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
      });
      if (!identity.ok) throw unavailable();
      const actor = await identity.json();
      if (actor.organization_id !== environment.orgId || actor.user_id !== config.userId
        || actor.preferred_username !== config.username) throw unavailable();
      return data.access_token;
    } catch {
      throw unavailable();
    }
  }

  function verifiedAccessToken() {
    accessToken ??= load();
    return accessToken;
  }

  return {
    instance: () => environment.instanceUrl,
    async verifyIdentity(target) {
      if (target?.key !== environment.key || target?.orgId !== environment.orgId
        || target?.instanceUrl !== environment.instanceUrl || target?.isSandbox !== environment.isSandbox) throw unavailable();
      await verifiedAccessToken();
    },
    async request(path, { method = 'GET', body } = {}) {
      const commit = method === 'POST' && path === bridge;
      const read = method === 'GET' && (path.startsWith(bridge + '/snapshot?')
        || path.startsWith(bridge + '/receipt?') || path.startsWith(bridge + '/reconcile?'));
      if ((!read && !commit) || (read && body !== undefined)) throw unavailable();
      if (commit && (body?.salesforceUserId !== config.userId || body?.destination?.slot !== 'NOM B'
        || body.destination.environment !== environment.key)) throw unavailable();
      if (path.startsWith(bridge + '/snapshot?')) {
        const query = new URLSearchParams(path.split('?')[1]);
        if (query.getAll('userId').length !== 1 || query.get('userId') !== config.userId
          || query.getAll('slot').length !== 1 || query.get('slot') !== 'NOM B') throw unavailable();
      }
      if (path.startsWith(bridge + '/reconcile?')) {
        const query = new URLSearchParams(path.slice((bridge + '/reconcile?').length));
        if ([...query].length !== 3 || !/^[a-f0-9]{64}$/.test(query.get('key') || '')
          || !/^[a-f0-9]{64}$/.test(query.get('requestHash') || '')
          || !/^[A-Za-z0-9]{18}$/.test(query.get('recordId') || '')) throw unavailable();
      }
      if (commit) requireExternalActionGate('salesforce_write', env);
      const token = await verifiedAccessToken();
      const response = await fetchImpl(salesforceServiceUrl(path, environment.instanceUrl), {
        method, headers: { Authorization: 'Bearer ' + token, ...(commit && { 'Content-Type': 'application/json' }) },
        ...(commit && { body: JSON.stringify(body) }), redirect: 'error', signal: AbortSignal.timeout(25000),
      });
      const result = await response.json();
      if (!response.ok) {
        const code = commit && response.status === 409 && verifiedRollback(result)
          ? rollbackCode : 'NOMINATION_PILOT_SALESFORCE_REFUSED';
        throw filingError(code, response.status);
      }
      return result;
    },
  };
}
