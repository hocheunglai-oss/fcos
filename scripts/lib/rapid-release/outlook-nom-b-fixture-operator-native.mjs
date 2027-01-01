import { execFileSync } from 'node:child_process';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { requireCondition as check } from './contract.mjs';

const userId = /^005[A-Za-z0-9]{15}$/u;
const setId = /^0PS[A-Za-z0-9]{15}$/u;
const assignmentId = /^0Pa[A-Za-z0-9]{15}$/u;
const permissionName = 'FCOS_Outlook_Pilot_Fixture_Operator';

export function createOutlookFixtureOperatorProvider(input) {
  return createFixtureOperatorProvider(input, 'production');
}

export function createDeveeOutlookFixtureOperatorProvider(input) {
  return createFixtureOperatorProvider(input, 'devee');
}

function createFixtureOperatorProvider({ command = 'sf', env, cwd, operator, assertOwner, run = execFileSync }, environment) {
  const target = fcosSalesforceEnvironment(environment);
  const sandbox = environment === 'devee';
  check(operator?.username === target.username && userId.test(operator.id) && setId.test(operator.permissionSetId),
    'NOM_B_FIXTURE_NATIVE_OPERATOR_REQUIRED');
  const sf = args => {
    try {
      const output = run(command, [...args, '--target-org', target.alias, '--json'], {
        cwd, env, encoding: 'utf8', timeout: 35_000, maxBuffer: 4 << 20, stdio: ['ignore', 'pipe', 'pipe'],
      });
      const payload = JSON.parse(output);
      check(payload.status === 0, 'NOM_B_FIXTURE_NATIVE_OPERATOR_ACTION_REFUSED');
      return payload.result;
    } catch {
      throw Error('NOM_B_FIXTURE_NATIVE_OPERATOR_COMMAND_REQUIRES_READBACK');
    }
  };
  const query = sql => {
    const output = sf(['data', 'query', '--query', sql]);
    check(output.done === true && output.totalSize === output.records?.length, 'NOM_B_FIXTURE_NATIVE_OPERATOR_READ_INCOMPLETE');
    return output.records;
  };
  async function verify() {
    await assertOwner();
    const display = sf(['org', 'display']);
    check(display.id === target.orgId && display.instanceUrl === target.instanceUrl && display.username === operator.username,
      'NOM_B_FIXTURE_NATIVE_OPERATOR_IDENTITY_CHANGED');
    const orgs = query('SELECT Id, IsSandbox FROM Organization LIMIT 1');
    const users = query("SELECT Id, Username, IsActive FROM User WHERE Id='" + operator.id + "' LIMIT 2");
    const sets = query("SELECT Id FROM PermissionSet WHERE Name='" + permissionName + "' LIMIT 2");
    check(orgs.length === 1 && orgs[0].Id === target.orgId && orgs[0].IsSandbox === sandbox
      && users.length === 1 && users[0].Id === operator.id && users[0].Username === operator.username && users[0].IsActive
      && sets.length === 1 && sets[0].Id === operator.permissionSetId, 'NOM_B_FIXTURE_NATIVE_OPERATOR_TARGET_CHANGED');
  }
  const read = () => query('SELECT Id, AssigneeId, PermissionSetId, ExpirationDate, IsActive FROM PermissionSetAssignment'
    + " WHERE PermissionSetId='" + operator.permissionSetId + "' LIMIT 2");
  return {
    async readAssignments(id) {
      check(id === operator.permissionSetId, 'NOM_B_FIXTURE_NATIVE_OPERATOR_WRONG_PERMISSION');
      await verify();
      return read().map(row => ({ id: row.Id, userId: row.AssigneeId, permissionSetId: row.PermissionSetId,
        expiresAt: row.ExpirationDate && new Date(row.ExpirationDate).toISOString(), active: row.IsActive }));
    },
    async grant(input) {
      const expiry = Date.parse(input.expiresAt);
      const time = Date.now();
      check(input.id === operator.id && input.permissionSetId === operator.permissionSetId
        && Number.isFinite(expiry) && expiry > time && expiry - time <= 600_000
        && new Date(expiry).toISOString() === input.expiresAt, 'NOM_B_FIXTURE_NATIVE_OPERATOR_GRANT_REFUSED');
      await verify();
      check(read().length === 0, 'NOM_B_FIXTURE_NATIVE_OPERATOR_ASSIGNMENT_EXISTS');
      const values = 'AssigneeId=' + operator.id + ' PermissionSetId=' + operator.permissionSetId
        + ' ExpirationDate=' + input.expiresAt;
      const result = sf(['data', 'create', 'record', '--sobject', 'PermissionSetAssignment', '--values', values]);
      check(result?.success === true && assignmentId.test(result.id), 'NOM_B_FIXTURE_NATIVE_OPERATOR_GRANT_REQUIRES_READBACK');
      return result.id;
    },
    async revoke(id) {
      check(assignmentId.test(id), 'NOM_B_FIXTURE_NATIVE_OPERATOR_REVOKE_REFUSED');
      await verify();
      const rows = read();
      check(rows.length === 1 && rows[0].Id === id && rows[0].AssigneeId === operator.id
        && rows[0].PermissionSetId === operator.permissionSetId, 'NOM_B_FIXTURE_NATIVE_OPERATOR_REVOKE_TARGET_CHANGED');
      sf(['data', 'delete', 'record', '--sobject', 'PermissionSetAssignment', '--record-id', id]);
    },
  };
}
