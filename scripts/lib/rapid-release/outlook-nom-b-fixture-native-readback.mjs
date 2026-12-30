import { execFileSync } from 'node:child_process';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { nomBPilotFixtureFiles } from '../salesforce-nom-b-fixture-scope.mjs';

const person = /^005[A-Za-z0-9]{15}$/u;
const permission = /^0PS[A-Za-z0-9]{15}$/u;
const profile = /^00e[A-Za-z0-9]{15}$/u;
const minimumProfile = 'Minimum Access - API Only Integrations';
const filingPermission = 'FCOS_Nomination_Filing';

export function createOutlookNomBNativeActorReadback({ command, env, cwd, actor, run = execFileSync }) {
  const target = fcosSalesforceEnvironment('production');
  check(person.test(actor?.id) && typeof actor.username === 'string' && actor.username !== target.username,
    'NOM_B_NATIVE_ACTOR_NOT_DEDICATED');
  const read = args => {
    try {
      const output = run(command, [...args, '--target-org', target.alias, '--json'], {
        cwd, env: { ...env, SF_DISABLE_LOG_FILE: 'true' }, encoding: 'utf8',
        timeout: 25_000, maxBuffer: 4 << 20, stdio: ['ignore', 'pipe', 'pipe'],
      });
      const data = JSON.parse(output);
      check(data.status === 0, 'NOM_B_NATIVE_ACTOR_READ_FAILED');
      return data.result;
    } catch {
      throw Error('NOM_B_NATIVE_ACTOR_READ_FAILED');
    }
  };
  const query = (soql, options = []) => {
    const data = read(['data', 'query', ...options, '--query', soql]);
    check(data.done === true && Array.isArray(data.records) && data.records.length === data.totalSize,
      'NOM_B_NATIVE_ACTOR_READ_INCOMPLETE');
    return data.records;
  };
  const actorId = "'" + actor.id + "'";
  return function readActor({ verifyInstalled = false, inspectRollback = false } = {}) {
    const operator = read(['org', 'display']);
    check(operator.id === target.orgId && operator.instanceUrl === target.instanceUrl && operator.username === target.username,
      'NOM_B_NATIVE_ACTOR_WRONG_ORG');
    const organizations = query('SELECT Id, IsSandbox FROM Organization LIMIT 1');
    check(organizations.length === 1 && organizations[0].Id === target.orgId && organizations[0].IsSandbox === false,
      'NOM_B_NATIVE_ACTOR_WRONG_ORG');
    if (verifyInstalled) {
      const classes = ['FcosOutlookPilotStemFactory', 'FcosOutlookPilotFixtureTest', 'StemTriggerHandler'];
      const names = "'" + classes.join("','") + "'";
      const installed = query('SELECT Name, Body FROM ApexClass WHERE NamespacePrefix = null AND Name IN (' + names + ')',
        ['--use-tooling-api']);
      check(installed.length === classes.length && new Set(installed.map(row => row.Name)).size === classes.length
        && installed.every(row => {
          if (!classes.includes(row.Name) || typeof row.Body !== 'string') return false;
          const body = row.Body.replace(/\r\n/g, '\n');
          const expected = nomBPilotFixtureFiles['classes/' + row.Name + '.cls'];
          return digest(body) === expected || !body.endsWith('\n') && digest(body + '\n') === expected;
        }), 'NOM_B_FIXTURE_NATIVE_INSTALLED_APEX_CHANGED');
    }
    const users = query('SELECT Id, Username, IsActive, ProfileId, Profile.Name FROM User WHERE Id = ' + actorId + ' LIMIT 2');
    const user = users[0];
    check(users.length === 1 && user.Id === actor.id && user.Username === actor.username && user.IsActive === true
      && user.Profile?.Name === minimumProfile && profile.test(user.ProfileId), 'NOM_B_NATIVE_ACTOR_IDENTITY_CHANGED');
    const assignments = query('SELECT PermissionSetId, PermissionSet.Name, PermissionSet.IsOwnedByProfile, PermissionSetGroupId'
      + ' FROM PermissionSetAssignment WHERE AssigneeId = ' + actorId);
    const direct = assignments.filter(row => row.PermissionSet?.IsOwnedByProfile === false);
    check(assignments.every(row => row.PermissionSetGroupId === null && permission.test(row.PermissionSetId)
        && typeof row.PermissionSet?.IsOwnedByProfile === 'boolean')
      && direct.length === 1 && direct[0].PermissionSet.Name === filingPermission,
    'NOM_B_NATIVE_ACTOR_PERMISSION_INVENTORY_CHANGED');
    const profileParents = query("SELECT Id FROM PermissionSet WHERE IsOwnedByProfile = true AND ProfileId = '" + user.ProfileId + "' LIMIT 2");
    check(profileParents.length === 1 && permission.test(profileParents[0].Id)
      && assignments.filter(row => row.PermissionSet.IsOwnedByProfile).every(row => row.PermissionSetId === profileParents[0].Id),
    'NOM_B_NATIVE_ACTOR_PROFILE_PERMISSION_CHANGED');
    const allowedParents = "('" + [profileParents[0].Id, direct[0].PermissionSetId].join("','") + "')";
    const broad = query('SELECT Id FROM PermissionSet WHERE Id IN ' + allowedParents
      + ' AND (PermissionsModifyAllData = true OR PermissionsViewAllData = true) LIMIT 1');
    const accounts = query("SELECT Id FROM ObjectPermissions WHERE SObjectType = 'Account' AND ParentId IN " + allowedParents
      + ' AND (PermissionsRead = true OR PermissionsCreate = true OR PermissionsEdit = true OR PermissionsDelete = true'
      + ' OR PermissionsViewAllRecords = true OR PermissionsModifyAllRecords = true) LIMIT 1');
    const scopes = query('SELECT Id FROM FCOS_NomB_Pilot_Scope__c WHERE Actor_Id__c = ' + actorId + ' LIMIT 1');
    const sessions = query('SELECT Id FROM AuthSession WHERE UsersId = ' + actorId + ' LIMIT 1');
    const state = { org: target.orgId, actor: actor.id, actorHasAccountAccess: broad.length > 0 || accounts.length > 0,
      pilotGrants: scopes.length, actorSessions: sessions.length };
    if (!inspectRollback) return state;
    const classes = query("SELECT Id, Name FROM ApexClass WHERE NamespacePrefix = null AND Name IN ('FCOSNominationFilingRest',"
      + "'FCOSNomBLiveRollback', 'FCOSDeveeNomBRollback')", ['--use-tooling-api']);
    const bridge = classes.find(row => row.Name === 'FCOSNominationFilingRest');
    check(/^01p[A-Za-z0-9]{15}$/u.test(bridge?.Id ?? ''), 'NOM_B_NATIVE_ACTOR_BRIDGE_UNVERIFIED');
    const bridgeAccess = query("SELECT Id FROM SetupEntityAccess WHERE ParentId IN " + allowedParents
      + " AND SetupEntityId = '" + bridge.Id + "' LIMIT 1");
    return { ...state, directBridgeClassAccess:bridgeAccess.length === 1,
      liveRollbackClassInstalled:classes.some(row => row.Name === 'FCOSNomBLiveRollback'),
      sandboxWrapperPresent:classes.some(row => row.Name === 'FCOSDeveeNomBRollback') };
  };
}
