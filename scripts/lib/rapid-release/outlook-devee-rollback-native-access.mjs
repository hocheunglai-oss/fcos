import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';

const org = fcosSalesforceEnvironment('devee');
const actor = '005HF000006agBlYAI';
const psl = '0PL1m00000074cQGAQ';
const legacyNames = ['FCOS_Nomination_Filing', 'FCOS_Devee_NomB_Rollback'];
const revisionOnly = c => c?.mode === 'revision-rollback-only';
const permissionNames = c => revisionOnly(c) ? ['FCOS_NomB_Rollback_Only'] : legacyNames;
const id = (v, prefix) => typeof v === 'string' && /^[a-zA-Z0-9]{18}$/.test(v) && v.startsWith(prefix);
const literal = s => { check(typeof s === 'string' && /^[a-zA-Z0-9@._+-]+$/.test(s), 'ROLLBACK_ACCESS_BAD_CONFIG'); return s; };
const equal = (a,b) => digest(a) === digest(b);
function validate(c) {
  const names = permissionNames(c);
  const expires = Date.parse(c?.expiresAt);
  check(c && id(c.profileId, '00e') && literal(c.username) && Array.isArray(c.sets) && c.sets.length === names.length
    && c.sets.every((s,i) => s.name === names[i] && id(s.id, '0PS'))
    && new Set(c.sets.map(s => s.id)).size === names.length
    && (revisionOnly(c) ? c.username === 'fcos-nom-b-filing@cosulich.com.hk.devee'
      && Number.isFinite(expires) && new Date(expires).toISOString() === c.expiresAt : c.mode === undefined),
  'ROLLBACK_ACCESS_BAD_CONFIG');
}
const sorted = a => a.sort((x,y) => x.id.localeCompare(y.id));
export async function readRollbackPilotAccess(native, config, now = Date.now()) {
  validate(config);
  const names = permissionNames(config);
  await native.verifyIdentity(org);
  const q = async s => { const r = await native.query(s); check(Array.isArray(r), 'ROLLBACK_ACCESS_BAD_READ'); return r; };
  const users = await q(`SELECT Id,Username,IsActive,ProfileId,Profile.Name,Profile.PermissionsApiEnabled,Profile.PermissionsApiUserOnly,Profile.PermissionsViewAllData,Profile.PermissionsModifyAllData FROM User WHERE Id='${actor}'`);
  const u = users[0];
  check(users.length === 1 && u.Id === actor && u.Username === config.username && u.ProfileId === config.profileId
    && u.Profile?.Name === 'Minimum Access - API Only Integrations' && u.Profile.PermissionsApiEnabled === true
    && u.Profile.PermissionsApiUserOnly === true && u.Profile.PermissionsViewAllData === false
    && u.Profile.PermissionsModifyAllData === false && typeof u.IsActive === 'boolean', 'ROLLBACK_ACCESS_USER_MISMATCH');
  const sets = await q(`SELECT Id,Name,PermissionsViewAllData,PermissionsModifyAllData FROM PermissionSet WHERE Name IN ('${names.join("','")}')`);
  check(sets.length === names.length && config.sets.every(s => sets.some(r => r.Id === s.id && r.Name === s.name
    && r.PermissionsViewAllData === false && r.PermissionsModifyAllData === false)), 'ROLLBACK_ACCESS_SET_MISMATCH');
  const rows = await q(`SELECT Id,PermissionSetId,PermissionSetGroupId,IsActive${revisionOnly(config) ? ',ExpirationDate' : ''} FROM PermissionSetAssignment WHERE AssigneeId='${actor}' AND (PermissionSet.IsOwnedByProfile=false OR PermissionSetGroupId!=null)`);
  check(rows.every(r => id(r.Id,'0Pa') && config.sets.some(s => s.id === r.PermissionSetId) && r.PermissionSetGroupId === null && (revisionOnly(config)
      ? Date.parse(r.ExpirationDate) === Date.parse(config.expiresAt)
        && (r.IsActive === true || r.IsActive === false && now >= Date.parse(config.expiresAt))
      : r.IsActive === true))
    && new Set(rows.map(r => r.Id)).size === rows.length && new Set(rows.map(r => r.PermissionSetId)).size === rows.length, 'ROLLBACK_ACCESS_EXTRANEOUS_ASSIGNMENT');
  const licenses = await q(`SELECT Id,AssigneeId,PermissionSetLicenseId FROM PermissionSetLicenseAssign WHERE AssigneeId='${actor}'`);
  check(licenses.every(r => id(r.Id,'2LA') && r.AssigneeId === actor && r.PermissionSetLicenseId === psl)
    && licenses.length <= 1, 'ROLLBACK_ACCESS_EXTRANEOUS_LICENSE');
  const sessions = await q(`SELECT Id,UsersId FROM AuthSession WHERE UsersId='${actor}'`);
  check(sessions.every(r => id(r.Id,'0Ak') && r.UsersId === actor) && new Set(sessions.map(r=>r.Id)).size === sessions.length, 'ROLLBACK_ACCESS_SESSION_MISMATCH');
  return { active: u.IsActive, assignments: sorted(rows.map(r => ({ id:r.Id, permissionSetId:r.PermissionSetId,
      ...(revisionOnly(config) ? { expiresAt: new Date(r.ExpirationDate).toISOString() } : {}) }))),
    licenses: sorted(licenses.map(r => ({ id:r.Id, permissionSetLicenseId:r.PermissionSetLicenseId }))),
    sessions: sorted(sessions.map(r => ({id:r.Id}))) };
}
const baseline = s => !s.active && s.assignments.length === 0 && s.licenses.length === 0 && s.sessions.length === 0;
const enrolled = (s,c) => s.active && s.assignments.length === c.sets.length && c.sets.every(x => s.assignments.some(a=>a.permissionSetId===x.id)) && s.licenses.length === 1 && s.licenses[0].permissionSetLicenseId === psl;
export function isExpiredRevisionPilotResidue(state, config, original, now = Date.now()) {
  return revisionOnly(config) && now >= Date.parse(config.expiresAt) && state.active === true
    && enrolled(original, config) && original.sessions.length === 0 && state.sessions.length === 0
    && original.assignments.every(row => row.expiresAt === config.expiresAt)
    && equal(state.licenses, original.licenses)
    && (state.assignments.length === 0 || equal(state.assignments, original.assignments));
}

export async function revokeExpiredRevisionPilotAccess({ native, config, original, expected, now = Date.now }) {
  validate(config);
  const before = await readRollbackPilotAccess(native, config, now());
  check(equal(before, expected) && isExpiredRevisionPilotResidue(before, config, original, now()), 'ROLLBACK_ACCESS_EXPIRED_PREIMAGE_MISMATCH');
  // Salesforce may have already deleted the expired assignment. The Apex
  // transaction verifies the remaining license and active user atomically.
  await native.executeApex(sourceFor('revoke', config, before));
  const after = await readRollbackPilotAccess(native, config, now());
  check(baseline(after), 'ROLLBACK_ACCESS_POSTIMAGE_MISMATCH');
  return after;
}
function sourceFor(phase, c, state) {
  const active = phase === 'enroll';
  const names = permissionNames(c);
  const lease = revisionOnly(c) ? Date.parse(c.expiresAt) : null;
  const validAssignment = lease === null ? 'a.IsActive' : `a.ExpirationDate != null && a.ExpirationDate.getTime()==${lease}L
    && (a.IsActive || Datetime.now().getTime() >= ${lease}L)`;
  const expiryField = lease === null ? '' : ',ExpirationDate';
  const assignmentExpiry = lease === null ? '' : `,ExpirationDate=Datetime.newInstance(${lease}L)`;
  const expectedAssignments = state.assignments.map(a => `System.assertEquals(Id.valueOf('${a.permissionSetId}'), byId.get(Id.valueOf('${a.id}')));`).join('\n');
  const expectedLicenses = state.licenses.map(a => `System.assertEquals(Id.valueOf('${a.permissionSetLicenseId}'), licenseById.get(Id.valueOf('${a.id}')));`).join('\n');
  const setChecks = c.sets.map(s => `System.assertEquals(Id.valueOf('${s.id}'), setIds.get('${s.name}'));`).join('\n');
  const effect = active ? `${lease === null ? '' : `System.assert(Datetime.now().getTime() < ${lease}L
    && ${lease}L-Datetime.now().getTime() <= 600000L);`}
UserLicense ul = [SELECT TotalLicenses,UsedLicenses FROM UserLicense WHERE Name='Salesforce Integration' LIMIT 1];
System.assert(ul.TotalLicenses > ul.UsedLicenses);
PermissionSetLicense pl = [SELECT Id,DeveloperName,MasterLabel,Status,TotalLicenses,UsedLicenses FROM PermissionSetLicense WHERE Id='${psl}'];
System.assertEquals('SalesforceAPIIntegrationPsl',pl.DeveloperName); System.assertEquals('Salesforce API Integration',pl.MasterLabel);
System.assertEquals('Active',pl.Status); System.assert(pl.TotalLicenses > pl.UsedLicenses);
pilot.IsActive=true; pilot.setOptions(opts); update pilot;
insert new PermissionSetLicenseAssign(AssigneeId=pilot.Id,PermissionSetLicenseId=pl.Id);
insert new List<PermissionSetAssignment>{${c.sets.map(s=>`new PermissionSetAssignment(AssigneeId=pilot.Id,PermissionSetId=Id.valueOf('${s.id}')${assignmentExpiry})`).join(',')}};`
  : `delete assignments; delete licenses; pilot.IsActive=false; pilot.setOptions(opts); update pilot;`;
  return `System.assertEquals(Id.valueOf('${org.orgId}'),UserInfo.getOrganizationId());
System.assertEquals('${org.username}',UserInfo.getUserName()); System.assert([SELECT IsSandbox FROM Organization LIMIT 1].IsSandbox);
User pilot=[SELECT Id,Username,IsActive,ProfileId,Profile.Name,Profile.PermissionsApiEnabled,Profile.PermissionsApiUserOnly,Profile.PermissionsViewAllData,Profile.PermissionsModifyAllData FROM User WHERE Id='${actor}'];
System.assertEquals('${c.username}',pilot.Username); System.assertEquals(Id.valueOf('${c.profileId}'),pilot.ProfileId);
System.assertEquals('Minimum Access - API Only Integrations',pilot.Profile.Name);
System.assert(pilot.Profile.PermissionsApiEnabled && pilot.Profile.PermissionsApiUserOnly && !pilot.Profile.PermissionsViewAllData && !pilot.Profile.PermissionsModifyAllData);
System.assertEquals(${!active},pilot.IsActive);
Map<String,Id> setIds=new Map<String,Id>(); for(PermissionSet p:[SELECT Id,Name,PermissionsViewAllData,PermissionsModifyAllData FROM PermissionSet WHERE Name IN ('${names.join("','")}')]) { System.assert(!p.PermissionsViewAllData && !p.PermissionsModifyAllData && !setIds.containsKey(p.Name)); setIds.put(p.Name,p.Id); }
System.assertEquals(${names.length},setIds.size()); ${setChecks}
List<PermissionSetAssignment> assignments=[SELECT Id,PermissionSetId,PermissionSetGroupId,IsActive${expiryField} FROM PermissionSetAssignment WHERE AssigneeId=:pilot.Id AND (PermissionSet.IsOwnedByProfile=false OR PermissionSetGroupId!=null)];
Map<Id,Id> byId=new Map<Id,Id>(); for(PermissionSetAssignment a:assignments){System.assert(${validAssignment} && a.PermissionSetGroupId==null); byId.put(a.Id,a.PermissionSetId);} System.assertEquals(${state.assignments.length},byId.size()); ${expectedAssignments}
List<PermissionSetLicenseAssign> licenses=[SELECT Id,PermissionSetLicenseId FROM PermissionSetLicenseAssign WHERE AssigneeId=:pilot.Id];
Map<Id,Id> licenseById=new Map<Id,Id>(); for(PermissionSetLicenseAssign a:licenses) licenseById.put(a.Id,a.PermissionSetLicenseId); System.assertEquals(${state.licenses.length},licenseById.size()); ${expectedLicenses}
System.assertEquals(0,[SELECT count() FROM AuthSession WHERE UsersId=:pilot.Id]);
Database.DMLOptions opts=new Database.DMLOptions(); opts.EmailHeader.triggerUserEmail=false; opts.EmailHeader.triggerAutoResponseEmail=false; opts.EmailHeader.triggerOtherEmail=false;
Integer emails=Limits.getEmailInvocations(); ${effect}
User post=[SELECT IsActive FROM User WHERE Id=:pilot.Id]; System.assertEquals(${active},post.IsActive);
List<PermissionSetAssignment> afterAssignments=[SELECT PermissionSetId,PermissionSetGroupId,IsActive${expiryField} FROM PermissionSetAssignment WHERE AssigneeId=:pilot.Id AND (PermissionSet.IsOwnedByProfile=false OR PermissionSetGroupId!=null)];
Set<Id> expected=new Set<Id>{${active ? c.sets.map(s=>`Id.valueOf('${s.id}')`).join(',') : ''}};
System.assertEquals(expected.size(),afterAssignments.size()); for(PermissionSetAssignment a:afterAssignments){System.assert(${validAssignment} && a.PermissionSetGroupId==null && expected.contains(a.PermissionSetId)); expected.remove(a.PermissionSetId);} System.assert(expected.isEmpty());
List<PermissionSetLicenseAssign> afterLicenses=[SELECT PermissionSetLicenseId FROM PermissionSetLicenseAssign WHERE AssigneeId=:pilot.Id]; System.assertEquals(${active ? 1 : 0},afterLicenses.size()); ${active ? `System.assertEquals(Id.valueOf('${psl}'),afterLicenses[0].PermissionSetLicenseId);` : ''}
System.assertEquals(0,[SELECT count() FROM AuthSession WHERE UsersId=:pilot.Id]); System.assertEquals(emails,Limits.getEmailInvocations());`;
}
export function rollbackPilotAccessCompileProbe(config, phase) {
  validate(config); check(['enroll','revoke'].includes(phase), 'ROLLBACK_ACCESS_BAD_PHASE');
  const state = phase === 'enroll' ? {assignments:[],licenses:[]} : {assignments:config.sets.map((s,i)=>({id:`0Pa00000000000${i+1}AAA`,permissionSetId:s.id})),licenses:[{id:'2LA000000000001AAA',permissionSetLicenseId:psl}]};
  return `if (Test.isRunningTest()) {\n${sourceFor(phase,config,state)}\n}`;
}
export function prepareRollbackPilotAccess({ phase, native, config, expected }) {
  validate(config);
  check(['enroll','revoke'].includes(phase), 'ROLLBACK_ACCESS_BAD_PHASE');
  return native.prepareApex?.(sourceFor(phase, config, expected));
}

export async function runRollbackPilotAccess({phase,native,config,expected,now=Date.now,diagnose=()=>{},prepared}) {
  validate(config); check(['enroll','revoke'].includes(phase), 'ROLLBACK_ACCESS_BAD_PHASE');
  const remaining = Date.parse(config.expiresAt) - now();
  check(!revisionOnly(config) || phase === 'revoke' || (remaining > 0 && remaining <= 600_000), 'ROLLBACK_ACCESS_BAD_WINDOW');
  const before=await readRollbackPilotAccess(native,config,now());
  check(equal(before,expected) && before.sessions.length === 0 && (phase === 'enroll' ? baseline(before) : enrolled(before,config)), 'ROLLBACK_ACCESS_PREIMAGE_MISMATCH');
  const source=sourceFor(phase,config,before);
  check(!prepared || prepared.sourceDigest === digest(Buffer.from(source)), 'ROLLBACK_ACCESS_PREPARED_SOURCE_CHANGED');
  let result, failure;
  const nativePhase = (step, status, outcome) => diagnose({ phase: 'access-' + phase + '-' + step, status,
    ...(outcome ? { outcome } : {}) });
  nativePhase('execute', 'started');
  try {
    result=await native.executeApex(source, nativePhase, prepared);
  } catch (error) {
    failure=true;
    const outcomes = { ENOSPC: 'local_storage_exhausted', ETIMEDOUT: 'cli_timeout' };
    nativePhase('execute', 'unverified', outcomes[error.code] ?? 'acknowledgement_unverified');
  }
  if (result?.outcome === 'rolled-back') {
    const category = ['compile', 'mixed-dml', 'missing-license', 'assertion', 'runtime'].includes(result.diagnostic)
      ? result.diagnostic : 'unknown';
    nativePhase('execute', 'rolled_back', category);
  } else if (result === 'committed') nativePhase('execute', 'acknowledged');
  nativePhase('postimage', 'started');
  const after=await readRollbackPilotAccess(native,config,now());
  const matches=phase === 'enroll' ? enrolled(after,config) && after.sessions.length === 0 : baseline(after);
  nativePhase('postimage', matches ? 'matched' : equal(before, after) ? 'unchanged' : 'unexpected');
  if (result?.outcome === 'rolled-back' && equal(before, after)) {
    return { before, after, sourceDigest: digest(source), outcome: 'rolled-back' };
  }
  if (failure || result !== 'committed') {
    const error = new Error(equal(before,after) ? 'ROLLBACK_ACCESS_NO_EFFECT_OR_UNKNOWN' : matches ? 'ROLLBACK_ACCESS_COMMITTED_ACK_UNKNOWN' : 'ROLLBACK_ACCESS_PARTIAL_OR_UNKNOWN');
    error.readback=after; throw error;
  }
  check(matches, 'ROLLBACK_ACCESS_POSTIMAGE_MISMATCH');
  return {before,after,sourceDigest:digest(source)};
}
