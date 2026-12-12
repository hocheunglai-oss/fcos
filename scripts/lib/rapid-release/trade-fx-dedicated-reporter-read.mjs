import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { cliSalesforceProvider } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { digest, requireCondition } from './contract.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { runCanonicalSalesforceProbe } from './trade-fx-canonical-valuation-probe.mjs';
import { buildTradeFxContinuationApex, verifyTradeFxContinuationSignedRead } from './trade-fx-runtime-continuation-evidence.mjs';
import { assertTradeFxRuntimeDeployment, usesTradeFxDedicatedReporter } from './trade-fx-runtime-profile.mjs';
import { tradeFxRuntimeActorHash } from './trade-fx-signed-runtime-readiness.mjs';

const production = fcosSalesforceEnvironment('production');
const permissionSetName = 'Fcos_Trading_FX_Cash_Report_Reader';
const configNames = [
  'FCOS_TRADE_FX_REPORTER_CLIENT_ID',
  'FCOS_TRADE_FX_REPORTER_PRIVATE_KEY',
  'FCOS_TRADE_FX_REPORTER_USERNAME',
];

export function bindDedicatedReporterConfig(configuration) {
  const rows = Array.isArray(configuration?.environment)
    ? configuration.environment.filter(row => configNames.includes(row?.key)).sort((a, b) => a.key.localeCompare(b.key))
    : [];
  requireCondition(rows.length === configNames.length && new Set(rows.map(row => row.key)).size === configNames.length
    && new Set(rows.map(row => row.id)).size === configNames.length
    && rows.every(row => typeof row.id === 'string' && row.id.length > 0 && Number.isSafeInteger(row.updatedAt)
      && row.updatedAt > 0 && ['encrypted', 'sensitive'].includes(row.type)
      && Array.isArray(row.target) && row.target.length === 1 && row.target[0] === 'production'),
  'TRADE_FX_DEDICATED_REPORTER_CONFIG_UNVERIFIED');
  return digest(rows.map(({ id, key, updatedAt, type, target }) => ({ id, key, updatedAt, type, target })));
}

export async function readDedicatedReporterPermissionScope({ manifest, env, cwd },
  { authenticate = authenticateHostedSalesforce, makeSalesforce = cliSalesforceProvider, execute = execFileSync } = {}) {
  const actorId = env.FCOS_TRADE_FX_DEDICATED_REPORTER_ACTOR_ID;
  requireCondition(usesTradeFxDedicatedReporter(manifest) && /^005[A-Za-z0-9]{15}$/u.test(actorId || '')
    && tradeFxRuntimeActorHash(actorId) === manifest.reportingActorHash,
  'TRADE_FX_DEDICATED_REPORTER_ACTOR_UNVERIFIED');
  const directory = mkdtempSync(join(tmpdir(), 'fcos-dedicated-reporter-read-'));
  try {
    const cliEnv = authenticate({ directory, cwd, env, requireMirrorCredential: false, onlyProductionForSigningRead: true });
    const identity = await makeSalesforce({ cwd, commandEnvironment: cliEnv }).verifyIdentity(production);
    assert.equal(identity.instanceUrl, production.instanceUrl);
    const query = soql => {
      const response = JSON.parse(execute('sf', ['data', 'query', '--target-org', production.alias, '--api-version', '67.0', '--query', soql, '--json'],
        { cwd, env: cliEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 25000, maxBuffer: 128000 }));
      const result = response.result;
      assert.ok(response.status === 0 && result?.done && !result.nextRecordsUrl && result.totalSize === result.records.length);
      return result.records;
    };
    const users = query("SELECT Id, IsActive, Username, Profile.Name, Profile.UserLicense.Name FROM User WHERE Id = '" + actorId + "' LIMIT 2");
    const user = users[0];
    assert.ok(users.length === 1 && user.Id === actorId && user.IsActive === true && user.Username !== production.username
      && user.Profile?.Name === 'Minimum Access - API Only Integrations' && user.Profile.UserLicense?.Name === 'Salesforce Integration');
    const sets = query("SELECT Id, Name, IsOwnedByProfile, PermissionsViewAllData, PermissionsModifyAllData FROM PermissionSet WHERE NamespacePrefix = null AND Name = '" + permissionSetName + "' LIMIT 2");
    const set = sets[0];
    assert.ok(sets.length === 1 && /^0PS[A-Za-z0-9]{15}$/u.test(set.Id) && set.Name === permissionSetName
      && !set.IsOwnedByProfile && set.PermissionsModifyAllData === false && set.PermissionsViewAllData === false);
    const assignments = query("SELECT AssigneeId, PermissionSetId, PermissionSet.IsOwnedByProfile,"
      + " PermissionSet.PermissionsViewAllData, PermissionSet.PermissionsModifyAllData, PermissionSetGroupId, IsActive"
      + " FROM PermissionSetAssignment WHERE AssigneeId = '" + actorId + "' AND IsActive = true");
    assert.ok(assignments.every(row => row.AssigneeId === actorId && row.PermissionSetGroupId === null
      && /^0PS[A-Za-z0-9]{15}$/u.test(row.PermissionSetId) && row.PermissionSet?.PermissionsViewAllData === false
      && row.PermissionSet.PermissionsModifyAllData === false));
    const profiles = assignments.filter(row => row.PermissionSet.IsOwnedByProfile === true);
    const direct = assignments.filter(row => row.PermissionSet.IsOwnedByProfile === false);
    assert.ok(profiles.length === 1 && assignments.length === 2 && direct.length === 1 && direct[0].PermissionSetId === set.Id);
    const profileGrants = query("SELECT SobjectType, PermissionsRead, PermissionsCreate, PermissionsEdit, PermissionsDelete, PermissionsModifyAllRecords"
      + " FROM ObjectPermissions WHERE ParentId = '" + profiles[0].PermissionSetId
      + "' AND SobjectType IN ('Trade_Cash_Event__c','Trade_Cash_Valuation__c','Invoice__c','Payment__c')");
    assert.ok(profileGrants.every(row => row.PermissionsRead === false && row.PermissionsCreate === false
      && row.PermissionsEdit === false && row.PermissionsDelete === false && row.PermissionsModifyAllRecords === false));
    const objects = query("SELECT SobjectType, PermissionsRead, PermissionsCreate, PermissionsEdit, PermissionsDelete, PermissionsViewAllRecords, PermissionsModifyAllRecords, PermissionsViewAllFields FROM ObjectPermissions WHERE ParentId = '" + set.Id + "'")
      .map(row => ({ name: row.SobjectType, read: row.PermissionsRead, create: row.PermissionsCreate, edit: row.PermissionsEdit,
        delete: row.PermissionsDelete, viewAllRecords: row.PermissionsViewAllRecords, modifyAllRecords: row.PermissionsModifyAllRecords,
        viewAllFields: row.PermissionsViewAllFields }));
    const fields = query("SELECT Field, PermissionsRead, PermissionsEdit FROM FieldPermissions WHERE ParentId = '" + set.Id + "'")
      .map(row => ({ name: row.Field, readable: row.PermissionsRead, editable: row.PermissionsEdit }));
    return { orgId: production.orgId, isSandbox: false, permissionSetName, permissionSetId: set.Id, observedAt: new Date().toISOString(),
      readOnly: objects.every(row => row.read === true && row.create === false && row.edit === false && row.delete === false
        && row.modifyAllRecords === false) && fields.every(row => row.readable === true && row.editable === false),
      objects, fields, broadPermissionsDenied: true, complete: true, businessWrites: 0 };
  } catch {
    throw Object.assign(new Error('TRADE_FX_DEDICATED_REPORTER_ACTOR_UNVERIFIED'), { code: 'TRADE_FX_DEDICATED_REPORTER_ACTOR_UNVERIFIED' });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function verifyDedicatedReporterLive({ manifest, staged, provider, env, permissionScopeDigest },
  { runProbe = runCanonicalSalesforceProbe } = {}) {
  const code = 'TRADE_FX_DEDICATED_REPORTER_LIVE_UNVERIFIED';
  async function assertAlias() {
    const live = await provider.currentProduction();
    requireCondition(live?.id === staged.id && live.sha === manifest.candidate.sha
      && live.buildId === manifest.build.buildId && live.manifestHash === digest(manifest), code);
    assertTradeFxRuntimeDeployment(manifest, live);
  }
  requireCondition(usesTradeFxDedicatedReporter(manifest) && /^[a-f0-9]{64}$/u.test(permissionScopeDigest), code);
  await assertAlias();
  const expected = { deploymentId: staged.id, buildId: staged.buildId, commit: staged.sha, actorHash: manifest.reportingActorHash };
  const native = await runProbe({ apex: buildTradeFxContinuationApex(expected), env });
  verifyTradeFxContinuationSignedRead(native, expected);
  await assertAlias();
  return { phase: 'live', orgId: production.orgId, manifestHash: digest(manifest), candidateSha: manifest.candidate.sha,
    deploymentId: staged.id, buildId: staged.buildId, actorHash: manifest.reportingActorHash, permissionScopeDigest,
    observedAt: new Date().toISOString(), signedReadVerified: true, permissionsReadOnlyVerified: true,
    reportReadComplete: true, businessWrites: 0 };
}
