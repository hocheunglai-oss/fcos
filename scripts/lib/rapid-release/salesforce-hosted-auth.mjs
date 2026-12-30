import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { createPrivateKey } from 'node:crypto';
import { FCOS_CONNECTION_POLICY } from '../../../config/fcosConnections.js';
import { requireCondition } from './contract.mjs';

const { environments } = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce');

export function assertHostedSalesforceRunner(env) {
  requireCondition(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted',
    'SALESFORCE_HOSTED_RUNNER_REQUIRED');
}

export function authenticateHostedSalesforce({ directory, cwd, env = process.env, spawn = spawnSync, requireMirrorCredential = true,
  onlyProductionForSigningRead = false, productionMetadataOnly = false, onlyDeveeForPreparation = false, sandboxOnly = false }) {
  assertHostedSalesforceRunner(env);
  requireCondition([onlyProductionForSigningRead, productionMetadataOnly, onlyDeveeForPreparation, sandboxOnly].filter(Boolean).length <= 1, 'SALESFORCE_HOSTED_SCOPE_CONFLICT');
  const limitedEnvironment = (onlyProductionForSigningRead || productionMetadataOnly) ? 'production' : onlyDeveeForPreparation ? 'devee' : null;
  const selected = sandboxOnly ? environments.filter(environment => environment.isSandbox === true) : limitedEnvironment ? environments.filter(environment => environment.key === limitedEnvironment) : environments;
  const credentials = selected.map(environment => {
    const prefix = 'FCOS_RAPID_SALESFORCE_' + environment.key.toUpperCase();
    const clientId = env[prefix + '_CLIENT_ID']?.trim();
    const privateKey = env[prefix + '_PRIVATE_KEY'];
    requireCondition(clientId && /^[a-zA-Z0-9._-]+$/u.test(clientId) && privateKey,
      'SALESFORCE_HOSTED_CREDENTIAL_REQUIRED_' + environment.key.toUpperCase());
    let key;
    try { key = createPrivateKey(privateKey); }
    catch { throw new Error('SALESFORCE_HOSTED_PRIVATE_KEY_INVALID_' + environment.key.toUpperCase()); }
    requireCondition(key.asymmetricKeyType === 'rsa' && key.asymmetricKeyDetails.modulusLength >= 2048,
      'SALESFORCE_HOSTED_PRIVATE_KEY_INVALID_' + environment.key.toUpperCase());
    return { environment, clientId, privateKey };
  });
  requireCondition(!requireMirrorCredential || Boolean(env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN?.trim()),
    'SALESFORCE_HOSTED_MIRROR_CREDENTIAL_REQUIRED');
  const commandEnvironment = {
    PATH: env.PATH,
    HOME: env.HOME,
    SF_DISABLE_AUTOUPDATE: 'true',
    SF_DISABLE_TELEMETRY: 'true',
    SF_USE_GENERIC_UNIX_KEYCHAIN: 'true',
  };
  for (const { environment, clientId, privateKey } of credentials) {
    const keyPath = join(directory, environment.key + '.pem');
    writeFileSync(keyPath, privateKey, { flag: 'wx', mode: 0o600 });
    const args = ['org', 'login', 'jwt', '--username', environment.username,
      '--client-id', clientId, '--jwt-key-file', keyPath, '--instance-url', environment.instanceUrl,
      '--alias', environment.alias, '--json'];
    const options = {
      cwd, env: commandEnvironment, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000,
    };
    let result = spawn('sf', args, options);
    if (result.error?.code === 'ETIMEDOUT') result = spawn('sf', args, options);
    const stage = environment.key.toUpperCase();
    requireCondition(result.error?.code !== 'ETIMEDOUT', 'SALESFORCE_HOSTED_LOGIN_TIMEOUT_' + stage);
    requireCondition(!result.error && result.status === 0, 'SALESFORCE_HOSTED_LOGIN_FAILED_' + stage);
    let login;
    try { login = JSON.parse(result.stdout); }
    catch { requireCondition(false, 'SALESFORCE_HOSTED_LOGIN_INVALID_RESPONSE_' + stage); }
    requireCondition(login?.status === 0, 'SALESFORCE_HOSTED_LOGIN_FAILED_' + stage);
    requireCondition(login.result?.orgId === environment.orgId && login.result?.username === environment.username
      && login.result?.instanceUrl === environment.instanceUrl, 'SALESFORCE_HOSTED_LOGIN_IDENTITY_MISMATCH_' + environment.key.toUpperCase());
  }
  return commandEnvironment;
}
