import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { outlookDeveePilotAccessCompileProbe, runOutlookDeveePilotAccessPhase } from '../scripts/lib/rapid-release/outlook-devee-pilot-access.mjs';

import { lockOutlookDeveePilot } from '../scripts/lib/rapid-release/outlook-devee-pilot-owner.mjs';

const org = fcosSalesforceEnvironment('devee');
const actor = '005HF000006ZAaXYAW';
const name = 'fcos-outlook-pilot@cosulich.com.hk.devee';
const sets = [
  { Id: '0PSHF000001LXRp4AO', Name: 'FCOS_Nomination_Filing' },
  { Id: '0PSHF000001dBuH4AU', Name: 'FCOS_Outlook_DEVEE_NomB_App_Access' },
  { Id: '0PSHF000001dBuH5AU', Name: 'FCOS_Outlook_Pilot_Test_Data' },
];
const fixturePlan = { hash: digest('plan'), orgId: org.orgId, previousBridge: digest('prior'),
  installedBridge: digest('bridge'), removal: ['scoped-class', 'scoped-object', 'scoped-permissions'] };
const expiry = 100_000;
const event = (records, kind) => records.filter(r => r.payload.event === kind);

function harness() {
  let clock = 90_000;
  const state = { active: false, marker: null, bridge: false, assignments: [], scope: false, assignmentWrites: 0, uncertain: false, terminal: false };
  const rows = [];
  const journal = { read: async () => [...rows], append: async (type, data, options) => {
    assert.equal(options.expectedPreviousHash, rows.at(-1)?.payload.recordHash ?? null);
    const payload = { event: type, data, recordHash: digest({ type, data }) };
    const record = { id: rows.length + 1, payload };
    rows.push(record);
    return record;
  }};
  const native = {
    verifyIdentity: target => assert.equal(target.orgId, org.orgId),
    readInventory: () => ({ orgId: org.orgId, isSandbox: true,
      bridgeDigest: state.bridge ? fixturePlan.installedBridge : fixturePlan.previousBridge,
      temporaryPresent: state.bridge ? fixturePlan.removal : [] }),
    query: soql => {
      if (soql.includes('FROM User WHERE')) return [{ Id: actor, Username: name, IsActive: state.active, AboutMe: state.marker, ProfileId: '00e1m000000k0mgAAA',
        Profile: { Name: 'Minimum Access - API Only Integrations', PermissionsApiEnabled: true, PermissionsApiUserOnly: true,
          PermissionsViewAllData: false, PermissionsModifyAllData: false } }];
      if (soql.includes('FROM PermissionSet WHERE')) return sets.slice(0, state.bridge ? 3 : 2).map(set => ({ ...set,
        PermissionsViewAllData: false, PermissionsModifyAllData: false }));
      if (soql.includes('FROM PermissionSetAssignment') && soql.includes('WHERE AssigneeId=')) return state.assignments;
      if (soql.includes('WHERE PermissionSetId=')) return state.assignments.filter(row => row.PermissionSetId === sets[2].Id);
      if (soql.includes('FROM FCOS_Outlook_Pilot_Scope__c')) return state.scope ? [{ Id: 'scope' }] : [];
      throw Error(soql);
    },
    runPilotAccessApex: async (target, text) => {
      assert.equal(target.orgId, org.orgId);
      assert.doesNotMatch(text, /FOR UPDATE/);
      state.assignmentWrites++;
      if (state.uncertain) throw Error('response lost');
      if (state.terminal) return 'rolled-back';
      const nextMarker = text.match(/updateUserOptions.AboutMe = '(FCOS-OUTLOOK-DEVEE-[a-f0-9]{64})';/)?.[1] ?? null;
      if (text.includes('new List<PermissionSetAssignment>')) {
        state.active = true;
        state.assignments = sets.slice(0, 2).map((set, index) => assignment(set, index + 1));
      } else if (text.includes('updateUserOptions.IsActive = false')) {
        assert.match(text, /scope still armed/);
        state.active = false;
        state.assignments = [];
      } else state.assignments.push(assignment(sets[2], 3));
      state.marker = nextMarker;
      if (state.loseCommittedAck) throw Error('response lost after commit');
      return 'committed';
    },
  };
  const run = (phase, options = {}) => runOutlookDeveePilotAccessPhase({ phase, fixtureReceiptId: 42, fixturePlan, native, journal,
    mailboxReadiness: { receiptId: 43, digest: digest('verified mailbox') }, assertOwner: async () => digest('protected owner'),
    fixture: { orgId: org.orgId, pilotId: actor, pilotWasActive: false, seatId: null, cleanupPrepared: true,
      planHash: fixturePlan.hash, expiresAt: expiry }, now: () => clock, ...options });
  return { state, rows, run, expire: () => { clock = expiry + 1; } };
}

function assignment(set, index) {
  return { Id: '0Pa00000000000' + index + 'AAA', PermissionSetId: set.Id, PermissionSetGroupId: null, IsActive: true };
}

test('exact activation, grant and expired cleanup use owned assignment IDs and close the access fence', async () => {
  const { state, run, rows, expire } = harness();
  await run('activate');
  state.bridge = true;
  await run('grant-test-data');
  assert.equal(state.assignments.length, 3);
  expire();
  const done = await run('cleanup');
  assert.equal(state.active, false);
  assert.deepEqual(state.assignments, []);
  assert.equal((await run('cleanup')).id, done.id);
  assert.equal(state.assignmentWrites, 3);
  assert.equal(event(rows, 'outlook_devee_pilot_access_window.intent').length, 1);
  assert.equal(event(rows, 'outlook_devee_pilot_access_window.result').length, 1);
});

test('rejects mismatched identity, missing mailbox proof and expired activation before journal or provider writes', async () => {
  const { state, rows, run, expire } = harness();
  await assert.rejects(run('activate', { fixture: { orgId: 'production' } }), /PLAN_MISMATCH/);
  await assert.rejects(run('activate', { mailboxReadiness: null }), /MAILBOX_REQUIRED/);
  expire();
  await assert.rejects(run('activate'), /WINDOW_REQUIRED/);
  assert.equal(state.assignmentWrites, 0);
  assert.deepEqual(rows, []);
});

test('can clean exact base assignments if bridge installation never completes', async () => {
  const { state, run } = harness();
  await run('activate');
  await run('cleanup');
  assert.equal(state.active, false);
  assert.equal(state.assignmentWrites, 2);
});

test('cleanup refuses an armed scope and refuses to delete unowned assignments', async () => {
  const { state, run } = harness();
  await run('activate');
  state.bridge = true;
  state.scope = true;
  await assert.rejects(run('cleanup'), /SCOPE_PRESENT/);
  state.scope = false;
  state.assignments.push(assignment(sets[2], 3));
  await assert.rejects(run('cleanup'), /OWNED_ASSIGNMENT_MISMATCH/);
  assert.equal(state.assignmentWrites, 1);
});

test('a lost provider outcome is retained as one intent and does not permit resubmission', async () => {
  const { state, run, rows } = harness();
  state.uncertain = true;
  await assert.rejects(run('activate'), /response lost/);
  await assert.rejects(run('activate'), /ORIGINAL_OPERATION_UNKNOWN/);
  await assert.rejects(run('cleanup'), /ORIGINAL_OPERATION_UNKNOWN/);
  assert.equal(state.assignmentWrites, 1);
  assert.equal(event(rows, 'outlook_devee_pilot_access_window.result').length, 0);
});

test('each native compile probe encloses every transaction statement in the test-only branch', () => {
  for (const phase of ['activate', 'grant-test-data', 'cleanup']) {
    const probe = outlookDeveePilotAccessCompileProbe(phase);
    assert.match(probe, /^if \(Test\.isRunningTest\(\)\) \{\n/);
    assert.ok(probe.endsWith('\n}\n'));
    assert.match(probe, /Pilot access: wrong organization/);
  }
});

test('terminal grant rejection is recorded only with an unchanged preimage and allows base access cleanup', async () => {
  const { state, run, rows } = harness();
  await run('activate');
  state.bridge = true;
  state.terminal = true;
  await assert.rejects(run('grant-test-data'), /NATIVE_REJECTED_NO_EFFECT/);
  assert.equal(rows.at(-1).payload.data.outcome, 'no-effect');
  state.terminal = false;
  await run('cleanup');
  assert.deepEqual(state.assignments, []);
  assert.equal(state.active, false);
});

test('lost committed grant is reconciled by its same-transaction pilot marker before cleanup', async () => {
  const { state, run, rows } = harness();
  await run('activate');
  state.bridge = true;
  state.loseCommittedAck = true;
  await assert.rejects(run('grant-test-data'), /response lost after commit/);
  state.loseCommittedAck = false;
  await run('cleanup');
  assert.equal(state.active, false);
  assert.equal(state.marker, null);
  assert.equal(state.assignmentWrites, 3);
  assert.ok(rows.some(row => row.payload.data.recovered === true && row.payload.data.phase === 'grant-test-data'));
});

test('protected workflow and Outlook owner use an exclusive DEVEE-specific lock and reject contention', async () => {
  const query = async (sql, parameters) => {
    assert.match(sql, /pg_try_advisory_xact_lock\(/);
    assert.deepEqual(parameters, ['fcos-outlook-devee-pilot-v1', org.orgId]);
    return { rows: [{ acquired: false }] };
  };
  await assert.rejects(lockOutlookDeveePilot({ query }), /ALREADY_RUNNING/);
});
