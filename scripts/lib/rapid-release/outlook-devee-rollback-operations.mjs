import { randomBytes } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { planDeveeRollbackFixture } from './outlook-devee-rollback-fixture.mjs';
import { readRollbackPilotAccess, runRollbackPilotAccess } from './outlook-devee-rollback-native-access.mjs';
import { readHistoricalDeveeFixture } from './outlook-devee-rollback-historical-fixture.mjs';
import { assertNoRollbackFixtureDependencies, cleanupRollbackFixtureApex, enrollRollbackFixtureApex,
  inventoryRollbackFixture, readFreshDeveeFixture, readRollbackFixtureRecordTypes } from './outlook-devee-rollback-native-data.mjs';

const org = fcosSalesforceEnvironment('devee');
const actorId = '005HF000006agBlYAI';
const username = 'fcos-nom-b-filing@cosulich.com.hk.devee';
const holds = ['FCOS_Nomination_Filing', 'FCOS_Devee_NomB_Rollback'];
const event = 'outlook_devee_rollback_native';
const id = value => typeof value === 'string' && /^[a-zA-Z0-9]{18}$/u.test(value);
const equal = (a, b) => digest(a) === digest(b);
const isClean = access => !access.active && !access.assignments.length && !access.licenses.length && !access.sessions.length;
const isEnrolled = access => access.active && access.assignments.length === 2 && access.licenses.length === 1 && !access.sessions.length;
const fixtureTypes = { account: 'Account', port: 'Port__c', stem: 'STEM__c', nom: 'Nomination__c', grant: 'FCOS_NomB_Pilot_Scope__c' };

function accessConfig(native) {
  native.verifyIdentity();
  const rows = native.query(`SELECT Id,Username,ProfileId FROM User WHERE Id='${actorId}' LIMIT 2`);
  check(rows.length === 1 && rows[0].Username === username && rows[0].ProfileId === '00e1m000000k0mgAAA',
    'DEVEE_ROLLBACK_PILOT_PROFILE_MISMATCH');
  const sets = native.query(`SELECT Id,Name FROM PermissionSet WHERE Name IN ('${holds.join("','")}')`);
  check(sets.length === holds.length && sets.some(row => row.Name === holds[0] && row.Id === '0PSHF000001LXRp4AO') && holds.every(name => sets.filter(row => row.Name === name && id(row.Id)).length === 1),
    'DEVEE_ROLLBACK_EXACT_PERMISSION_SETS_REQUIRED');
  return { username, profileId: rows[0].ProfileId, sets: holds.map(name => ({
    name, id: sets.find(row => row.Name === name).Id,
  })) };
}

function assertNoFileEffects(native, ids) {
  const names = ['nomBody', 'nomPdf', 'nomOther'].map(key => ids[key]).filter(Boolean);
  if (names.length) {
    check(names.every(id), 'DEVEE_ROLLBACK_INVALID_NOMINATION_ID');
    const soql = names.map(value => "'" + value + "'").join(',');
    check(native.query(`SELECT Id FROM ContentDocumentLink WHERE LinkedEntityId IN (${soql}) LIMIT 1`).length === 0,
      'DEVEE_ROLLBACK_FILES_REMAIN');
  }
  const selection = ["FCOS DEVEE JWT ROLLBACK BODY - NOM B", "FCOS DEVEE JWT ROLLBACK PDF - NOM B"].join("','");
  check(native.query(`SELECT Id FROM ContentVersion WHERE CreatedById='${actorId}' AND Title IN ('${selection}') LIMIT 1`).length === 0,
    'DEVEE_ROLLBACK_FILE_VERSION_REMAINS');
}

function assertExactIdsAbsent(native, ids) {
  for (const [key, recordId] of Object.entries(ids)) {
    const type = fixtureTypes[key.replace(/(?:Body|Pdf|Other)$/u, '')];
    check(type && id(recordId), 'DEVEE_ROLLBACK_INVALID_DELETE_ID');
    check(native.query(`SELECT Id FROM ${type} WHERE Id='${recordId}' LIMIT 1`).length === 0,
      'DEVEE_ROLLBACK_FIXTURE_REMAINS');
  }
}

export function createRollbackFixtureOperations({ native, journal, planHash, assertOwner, now = Date.now, historicalCleanup = false, freshFixture = false, beforePreparationWrite, applicationSha }) {
  check(applicationSha === undefined || freshFixture && !historicalCleanup, 'DEVEE_ROLLBACK_FIXTURE_SCOPE_CONFLICT');
  const operationId = name => planHash + ':native:' + name;
  const rows = () => journal.read();
  const read = (chain, name, phase) => chain.find(row => row.payload.event === event + '.' + phase
    && row.payload.data.operationId === operationId(name))?.payload.data.detail;
  const append = (chain, name, phase, detail) => journal.append(event + '.' + phase,
    { operationId: operationId(name), planHash, name, detail },
    { expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null, idempotent: true });
  const owned = () => assertOwner({ kind: 'scenario', planHash });
  const inventory = (plan, options = {}) => {
    if (freshFixture) {
      check(!historicalCleanup, 'DEVEE_ROLLBACK_FIXTURE_SCOPE_CONFLICT');
      return readFreshDeveeFixture(native, plan, options);
    }
    if (!historicalCleanup) return inventoryRollbackFixture(native, plan, options);
    const result = readHistoricalDeveeFixture(native, plan);
    check(!options.persistedIds || equal(result.ids, options.persistedIds),
      'DEVEE_ROLLBACK_HISTORICAL_POSTIMAGE_MISMATCH');
    return result;
  };

  async function planForEnrollment() {
    const chain = await rows();
    const saved = read(chain, 'fixture', 'plan');
    if (saved) {
      check(saved.applicationSha === applicationSha, 'DEVEE_ROLLBACK_FIXTURE_SCOPE_CONFLICT');
      return saved;
    }
    const issuedAt = now();
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong', year: 'numeric',
      month: '2-digit', day: '2-digit' }).format(new Date(issuedAt));
    const plan = planDeveeRollbackFixture({ nonce: randomBytes(16).toString('hex'), issuedAt, expiresAt: issuedAt + 300000,
      date, applicationSha, recordTypes: readRollbackFixtureRecordTypes(native) });
    check(Object.keys(inventoryRollbackFixture(native, plan).ids).length === 0, 'DEVEE_ROLLBACK_DIRTY_FIXTURE_PREIMAGE');
    await owned();
    await append(chain, 'fixture', 'plan', plan);
    return plan;
  }

  async function operate(name, preimage, submit, observe) {
    let chain = await rows();
    const result = read(chain, name, 'result');
    if (result) return result;
    const intent = read(chain, name, 'intent');
    let submission = null;
    if (!intent) {
      await owned();
      if (name === 'access-on' || name === 'data-on') await beforePreparationWrite?.();
      await append(chain, name, 'intent', preimage);
      try { submission = await submit(); } catch { /* Reconcile the original native outcome. */ }
    }
    const prior = intent ?? preimage;
    const outcome = await observe(prior, submission);
    if (!outcome) return null;
    chain = await rows();
    if (!read(chain, name, 'result')) await append(chain, name, 'result', outcome);
    return outcome;
  }

  async function completeAccess(config, allowSubmit) {
    const state = await readRollbackPilotAccess(native, config);
    const chain = await rows();
    const saved = read(chain, 'access-on', 'result');
    if (saved) return saved;
    if (!read(chain, 'access-on', 'intent')) {
      if (!allowSubmit) return isClean(state) ? { status: 'not_started' } : null;
      check(isClean(state), 'DEVEE_ROLLBACK_DIRTY_ACCESS_PREIMAGE');
    }
    return operate('access-on', state, () => runRollbackPilotAccess({ phase: 'enroll', native, config, expected: state }),
      async (prior, result) => {
        const after = result?.after ?? await readRollbackPilotAccess(native, config);
        if (!isClean(prior)) return null;
        if (isEnrolled(after)) return { status: 'enrolled', after };
        if (result?.outcome === 'rolled-back' && isClean(after)) return { status: 'rolled_back' };
        return null;
      });
  }

  async function completeData(plan, allowSubmit) {
    const chain = await rows();
    const saved = read(chain, 'data-on', 'result');
    if (saved) return saved;
    if (!read(chain, 'data-on', 'intent')) {
      if (!allowSubmit || now() >= plan.expiresAt) return { status: 'not_started', ids: {} };
      check(Object.keys(inventory(plan).ids).length === 0, 'DEVEE_ROLLBACK_DIRTY_FIXTURE_PREIMAGE');
    }
    const preimage = { fixturePlanHash: plan.hash };
    if (freshFixture) {
      preimage.submittedAt = new Date(now()).toISOString();
      if (!read(chain, 'data-on', 'intent')) {
        check(native.query(`SELECT Id FROM FCOS_NomB_Pilot_Scope__c WHERE Actor_Id__c='${actorId}' LIMIT 1`).length === 0,
          'DEVEE_ROLLBACK_DIRTY_FIXTURE_PREIMAGE');
      }
    }
    return operate('data-on', preimage, () => native.executeApex(enrollRollbackFixtureApex(plan)),
      (prior, result) => {
        check(prior.fixturePlanHash === plan.hash, 'DEVEE_ROLLBACK_FIXTURE_PLAN_CHANGED');
        const after = inventory(plan, { submittedAt: prior.submittedAt });
        if (after.complete) return { status: 'enrolled', ids: after.ids, ...(freshFixture && { postimage: after }) };
        if (result?.outcome === 'rolled-back' && Object.keys(after.ids).length === 0) {
          return { status: 'rolled_back', ids: {} };
        }
        return null;
      });
  }

  function assertNoBroadObjectAccess(config) {
    const profile = native.query(`SELECT Id FROM PermissionSet WHERE IsOwnedByProfile=true AND ProfileId='${config.profileId}' LIMIT 2`);
    check(profile.length === 1 && id(profile[0].Id), 'DEVEE_ROLLBACK_PROFILE_ACCESS_UNKNOWN');
    const setIds = [profile[0].Id, ...config.sets.map(item => item.id)].map(value => "'" + value + "'").join(',');
    const permissions = native.query(`SELECT Id FROM ObjectPermissions WHERE ParentId IN (${setIds}) AND SObjectType IN ('Account','STEM__c','Nomination__c') AND (PermissionsRead=true OR PermissionsCreate=true OR PermissionsEdit=true OR PermissionsDelete=true OR PermissionsViewAllRecords=true OR PermissionsModifyAllRecords=true) LIMIT 1`);
    check(permissions.length === 0, 'DEVEE_ROLLBACK_BROAD_OBJECT_ACCESS');
  }

  async function readEnrollment({ cleanupOnly = false } = {}) {
    const chain = await rows();
    const plan = read(chain, 'fixture', 'plan');
    if (!plan) {
      // Native enrollment always persists the fixture plan before any write.
      const access = await readRollbackPilotAccess(native, accessConfig(native));
      return isClean(access) ? { terminal: true, result: { status: 'not_started' } } : { terminal: false };
    }
    const config = accessConfig(native);
    const access = await completeAccess(config, false);
    if (!access) return { terminal: false };
    const data = await completeData(plan, false);
    if (!data) return { terminal: false };
    const complete = access.status === 'enrolled' && data.status === 'enrolled';
    if (complete && !cleanupOnly) assertNoBroadObjectAccess(config);
    return { terminal: true, result: {
      status: complete ? 'complete' : 'partial', orgId: org.orgId, actorId, expiresAt: new Date(plan.expiresAt).toISOString(),
      ...(complete ? { nominationIds: [data.ids.nomBody, data.ids.nomPdf], unrelatedNominationId: data.ids.nomOther,
        // The endpoint rechecks object access natively before its rollback transaction.
        noAccountAccess: !cleanupOnly } : {}),
    } };
  }

  async function readJwtOutcome(enrolled, { submitted, cleanupOnly = false } = {}) {
    const chain = await rows();
    const data = read(chain, 'data-on', 'result');
    check(data?.status === 'enrolled', 'DEVEE_ROLLBACK_FIXTURES_REQUIRED');
    const plan = read(chain, 'fixture', 'plan');
    const observed = inventory(plan, { persistedIds: data.ids, submittedAt: read(chain, 'data-on', 'intent')?.submittedAt });
    if (freshFixture) check(equal(observed, data.postimage), 'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
    assertNoFileEffects(native, data.ids);
    const config = accessConfig(native);
    const access = await readRollbackPilotAccess(native, config);
    if (access.sessions.length) {
      // Only the dedicated initially session-free pilot is eligible. Let the
      // original five-minute grant lapse before recovering a lost JWT response.
      if (!cleanupOnly || now() < Date.parse(enrolled.expiresAt)) return { terminal: false };
      const sessions = access.sessions.map(row => row.id);
      check(sessions.every(id), 'DEVEE_ROLLBACK_INVALID_SESSION_ID');
      const recovered = await operate('jwt-sessions-off', { sessions }, () => native.executeApex(`
System.assertEquals(Id.valueOf('${org.orgId}'), Id.valueOf(UserInfo.getOrganizationId()));
System.assertEquals('${org.username}', UserInfo.getUserName());
System.assert([SELECT IsSandbox FROM Organization LIMIT 1].IsSandbox);
List<AuthSession> expected = [SELECT Id FROM AuthSession WHERE UsersId='${actorId}' AND Id IN (${sessions.map(value => "'" + value + "'").join(',')})];
System.assertEquals(${sessions.length}, expected.size());
delete expected;`),
      async () => (await readRollbackPilotAccess(native, config)).sessions.length
        ? null : { status: 'revoked' });
      if (!recovered) return { terminal: false };
    }
    const cases = enrolled.nominationIds.map((nominationId, index) => ({
      nominationId, sha256: plan.hashes[index],
    }));
    const passed = submitted?.rolledBack === true && submitted.unrelatedRefused === true && submitted.swappedRefused === true
      && submitted.orgId === org.orgId && submitted.actorId === actorId
      && Array.isArray(submitted.cases) && submitted.cases.length === cases.length
      && cases.every(expected => submitted.cases.filter(item => item?.nominationId === expected.nominationId
        && item.sha256 === expected.sha256 && item.receivedVerified === true
        && Number.isSafeInteger(item.bytes) && item.bytes > 0 && item.bytes <= 524288).length === 1);
    // Give an unknown request the original window to settle. The later
    // native readback permits cleanup without resubmitting the signed files.
    if (!passed && now() < Date.parse(enrolled.expiresAt)) return { terminal: false };
    return { terminal: true, result: { passed, ...(passed && {
      cases, rolledBack: true, unrelatedRefused: true, swappedRefused: true,
    }) } };
  }

  async function revokeAccess(config, chain) {
    const previous = read(chain, 'access-on', 'result');
    const current = await readRollbackPilotAccess(native, config);
    if (!previous || previous.status === 'rolled_back') return isClean(current);
    check(previous.status === 'enrolled' && !current.sessions.length, 'DEVEE_ROLLBACK_OPEN_SESSION');
    const result = await operate('access-off', previous.after, () =>
      runRollbackPilotAccess({ phase: 'revoke', native, config, expected: previous.after }),
      async (prior, submitted) => {
        if (!equal(prior, previous.after)) return null;
        if (isClean(await readRollbackPilotAccess(native, config))) return { status: 'revoked' };
        if (submitted?.outcome === 'rolled-back') return { status: 'recovery_required' };
        return null;
      });
    return result?.status === 'revoked';
  }

  async function readCleanup() {
    const chain = await rows();
    const plan = read(chain, 'fixture', 'plan');
    const data = read(chain, 'data-on', 'result');
    const ids = data?.ids ?? {};
    native.verifyIdentity();
    const users = native.query(`SELECT Id,Username,IsActive FROM User WHERE Id='${actorId}' LIMIT 2`);
    check(users.length === 1 && users[0].Username === username, 'DEVEE_ROLLBACK_PILOT_PROFILE_MISMATCH');
    const assignments = native.query(`SELECT Id FROM PermissionSetAssignment WHERE AssigneeId='${actorId}' AND (PermissionSet.IsOwnedByProfile=false OR PermissionSetGroupId!=null) LIMIT 1`);
    const licenses = native.query(`SELECT Id FROM PermissionSetLicenseAssign WHERE AssigneeId='${actorId}' LIMIT 1`);
    const sessions = native.query(`SELECT Id FROM AuthSession WHERE UsersId='${actorId}' LIMIT 1`);
    if (users[0].IsActive !== false || assignments.length || licenses.length || sessions.length) return { terminal: false };
    if (plan && Object.keys(inventory(plan, { submittedAt: read(chain, 'data-on', 'intent')?.submittedAt }).ids).length) {
      return { terminal: false };
    }
    assertExactIdsAbsent(native, ids);
    check(native.query(`SELECT Id FROM FCOS_NomB_Pilot_Scope__c WHERE Actor_Id__c='${actorId}' LIMIT 1`).length === 0,
      'DEVEE_ROLLBACK_SCOPES_REMAIN');
    assertNoFileEffects(native, ids);
    return { terminal: true, result: { exactFixtureIdsRemoved: true, noResidualFiles: true, noResidualScopes: true,
      pilotInactive: true, noResidualGrants: true, noResidualLicenses: true, noOpenSession: true } };
  }

  async function cleanup() {
    const chain = await rows();
    const config = accessConfig(native);
    const accessClean = historicalCleanup ? isClean(await readRollbackPilotAccess(native, config)) : await revokeAccess(config, chain);
    check(accessClean, 'DEVEE_ROLLBACK_REVOCATION_UNVERIFIED');
    const data = read(chain, 'data-on', 'result');
    if (data?.status !== 'enrolled') return;
    const plan = read(chain, 'fixture', 'plan');
    const submittedAt = read(chain, 'data-on', 'intent')?.submittedAt;
    const postimage = freshFixture ? data.postimage : undefined;
    if (!read(chain, 'data-off', 'intent')) {
      const observed = inventory(plan, { persistedIds: data.ids, submittedAt });
      if (freshFixture) check(equal(observed, postimage), 'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH');
      assertNoFileEffects(native, data.ids);
      await assertNoRollbackFixtureDependencies(native, plan, data.ids, { historicalCleanup, postimage });
    }
    return operate('data-off', { ids: data.ids }, () => native.executeApex(cleanupRollbackFixtureApex(plan, data.ids, { historicalCleanup, postimage })), prior => {
      check(equal(prior.ids, data.ids), 'DEVEE_ROLLBACK_DELETE_IDS_CHANGED');
      if (Object.keys(inventory(plan, { submittedAt }).ids).length) return null;
      assertExactIdsAbsent(native, data.ids);
      return { status: 'deleted' };
    });
  }

  return {
    async enroll() {
      const plan = await planForEnrollment();
      const config = accessConfig(native);
      assertNoBroadObjectAccess(config);
      const access = await completeAccess(config, true);
      if (access?.status === 'enrolled') await completeData(plan, true);
    },
    readEnrollment,
    async revokeKnownAccess() {
      const chain = await rows();
      check(await revokeAccess(accessConfig(native), chain), 'DEVEE_ROLLBACK_REVOCATION_UNVERIFIED');
    },
    readJwtOutcome,
    cleanup,
    resumeCleanup: cleanup,
    readCleanup,
    async assertCleanup(expected) {
      const current = await readCleanup();
      check(current.terminal && equal(current.result, expected), 'DEVEE_ROLLBACK_CLEANUP_NOT_VERIFIED');
    },
  };
}
