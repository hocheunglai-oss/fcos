import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { createOutlookNomBNativeActorReadback } from
  '../scripts/lib/rapid-release/outlook-nom-b-fixture-native-readback.mjs';

const target = fcosSalesforceEnvironment('production');
const actor = { id: '005000000000002AAA', username: 'outlook-pilot@example.test' };
const profile = '00e000000000001AAA';
const permission = '0PS000000000001AAA';
const profilePermission = '0PS000000000002AAA';

function native({ broad = false, accounts = false, extraAssignment = false, tunnel = false, openSession = false,
  scope = false, incomplete = false, bridgeAccess = false, rollbackInstalled = false } = {}) {
  const calls = [];
  const run = (_command, args) => {
    assert.deepEqual(args.slice(-3), ['--target-org', target.alias, '--json']);
    calls.push(args[0] + ' ' + args[1]);
    if (args[0] === 'org') {
      return JSON.stringify({ status: 0, result: {
        id: target.orgId, instanceUrl: target.instanceUrl, username: tunnel ? actor.username : target.username,
      } });
    }
    assert.deepEqual(args.slice(0, 2), ['data', 'query']);
    const queryPosition = args.indexOf('--query');
    assert.ok(queryPosition === 2 || queryPosition === 3 && args[2] === '--use-tooling-api');
    const soql = args[queryPosition+1];
    const direct = { PermissionSetId: permission, PermissionSet: { Name: 'FCOS_Nomination_Filing',
      IsOwnedByProfile: false }, PermissionSetGroupId: null };
    const rows = [
      [/FROM Organization/u, [{ Id: target.orgId, IsSandbox: false }]],
      [/FROM User WHERE/u, [{ Id: actor.id, Username: actor.username, IsActive: true, ProfileId: profile,
        Profile: { Name: 'Minimum Access - API Only Integrations' } }]],
      [/FROM PermissionSetAssignment/u, extraAssignment ? [direct, direct] : [direct]],
      [/FROM PermissionSet WHERE IsOwnedByProfile/u, [{ Id: profilePermission }]],
      [/PermissionsModifyAllData/u, broad ? [{ Id: permission }] : []],
      [/FROM ObjectPermissions/u, accounts ? [{ Id: 'row' }] : []],
      [/FROM FCOS_NomB_Pilot_Scope__/u, scope ? [{ Id: 'row' }] : []],
      [/FROM AuthSession/u, openSession ? [{ Id: 'row' }] : []],
      [/FROM ApexClass/u, [{Id:'01p000000000001AAA',Name:'FCOSNominationFilingRest'},
        ...(rollbackInstalled ? [{Id:'01p000000000002AAA',Name:'FCOSNomBLiveRollback'}] : [])]],
      [/FROM SetupEntityAccess/u, bridgeAccess ? [{Id:'access'}] : []],
    ].find(([selector]) => selector.test(soql))?.[1];
    assert.ok(rows);
    return JSON.stringify({ status: 0, result: { records: rows, totalSize: rows.length, done: !incomplete } });
  };
  return { calls, read: createOutlookNomBNativeActorReadback({ command: 'sf', env: {}, actor, run }) };
}

test('native scope read verifies the dedicated actor and makes only pinned Salesforce reads', () => {
  const h = native();
  assert.deepEqual(h.read(), { org: target.orgId, actor: actor.id, actorHasAccountAccess: false,
    pilotGrants: 0, actorSessions: 0 });
  assert.deepEqual([...new Set(h.calls)], ['org display', 'data query']);
});

test('native readback reports broad Account access, sessions and pilot grants as open', () => {
  for (const access of [{ broad: true }, { accounts: true }]) {
    const h = native({ ...access, openSession: true, scope: true });
    assert.deepEqual(h.read(), { org: target.orgId, actor: actor.id, actorHasAccountAccess: true,
      pilotGrants: 1, actorSessions: 1 });
  }
});

test('native readback rejects an unexpected grant, incomplete query or wrong operator', () => {
  assert.throws(native({ extraAssignment: true }).read, /NOM_B_NATIVE_ACTOR_PERMISSION_INVENTORY_CHANGED/u);
  assert.throws(native({ incomplete: true }).read, /NOM_B_NATIVE_ACTOR_READ_INCOMPLETE/u);
  assert.throws(native({ tunnel: true }).read, /NOM_B_NATIVE_ACTOR_WRONG_ORG/u);
});

test('rollback preflight distinguishes the installed rollback wrapper from direct committing bridge access', () => {
  const open = native({ bridgeAccess:true }).read({ inspectRollback:true });
  assert.equal(open.directBridgeClassAccess,true);
  assert.equal(open.liveRollbackClassInstalled,false);
  assert.equal(open.pilotGrants,0);
  const isolated = native({ rollbackInstalled:true }).read({ inspectRollback:true });
  assert.equal(isolated.directBridgeClassAccess,false);
  assert.equal(isolated.liveRollbackClassInstalled,true);
});
