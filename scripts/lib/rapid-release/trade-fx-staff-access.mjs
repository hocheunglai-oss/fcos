import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const permissionSetRoles = Object.freeze({
  Fcos_Trading_FX_Access: 'entry',
  Fcos_Trading_FX_Settlement: 'settlement',
});
const assignmentSets = Object.keys(permissionSetRoles);
const checksum = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export const tradeFxStaffAccessQuery = 'SELECT AssigneeId, PermissionSet.Name FROM PermissionSetAssignment'
  + " WHERE Assignee.IsActive = true AND IsActive = true AND PermissionSetGroupId = null AND PermissionSet.Name IN ("
  + assignmentSets.map(name => "'" + name + "'").join(',') + ')';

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
  return checksum(['fcos-eur-hkd-staff-access/v1', checked]);
}

function completeRecords(result) {
  assert.ok(result?.done === true && !result.nextRecordsUrl && Array.isArray(result.records)
    && result.totalSize === result.records.length);
  return result.records;
}

export function verifyTradeFxStaffAccess(result, expectedDigest) {
  try {
    assert.match(expectedDigest, /^[a-f0-9]{64}$/u);
    const assignments = completeRecords(result).map(row => ({
      actorId: row.AssigneeId,
      role: permissionSetRoles[row.PermissionSet?.Name],
    }));
    assert.equal(bindTradeFxStaffAccess(assignments), expectedDigest);
    return { staffAccessDigest: expectedDigest, activeDirectGrants: assignments.length, businessWrites: 0 };
  } catch {
    throw Object.assign(new Error('TRADE_FX_STAFF_ACCESS_UNVERIFIED'), { code: 'TRADE_FX_STAFF_ACCESS_UNVERIFIED' });
  }
}

export function planTradeFxStaffGrants({ roster, manifest, query }) {
  try {
    assert.equal(bindTradeFxStaffAccess(roster), manifest.staffAccessDigest);
    const actorIds = [...new Set(roster.map(row => row.actorId))].sort();
    assert.ok(actorIds.every(id => createHash('sha256').update(id.slice(0,15)).digest('hex') !== manifest.reportingActorHash));
    const inList = values => '(' + values.map(value => "'" + value + "'").join(',') + ')';
    const actors = completeRecords(query('SELECT Id FROM User WHERE IsActive = true AND Id IN ' + inList(actorIds)));
    assert.deepEqual(actors.map(row => row.Id).sort(), actorIds);
    const nativeSets = completeRecords(query('SELECT Id, Name, IsOwnedByProfile, PermissionsViewAllData, PermissionsModifyAllData'
      + ' FROM PermissionSet WHERE Name IN ' + inList(assignmentSets)));
    assert.deepEqual(nativeSets.map(row => row.Name).sort(), [...assignmentSets].sort());
    for (const row of nativeSets) {
      assert.match(row.Id, /^0PS[a-zA-Z0-9]{15}$/u);
      assert.deepEqual([row.IsOwnedByProfile,row.PermissionsViewAllData,row.PermissionsModifyAllData],[false,false,false]);
    }
    const setIds = nativeSets.map(row => row.Id).sort();
    assert.equal(new Set(setIds).size, setIds.length);
    const wanted = new Map(roster.map(({actorId,role}) => {
      const set = nativeSets.find(row => permissionSetRoles[row.Name] === role);
      return [actorId+':'+set.Id,{AssigneeId:actorId,PermissionSetId:set.Id}];
    }));
    const direct = completeRecords(query('SELECT AssigneeId, PermissionSetId, IsActive FROM PermissionSetAssignment'
      + ' WHERE PermissionSetGroupId = null AND Assignee.IsActive = true AND PermissionSetId IN ' + inList(setIds)));
    for (const row of direct) {
      // Inactive assignments for an active user can collide with a create.
      assert.equal(row.IsActive,true);
      assert.ok(wanted.delete(row.AssigneeId+':'+row.PermissionSetId));
    }
    const missing = [...wanted.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,row])=>row);
    assert.ok(missing.length <= 200);
    const scope = { setDigest: checksum(nativeSets.map(row=>[row.Name,row.Id]).sort()),
      missingDigest:checksum(missing), missingCount:missing.length };
    return { scope, missing };
  } catch {
    throw Object.assign(new Error('TRADE_FX_STAFF_GRANT_PLAN_UNVERIFIED'), { code:'TRADE_FX_STAFF_GRANT_PLAN_UNVERIFIED' });
  }
}

export function buildTradeFxStaffGrantApex(orgId, missing) {
  assert.match(orgId,/^00D[a-zA-Z0-9]{15}$/u);
  assert.ok(missing.length>0 && missing.length<=200);
  const records=missing.map(({AssigneeId,PermissionSetId})=>{
    assert.match(AssigneeId,/^005[a-zA-Z0-9]{15}$/u);
    assert.match(PermissionSetId,/^0PS[a-zA-Z0-9]{15}$/u);
    return "new PermissionSetAssignment(AssigneeId=(Id)'"+AssigneeId+"',PermissionSetId=(Id)'"+PermissionSetId+"')";
  }).join(',\n  ');
  return `
Id orgId=UserInfo.getOrganizationId();
System.assertEquals((Id)'${orgId}',orgId);
System.assertEquals(false,[SELECT IsSandbox FROM Organization WHERE Id=:orgId].IsSandbox);
List<SObject> settings=Database.queryWithBinds(
    'SELECT Enabled__c, Cash_Enabled__c, Valuation_V2_Enabled__c, Valuation_V2_Entry_Enabled__c FROM Fcos_Trading_FX_Setting__c WHERE SetupOwnerId=:ownerId LIMIT 2',
    new Map<String,Object>{'ownerId'=>orgId},AccessLevel.USER_MODE);
System.assert(settings.size()<=1);
if(!settings.isEmpty()) {
    for(String flag:new List<String>{'Enabled__c','Cash_Enabled__c','Valuation_V2_Enabled__c','Valuation_V2_Entry_Enabled__c'}) {
        System.assertEquals(false,settings[0].get(flag));
    }
}
List<PermissionSetAssignment> records=new List<PermissionSetAssignment>{
  ${records}
};
List<Database.SaveResult> results=Database.insert(records,true,AccessLevel.USER_MODE);
System.assertEquals(records.size(),results.size());
for(Database.SaveResult result:results) System.assert(result.isSuccess());
System.debug(LoggingLevel.ERROR,'FCOS_TRADE_FX_STAFF_GRANTS_APPLIED='+records.size());
`;
}
