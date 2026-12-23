import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceProtectedDeveeRollback, assertPriorDeveeRehearsalClean, rollbackScopeHash } from '../scripts/lib/rapid-release/outlook-devee-rollback-owner.mjs';
import { deveeRollbackMetadata } from '../scripts/lib/rapid-release/outlook-devee-rollback-metadata.mjs';
import { pr542DeveeRehearsal, pr542DeveeRehearsalScopeHash, rollbackOwnerScope } from '../scripts/lib/rapid-release/outlook-devee-wire.mjs';
import { pr542DeveeRehearsalLive } from '../scripts/lib/rapid-release/outlook-devee-rehearsal-baseline.mjs';

test('the GM baseline preserves the hosted and historical cleanup identities', () => {
  assert.notEqual(pr542DeveeRehearsalLive.sha, rollbackOwnerScope.candidateSha);
  assert.notEqual(pr542DeveeRehearsalLive.sha, pr542DeveeRehearsal.applicationSha);
  assert.equal(rollbackScopeHash, 'fc160c8fe77fa4fe21491efaccde5b328d67e5ad0e8b97a6642c95b6d45b2b3a');
  assert.equal(pr542DeveeRehearsal.priorRehearsal.scopeHash, '18e04e1f4167d58406b1c8ba980b3f279b7447492c64d44f31ec8d3b015b4b84');
  assert.notEqual(pr542DeveeRehearsalScopeHash, pr542DeveeRehearsal.priorRehearsal.scopeHash);
});

const rehearsal = 'outlook_devee_rollback_rehearsal';
const installed = {
  payload: {
    event: 'outlook_devee_rollback_metadata.result',
    data: { operationId: rollbackScopeHash + ':install', outcome: 'verified' },
  },
};
const enrollmentIntent = {
  payload: { event: rehearsal + '.intent', data: { operationId: rollbackScopeHash + ':scenario:enroll' } },
};
const setup = (rows, fixtures) => ({
  mode: 'cleanup',
  owner: {
    journal: {
      async read() { return [...rows]; },
      async append(event, data) { rows.push({ payload: { event, data, recordHash: String(rows.length + 1) } }); },
    },
    assertOwner: ({ planHash }) => ({ receiptId: 42, orgId: deveeRollbackMetadata.orgId, planHash, mode: 'cleanup' }),
    async assertFilingOff() {},
  },
  metadata: {},
  archives: { remove: Buffer.from('blocked before metadata submission') },
  fixtures,
});

test('partial enrollment keeps its original intent and refuses cleanup until DEVEE reconciles it', async () => {
  const rows = [installed, enrollmentIntent];
  const calls = [];
  const options = setup(rows, {
    readEnrollment: ({ submitted, inRecovery }) => {
      assert.equal(submitted, undefined);
      assert.equal(inRecovery, true);
      calls.push('observe');
      return { terminal: false };
    },
    cleanup: () => calls.push('cleanup'),
  });
  assert.deepEqual(await advanceProtectedDeveeRollback(options), { state: 'reconcile_enrollment' });
  assert.deepEqual(calls, ['observe']);
  assert.equal(rows.length, 2);
});

test('verified partial enrollment closes the original intent and proceeds to one scoped cleanup', async () => {
  const rows = [installed, enrollmentIntent];
  const calls = [];
  const options = setup(rows, {
    readEnrollment() { calls.push('read original'); return { terminal: true, result: { status: 'partial' } }; },
    cleanup() { calls.push('cleanup submit'); throw Error('uncertain acknowledgement'); },
    readCleanup({ inRecovery }) { calls.push(inRecovery ? 'recover cleanup' : 'read cleanup'); return { terminal: false }; },
  });
  assert.deepEqual(await advanceProtectedDeveeRollback(options), { state: 'reconcile_fixture_cleanup' });
  assert.deepEqual(await advanceProtectedDeveeRollback(options), { state: 'reconcile_fixture_cleanup' });
  assert.deepEqual(calls, ['read original', 'cleanup submit', 'read cleanup', 'recover cleanup']);
  assert.equal(rows.filter(row => row.payload.event === rehearsal + '.intent' && row.payload.data.name === 'fixtures-cleanup').length, 1);
});

test('an interruption before the durable fixture plan verifies the clean pilot without enrolling', async () => {
  const { createRollbackFixtureOperations } = await import('../scripts/lib/rapid-release/outlook-devee-rollback-operations.mjs');
  const pilot = '005HF000006agBlYAI';
  const username = 'fcos-nom-b-filing@cosulich.com.hk.devee';
  const profile = '00e1m000000k0mgAAA';
  const native = {
    verifyIdentity() {},
    query(sql) {
      if (sql.includes('FROM User WHERE')) return [{
        Id: pilot, Username: username, ProfileId: profile, IsActive: false,
        Profile: { Name: 'Minimum Access - API Only Integrations', PermissionsApiEnabled: true,
          PermissionsApiUserOnly: true, PermissionsViewAllData: false, PermissionsModifyAllData: false },
      }];
      if (sql.includes('FROM PermissionSet WHERE')) return [
        { Name: 'FCOS_Nomination_Filing', Id: '0PSHF000001LXRp4AO', PermissionsViewAllData: false, PermissionsModifyAllData: false },
        { Name: 'FCOS_Devee_NomB_Rollback', Id: '0PS000000000002AAA', PermissionsViewAllData: false, PermissionsModifyAllData: false },
      ];
      if (/FROM (?:PermissionSetAssignment|PermissionSetLicenseAssign|AuthSession)/u.test(sql)) return [];
      throw Error('Unexpected native query');
    },
    executeApex() { throw Error('Unexpected native write'); },
  };
  const fixtures = createRollbackFixtureOperations({
    native, planHash: rollbackScopeHash, assertOwner: () => {},
    journal: { read: async () => [enrollmentIntent], append() { throw Error('Unexpected journal write'); } },
  });
  assert.deepEqual(await fixtures.readEnrollment({ cleanupOnly: true }), {
    terminal: true, result: { status: 'not_started' },
  });
});


test('the one successor cannot start if the prior rehearsal has filing evidence or incomplete cleanup', () => {
  const prior = pr542DeveeRehearsal.priorRehearsal;
  const start = { id: prior.startReceipt, payload: { event: rehearsal + '.started',
    data: { applicationSha: pr542DeveeRehearsal.applicationSha } } };
  const cleanup = { id: prior.fixtureCleanupReceipt, payload: { event: rehearsal + '.result',
    data: { operationId: prior.scopeHash + ':scenario:fixtures-cleanup', result: {
      exactFixtureIdsRemoved: true, noResidualFiles: true, noResidualScopes: true, pilotInactive: true,
      noResidualGrants: true, noResidualLicenses: true, noOpenSession: true,
    } } } };
  const removal = { id: prior.metadataRemovalReceipt, payload: { event: 'outlook_devee_rollback_metadata.result',
    recordHash: prior.metadataRemovalHash, data: { operationId: prior.scopeHash + ':remove',
      jobId: prior.metadataRemovalJob, outcome: 'verified' } } };
  const operationId = prior.scopeHash + ':scenario:jwt';
  const jwt = { id: prior.jwtIntentReceipt, payload: { event: rehearsal + '.intent', data: { operationId } } };
  const result = { id: prior.jwtResultReceipt, payload: { event: rehearsal + '.result', recordHash: prior.jwtResultHash,
    data: { operationId, result: { passed: false } } } };
  const complete = [start, jwt, result, cleanup, removal];
  assert.doesNotThrow(() => assertPriorDeveeRehearsalClean(complete));
  assert.throws(() => assertPriorDeveeRehearsalClean([start, jwt, cleanup, removal]), /PREVIOUS_REHEARSAL_CLEANUP_REQUIRED/);
  assert.throws(() => assertPriorDeveeRehearsalClean(complete.slice(0, -1)), /PREVIOUS_REHEARSAL_CLEANUP_REQUIRED/);
  result.payload.data.result.passed = true;
  assert.throws(() => assertPriorDeveeRehearsalClean(complete), /PREVIOUS_REHEARSAL_CLEANUP_REQUIRED/);
  result.payload.data.result.passed = false;
  cleanup.payload.data.result.noResidualGrants = false;
  assert.throws(() => assertPriorDeveeRehearsalClean(complete), /PREVIOUS_REHEARSAL_CLEANUP_REQUIRED/);
});
