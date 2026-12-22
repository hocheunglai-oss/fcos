import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { requireExternalActionGate } from './_externalActionGates.js';
import { filingError } from './_nominationFiling.js';
import { requestSalesforceJwtToken, salesforceServiceUrl } from './_salesforce.js';

const production = fcosSalesforceEnvironment('production');
const bridge = '/apexrest/fcos/nomination-filing/v1';
const organizationQuery = '/query/?q=' + encodeURIComponent('SELECT Id, IsSandbox FROM Organization LIMIT 1');

export function productionNominationPilotConnection(env = process.env) {
  const username = env.FCOS_NOM_B_SALESFORCE_USERNAME;
  const userId = env.FCOS_NOM_B_SALESFORCE_USER_ID;
  const clientId = env.FCOS_NOM_B_SALESFORCE_CLIENT_ID;
  const privateKey = env.FCOS_NOM_B_SALESFORCE_PRIVATE_KEY;
  if (!/^[^\s@]+@[^\s@]+$/.test(username || '') || !/^005[A-Za-z0-9]{15}$/.test(userId || '')
    || !clientId?.trim() || !privateKey?.trim()
    || [production.username, env.SALESFORCE_JWT_USERNAME, env.SALESFORCE_USERNAME]
      .some(shared => shared?.trim().toLowerCase() === username.toLowerCase())
    || [env.SALESFORCE_JWT_CLIENT_ID, env.SALESFORCE_CLIENT_ID].some(shared => shared?.trim() === clientId.trim())
    || privateKey.trim() === env.SALESFORCE_JWT_PRIVATE_KEY?.trim()) return null;
  return { username, userId, clientId, privateKey };
}

export function createProductionNominationPilotTransport({
  env = process.env, fetchImpl = fetch, requestToken = requestSalesforceJwtToken,
} = {}) {
  const unavailable = () => filingError('NOMINATION_PILOT_SALESFORCE_UNAVAILABLE', 503);
  const config = productionNominationPilotConnection(env);
  if (!config) throw unavailable();
  let accessToken;
  async function load() {
    try {
      const data = await requestToken({
        clientId: config.clientId, username: config.username, privateKey: config.privateKey,
        loginUrl: production.instanceUrl, fetchImpl, signal: AbortSignal.timeout(12000),
      });
      const identity = new URL(data.id);
      if (identity.href !== 'https://login.salesforce.com/id/' + production.orgId + '/' + config.userId
        && identity.href !== production.instanceUrl + '/id/' + production.orgId + '/' + config.userId) throw unavailable();
      if (data.instance_url !== production.instanceUrl || !/^[\x21-\x7e]+$/.test(data.access_token || '')
        || data.access_token.length > 8192) throw unavailable();
      return data.access_token;
    } catch {
      throw unavailable();
    }
  }

  return {
    instance: () => production.instanceUrl,
    async request(path, { method = 'GET', body } = {}) {
      const commit = method === 'POST' && path === bridge;
      const read = method === 'GET' && (path === organizationQuery || path.startsWith(bridge + '/snapshot?')
        || path.startsWith(bridge + '/receipt?'));
      if ((!read && !commit) || (read && body !== undefined)) throw unavailable();
      if ((commit && body?.salesforceUserId !== config.userId)
        || (path.startsWith(bridge + '/snapshot?') && new URLSearchParams(path.split('?')[1]).get('userId') !== config.userId)) throw unavailable();
      if (commit) requireExternalActionGate('salesforce_write', env);
      accessToken ??= load();
      const token = await accessToken;
      const response = await fetchImpl(salesforceServiceUrl(path, production.instanceUrl), {
        method, headers: { Authorization: 'Bearer ' + token, ...(commit && { 'Content-Type': 'application/json' }) },
        ...(commit && { body: JSON.stringify(body) }), redirect: 'error', signal: AbortSignal.timeout(25000),
      });
      const result = await response.json();
      if (!response.ok) {
        const code = result?.code === 'FCOS_FILING_ROLLED_BACK' ? result.code : 'NOMINATION_PILOT_SALESFORCE_REFUSED';
        throw filingError(code, response.status);
      }
      return result;
    },
  };
}
