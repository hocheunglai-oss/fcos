import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const permissionSetRoles = Object.freeze({
  Fcos_Trading_FX_Access: 'entry',
  Fcos_Trading_FX_Settlement: 'settlement',
});

export const tradeFxStaffAccessQuery = 'SELECT AssigneeId, PermissionSet.Name FROM PermissionSetAssignment'
  + " WHERE Assignee.IsActive = true AND IsActive = true AND PermissionSetGroupId = null AND PermissionSet.Name IN ("
  + Object.keys(permissionSetRoles).map(name => "'" + name + "'").join(',') + ')';

/** Bind reviewed staff without publishing their Salesforce user IDs. */
export function bindTradeFxStaffAccess(roster) {
  assert.ok(Array.isArray(roster));
  const checked = roster.map(row => {
    assert.deepEqual(Object.keys(row).sort(), ['actorId', 'role']);
    assert.match(row.actorId, /^005[a-zA-Z0-9]{15}$/u);
    assert.ok(row.role === 'entry' || row.role === 'settlement');
    return row.role + ':' + row.actorId;
  }).sort();
  assert.equal(new Set(checked).size, checked.length);
  assert.ok(checked.some(item => item.startsWith('entry:')) && checked.some(item => item.startsWith('settlement:')));
  return createHash('sha256').update(JSON.stringify(['fcos-eur-hkd-staff-access/v1', checked])).digest('hex');
}

export function verifyTradeFxStaffAccess(result, expectedDigest) {
  try {
    assert.match(expectedDigest, /^[a-f0-9]{64}$/u);
    assert.ok(result?.done === true && !result.nextRecordsUrl && Array.isArray(result.records)
      && result.totalSize === result.records.length);
    const assignments = result.records.map(row => ({
      actorId: row.AssigneeId,
      role: permissionSetRoles[row.PermissionSet?.Name],
    }));
    assert.equal(bindTradeFxStaffAccess(assignments), expectedDigest);
    return { staffAccessDigest: expectedDigest, activeDirectGrants: assignments.length, businessWrites: 0 };
  } catch {
    throw Object.assign(new Error('TRADE_FX_STAFF_ACCESS_UNVERIFIED'), { code: 'TRADE_FX_STAFF_ACCESS_UNVERIFIED' });
  }
}
