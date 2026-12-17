import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check } from './contract.mjs';

const org = fcosSalesforceEnvironment('devee');
const pilot = Object.freeze({
  id: '005HF000006ZAaXYAW',
  username: 'fcos-outlook-pilot@cosulich.com.hk.devee',
  profileId: '00e1m000000k0mgAAA',
  profile: 'Minimum Access - API Only Integrations',
});
const baseSets = Object.freeze([
  Object.freeze({ id: '0PSHF000001LXRp4AO', name: 'FCOS_Nomination_Filing' }),
  Object.freeze({ id: '0PSHF000001dBuH4AU', name: 'FCOS_Outlook_DEVEE_NomB_App_Access' }),
]);
const integrationPermissionLicense = Object.freeze({
  id: '0PL1m00000074cQGAQ',
  developerName: 'SalesforceAPIIntegrationPsl',
  label: 'Salesforce API Integration',
});
const rollbackDiagnostics = new Set(['compile', 'missing-license', 'mixed-dml', 'assertion', 'runtime']);
const temporaryName = 'FCOS_Outlook_Pilot_Test_Data';
const salesforceId = value => typeof value === 'string' && /^[A-Za-z0-9]{18}$/.test(value);
const permissionSetId = value => salesforceId(value) && value.startsWith('0PS');
const same = (left, right) => digest(left) === digest(right);
const validReceipt = value => Number.isSafeInteger(value) && value > 0;
function apexFor({ phase, expiresAt, temporarySet, assignments, licenseAssignments, fixtureInstalled, oldMarker, newMarker }) {
  const sets = [...baseSets, ...(temporarySet ? [temporarySet] : [])];
  const assertionSets = sets.map(set =>
    `System.assertEquals(Id.valueOf('${set.id}'), knownSets.get('${set.name}'), 'Pilot access: permission set changed');`).join('\n');
  const assertionAssignments = assignments.map(row =>
    `System.assertEquals(Id.valueOf('${row.permissionSetId}'), existingById.get(Id.valueOf('${row.id}')), 'Pilot access: assignment changed');`).join('\n');
  const assertionLicenses = licenseAssignments.map(row =>
    `System.assertEquals(Id.valueOf('${row.permissionSetLicenseId}'), existingLicensesById.get(Id.valueOf('${row.id}')), 'Pilot access: license assignment changed');`).join('\n');
  const apexMarker = marker => {
    check(marker === null || /^FCOS-OUTLOOK-DEVEE-[a-f0-9]{64}$/.test(marker), 'OUTLOOK_PILOT_ACCESS_MARKER_MISMATCH');
    return marker === null ? 'null' : "'" + marker + "'";
  };
  const userUpdate = enable => `Database.DMLOptions emailOptions = new Database.DMLOptions();
emailOptions.EmailHeader.triggerUserEmail = false;
emailOptions.EmailHeader.triggerAutoResponseEmail = false;
emailOptions.EmailHeader.triggerOtherEmail = false;
updateUserOptions.setOptions(emailOptions);
updateUserOptions.IsActive = ${enable};
updateUserOptions.AboutMe = ${apexMarker(newMarker)};
update updateUserOptions;`;
  let effect;
  if (phase === 'activate') {
    effect = `UserLicense license = [SELECT TotalLicenses, UsedLicenses FROM UserLicense WHERE Name = 'Salesforce Integration' LIMIT 1];
System.assert(license.TotalLicenses > license.UsedLicenses, 'Pilot access: no unused integration license');
PermissionSetLicense permissionLicense = [SELECT Id, DeveloperName, MasterLabel, Status, TotalLicenses, UsedLicenses
    FROM PermissionSetLicense WHERE Id = '${integrationPermissionLicense.id}'];
System.assertEquals('${integrationPermissionLicense.developerName}', permissionLicense.DeveloperName, 'Pilot access: permission license changed');
System.assertEquals('${integrationPermissionLicense.label}', permissionLicense.MasterLabel, 'Pilot access: permission license changed');
System.assertEquals('Active', permissionLicense.Status, 'Pilot access: permission license inactive');
System.assert(permissionLicense.UsedLicenses >= 0 && permissionLicense.TotalLicenses > permissionLicense.UsedLicenses,
    'Pilot access: no unused API integration permission license');
${userUpdate(true)}
insert new PermissionSetLicenseAssign(AssigneeId = pilotUser.Id, PermissionSetLicenseId = permissionLicense.Id);
insert new List<PermissionSetAssignment>{
    new PermissionSetAssignment(AssigneeId = pilotUser.Id, PermissionSetId = Id.valueOf('${baseSets[0].id}')),
    new PermissionSetAssignment(AssigneeId = pilotUser.Id, PermissionSetId = Id.valueOf('${baseSets[1].id}'))
};`;
  } else if (phase === 'grant-test-data') {
    effect = `System.assertEquals(0, [SELECT count() FROM PermissionSetAssignment
    WHERE PermissionSetId = '${temporarySet.id}'], 'Pilot access: test data permission already assigned');
${userUpdate(true)}
insert new PermissionSetAssignment(AssigneeId = pilotUser.Id, PermissionSetId = Id.valueOf('${temporarySet.id}'));`;
  } else {
    effect = `delete existing;
${licenseAssignments.length ? 'delete existingLicenses;' : ''}
${userUpdate(false)}`;
  }
  const postSets = phase === 'cleanup' ? [] : phase === 'activate' ? baseSets : sets;
  const cleanScopeCheck = phase === 'cleanup'
    ? "if (Schema.getGlobalDescribe().containsKey('FCOS_Outlook_Pilot_Scope__c')) { System.assertEquals(0, Database.countQuery('SELECT count() FROM FCOS_Outlook_Pilot_Scope__c'), 'Pilot access: scope still armed'); }" : '';
  const testDataCheck = fixtureInstalled
    ? "System.assert(Schema.getGlobalDescribe().containsKey('FCOS_Outlook_Pilot_Scope__c'), 'Pilot access: temporary scope object missing');" : '';
  return `System.assertEquals(Id.valueOf('${org.orgId}'), Id.valueOf(UserInfo.getOrganizationId()), 'Pilot access: wrong organization');
System.assertEquals('${org.username}', UserInfo.getUserName(), 'Pilot access: wrong administrator');
System.assert([SELECT IsSandbox FROM Organization LIMIT 1].IsSandbox, 'Pilot access: DEVEE sandbox only');
${phase === 'cleanup' ? '' : `System.assert(Datetime.now().getTime() < ${expiresAt}L, 'Pilot access: window expired');`}
User pilotUser = [SELECT Id, Username, IsActive, AboutMe, ProfileId, Profile.Name, Profile.PermissionsApiEnabled,
    Profile.PermissionsApiUserOnly, Profile.PermissionsViewAllData, Profile.PermissionsModifyAllData
    FROM User WHERE Id = '${pilot.id}' LIMIT 1];
System.assertEquals('${pilot.username}', pilotUser.Username);
System.assertEquals(Id.valueOf('${pilot.profileId}'), pilotUser.ProfileId);
System.assertEquals('${pilot.profile}', pilotUser.Profile.Name);
System.assert(pilotUser.Profile.PermissionsApiEnabled && pilotUser.Profile.PermissionsApiUserOnly
    && !pilotUser.Profile.PermissionsViewAllData && !pilotUser.Profile.PermissionsModifyAllData);
System.assertEquals(${phase !== 'activate'}, pilotUser.IsActive, 'Pilot access: active state changed');
System.assertEquals(${apexMarker(oldMarker)}, pilotUser.AboutMe, 'Pilot access: marker changed');
Map<String, Id> knownSets = new Map<String, Id>();
for (PermissionSet row : [SELECT Id, Name, PermissionsViewAllData, PermissionsModifyAllData FROM PermissionSet
    WHERE Name IN ('${baseSets[0].name}', '${baseSets[1].name}', '${temporaryName}')]) {
    System.assert(!knownSets.containsKey(row.Name) && !row.PermissionsViewAllData && !row.PermissionsModifyAllData,
        'Pilot access: permission set changed');
    knownSets.put(row.Name, row.Id);
}
System.assertEquals(${sets.length}, knownSets.size(), 'Pilot access: permission set inventory changed');
${assertionSets}
${testDataCheck}
${cleanScopeCheck}
List<PermissionSetAssignment> existing = [SELECT Id, PermissionSetId, PermissionSetGroupId, IsActive
    FROM PermissionSetAssignment WHERE AssigneeId = :pilotUser.Id AND (PermissionSet.IsOwnedByProfile = false OR PermissionSetGroupId != null)];
Map<Id, Id> existingById = new Map<Id, Id>();
for (PermissionSetAssignment row : existing) {
    System.assert(row.IsActive && row.PermissionSetGroupId == null, 'Pilot access: unrelated assignment');
    existingById.put(row.Id, row.PermissionSetId);
}
System.assertEquals(${assignments.length}, existingById.size(), 'Pilot access: assignment count changed');
${assertionAssignments}
List<PermissionSetLicenseAssign> existingLicenses = [SELECT Id, PermissionSetLicenseId
    FROM PermissionSetLicenseAssign WHERE AssigneeId = :pilotUser.Id];
Map<Id, Id> existingLicensesById = new Map<Id, Id>();
for (PermissionSetLicenseAssign row : existingLicenses) {
    existingLicensesById.put(row.Id, row.PermissionSetLicenseId);
}
System.assertEquals(${licenseAssignments.length}, existingLicensesById.size(), 'Pilot access: license assignment count changed');
${assertionLicenses}
User updateUserOptions = new User(Id = pilotUser.Id);
Integer emailInvocationsBefore = Limits.getEmailInvocations();
${effect}
List<PermissionSetAssignment> finalAssignments = [SELECT Id, PermissionSetId, PermissionSetGroupId, IsActive
    FROM PermissionSetAssignment WHERE AssigneeId = :pilotUser.Id AND (PermissionSet.IsOwnedByProfile = false OR PermissionSetGroupId != null)];
Set<Id> expectedSets = ${postSets.length
  ? `new Set<Id>{${postSets.map(set => `Id.valueOf('${set.id}')`).join(', ')}}`
  : 'new Set<Id>()'};
System.assertEquals(expectedSets.size(), finalAssignments.size(), 'Pilot access: postimage assignment count changed');
for (PermissionSetAssignment row : finalAssignments) {
    System.assert(row.IsActive && row.PermissionSetGroupId == null && expectedSets.contains(row.PermissionSetId));
    expectedSets.remove(row.PermissionSetId);
    ${phase === 'grant-test-data' ? `if (row.PermissionSetId != Id.valueOf('${temporarySet.id}')) {
        System.assertEquals(row.PermissionSetId, existingById.get(row.Id), 'Pilot access: original assignment changed');
    }` : ''}
}
System.assert(expectedSets.isEmpty());
List<PermissionSetLicenseAssign> finalLicenses = [SELECT Id, PermissionSetLicenseId
    FROM PermissionSetLicenseAssign WHERE AssigneeId = :pilotUser.Id];
System.assertEquals(${phase === 'cleanup' ? 0 : 1}, finalLicenses.size(), 'Pilot access: postimage license assignment count changed');
${phase === 'cleanup' ? '' :
    `System.assertEquals(Id.valueOf('${integrationPermissionLicense.id}'), finalLicenses[0].PermissionSetLicenseId,
    'Pilot access: postimage permission license changed');`}
${phase === 'grant-test-data' ?
    `System.assert(existingLicensesById.containsKey(finalLicenses[0].Id), 'Pilot access: original license assignment changed');` : ''}
User savedPilot = [SELECT IsActive,AboutMe FROM User WHERE Id = :pilotUser.Id];
System.assertEquals(${phase !== 'cleanup'}, savedPilot.IsActive);
System.assertEquals(${apexMarker(newMarker)}, savedPilot.AboutMe, 'Pilot access: postimage marker changed');
System.assertEquals(emailInvocationsBefore, Limits.getEmailInvocations(), 'Pilot access: unexpected email');
`;
}

const events = {
  intent: 'outlook_devee_pilot_access.intent',
  result: 'outlook_devee_pilot_access.result',
  open: 'outlook_devee_pilot_access_window.intent',
  close: 'outlook_devee_pilot_access_window.result',
};

function assignmentProjection(rows) {
  const assignments = rows.map(row => {
    check(salesforceId(row.Id) && row.Id.startsWith('0Pa') && permissionSetId(row.PermissionSetId)
      && row.IsActive === true && row.PermissionSetGroupId === null, 'OUTLOOK_PILOT_ACCESS_ASSIGNMENT_MISMATCH');
    return { id: row.Id, permissionSetId: row.PermissionSetId };
  }).sort((left, right) => left.id.localeCompare(right.id));
  check(new Set(assignments.map(row => row.id)).size === assignments.length
    && new Set(assignments.map(row => row.permissionSetId)).size === assignments.length,
  'OUTLOOK_PILOT_ACCESS_ASSIGNMENT_MISMATCH');
  return assignments;
}

function licenseAssignmentProjection(rows) {
  return rows.map(row => {
    check(salesforceId(row.Id) && row.AssigneeId === pilot.id && salesforceId(row.PermissionSetLicenseId)
      && row.PermissionSetLicenseId.startsWith('0PL'), 'OUTLOOK_PILOT_ACCESS_LICENSE_ASSIGNMENT_MISMATCH');
    return { id: row.Id, permissionSetLicenseId: row.PermissionSetLicenseId };
  }).sort((left, right) => left.id.localeCompare(right.id));
}

function checkPermissionLicenseCapacity(native) {
  const rows = native.query("SELECT Id,DeveloperName,MasterLabel,Status,TotalLicenses,UsedLicenses FROM PermissionSetLicense WHERE Id='"
    + integrationPermissionLicense.id + "'");
  const license = rows[0];
  check(rows.length === 1 && license.Id === integrationPermissionLicense.id
    && license.DeveloperName === integrationPermissionLicense.developerName && license.MasterLabel === integrationPermissionLicense.label
    && license.Status === 'Active', 'OUTLOOK_PILOT_ACCESS_PERMISSION_LICENSE_MISMATCH');
  check(Number.isSafeInteger(license.TotalLicenses) && Number.isSafeInteger(license.UsedLicenses)
    && license.UsedLicenses >= 0 && license.TotalLicenses > license.UsedLicenses, 'OUTLOOK_PILOT_ACCESS_PERMISSION_LICENSE_UNAVAILABLE');
}

function readSnapshot(native, plan) {
  native.verifyIdentity(org);
  const users = native.query("SELECT Id,Username,IsActive,AboutMe,ProfileId,Profile.Name,Profile.PermissionsApiEnabled,"
    + "Profile.PermissionsApiUserOnly,Profile.PermissionsViewAllData,Profile.PermissionsModifyAllData FROM User WHERE Id='" + pilot.id + "'");
  const user = users[0];
  check(users.length === 1 && user.Id === pilot.id && user.Username === pilot.username && user.ProfileId === pilot.profileId
    && user.Profile?.Name === pilot.profile && user.Profile.PermissionsApiEnabled === true && user.Profile.PermissionsApiUserOnly === true
    && user.Profile.PermissionsViewAllData === false && user.Profile.PermissionsModifyAllData === false
    && typeof user.IsActive === 'boolean' && (user.AboutMe === null || /^FCOS-OUTLOOK-DEVEE-[a-f0-9]{64}$/.test(user.AboutMe)),
  'OUTLOOK_PILOT_ACCESS_IDENTITY_MISMATCH');
  const setRows = native.query("SELECT Id,Name,PermissionsViewAllData,PermissionsModifyAllData FROM PermissionSet WHERE Name IN ('"
    + [...baseSets.map(set => set.name), temporaryName].join("','") + "')");
  check(setRows.every(row => permissionSetId(row.Id) && row.PermissionsViewAllData === false && row.PermissionsModifyAllData === false)
    && new Set(setRows.map(row => row.Name)).size === setRows.length
    && baseSets.every(set => setRows.some(row => row.Name === set.name && row.Id === set.id)),
  'OUTLOOK_PILOT_ACCESS_PERMISSION_SET_MISMATCH');
  const row = setRows.find(set => set.Name === temporaryName);
  const temporary = row ? { id: row.Id, name: row.Name } : null;
  const inventory = native.readInventory(org);
  const bridgeInstalled = inventory.bridgeDigest === plan.installedBridge;
  check(inventory.orgId === org.orgId && inventory.isSandbox === true
    && (bridgeInstalled ? same([...inventory.temporaryPresent].sort(), [...plan.removal].sort()) && temporary
      : inventory.bridgeDigest === plan.previousBridge && inventory.temporaryPresent.length === 0 && !temporary),
  'OUTLOOK_PILOT_ACCESS_BRIDGE_MISMATCH');
  const assignments = assignmentProjection(native.query("SELECT Id,PermissionSetId,PermissionSetGroupId,IsActive FROM PermissionSetAssignment"
    + " WHERE AssigneeId='" + pilot.id + "' AND (PermissionSet.IsOwnedByProfile=false OR PermissionSetGroupId!=null)"));
  const licenseAssignments = licenseAssignmentProjection(native.query("SELECT Id,AssigneeId,PermissionSetLicenseId FROM PermissionSetLicenseAssign"
    + " WHERE AssigneeId='" + pilot.id + "'"));
  return { active: user.IsActive, marker: user.AboutMe, temporary, assignments, licenseAssignments, bridgeInstalled };
}

const permissionIds = assignments => assignments.map(row => row.permissionSetId).sort();
const baseIds = baseSets.map(set => set.id).sort();
const baseline = state => !state.active && state.marker === null
  && state.assignments.length === 0 && state.licenseAssignments.length === 0;
const hasIntegrationPermissionLicense = rows => rows.length === 1 && rows[0].permissionSetLicenseId === integrationPermissionLicense.id;

function removeGuard(native, state) {
  if (state.bridgeInstalled) {
    check(native.query('SELECT Id FROM FCOS_Outlook_Pilot_Scope__c LIMIT 1').length === 0, 'OUTLOOK_PILOT_ACCESS_SCOPE_PRESENT');
  }
}

export async function runOutlookDeveePilotAccessPhase({
  phase, fixture, fixtureReceiptId, fixturePlan, native, journal, assertOwner, mailboxReadiness, now = Date.now,
}) {
  check(['activate', 'grant-test-data', 'cleanup'].includes(phase) && validReceipt(fixtureReceiptId)
    && fixture?.orgId === org.orgId && fixture.pilotId === pilot.id && fixture.pilotWasActive === false && fixture.seatId === null
    && fixture.cleanupPrepared === true && fixture.planHash === fixturePlan?.hash && fixturePlan.orgId === org.orgId
    && Number.isSafeInteger(fixture.expiresAt), 'OUTLOOK_PILOT_ACCESS_PLAN_MISMATCH');
  const withinWindow = () => check(fixture.expiresAt > now() && fixture.expiresAt <= now() + 900_000,
    'OUTLOOK_PILOT_ACCESS_WINDOW_REQUIRED');
  if (phase !== 'cleanup') {
    withinWindow();
    check(validReceipt(mailboxReadiness?.receiptId) && isDigest(mailboxReadiness.digest), 'OUTLOOK_PILOT_ACCESS_MAILBOX_REQUIRED');
  }

  const windowId = digest({ fixtureReceiptId, pilotId: pilot.id, plan: fixture.planHash, effect: 'temporary-pilot-access' });
  const idFor = stage => digest({ windowId, phase: stage });
  const markerFor = stage => 'FCOS-OUTLOOK-DEVEE-' + idFor(stage);
  const operationId = idFor(phase);
  const scope = { fixtureReceiptId, phase, operationId };
  let ownerDigest = await assertOwner();
  check(isDigest(ownerDigest), 'OUTLOOK_PILOT_ACCESS_OWNER_REQUIRED');
  let chain = await journal.read();
  const event = (kind, id) => {
    const records = chain.filter(row => row.payload.event === kind && row.payload.data.operationId === id);
    check(records.length <= 1, 'OUTLOOK_PILOT_ACCESS_JOURNAL_DUPLICATE');
    return records[0];
  };
  const named = (kind, name) => event(kind, idFor(name));
  const append = async (type, fields) => {
    const record = await journal.append(type, fields, { expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null, idempotent: true });
    chain = [...chain, record];
    return record;
  };
  const opened = event(events.open, windowId);
  const closed = event(events.close, windowId);
  const started = event(events.intent, operationId);
  const completed = event(events.result, operationId);
  let activation = named(events.result, 'activate');
  let granted = named(events.result, 'grant-test-data');
  const verified = row => row?.payload.data.outcome === 'verified';

  const close = async state => {
    check(baseline(state), 'OUTLOOK_PILOT_ACCESS_CLEANUP_MISMATCH');
    if (!closed) {
      ownerDigest = await assertOwner();
      check(isDigest(ownerDigest), 'OUTLOOK_PILOT_ACCESS_OWNER_REQUIRED');
      await append(events.close, { fixtureReceiptId, operationId: windowId, outcome: 'verified', stateDigest: digest(state), ownerDigest });
    }
  };
  if (phase === 'cleanup') {
    check(opened && (!closed || completed), 'OUTLOOK_PILOT_ACCESS_WINDOW_NOT_OPEN');

  } else {
    check(!closed && !named(events.intent, 'cleanup'), 'OUTLOOK_PILOT_ACCESS_WINDOW_CLOSED');
  }

  const state = readSnapshot(native, fixturePlan);
  if (phase === 'cleanup') {
    removeGuard(native, state);
    for (const [step, acknowledged] of [['activate', activation], ['grant-test-data', granted]]) {
      const intent = named(events.intent, step);
      if (!intent || acknowledged) continue;
      const prior = intent.payload.data.retainedAssignments;
      const expected = step === 'activate' ? baseIds : state.temporary && [...baseIds, state.temporary.id].sort();
      const priorLicenses = intent.payload.data.retainedLicenseAssignments;
      const matchingLicenses = priorLicenses === undefined
        ? state.licenseAssignments.length === 0
        : hasIntegrationPermissionLicense(state.licenseAssignments) && (step === 'activate'
          ? same(priorLicenses, []) : same(state.licenseAssignments, priorLicenses));
      check(state.active && state.marker === markerFor(step) && expected && same(permissionIds(state.assignments), expected)
        && Array.isArray(prior) && prior.every(entry => state.assignments.some(row => same(row, entry))) && matchingLicenses,
      'OUTLOOK_PILOT_ACCESS_ORIGINAL_OPERATION_UNKNOWN');
      const recovered = await append(events.result, { fixtureReceiptId, phase: step, operationId: idFor(step), outcome: 'verified',
        recovered: true, ownedAssignments: state.assignments, ownedLicenseAssignments: state.licenseAssignments,
        stateDigest: digest(state), ownerDigest });
      if (step === 'activate') activation = recovered;
      else granted = recovered;
    }
  }
  if (completed) {
    check(verified(completed) && same(state.assignments, completed.payload.data.ownedAssignments)
      && same(state.licenseAssignments, completed.payload.data.ownedLicenseAssignments ?? [])
      && state.active === (phase !== 'cleanup') && state.marker === (phase === 'cleanup' ? null : markerFor(phase)),
    'OUTLOOK_PILOT_ACCESS_VERIFY_CHANGED');
    if (phase === 'cleanup') await close(state);
    return completed;
  }
  const ownedResult = verified(granted) ? granted : activation;
  const owned = verified(ownedResult) ? ownedResult.payload.data.ownedAssignments : [];
  const ownedLicenses = (verified(ownedResult) && ownedResult.payload.data.ownedLicenseAssignments) || [];
  if (phase === 'activate') {
    check(!state.bridgeInstalled && baseline(state), 'OUTLOOK_PILOT_ACCESS_ORIGINAL_PREIMAGE_CHANGED');
  } else if (phase === 'grant-test-data') {
    check(state.bridgeInstalled && state.temporary && verified(activation) && state.active && state.marker === markerFor('activate')
      && same(state.assignments, owned) && same(permissionIds(state.assignments), baseIds)
      && hasIntegrationPermissionLicense(state.licenseAssignments) && same(state.licenseAssignments, ownedLicenses),
    'OUTLOOK_PILOT_ACCESS_ACTIVATION_REQUIRED');
    check(native.query("SELECT Id FROM PermissionSetAssignment WHERE PermissionSetId='" + state.temporary.id + "' LIMIT 1").length === 0,
      'OUTLOOK_PILOT_ACCESS_TEMP_SET_ALREADY_ASSIGNED');
  } else {
    check((baseline(state) || state.active && verified(ownedResult) && state.marker === markerFor(ownedResult.payload.data.phase) && owned.length > 0
      && same(state.assignments, owned) && same(state.licenseAssignments, ownedLicenses)
      && (ownedLicenses.length === 0 || hasIntegrationPermissionLicense(ownedLicenses))),
    'OUTLOOK_PILOT_ACCESS_OWNED_ASSIGNMENT_MISMATCH');
  }

  if (started) {
    // A lost cleanup acknowledgement is recoverable only with exact baseline absence.
    check(phase === 'cleanup' && baseline(state), 'OUTLOOK_PILOT_ACCESS_ORIGINAL_OPERATION_UNKNOWN');
  }
  if (phase === 'activate') checkPermissionLicenseCapacity(native);
  if (!opened) {
    check(phase === 'activate', 'OUTLOOK_PILOT_ACCESS_WINDOW_NOT_OPEN');
    await append(events.open, { fixtureReceiptId, operationId: windowId, ownerDigest, expiresAt: fixture.expiresAt,
      mailboxReadiness, stateDigest: digest(state) });
  }

  let postimage = state;
  if (!baseline(state) || phase !== 'cleanup') {
    const newMarker = phase === 'cleanup' ? null : markerFor(phase);
    const source = apexFor({ phase, expiresAt: fixture.expiresAt, temporarySet: state.temporary,
      assignments: state.assignments, licenseAssignments: state.licenseAssignments,
      fixtureInstalled: phase === 'grant-test-data', oldMarker: state.marker, newMarker });
    await append(events.intent, { ...scope, ownerDigest, sourceDigest: digest(source), preimageDigest: digest(state),
      retainedAssignments: state.assignments, retainedLicenseAssignments: state.licenseAssignments });
    if (phase !== 'cleanup') withinWindow();
    ownerDigest = await assertOwner();
    check(isDigest(ownerDigest), 'OUTLOOK_PILOT_ACCESS_OWNER_REQUIRED');
    const outcome = await native.runPilotAccessApex(org, source);
    postimage = readSnapshot(native, fixturePlan);
    if (outcome === 'rolled-back' || outcome?.outcome === 'rolled-back') {
      check(same(postimage, state), 'OUTLOOK_PILOT_ACCESS_FAILED_POSTIMAGE_MISMATCH');
      const diagnostic = rollbackDiagnostics.has(outcome?.diagnostic) ? { diagnostic: outcome.diagnostic } : {};
      await append(events.result, { ...scope, outcome: 'no-effect', ...diagnostic, stateDigest: digest(postimage), ownerDigest });
      check(false, 'OUTLOOK_PILOT_ACCESS_NATIVE_REJECTED_NO_EFFECT');
    }
    check(outcome === 'committed', 'OUTLOOK_PILOT_ACCESS_ORIGINAL_OPERATION_UNKNOWN');
    const expectedSets = phase === 'activate' ? baseIds : phase === 'grant-test-data' ? [...baseIds, state.temporary.id].sort() : [];
    const licenseMatches = phase === 'activate' ? hasIntegrationPermissionLicense(postimage.licenseAssignments)
      : same(postimage.licenseAssignments, phase === 'cleanup' ? [] : ownedLicenses);
    check(postimage.active === (phase !== 'cleanup') && postimage.marker === newMarker && same(permissionIds(postimage.assignments), expectedSets)
      && licenseMatches && (phase !== 'grant-test-data' || owned.every(prior => postimage.assignments.some(current => same(current, prior)))),
    'OUTLOOK_PILOT_ACCESS_POSTIMAGE_MISMATCH');
  }
  if (phase === 'cleanup') removeGuard(native, postimage);
  const result = await append(events.result, { ...scope, outcome: 'verified', ownedAssignments: postimage.assignments,
    ownedLicenseAssignments: postimage.licenseAssignments, stateDigest: digest(postimage), ownerDigest });
  if (phase === 'cleanup') await close(postimage);
  return result;
}

export function outlookDeveePilotAccessCompileProbe(phase) {
  check(['activate', 'grant-test-data', 'cleanup'].includes(phase), 'OUTLOOK_PILOT_ACCESS_PLAN_MISMATCH');
  const temporarySet = { id: '0PS000000000001AAA', name: temporaryName };
  const references = phase === 'activate' ? [] : phase === 'grant-test-data' ? baseSets : [...baseSets, temporarySet];
  const assignments = references.map((set, index) => ({ id: '0Pa00000000000' + (index + 1) + 'AAA', permissionSetId: set.id }));
  const source = apexFor({ phase, expiresAt: 0, temporarySet: phase === 'activate' ? null : temporarySet,
    assignments, licenseAssignments: phase === 'activate' ? [] : [{
      id: '2LA000000000001AAA', permissionSetLicenseId: integrationPermissionLicense.id,
    }], fixtureInstalled: phase === 'grant-test-data',
    oldMarker: phase === 'activate' ? null : 'FCOS-OUTLOOK-DEVEE-' + '1'.repeat(64),
    newMarker: phase === 'cleanup' ? null : 'FCOS-OUTLOOK-DEVEE-' + '2'.repeat(64) });
  return 'if (Test.isRunningTest()) {\n' + source + '\n}\n';
}
