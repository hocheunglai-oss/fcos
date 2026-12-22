import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceProtectedDeveeRollback, rollbackScopeHash } from '../scripts/lib/rapid-release/outlook-devee-rollback-owner.mjs';
import { deveeRollbackMetadata } from '../scripts/lib/rapid-release/outlook-devee-rollback-metadata.mjs';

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
