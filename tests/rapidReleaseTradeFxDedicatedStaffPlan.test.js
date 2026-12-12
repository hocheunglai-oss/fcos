import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { createFinanceSalesforceTransport } from '../scripts/salesforce-finance-assignment.mjs';
import { executeTradeFxAssignmentOnly } from '../scripts/lib/rapid-release/trade-fx-assignment-only.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { tradeFxRuntimeActorHash } from '../scripts/lib/rapid-release/trade-fx-signed-runtime-readiness.mjs';
import {
  dedicatedTradeFxStaffQueries, planDedicatedTradeFxStaffGrants, previewDedicatedTradeFxStaffGrants,
} from '../scripts/lib/rapid-release/trade-fx-dedicated-staff-plan.mjs';

const orgId = fcosSalesforceEnvironment('production').orgId;
const timestamp = '2026-12-06T06:00:00.000Z';
const now = Date.parse(timestamp) + 1_000;
const accountsId = '005000000000001AAA';
const vincentId = '005000000000002AAA';
const preexistingTrader = '005000000000003AAA';
const reporter = '005000000000004AAA';
const entryId = '0PS000000000001AAA';
const amendId = '0PS000000000002AAA';
const settlementId = '0PS000000000003AAA';
const proofError = { code: 'TRADE_FX_DEDICATED_REPORTER_LIVE_PROOF_UNVERIFIED' };
const preimageError = { code: 'TRADE_FX_DEDICATED_STAFF_PREIMAGE_UNVERIFIED' };
const result = records => ({ done: true, totalSize: records.length, records });

const activeSet = (Id, Name) => ({
  Id, Name, IsOwnedByProfile: false, PermissionsViewAllData: false, PermissionsModifyAllData: false,
});
const directAssignment = (Id, AssigneeId, PermissionSetId) => ({
  Id, AssigneeId, PermissionSetId, PermissionSetGroupId: null, IsActive: true, ExpirationDate: null,
});

function reviewPreimage(snapshot) {
  const sorted = rows => rows.slice().sort((a, b) => a.Id.localeCompare(b.Id));
  return digest({
    kind: 'trade-fx-dedicated-staff-preimage/v1',
    orgId,
    isSandbox: false,
    actors: sorted(snapshot.actors.records).map(row => ({ ...row, Profile: row.Profile.Name })),
    sets: sorted(snapshot.sets.records),
    assignments: sorted(snapshot.assignments.records),
  });
}

function fixture() {
  const liveReporterProof = {
    phase: 'live',
    deploymentId: 'dpl_reviewed',
    buildId: 'reviewed-build',
    candidateSha: 'a'.repeat(40),
    orgId,
    actorHash: tradeFxRuntimeActorHash(reporter),
    observedAt: timestamp,
    signedReadVerified: true,
    permissionsReadOnlyVerified: true,
    reportReadComplete: true,
    businessWrites: 0,
  };
  const snapshot = {
    observedAt: timestamp,
    complete: true,
    organization: result([{ Id: orgId, IsSandbox: false }]),
    actors: result([
      { Id: accountsId, Username: 'accounts@cosulich.com.hk', IsActive: true, Profile: { Name: 'Sales Support' } },
      { Id: vincentId, Username: 'vincent@cosulich.com.hk', IsActive: true, Profile: { Name: 'System Administrator' } },
    ]),
    sets: result([
      activeSet(entryId, 'Fcos_Trading_FX_Access'),
      activeSet(amendId, 'Fcos_Trading_FX_Amend_Access'),
      activeSet(settlementId, 'Fcos_Trading_FX_Settlement'),
    ]),
    assignments: result([
      directAssignment('0Pa000000000001AAA', preexistingTrader, entryId),
      directAssignment('0Pa000000000002AAA', accountsId, entryId),
      directAssignment('0Pa000000000003AAA', accountsId, settlementId),
    ]),
  };
  const expected = {
    deploymentId: liveReporterProof.deploymentId,
    buildId: liveReporterProof.buildId,
    candidateSha: liveReporterProof.candidateSha,
    actorHash: liveReporterProof.actorHash,
    reporterProofDigest: digest(liveReporterProof),
    staffPreimageDigest: reviewPreimage(snapshot),
  };
  return { liveReporterProof, expected, snapshot, now };
}

test('plans four exact native inserts and binds a reorder-stable full preimage', () => {
  const input = fixture();
  const plan = planDedicatedTradeFxStaffGrants(input);
  assert.deepEqual(plan.missing, [
    { AssigneeId: vincentId, PermissionSetId: entryId },
    { AssigneeId: vincentId, PermissionSetId: amendId },
    { AssigneeId: vincentId, PermissionSetId: settlementId },
    { AssigneeId: accountsId, PermissionSetId: amendId },
  ]);
  assert.equal(plan.preimage.assignments.length, 3);
  assert.equal(plan.scope.missingCount, 4);
  assert.equal(plan.scope.reporterProofDigest, input.expected.reporterProofDigest);
  assert.equal(plan.scope.preimageDigest, input.expected.staffPreimageDigest);
  assert.equal(JSON.stringify(plan.scope).includes(vincentId), false);
  assert.equal(JSON.stringify(plan.scope).includes(accountsId), false);
  assert.equal(JSON.stringify(plan.scope).includes(input.liveReporterProof.actorHash), false);

  for (const type of ['actors', 'sets', 'assignments']) input.snapshot[type].records.reverse();
  input.snapshot.observedAt = new Date(now).toISOString();
  assert.deepEqual(planDedicatedTradeFxStaffGrants(input), plan);
  assert.match(dedicatedTradeFxStaffQueries.assignments, /PermissionSetGroupId = null/u);
  assert.doesNotMatch(dedicatedTradeFxStaffQueries.assignments, /IsActive = true/u);
});

test('rejects a stale, misbound, incomplete, non-read-only or unauthenticated reporter receipt', () => {
  const defects = [
    { phase: 'stage' }, { orgId: '00D000000000001AAA' }, { deploymentId: 'dpl_earlier' },
    { candidateSha: 'b'.repeat(40) }, { buildId: 'earlier-build' }, { actorHash: 'c'.repeat(64) },
    { observedAt: '2026-12-06T05:45:00.000Z' }, { observedAt: '2026-12-06T06:00:01.001Z' },
    { signedReadVerified: false }, { permissionsReadOnlyVerified: undefined },
    { reportReadComplete: false }, { businessWrites: 1 },
  ];
  for (const defect of defects) {
    const input = fixture();
    Object.assign(input.liveReporterProof, defect);
    input.expected.reporterProofDigest = digest(input.liveReporterProof);
    assert.throws(() => planDedicatedTradeFxStaffGrants(input), proofError, JSON.stringify(defect));
  }
  const tampered = fixture();
  tampered.liveReporterProof.observedAt = new Date(now).toISOString();
  assert.throws(() => planDedicatedTradeFxStaffGrants(tampered), proofError);
  assert.throws(() => planDedicatedTradeFxStaffGrants({ ...fixture(), liveReporterProof: null }), proofError);
});

test('rejects either staff account and any existing staff-write grantee as reporter', () => {
  for (const id of [accountsId, vincentId, preexistingTrader]) {
    const input = fixture();
    input.liveReporterProof.actorHash = input.expected.actorHash = tradeFxRuntimeActorHash(id);
    input.expected.reporterProofDigest = digest(input.liveReporterProof);
    assert.throws(() => planDedicatedTradeFxStaffGrants(input), proofError);
  }
});

test('rejects drift, stale native readback, partial pagination and broader grants', () => {
  for (const mutate of [
    input => { input.snapshot.complete = false; },
    input => { input.snapshot.observedAt = '2026-12-06T05:45:00.000Z'; },
    input => { input.snapshot.organization.records[0].Id = '00D000000000001AAA'; },
    input => { input.snapshot.organization.records[0].IsSandbox = true; },
    input => { input.snapshot.actors.records[0].Username = 'other@cosulich.com.hk'; },
    input => { input.snapshot.actors.records[0].IsActive = false; },
    input => { input.snapshot.actors.records[1].Profile.Name = 'Sales Support'; },
    input => { input.snapshot.sets.records[0].PermissionsModifyAllData = true; },
    input => { input.snapshot.sets.records[0].Id = '0PS000000000004AAA'; },
    input => { input.snapshot.assignments.records[0].IsActive = false; },
    input => { input.snapshot.assignments.records[0].ExpirationDate = '2026-12-07'; },
    input => { input.snapshot.assignments.records[0].PermissionSetGroupId = '0PG000000000001AAA'; },
    input => { input.snapshot.assignments.records[0].Id = '0Pa000000000004AAA'; },
    input => { input.snapshot.assignments.done = false; },
    input => { input.snapshot.assignments.nextRecordsUrl = '/services/data/next'; },
    input => { input.snapshot.assignments.totalSize = 4; },
  ]) {
    const input = fixture();
    mutate(input);
    assert.throws(() => planDedicatedTradeFxStaffGrants(input), preimageError);
  }
});

test('rejects drift from the approved three-row graph even if an alternate digest exists', () => {
  const input = fixture();
  input.snapshot.assignments.records[0].AssigneeId = vincentId;
  input.expected.staffPreimageDigest = reviewPreimage(input.snapshot);
  assert.throws(() => planDedicatedTradeFxStaffGrants(input), preimageError);
});

test('checks the live reporter again and reads back the four assignments after one atomic submission', async () => {
  const input = fixture();
  const preimage = structuredClone(input.snapshot);
  let intent;
  let writes = 0;
  let readbacks = 0;
  let reporterChecks = 0;
  const run = {
    expected: input.expected,
    now: () => now,
    verifyReporter: async () => { reporterChecks++; return input.liveReporterProof; },
    readSnapshot: async () => { readbacks++; return input.snapshot; },
    authorize: async scope => assert.equal(scope.preimageDigest, reviewPreimage(preimage)),
    persistIntent: async record => { intent = record; },
    insertAssignments: async (rows, options) => {
      assert.deepEqual(options, { allOrNone: true, expectedOrgId: orgId });
      assert.deepEqual(rows, intent.missing);
      writes++;
      rows.forEach((row, index) => input.snapshot.assignments.records.push(
        directAssignment(`0Pa00000000000${4 + index}AAA`, row.AssigneeId, row.PermissionSetId),
      ));
      input.snapshot.assignments.totalSize += rows.length;
      throw new Error('Lost provider acknowledgment');
    },
    persistResult: async record => assert.equal(record.paymentWrites, 0),
  };
  const verified = await executeTradeFxAssignmentOnly(run);
  assert.equal(writes, 1);
  assert.equal(readbacks, 3);
  assert.equal(reporterChecks, 2);
  assert.equal(verified.added, 4);
  assert.equal(verified.recovered, true);
  assert.deepEqual(previewDedicatedTradeFxStaffGrants({ snapshot: input.snapshot, now, allowSatisfied: true }).changes, []);

  const replay = await executeTradeFxAssignmentOnly({ ...run, priorIntent: intent });
  assert.equal(replay.added, 4);
  assert.equal(writes, 1);

  const stale = structuredClone(intent);
  stale.missing[0].AssigneeId = reporter;
  await assert.rejects(executeTradeFxAssignmentOnly({ ...run, priorIntent: stale }), {
    code: 'TRADE_FX_ASSIGNMENT_ONLY_SCOPE_UNVERIFIED',
  });
  assert.equal(writes, 1);
});

test('sends four assignments as JSON on stdin and checks the raw Salesforce REST results', () => {
  const org = fcosSalesforceEnvironment('production');
  const { missing } = planDedicatedTradeFxStaffGrants(fixture());
  const calls = [];
  const results = missing.map((_, index) => ({ id: `0Pa00000000000${4 + index}AAA`, success: true, errors: [] }));
  const transport = createFinanceSalesforceTransport((command, args, options) => {
    calls.push({ command, args, options });
    if (args[0] === 'org') {
      return JSON.stringify({ status: 0, result: [{
        alias: org.alias, orgId: org.orgId, username: org.username, instanceUrl: org.instanceUrl,
      }] });
    }
    return JSON.stringify(results);
  });
  const scope = { allOrNone: true, expectedOrgId: org.orgId };
  transport.insertAssignments(missing, scope);
  assert.deepEqual(calls.map(({ command, args }) => [command, ...args]), [
    ['sf', 'org', 'list', 'auth', '--json'],
    ['sf', 'api', 'request', 'rest', '/services/data/v67.0/composite/sobjects',
      '--target-org', org.alias, '--method', 'POST', '--body', '-'],
  ]);
  assert.equal(calls[1].options.stdio[0], 'pipe');
  assert.deepEqual(JSON.parse(calls[1].options.input), {
    allOrNone: true,
    records: missing.map(row => ({ attributes: { type: 'PermissionSetAssignment' }, ...row })),
  });

  results[0] = { success: false, errors: [{ statusCode: 'ALL_OR_NONE_OPERATION_ROLLED_BACK' }] };
  assert.throws(() => transport.insertAssignments(missing, scope), { code: 'FINANCE_ASSIGNMENT_NATIVE_BATCH_UNVERIFIED' });
});

test('stops before the durable intent when the reporter identity changes', async () => {
  const input = fixture();
  let checks = 0;
  await assert.rejects(executeTradeFxAssignmentOnly({
    expected: input.expected,
    now: () => now,
    readSnapshot: async () => input.snapshot,
    authorize: async () => {},
    verifyReporter: async () => ++checks === 1 ? input.liveReporterProof : { ...input.liveReporterProof, actorHash: '0'.repeat(64) },
    persistIntent: async () => assert.fail('must not claim submission'),
    insertAssignments: async () => assert.fail('must not write'),
    persistResult: async () => assert.fail('must not complete'),
  }), { code: 'TRADE_FX_ASSIGNMENT_ONLY_SCOPE_UNVERIFIED' });
});
