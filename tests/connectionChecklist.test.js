import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { FCOS_CONNECTION_POLICY, validateFcosConnectionPolicy } from '../config/fcosConnections.js';
import {
  APPROVED_CONNECTION_BROWSER_PROFILE,
  CONNECTION_ATTESTATION_POLICY,
  CONNECTION_INTEGRATIONS,
  CONNECTION_CHECKLIST_SEQUENCE,
  CONNECTION_LOCAL_STATE_DIRECTORY,
  CONNECTION_POLICY_VERSION,
  CONNECTION_PROFILE_NAME,
  CONNECTION_TARGETS,
  CONNECTION_VERIFY_COMMAND,
  canonicalConnectionAttestation,
  connectionAttestationState,
  connectionProviderStatus,
  sanitizeConnectionAttestation,
} from '../src/lib/connectionChecklist.js';
import { resolveSalesforceBrowserAuthentication } from '../scripts/fcos-connections.mjs';
import { parseDeploymentArguments } from '../scripts/deploy-salesforce-environments.mjs';

const VERIFIED_AT = '2026-08-09T08:00:00.000Z';
const EXPIRES_AT = '2026-08-10T08:00:00.000Z';

function providerReport(provider, overrides = {}) {
  return {
    provider,
    cliAvailable: true,
    cliVersion: provider === 'vercel' ? '54.20.1' : provider === 'supabase' ? '2.113.0' : provider === 'salesforce' ? '2.145.6' : '2.96.0',
    cliVersionStatus: 'approved',
    identityStatus: 'verified',
    identityVerified: true,
    targetPin: 'verified',
    permissionStatus: 'verified',
    permissions: [...CONNECTION_TARGETS.find(({ id }) => id === provider).requiredPermissions],
    latencyMs: 42,
    authorizedAt: VERIFIED_AT,
    expiresAt: null,
    credentialAgeDays: 0,
    credentialLifecycle: 'current',
    lastVerifiedAt: VERIFIED_AT,
    warningCodes: [],
    ...overrides,
  };
}

function attestation(overrides = {}) {
  return {
    schemaVersion: 1,
    policyVersion: CONNECTION_POLICY_VERSION,
    profile: CONNECTION_PROFILE_NAME,
    keyId: CONNECTION_ATTESTATION_POLICY.keyId,
    verifiedAt: VERIFIED_AT,
    expiresAt: EXPIRES_AT,
    durationMs: 100,
    providers: Object.fromEntries(CONNECTION_TARGETS.map(({ id }) => [id, providerReport(id)])),
    ...overrides,
  };
}

test('one schema-validated policy owns the approved targets and CLI-first order', () => {
  assert.equal(validateFcosConnectionPolicy(FCOS_CONNECTION_POLICY), true);
  assert.deepEqual(CONNECTION_CHECKLIST_SEQUENCE.map(({ id }) => id), [
    'cli_first',
    'api_fallback',
    'browser_fallback',
  ]);
  assert.equal(CONNECTION_POLICY_VERSION, 12);
  assert.equal(APPROVED_CONNECTION_BROWSER_PROFILE, 'Otto');
  assert.equal(CONNECTION_PROFILE_NAME, 'fcos-production');
  assert.equal(CONNECTION_LOCAL_STATE_DIRECTORY, '.fcos-cli');
  assert.equal(CONNECTION_VERIFY_COMMAND, 'npm run connections:verify');
  assert.equal(CONNECTION_INTEGRATIONS.googleDriveMarketReports.accountEmail, 'vince.less@gmail.com');
  assert.deepEqual(CONNECTION_INTEGRATIONS.fcunoIdentityFederation, {
    issuer: 'https://fcuno.com',
    protocolVersion: '1.0',
    oidcProvider: 'custom:fcuno',
    oidcClientId: 'fcos-production',
    oidcCallbackUrl: 'https://pjforfvchygdyqfcgpmw.supabase.co/auth/v1/callback',
    syncAudience: 'fcos-identity-sync',
    syncEndpoint: 'https://fcos.fcuno.com/api/fcuno/identity-sync',
    syncJwksEndpoint: 'https://fcuno.com/api/fcos-identity-sync/jwks',
    providerRepository: 'hocheunglai-oss/bunker-map',
    providerCommit: '9d8e05cd338e6105b6a495d68512f63692d3a48c',
    contractPath: 'contracts/fcuno-fcos/v1',
    contractSha256: '7fc54e7c3bd79fb014ad81dc6d9190d021549d9428486ef85ed78fdff95d7cc2',
    providerVercelProjectId: 'prj_8OifIFDF7Gcpd2i4VSRJOHjL3A9Q',
    providerSupabaseProjectRef: 'gglyugbrnyvyfktgwert',
  });
  assert.equal(CONNECTION_INTEGRATIONS.googleDriveMarketReports.browserProfile, 'Vincent');
  assert.equal(CONNECTION_INTEGRATIONS.googleDriveMarketReports.rootFolderId, '1wzRycxzPAb42EvfhjPV22mkFwliXZv8d');
  assert.deepEqual(CONNECTION_INTEGRATIONS.googleDriveMarketReports.folders.map(({ documentType, folderId }) => [documentType, folderId]), [
    ['bunkerwire', '19ACtDV2U9_JrV_AmRJuHL7A29-Yxini7'],
    ['european_marketscan', '14uXNTTleIO2K78gTEVDEAl8IfJZH4Aj1'],
  ]);

  const targets = Object.fromEntries(CONNECTION_TARGETS.map((target) => [
    target.id,
    Object.fromEntries(target.identifiers.map(({ label, value }) => [label, value])),
  ]));
  assert.equal(targets.github.Repository, 'hocheunglai-oss/fcos');
  assert.equal(targets.github['Browser fallback profile'], 'Otto');
  assert.equal(targets.vercel['Team ID'], 'team_MbKDazzCrou3eKTuausPv4X2');
  assert.equal(targets.vercel['Project ID'], 'prj_0pUORPGfFPyKtYhKr6ecwJ9ydvEs');
  assert.equal(targets.supabase['Project ref'], 'pjforfvchygdyqfcgpmw');
  assert.equal(targets.salesforce['Production Org ID'], '00D2x000000Ei4oEAC');
  assert.equal(targets.salesforce['Devee Org ID'], '00D1m0000008kioEAA');
  assert.equal(targets.salesforce['QAT Org ID'], '00D1s0000008lFEEAY');
  assert.equal(targets.salesforce['Devee username'], 'vincent@cosulich.com.hk.devee');
  assert.equal(targets.salesforce['QAT username'], 'vincent@cosulich.com.hk.qat');
  assert.equal(targets.salesforce['DEVEE browser authentication profile'], 'Otto');
  assert.equal(targets.salesforce['QAT browser authentication profile'], 'Otto');
  assert.equal(targets.salesforce['Production browser authentication profile'], 'Vincent');
  assert.equal(targets.salesforce['Shared GitHub account'], 'hocheunglai-oss');
  assert.equal(targets.salesforce['Shared Salesforce repository'], 'ivanyk20/fcbhk');
  assert.equal(targets.salesforce['Shared browser fallback profile'], 'Otto');
  assert.equal(targets.salesforce['Development source'], 'DEVEE only');
  assert.equal(targets.salesforce['Promotion order'], 'DEVEE → GitHub → QAT → Production');
  const salesforce = CONNECTION_TARGETS.find(({ id }) => id === 'salesforce');
  assert.deepEqual(salesforce.environments.map(({ key }) => key), ['devee', 'qat', 'production']);
  assert.deepEqual(salesforce.environments.map(({ browserProfile }) => browserProfile), ['Otto', 'Otto', 'Vincent']);
  assert.equal(salesforce.environments.find(({ key }) => key === 'production').username, 'vincent@cosulich.com.hk');
  assert.equal(salesforce.environments.find(({ key }) => key === 'production').instanceUrl, 'https://fratellicosulich.my.salesforce.com');
  assert.equal(salesforce.profileName, 'fcos-devee');
  assert.equal(salesforce.publication.browserProfile, 'Otto');
  assert.equal(salesforce.publication.requiredAccountId, 265701760);
  assert.equal(salesforce.publication.repositoryId, 1318388488);
  assert.equal(salesforce.publication.sourceEnvironmentKey, 'devee');
  assert.deepEqual(CONNECTION_TARGETS.map(({ id, credentialStorage }) => [id, credentialStorage]), [
    ['github', 'provider_secure_store'],
    ['vercel', 'macos_keychain'],
    ['supabase', 'macos_keychain'],
    ['salesforce', 'protected_host_store'],
  ]);
});

test('operational source reads external target identifiers from the connection policy', async () => {
  const sourcePaths = (await Promise.all(['api', 'scripts'].map(async (root) => {
    const entries = await readdir(new URL(`../${root}/`, import.meta.url), { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && /\.(?:js|mjs)$/.test(entry.name))
      .map((entry) => new URL(`../${root}/${entry.parentPath ? `${entry.parentPath.split(`/${root}/`).at(-1)}/` : ''}${entry.name}`, import.meta.url));
  }))).flat();
  const forbiddenLiterals = [
    'pjforfvchygdyqfcgpmw',
    '00D2x000000Ei4oEAC',
    '00D1m0000008kioEAA',
    '00D1s0000008lFEEAY',
  ];
  const matches = [];
  for (const sourcePath of sourcePaths) {
    const source = await readFile(sourcePath, 'utf8');
    for (const literal of forbiddenLiterals) {
      if (source.includes(literal)) matches.push(`${sourcePath.pathname}:${literal}`);
    }
  }
  assert.deepEqual(matches, []);
});

test('Salesforce browser authentication is environment-specific and fails closed on profile drift', () => {
  assert.equal(resolveSalesforceBrowserAuthentication(['--environment', 'devee', '--browser-profile', 'Otto']).alias, 'fcos-devee');
  assert.equal(resolveSalesforceBrowserAuthentication(['--environment=qat', '--browser-profile=Otto']).alias, 'fcos-qat');
  assert.equal(resolveSalesforceBrowserAuthentication(['--environment', 'production', '--browser-profile', 'Vincent']).alias, 'source-salesforce');
  assert.throws(
    () => resolveSalesforceBrowserAuthentication(['--environment', 'production', '--browser-profile', 'Otto']),
    /restricted to Chrome profile Vincent/,
  );
  assert.throws(
    () => resolveSalesforceBrowserAuthentication(['--environment', 'devee', '--browser-profile', 'Vincent']),
    /restricted to Chrome profile Otto/,
  );
  assert.throws(() => resolveSalesforceBrowserAuthentication([]), /requires --environment/);

  const invalid = JSON.parse(JSON.stringify(FCOS_CONNECTION_POLICY));
  invalid.providers.find(({ id }) => id === 'salesforce').environments[2].browserProfile = 'Otto';
  assert.throws(() => validateFcosConnectionPolicy(invalid), /does not match the approved environment mapping/);
  assert.doesNotMatch(JSON.stringify(FCOS_CONNECTION_POLICY), /passkey/i);
});

test('attestation sanitization retains only fixed non-secret fields', () => {
  const value = attestation();
  value.providers.supabase.accessToken = 'do-not-store';
  value.providers.github.cliOutput = 'do-not-store';
  value.providers.vercel.permissions.push('unapproved.permission');
  value.notes = 'do-not-store';
  const safe = sanitizeConnectionAttestation(value);
  const serialized = JSON.stringify(safe);
  assert.ok(safe);
  assert.doesNotMatch(serialized, /do-not-store|accessToken|cliOutput|notes|unapproved\.permission/);
  assert.deepEqual(safe.providers.github.permissions, CONNECTION_TARGETS[0].requiredPermissions);
  assert.equal(safe.providers.supabase.credentialStorage, 'macos_keychain');
});

test('live attestation state handles freshness, warnings, failures, and expiry', () => {
  assert.deepEqual(connectionAttestationState(attestation(), new Date('2026-08-09T08:10:00.000Z')), {
    status: 'verified',
    ageSeconds: 600,
    verifiedCount: 4,
    warningCount: 0,
  });

  const warned = attestation();
  warned.providers.vercel = providerReport('vercel', { warningCodes: ['credential_rotation_due'] });
  assert.equal(connectionAttestationState(warned, new Date('2026-08-09T08:10:00.000Z')).status, 'warning');

  const failed = attestation();
  failed.providers.supabase = providerReport('supabase', { identityVerified: false, identityStatus: 'authentication_blocked' });
  assert.equal(connectionAttestationState(failed, new Date('2026-08-09T08:10:00.000Z')).status, 'failed');
  assert.equal(connectionAttestationState(attestation(), new Date('2026-08-10T09:00:00.000Z')).status, 'expired');
});

test('canonical attestation output is stable after sanitization', () => {
  const first = canonicalConnectionAttestation(attestation());
  const second = canonicalConnectionAttestation(JSON.parse(first));
  assert.equal(first, second);
  assert.throws(() => canonicalConnectionAttestation({ accessToken: 'secret' }), /invalid/);
});

test('Salesforce promotions fail closed and enforce DEVEE, GitHub, QAT, Production order', async () => {
  const source = await readFile(new URL('../scripts/deploy-salesforce-environments.mjs', import.meta.url), 'utf8');
  assert.match(source, /display\?\.username === environment\.username/);
  assert.match(source, /display\?\.connectedStatus !== 'Connected'/);
  assert.match(source, /organization\?\.IsSandbox !== environment\.isSandbox/);
  assert.match(source, /sync-salesforce-shared-repository\.mjs/);
  assert.equal(parseDeploymentArguments([], {}).completeOwnedTree, true);
  assert.throws(() => parseDeploymentArguments(['--manifest', 'manifest/focused.xml'], {}), /validation-only/);
  assert.throws(() => parseDeploymentArguments(['--schema-cutover'], {}), /schema-free/);
  assert.match(source, /EXPECTED_ORDER = \['devee', 'qat', 'production'\]/);
  assert.match(source, /writeDeveeSourceState/);
  assert.match(source, /FULL_SALESFORCE_TEST_LEVEL/);
  assert.match(source, /--source-dir', COMPLETE_SALESFORCE_SCOPE/);
  assert.match(source, /'project', 'deploy', 'validate'/);
  assert.match(source, /'project', 'deploy', 'quick'/);
  assert.match(source, /'project', 'deploy', 'report', '--target-org', environment\.alias/);
  assert.match(source, /--async/);
  assert.match(source, /validationResumeDisposition/);
  assert.match(source, /deploymentResumeDisposition/);
  assert.match(source, /--schema-cutover/);
  assert.match(source, /--schema-bootstrap/);
  assert.doesNotMatch(source, /all-or-none-schema-bootstrap|org', 'assign', 'permset|ensureDataPermission/);
  assert.match(source, /Salesforce source must use LF line endings/);
  assert.ok(
    source.indexOf('ensureDeployment(devee)') < source.indexOf('ensurePublication()'),
    'DEVEE must be deployed successfully before shared publication.',
  );
  assert.ok(
    source.indexOf('ensurePublication()') < source.indexOf('ensureValidation(qat)'),
    'Shared publication must succeed before QAT and Production promotion.',
  );
});

test('policy 11 evidence remains readable only for historical audit', () => {
  const previousPolicy = attestation({ policyVersion: 11 });
  const observedAt = new Date(VERIFIED_AT);
  assert.equal(sanitizeConnectionAttestation(previousPolicy), null);
  assert.equal(connectionAttestationState(previousPolicy, observedAt).status, 'unavailable');

  const historical = { historical: true };
  const decoded = sanitizeConnectionAttestation(previousPolicy, historical);
  assert.equal(decoded.policyVersion, 11);
  assert.equal(decoded.verifiedAt, VERIFIED_AT);
  assert.equal(connectionAttestationState(decoded, observedAt, historical).verifiedCount, CONNECTION_TARGETS.length);
  assert.equal(sanitizeConnectionAttestation(attestation({ policyVersion: 10 }), historical), null);
});

test('the connection summary does not count a conflicting provider identity', () => {
  for (const identityStatus of ['mismatch', 'authentication_blocked', 'unavailable', 'error', 'unknown']) {
    const report = attestation();
    report.providers.github = providerReport('github', { identityStatus, identityVerified: true });
    const state = connectionAttestationState(report, VERIFIED_AT);
    assert.equal(state.status, 'failed', identityStatus);
    assert.equal(state.verifiedCount, CONNECTION_TARGETS.length - 1);
  }
});

test('connection status observes the clock skew boundary and rejects impossible timestamps', () => {
  const skew = CONNECTION_ATTESTATION_POLICY.maxClockSkewSeconds * 1000;
  const at = Date.parse(VERIFIED_AT);
  assert.equal(connectionAttestationState(attestation(), at - skew).status, 'verified');
  for (const now of [at - skew - 1, 'invalid date', new Date(NaN)]) {
    const state = connectionAttestationState(attestation(), now);
    assert.equal(state.status, 'failed');
    assert.equal(state.ageSeconds, null);
  }
  for (const end of [at - 1, at, at + CONNECTION_ATTESTATION_POLICY.staleSeconds * 1000 + skew + 1]) {
    const state = connectionAttestationState(attestation({ expiresAt: new Date(end).toISOString() }), at);
    assert.equal(state.status, 'failed');
  }
});

test('expiration takes effect at the stated instant', () => {
  const report = attestation({ expiresAt: '2026-08-09T08:01:00.000Z' });
  assert.equal(connectionAttestationState(report, Date.parse(report.expiresAt) - 1).status, 'verified');
  assert.equal(connectionAttestationState(report, report.expiresAt).status, 'expired');
});

test('provider cards reflect report age without spreading a single provider failure to its peers', () => {
  const report = attestation();
  const at = Date.parse(VERIFIED_AT);
  const status = (provider, now) => connectionProviderStatus(report.providers[provider], connectionAttestationState(report, now));
  assert.equal(status('github', at), 'verified');
  assert.equal(status('github', at + 901000), 'warning');
  assert.equal(status('github', EXPIRES_AT), 'expired');
  assert.equal(status('github', at - 301000), 'failed');
  report.providers.github.identityStatus = 'mismatch';
  assert.equal(status('github', at), 'failed');
  assert.equal(status('vercel', at), 'verified');
  assert.equal(status('vercel', EXPIRES_AT), 'expired');
});
