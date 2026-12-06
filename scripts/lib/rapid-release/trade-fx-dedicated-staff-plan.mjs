import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, isSha, requireCondition } from './contract.mjs';
import { tradeFxRuntimeActorHash } from './trade-fx-signed-runtime-readiness.mjs';

const production = fcosSalesforceEnvironment('production');
const staff = {
  'accounts@cosulich.com.hk': 'Sales Support',
  'vincent@cosulich.com.hk': 'System Administrator',
};
const [accounts, vincent] = Object.keys(staff);
const entrySet = 'Fcos_Trading_FX_Access';
const amendSet = 'Fcos_Trading_FX_Amend_Access';
const settlementSet = 'Fcos_Trading_FX_Settlement';
const setNames = [entrySet, amendSet, settlementSet];
const plannedGrants = [
  [vincent, entrySet], [vincent, amendSet], [vincent, settlementSet], [accounts, amendSet],
];
const proofError = 'TRADE_FX_DEDICATED_REPORTER_LIVE_PROOF_UNVERIFIED';
const preimageError = 'TRADE_FX_DEDICATED_STAFF_PREIMAGE_UNVERIFIED';
const maximumAgeMs = 15 * 60 * 1000;

const soqlList = values => '(' + values.map(value => "'" + value + "'").join(',') + ')';
const isSalesforceId = (value, prefix) => typeof value === 'string' && value.length === 18
  && /^[A-Za-z0-9]+$/u.test(value) && value.startsWith(prefix);
const assignmentKey = ({ AssigneeId, PermissionSetId }) => AssigneeId + ':' + PermissionSetId;
const byId = (a, b) => a.Id < b.Id ? -1 : Number(a.Id > b.Id);
const isDigestString = value => typeof value === 'string' && isDigest(value);

export const dedicatedTradeFxStaffQueries = Object.freeze({
  organization: "SELECT Id, IsSandbox FROM Organization WHERE Id = '" + production.orgId + "'",
  actors: 'SELECT Id, Username, IsActive, Profile.Name FROM User WHERE Username IN ' + soqlList(Object.keys(staff)),
  sets: 'SELECT Id, Name, IsOwnedByProfile, PermissionsViewAllData, PermissionsModifyAllData'
    + ' FROM PermissionSet WHERE Name IN ' + soqlList(setNames),
  assignments: 'SELECT Id, AssigneeId, PermissionSetId, PermissionSetGroupId, IsActive, ExpirationDate'
    + ' FROM PermissionSetAssignment WHERE PermissionSetGroupId = null AND PermissionSet.Name IN ' + soqlList(setNames),
});

function recent(iso, now) {
  const epoch = typeof iso === 'string' ? Date.parse(iso) : NaN;
  return Number.isSafeInteger(now) && Number.isFinite(epoch) && new Date(epoch).toISOString() === iso
    && epoch <= now && now - epoch <= maximumAgeMs;
}

function records(result) {
  requireCondition(result?.done === true && !result.nextRecordsUrl && Array.isArray(result.records)
    && result.totalSize === result.records.length, preimageError);
  return result.records;
}

export function readDedicatedTradeFxStaffPreimage(snapshot, now, assignmentCount = 3) {
  requireCondition(snapshot?.complete === true && recent(snapshot.observedAt, now), preimageError);
  const organizations = records(snapshot.organization);
  requireCondition(organizations.length === 1 && organizations[0]?.Id === production.orgId
    && organizations[0].IsSandbox === false, preimageError);

  const actors = records(snapshot.actors).map(row => {
    requireCondition(isSalesforceId(row?.Id, '005') && row.IsActive === true
      && Object.hasOwn(staff, row.Username) && row.Profile?.Name === staff[row.Username], preimageError);
    return { Id: row.Id, Username: row.Username, IsActive: row.IsActive, Profile: row.Profile.Name };
  }).sort(byId);
  requireCondition(actors.length === 2 && new Set(actors.map(row => row.Username)).size === 2
    && new Set(actors.map(row => row.Id)).size === 2, preimageError);

  const sets = records(snapshot.sets).map(row => {
    requireCondition(isSalesforceId(row?.Id, '0PS') && setNames.includes(row.Name) && row.IsOwnedByProfile === false
      && row.PermissionsViewAllData === false && row.PermissionsModifyAllData === false, preimageError);
    return { Id: row.Id, Name: row.Name, IsOwnedByProfile: row.IsOwnedByProfile,
      PermissionsViewAllData: row.PermissionsViewAllData, PermissionsModifyAllData: row.PermissionsModifyAllData };
  }).sort(byId);
  const setIds = new Set(sets.map(row => row.Id));
  requireCondition(sets.length === setNames.length && setIds.size === setNames.length
    && new Set(sets.map(row => row.Name)).size === setNames.length, preimageError);

  const assignments = records(snapshot.assignments).map(row => {
    requireCondition(isSalesforceId(row?.Id, '0Pa') && isSalesforceId(row.AssigneeId, '005') && setIds.has(row.PermissionSetId)
      && row.PermissionSetGroupId === null && row.IsActive === true && row.ExpirationDate === null, preimageError);
    return { Id: row.Id, AssigneeId: row.AssigneeId, PermissionSetId: row.PermissionSetId,
      PermissionSetGroupId: row.PermissionSetGroupId, IsActive: row.IsActive, ExpirationDate: row.ExpirationDate };
  }).sort(byId);
  requireCondition(assignments.length === assignmentCount && new Set(assignments.map(row => row.Id)).size === assignmentCount
    && new Set(assignments.map(assignmentKey)).size === assignmentCount, preimageError);
  return { orgId: production.orgId, isSandbox: false, actors, sets, assignments };
}

/**
 * Use the exact receipt digest from the authenticated journal and preimage digest
 * from the protected review. Before any submission, the caller must recheck the
 * live alias and the complete native graph under its durable operation guard.
 */
export function planDedicatedTradeFxStaffGrants({ snapshot, liveReporterProof, expected, now = Date.now() }) {
  requireCondition(typeof expected?.deploymentId === 'string' && /^dpl_[A-Za-z0-9]{1,100}$/u.test(expected.deploymentId)
    && typeof expected.buildId === 'string' && /^[A-Za-z0-9._:-]{1,160}$/u.test(expected.buildId)
    && typeof expected.candidateSha === 'string' && isSha(expected.candidateSha)
    && isDigestString(expected.actorHash) && isDigestString(expected.reporterProofDigest), proofError);
  requireCondition(liveReporterProof?.phase === 'live' && liveReporterProof.orgId === production.orgId
    && liveReporterProof.deploymentId === expected.deploymentId && liveReporterProof.buildId === expected.buildId
    && liveReporterProof.candidateSha === expected.candidateSha && liveReporterProof.actorHash === expected.actorHash
    && liveReporterProof.signedReadVerified === true && liveReporterProof.permissionsReadOnlyVerified === true
    && liveReporterProof.reportReadComplete === true && liveReporterProof.businessWrites === 0
    && recent(liveReporterProof.observedAt, now) && digest(liveReporterProof) === expected.reporterProofDigest, proofError);

  const { preimage, preimageDigest, missing } = previewDedicatedTradeFxStaffGrants({ snapshot, now });
  const staffIds = [...preimage.actors.map(row => row.Id), ...preimage.assignments.map(row => row.AssigneeId)];
  requireCondition(staffIds.every(id => tradeFxRuntimeActorHash(id) !== expected.actorHash), proofError);
  requireCondition(isDigestString(expected.staffPreimageDigest) && preimageDigest === expected.staffPreimageDigest, preimageError);
  const scope = {
    deploymentId: expected.deploymentId,
    candidateSha: expected.candidateSha,
    buildId: expected.buildId,
    reporterProofDigest: expected.reporterProofDigest,
    preimageDigest,
    missingDigest: digest({ kind: 'trade-fx-dedicated-staff-inserts/v1', orgId: production.orgId, assignments: missing }),
    missingCount: missing.length,
  };
  return { scope, preimage, missing };
}

export function previewDedicatedTradeFxStaffGrants({ snapshot, now = Date.now(), allowSatisfied = false }) {
  const assignmentCount = allowSatisfied ? snapshot.assignments?.totalSize : 3;
  requireCondition(Number.isSafeInteger(assignmentCount) && assignmentCount >= 3 && assignmentCount <= 7, preimageError);
  const preimage = readDedicatedTradeFxStaffPreimage(snapshot, now, assignmentCount);
  const preimageDigest = digest({ kind: 'trade-fx-dedicated-staff-preimage/v1', ...preimage });
  const actorIds = new Map(preimage.actors.map(row => [row.Username, row.Id]));
  const permissionSetIds = new Map(preimage.sets.map(row => [row.Name, row.Id]));
  const assignments = new Set(preimage.assignments.map(assignmentKey));
  const accountsId = actorIds.get(accounts);
  const desired = plannedGrants.map(([username, permissionSet]) => ({
    username, permissionSet, AssigneeId: actorIds.get(username), PermissionSetId: permissionSetIds.get(permissionSet),
  }));
  const absent = desired.filter(row => !assignments.has(assignmentKey(row)));
  const missing = absent.map(({ AssigneeId, PermissionSetId }) => ({ AssigneeId, PermissionSetId }));
  requireCondition([entrySet, settlementSet].every(name => assignments.has(
    assignmentKey({ AssigneeId: accountsId, PermissionSetId: permissionSetIds.get(name) })))
    && preimage.assignments.some(row => row.AssigneeId !== accountsId && row.AssigneeId !== actorIds.get(vincent)
      && row.PermissionSetId === permissionSetIds.get(entrySet))
    && assignmentCount + missing.length === 7, preimageError);

  return { preimage, preimageDigest, missing, changes: absent.map(({ username, permissionSet }) => ({ username, permissionSet })) };
}
