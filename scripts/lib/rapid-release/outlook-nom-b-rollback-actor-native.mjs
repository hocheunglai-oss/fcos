import { execFileSync } from 'node:child_process';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check, targets } from './contract.mjs';
import { nomBRevisionDeveeAdmission } from './outlook-nom-b-revision-devee-admission.mjs';
import { rollbackMembers, rollbackSandbox } from './private-nom-b-rollback-plan.mjs';
import { nativeWorkflowPath } from './providers.mjs';

const userId = /^005[A-Za-z0-9]{15}$/u;
const setId = /^0PS[A-Za-z0-9]{15}$/u;
const assignmentId = /^0Pa[A-Za-z0-9]{15}$/u;
const installedReceipt = 8975974812;
const rollbackClass = 'FCOSNomBLiveRollback';
const committingClass = 'FCOSNominationFilingRest';
const allowedClasses = [rollbackClass, committingClass, ...rollbackSandbox.components.filter(name => name !== rollbackClass)];
const productionRun = 52892918166;
const productionRecordHash = '612d6ecf131e4b569fc293b528a570338b11710fe574a63d17c4f3383e1de830';
const ids = values => values.map(value => "'" + value + "'").join(',');

function verifyApexBody(row) {
  if (typeof row.Body !== 'string') return false;
  const normalized = row.Body.replace(/\r\n/g, '\n').replace(/\n$/u, '');
  if (row.Name === committingClass) return digest(normalized) === nomBRevisionDeveeAdmission.postimages[committingClass];
  const member = rollbackMembers['classes/' + row.Name + '.cls'];
  return Number(row.ApiVersion) === 67
    && (digest(normalized) === member || digest(normalized + '\n') === member);
}

export function assertInstalledNomBRollbackEndpoints(rows) {
  check(Array.isArray(rows) && rows.length === 2 && [rollbackClass, committingClass].every(name => {
    const matches = rows.filter(row => row.Name === name);
    return matches.length === 1 && matches[0].Status === 'Active' && verifyApexBody(matches[0]);
  }), 'NOM_B_ROLLBACK_NATIVE_INSTALLATION_UNVERIFIED');
}

export async function verifyNomBRollbackInstallationReceipt(github) {
  const base = '/repos/' + targets().repository;
  const [record, run] = await Promise.all([
    github.read(base + '/deployments/' + installedReceipt),
    github.read(base + '/actions/runs/' + productionRun),
  ]);
  const { recordHash, ...entry } = record?.payload ?? {};
  const data = entry.data;
  check(record?.id === installedReceipt && record.sha === rollbackSandbox.application
    && record.environment === 'fcos-release-journal-v1' && record.creator?.id === 41898282
    && recordHash === productionRecordHash && digest(entry) === recordHash
    && entry.releaseId === 'outlook-nom-b-private-rollback-metadata-production-v1'
    && entry.event === 'release.complete' && data?.state === 'private_nom_b_rollback_metadata_production_verified'
    && data.runId === productionRun && data.archiveSha256 === rollbackSandbox.archive
    && data.installed?.packageSha256 === rollbackSandbox.archive
    && data.filingOff === true && data.bothPreviewsProtected === true && data.pilotScopeClosed === true
    && run?.id === productionRun && run.actor?.id === 265701760 && run.repository?.id === 1278654816
    && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'success'
    && nativeWorkflowPath(run) === '.github/workflows/fcos-salesforce-metadata-release.yml',
  'NOM_B_ROLLBACK_NATIVE_INSTALLATION_UNVERIFIED');
}

// The hosted owner asserts the exact
// protected operation before each provider request. This is not a CLI entrypoint.
export function createNomBRollbackActorNative({ plan, cwd, auth, assertOwner, github, now = Date.now, run = execFileSync }) {
  const target = fcosSalesforceEnvironment('production');
  check(userId.test(plan?.actor ?? '') && setId.test(plan.committingPermission)
    && setId.test(plan.rollbackPermission) && plan.installedReceipt === installedReceipt
    && plan.committingPermission !== plan.rollbackPermission && assignmentId.test(plan.originalAssignment)
    && plan.originalExpiration === null && typeof github?.read === 'function' && typeof assertOwner === 'function',
  'NOM_B_ROLLBACK_NATIVE_SCOPE_INVALID');

  async function sf(args) {
    await assertOwner();
    try {
      const response = JSON.parse(run('sf', [...args, '--target-org', target.alias, '--json'], {
        cwd, env: { ...auth, SF_DISABLE_LOG_FILE: 'true' }, encoding: 'utf8', timeout: 35_000, maxBuffer: 1 << 20,
        stdio: ['ignore', 'pipe', 'pipe'],
      }));
      check(response.status === 0 && response.result, 'NOM_B_ROLLBACK_NATIVE_REQUEST_REFUSED');
      return response.result;
    } catch {
      throw Error('NOM_B_ROLLBACK_NATIVE_REQUEST_REFUSED');
    }
  }
  async function query(sql, tooling = false) {
    const result = await sf(['data', 'query', ...(tooling ? ['--use-tooling-api'] : []), '--query', sql]);
    check(result.done === true && Array.isArray(result.records) && result.totalSize === result.records.length,
      'NOM_B_ROLLBACK_NATIVE_READ_INCOMPLETE');
    return result.records;
  }
  const actor = plan.actor;
  const permissions = [plan.committingPermission, plan.rollbackPermission];
  const byActor = " WHERE AssigneeId='" + actor + "'";
  const assignments = () => query('SELECT Id, AssigneeId, PermissionSetId, IsActive, ExpirationDate, PermissionSetGroupId'
    + ' FROM PermissionSetAssignment' + byActor);
  async function verifyTarget() {
    const identity = await sf(['org', 'display']);
    check(identity.id === target.orgId && identity.instanceUrl === target.instanceUrl && identity.username === target.username,
      'NOM_B_ROLLBACK_NATIVE_TARGET_CHANGED');
    const org = await query('SELECT Id, IsSandbox FROM Organization LIMIT 2');
    check(org.length === 1 && org[0].Id === target.orgId && org[0].IsSandbox === false, 'NOM_B_ROLLBACK_NATIVE_TARGET_CHANGED');
  }
  async function snapshot() {
    await verifyTarget();
    await verifyNomBRollbackInstallationReceipt(github);
    const [users, grants, sets, classes, scopes, sessions] = await Promise.all([
      query("SELECT Id, IsActive, ProfileId FROM User WHERE Id='" + actor + "' LIMIT 2"),
      assignments(),
      query('SELECT Id, Name FROM PermissionSet WHERE Id IN (' + ids(permissions) + ')'),
      query('SELECT Id, Name, Body, ApiVersion, Status FROM ApexClass WHERE NamespacePrefix=null AND Name IN (' + ids(allowedClasses) + ')', true),
      query("SELECT Id FROM FCOS_NomB_Pilot_Scope__c WHERE Actor_Id__c='" + actor + "' LIMIT 1"),
      query("SELECT Id FROM AuthSession WHERE UsersId='" + actor + "' LIMIT 1"),
    ]);
    check(users.length === 1 && users[0].Id === actor && users[0].IsActive
      && /^00e[A-Za-z0-9]{15}$/u.test(users[0].ProfileId)
      && sets.length === 2 && sets.some(row => row.Id === plan.committingPermission && row.Name === 'FCOS_Nomination_Filing')
      && sets.some(row => row.Id === plan.rollbackPermission && row.Name === 'FCOS_NomB_Rollback_Only')
      && classes.length === allowedClasses.length
      && classes.every(row => /^01p[A-Za-z0-9]{15}$/u.test(row.Id) && row.Status === 'Active' && verifyApexBody(row))
      && allowedClasses.every(name => classes.some(row => row.Name === name))
      && grants.every(row => row.AssigneeId === actor && !row.PermissionSetGroupId && setId.test(row.PermissionSetId)),
    'NOM_B_ROLLBACK_NATIVE_INVENTORY_CHANGED');
    const profile = await query("SELECT Id FROM PermissionSet WHERE IsOwnedByProfile=true AND ProfileId='"
      + users[0].ProfileId + "' LIMIT 2");
    check(profile.length === 1 && setId.test(profile[0].Id), 'NOM_B_ROLLBACK_NATIVE_INVENTORY_CHANGED');
    const activeParents = [...new Set([profile[0].Id, ...grants.filter(row => row.IsActive).map(row => row.PermissionSetId)])];
    const candidates = ids([...new Set([...activeParents, plan.rollbackPermission])]);
    const [rights, broad, apex] = await Promise.all([
      query('SELECT Id FROM ObjectPermissions WHERE ParentId IN (' + candidates + ") AND SObjectType='Account'"
        + ' AND (PermissionsRead=true OR PermissionsCreate=true OR PermissionsEdit=true OR PermissionsDelete=true'
        + ' OR PermissionsViewAllRecords=true OR PermissionsModifyAllRecords=true) LIMIT 1'),
      query('SELECT Id FROM PermissionSet WHERE Id IN (' + candidates
        + ') AND (PermissionsViewAllData=true OR PermissionsModifyAllData=true) LIMIT 1'),
      query("SELECT ParentId, SetupEntityId FROM SetupEntityAccess WHERE SetupEntityType='ApexClass' AND ParentId IN (" + candidates + ')'),
    ]);
    const rollbackId = classes.find(row => row.Name === rollbackClass).Id;
    const commitId = classes.find(row => row.Name === committingClass).Id;
    const rollbackSet = apex.filter(row => row.ParentId === plan.rollbackPermission);
    const grantsClass = classId => apex.some(row => row.SetupEntityId === classId && activeParents.includes(row.ParentId));
    return { actor, actorActive: true, installedReceipt, scopeClosed: scopes.length === 0, sessionClosed: sessions.length === 0,
      rollbackOnlyClassVerified: rollbackSet.length === 1 && rollbackSet[0].SetupEntityId === rollbackId,
      noBroadAccountAccess: rights.length === 0 && broad.length === 0,
      committingClassAccess: grantsClass(commitId), rollbackClassAccess: grantsClass(rollbackId),
      assignments: grants.filter(row => permissions.includes(row.PermissionSetId)).map(row => ({
        actor: row.AssigneeId, permission: row.PermissionSetId, id: row.Id, active: row.IsActive,
        expiration: row.ExpirationDate ? new Date(row.ExpirationDate).toISOString() : null,
      })) };
  }
  function verifyClosed(state) {
    check(state.scopeClosed && state.sessionClosed && state.noBroadAccountAccess && state.rollbackOnlyClassVerified,
      'NOM_B_ROLLBACK_NATIVE_CLOSED_STATE_REQUIRED');
  }
  return {
    async readAccess(request) {
      check(request.actor === actor && request.committingPermission === plan.committingPermission
        && request.rollbackPermission === plan.rollbackPermission, 'NOM_B_ROLLBACK_NATIVE_SCOPE_INVALID');
      return snapshot();
    },
    async removeAssignment(row) {
      const state = await snapshot();
      verifyClosed(state);
      check(row.actor === actor && assignmentId.test(row.id) && permissions.includes(row.permission)
        && (row.permission !== plan.committingPermission || row.id === plan.originalAssignment)
        && state.assignments.length === 1 && state.assignments[0].id === row.id
        && state.assignments[0].permission === row.permission, 'NOM_B_ROLLBACK_NATIVE_REMOVE_REFUSED');
      await sf(['data', 'delete', 'record', '--sobject', 'PermissionSetAssignment', '--record-id', row.id]);
    },
    async addAssignment(row) {
      const state = await snapshot();
      verifyClosed(state);
      const rollback = row.permission === plan.rollbackPermission;
      const remaining = Date.parse(row.expiration) - now();
      check(row.actor === actor && permissions.includes(row.permission) && state.assignments.length === 0
        && !state.committingClassAccess && !state.rollbackClassAccess
        && (rollback ? row.expiration === plan.expiresAt && remaining > 0 && remaining <= 600_000 : row.expiration === null),
      'NOM_B_ROLLBACK_NATIVE_ADD_REFUSED');
      const values = 'AssigneeId=' + actor + ' PermissionSetId=' + row.permission
        + (rollback ? ' ExpirationDate=' + row.expiration : '');
      await sf(['data', 'create', 'record', '--sobject', 'PermissionSetAssignment', '--values', values]);
    },
  };
}
