import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { deveeRollbackPrincipal as pilot } from './outlook-nom-b-pilot-jwt-transport.mjs';
import { assertInstalledNomBRollbackEndpoints } from './outlook-nom-b-rollback-actor-native.mjs';

const refused = 'NOM_B_DEVEE_ACTOR_PREIMAGE_CHANGED';
const nativeId = /^[A-Za-z0-9]{18}$/u;
const rollbackPermission = 'FCOS_NomB_Rollback_Only';
const operatorPermission = 'FCOS_Outlook_Pilot_Fixture_Operator';
const rollbackClass = 'FCOSNomBLiveRollback';
const committingClass = 'FCOSNominationFilingRest';

export async function readNomBDeveeActorPreimage({ native }) {
  const target = fcosSalesforceEnvironment('devee');
  const verifyIdentity = async () => {
    const observed = await native.verifyIdentity();
    check(observed?.org === target.orgId && observed.username === target.username && observed.isSandbox === true
      && /^005[A-Za-z0-9]{15}$/u.test(observed.userId), refused);
    return observed.userId;
  };
  const operator = await verifyIdentity();
  const query = async (soql, tooling = false) => {
    const result = await native.query(soql, tooling);
    check(result?.done === true && Array.isArray(result.records) && result.records.length === result.totalSize, refused);
    return result.records;
  };
  const ids = values => {
    check(values.length > 0 && values.every(id => nativeId.test(id)), refused);
    return values.map(id => "'" + id + "'").join(',');
  };
  const [users, assignments, permissions, classes, scopes, sessions] = await Promise.all([
    query(`SELECT Id,Username,IsActive,ProfileId,Profile.Name FROM User WHERE Id='${pilot.actor}' LIMIT 2`),
    query(`SELECT Id,PermissionSetId,PermissionSetGroupId,IsActive FROM PermissionSetAssignment WHERE AssigneeId='${pilot.actor}'`),
    query(`SELECT Id,Name FROM PermissionSet WHERE Name IN ('${rollbackPermission}','${operatorPermission}') LIMIT 3`),
    query(`SELECT Id,Name,Body,ApiVersion,Status FROM ApexClass WHERE NamespacePrefix=null AND Name IN ('${rollbackClass}','${committingClass}') LIMIT 3`, true),
    query(`SELECT Id FROM FCOS_NomB_Pilot_Scope__c WHERE Actor_Id__c='${pilot.actor}' LIMIT 1`),
    query(`SELECT Id FROM AuthSession WHERE UsersId='${pilot.actor}' LIMIT 1`),
  ]);
  const [user] = users;
  check(users.length === 1 && user.Id === pilot.actor && user.Username === pilot.username && user.IsActive === false
    && user.Profile?.Name === 'Minimum Access - API Only Integrations' && nativeId.test(user.ProfileId)
    && permissions.length === 2 && permissions.every(row => nativeId.test(row.Id))
    && scopes.length === 0 && sessions.length === 0, refused);
  const rollback = permissions.find(row => row.Name === rollbackPermission);
  const fixtureOperator = permissions.find(row => row.Name === operatorPermission);
  check(rollback && fixtureOperator && rollback.Id !== fixtureOperator.Id, refused);
  assertInstalledNomBRollbackEndpoints(classes);
  const builtin = await query(`SELECT Id FROM PermissionSet WHERE IsOwnedByProfile=true AND ProfileId='${user.ProfileId}' LIMIT 2`);
  check(builtin.length === 1 && assignments.length === 1 && assignments[0].PermissionSetId === builtin[0].Id
    && assignments[0].IsActive === true && !assignments[0].PermissionSetGroupId, refused);
  const parents = ids([builtin[0].Id, rollback.Id]);
  const [apex, broad, accounts, fixtureGrants] = await Promise.all([
    query(`SELECT ParentId,SetupEntityId FROM SetupEntityAccess WHERE SetupEntityType='ApexClass' AND ParentId IN (${parents})`),
    query(`SELECT Id FROM PermissionSet WHERE Id IN (${parents}) AND (PermissionsViewAllData=true OR PermissionsModifyAllData=true) LIMIT 1`),
    query(`SELECT Id FROM ObjectPermissions WHERE ParentId IN (${parents}) AND SObjectType='Account'
AND (PermissionsRead=true OR PermissionsCreate=true OR PermissionsEdit=true OR PermissionsDelete=true OR PermissionsViewAllRecords=true OR PermissionsModifyAllRecords=true) LIMIT 1`),
    query(`SELECT Id FROM PermissionSetAssignment WHERE PermissionSetId='${fixtureOperator.Id}' AND IsActive=true LIMIT 1`),
  ]);
  check(apex.length === 1 && apex[0].ParentId === rollback.Id
    && apex[0].SetupEntityId === classes.find(row => row.Name === rollbackClass).Id
    && broad.length === 0 && accounts.length === 0 && fixtureGrants.length === 0, refused);
  check(await verifyIdentity() === operator, refused);
  const baseline = { org: target.orgId, sandbox: true, actor: pilot.actor, operator,
    actorInactive: true, profileOnly: true, noBroadAccountAccess: true, scopeClosed: true, sessionsClosed: true,
    noPriorOperatorGrant: true, rollbackPermission: rollback.Id, fixtureOperatorPermission: fixtureOperator.Id };
  return { ...baseline, stateDigest: digest(baseline) };
}
