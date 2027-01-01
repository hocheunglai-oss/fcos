import { setTimeout as delay } from 'node:timers/promises';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { revisionFixtureHashes } from './outlook-devee-wire.mjs';

const invalid = 'NOM_B_ROLLBACK_ENROLLMENT_PLAN_INVALID';
const userId = /^005[A-Za-z0-9]{15}$/u;
// These are the only pilot identities accepted by the installed rollback wrapper.
const pilot = Object.freeze({ devee: '005HF000006agBlYAI', production: '005fu00000OCWKrAAP' });
const enrollEvent = 'outlook_nom_b_production_fixture';
const unresolved = 'NOM_B_ROLLBACK_ENROLLMENT_ORIGINAL_REQUIRES_READBACK';
const nativeId = /^[A-Za-z0-9]{18}$/u;
export const forwardDeveeFixtureWindowMs = 480_000;
export const forwardDeveeFixtureNativeWindowMs = 300_000;
export const forwardDeveeFixtureIntentReserveMs = 210_000;
export const forwardDeveeFixtureSubmitReserveMs = 150_000;

export function planNomBRollbackEnrollment({ environment, actor, operator, reviewDigest, issuedAt, expiresAt }) {
  check(environment === 'devee' || environment === 'production', invalid);
  const target = fcosSalesforceEnvironment(environment);
  const issued = Date.parse(issuedAt);
  const expires = Date.parse(expiresAt);
  check(actor === pilot[environment] && userId.test(operator ?? '') && actor !== operator && isDigest(reviewDigest)
    && Number.isFinite(issued) && Number.isFinite(expires) && expires > issued
    && expires - issued <= (environment === 'devee' ? forwardDeveeFixtureWindowMs : 300_000)
    && issued % 1000 === 0 && expires % 1000 === 0, invalid);
  const binding = { environment, org: target.orgId, actor, operator, reviewDigest,
    issuedAt: new Date(issued).toISOString(), expiresAt: new Date(expires).toISOString() };
  const operation = digest({ action: 'nom-b-rollback-fixture-enrollment', ...binding });
  return { ...binding, operation, nonce: operation.slice(0, 32) };
}

// Reuse the installed factory for exact original inserts, including its
// narrowly scoped Movement suppression. All adaptation is in the same
// transaction and only targets the IDs returned by that invocation.
export function createNomBRollbackEnrollmentApex(plan) {
  check(digest(plan) === digest(planNomBRollbackEnrollment(plan)), invalid);
  const sandbox = plan.environment === 'devee';
  const expires = Date.parse(plan.expiresAt);
  const earliest = Math.max(Date.parse(plan.issuedAt), expires - forwardDeveeFixtureNativeWindowMs);
  const org = fcosSalesforceEnvironment(plan.environment);
  const accountName = 'FCOS NOM B ROLLBACK ' + plan.nonce + ' account';
  const scopePair = ['pair.bodyNominationId', 'pair.pdfNominationId'].map((id, index) =>
    `new FCOS_NomB_Pilot_Scope__c(Organization_Id__c='${plan.org}', Actor_Id__c='${plan.actor}',
        OwnerId=pilot, Nomination_Id__c=String.valueOf(${id}), File_SHA256__c='${revisionFixtureHashes[index]}', Expires_At__c=expiry)`);
  return `System.assertEquals(Id.valueOf('${plan.org}'), Id.valueOf(UserInfo.getOrganizationId()));
System.assertEquals(Id.valueOf('${plan.operator}'), UserInfo.getUserId());
System.assertEquals('${org.username}', UserInfo.getUserName());
System.assertEquals(${sandbox}, [SELECT IsSandbox FROM Organization LIMIT 1].IsSandbox);
System.assert(FeatureManagement.checkPermission('FCOS_Outlook_Pilot_Fixture_Operator'));
System.assert(Datetime.now().getTime() >= ${earliest}L
    && Datetime.now().getTime() < ${expires}L);
Id pilot = Id.valueOf('${plan.actor}');
Datetime expiry = Datetime.newInstance(${Date.parse(plan.expiresAt)}L);
System.assertEquals(1, [SELECT COUNT() FROM User WHERE Id=:pilot AND IsActive=true WITH USER_MODE]);
System.assertEquals(0, [SELECT COUNT() FROM Account WHERE Name='${accountName}' WITH USER_MODE]);
System.assertEquals(0, [SELECT COUNT() FROM FCOS_NomB_Pilot_Scope__c
    WHERE Actor_Id__c='${plan.actor}' WITH USER_MODE]);
System.assertEquals(0, [SELECT COUNT() FROM AuthSession WHERE UsersId=:pilot WITH USER_MODE]);

Savepoint point = Database.setSavepoint();
Integer queued = Limits.getQueueableJobs(), emails = Limits.getEmailInvocations();
Integer callouts = Limits.getCallouts(), futures = Limits.getFutureCalls();
try {
    FcosOutlookPilotStemFactory.FixturePair pair =
        FcosOutlookPilotStemFactory.createReviewedPair('${plan.operation}', expiry);
    Set<Id> stems = new Set<Id>{pair.bodyStemId, pair.pdfStemId};
    Set<Id> nominations = new Set<Id>{pair.bodyNominationId, pair.pdfNominationId};
    System.assertEquals(2, stems.size());
    System.assertEquals(2, nominations.size());
    Account buyer = new Account(Id=pair.accountId, Name='${accountName}');
    update as user buyer;
    List<STEM__c> stemRows = new List<STEM__c>{
        new STEM__c(Id=pair.bodyStemId, Port__c=pair.portId),
        new STEM__c(Id=pair.pdfStemId, Port__c=pair.portId)
    };
    update as user stemRows;
    List<Nomination__c> nomRows = new List<Nomination__c>{
        new Nomination__c(Id=pair.bodyNominationId, Name='FCOS NOM B ROLLBACK BODY'),
        new Nomination__c(Id=pair.pdfNominationId, Name='FCOS NOM B ROLLBACK PDF')
    };
    update as user nomRows;
    List<FCOS_NomB_Pilot_Scope__c> scopes = new List<FCOS_NomB_Pilot_Scope__c>{
        ${scopePair.join(',\n        ')}
    };
    insert as user scopes;
    List<Nomination__c> saved = [
        SELECT Id,Name,STEM__c,STEM__r.Name,STEM__r.Account__c,STEM__r.Port__c,Account__c,Account__r.Name,Port__c,
            Port__r.Port_Area__c,Port__r.Country__c,Received__c,Deprecated__c,RecordType.DeveloperName
        FROM Nomination__c WHERE Id IN :nominations WITH USER_MODE
    ];
    System.assertEquals(2,saved.size());
    for (Nomination__c row : saved) {
        Boolean body = row.Id == pair.bodyNominationId;
        System.assertEquals('FCOS NOM B ROLLBACK ' + (body ? 'BODY' : 'PDF'),row.Name);
        System.assertEquals(body ? pair.bodyStemId : pair.pdfStemId,row.STEM__c);
        System.assert(String.isNotBlank(row.STEM__r.Name));
        System.assertEquals(pair.accountId,row.Account__c);
        System.assertEquals(pair.accountId,row.STEM__r.Account__c);
        System.assertEquals('${accountName}',row.Account__r.Name);
        System.assertEquals(pair.portId,row.Port__c);
        System.assertEquals(pair.portId,row.STEM__r.Port__c);
        System.assertEquals('SINGAPORE',row.Port__r.Port_Area__c);
        System.assertEquals('SINGAPORE',row.Port__r.Country__c);
        System.assertEquals('Buyer',row.RecordType.DeveloperName);
        System.assertEquals('🔴',row.Received__c);
        System.assertEquals(false,row.Deprecated__c);
    }
    System.assertEquals(2, [SELECT COUNT() FROM Stem_Status__c WHERE Nomination__c IN :nominations WITH USER_MODE]);
    System.assertEquals(0, [SELECT COUNT() FROM Cashflow__c WHERE STEM__c IN :stems WITH USER_MODE]);
    System.assertEquals(0, [SELECT COUNT() FROM STEM_Payment_Overview__c WHERE STEM__c IN :stems WITH USER_MODE]);
    System.assertEquals(0, [SELECT COUNT() FROM Mailing_Record__c WHERE STEM__c IN :stems WITH USER_MODE]);
    System.assertEquals(0, [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId IN :nominations WITH USER_MODE]);
    System.assertEquals(queued,Limits.getQueueableJobs());
    System.assertEquals(emails,Limits.getEmailInvocations());
    System.assertEquals(callouts,Limits.getCallouts());
    System.assertEquals(futures,Limits.getFutureCalls());
} catch (Exception error) {
    Database.rollback(point);
    throw error;
}
`;
}

function assertEnrolledPair(observed, binding) {
  const ids = observed?.ids;
  check(observed?.state === 'verified' && observed.operationId === binding.operationId && observed.planHash === binding.planHash
    && observed.org === binding.org && observed.operator === binding.operator && observed.actor === binding.actor
    && observed.transactionMode === 'all_or_none' && observed.postimageVerified === true
    && Object.keys(ids ?? {}).sort().join(',') === 'account,grants,nominations,port,stems'
    && [ids.grants, ids.nominations, ids.stems].every(pair => Array.isArray(pair) && pair.length === 2), unresolved);
  const all = [ids.account, ids.port, ...ids.grants, ...ids.nominations, ...ids.stems];
  check(all.every(id => nativeId.test(id ?? '')) && new Set(all.map(id => id.slice(0, 15))).size === all.length, unresolved);
  return ids;
}

// Intent must be durable before the native transaction. An uncertain response
// leaves the original operation eligible for readback only, even after expiry.
export async function enrollNomBRollbackFixtures({ owner, journal, plan, provider, now = Date.now, diagnose = () => {},
  wait = delay }) {
  const apex = createNomBRollbackEnrollmentApex(plan);
  const { org, actor, operator, operation: operationId } = plan;
  const binding = { org, actor, operator, operationId, planHash: digest(plan), apexDigest: digest(Buffer.from(apex)) };
  const record = { operationId, planHash: binding.planHash, apexDigest: binding.apexDigest };
  const owned = phase => owner.assertExclusive({ ...binding, phase });
  const chain = async () => {
    const rows = await journal.read();
    const events = rows.filter(row => row.payload.data.operationId === operationId);
    check(events.length <= 2 && events.every(({ payload }, index) => payload.event === enrollEvent + (index ? '.result' : '.intent')
      && payload.data.planHash === record.planHash && payload.data.apexDigest === record.apexDigest), unresolved);
    return { events, tail: rows.at(-1)?.payload.recordHash ?? null };
  };
  await owned('fixture-enrollment-readback');
  const initial = await chain();
  if (!initial.events.length) {
    const deveeBudget = plan.environment === 'devee'
      && Date.parse(plan.expiresAt) - Date.parse(plan.issuedAt) === forwardDeveeFixtureWindowMs;
    const requireDevTime = (phase, minimum) => {
      if (!deveeBudget) return;
      const remainingMs = Math.max(0, Date.parse(plan.expiresAt) - now());
      diagnose({ phase, status: remainingMs >= minimum ? 'ready' : 'insufficient_time', remainingMs });
      check(remainingMs >= minimum, 'NOM_B_DEVEE_FIXTURE_TIME_BUDGET');
    };
    check(Date.parse(plan.issuedAt) <= now() && now() < Date.parse(plan.expiresAt), invalid);
    if (deveeBudget) {
      const earlyByMs = Date.parse(plan.expiresAt) - forwardDeveeFixtureNativeWindowMs - now();
      if (earlyByMs > 0) {
        diagnose({ phase: 'enrollment-entry', status: 'waiting_for_native_window', waitMs: earlyByMs });
        await wait(earlyByMs);
        await owned('fixture-enrollment-readback');
        check(Date.parse(plan.expiresAt) - now() <= forwardDeveeFixtureNativeWindowMs, invalid);
      }
    }
    requireDevTime('enrollment-entry', forwardDeveeFixtureIntentReserveMs);
    const before = await provider.readOriginal(binding);
    check(before?.state === 'absent' && before.operationId === operationId && before.planHash === binding.planHash
      && before.org === org && before.actor === actor && before.operator === operator, unresolved);
    await owned('fixture-enrollment-intent');
    requireDevTime('enrollment-intent', forwardDeveeFixtureIntentReserveMs);
    await journal.append(enrollEvent + '.intent', record, { expectedPreviousHash: initial.tail });
    await owned('fixture-enrollment-submit');
    if (!deveeBudget) check(now() < Date.parse(plan.expiresAt), unresolved);
    try {
      requireDevTime('enrollment-preflight', forwardDeveeFixtureSubmitReserveMs);
      await provider.submitOnce({ ...binding, apex });
    } catch (error) {
      if (deveeBudget && error.message === 'NOM_B_DEVEE_FIXTURE_TIME_BUDGET') {
        // This code is emitted only before the native write call. Still require
        // exact native absence and the original journal before closing the intent.
        await owned('fixture-enrollment-no-submission');
        const observed = await provider.readOriginal(binding);
        check(observed?.state === 'absent' && observed.operationId === operationId && observed.planHash === binding.planHash
          && observed.org === org && observed.actor === actor && observed.operator === operator, unresolved);
        const state = await chain();
        check(state.events.length === 1, unresolved);
        await journal.append(enrollEvent + '.result', { ...record, outcome: 'not_applied', reason: 'devee_fixture_time_budget' },
          { expectedPreviousHash: state.tail });
        throw error;
      }
      // Resolve uncertain acknowledgements by reading the original operation.
    }
  }
  await owned('fixture-enrollment-readback');
  const ids = assertEnrolledPair(await provider.readOriginal(binding), binding);
  const result = { ...record, outcome: 'verified', idsDigest: digest(ids) };
  const final = await chain();
  check(final.events.length >= 1, unresolved);
  if (final.events.length === 2) check(digest(final.events[1].payload.data) === digest(result), unresolved);
  else await journal.append(enrollEvent + '.result', result, { expectedPreviousHash: final.tail });
  return { ...result, ids };
}

// Discover only the original transaction's nonce and native relationships.
// A missing marker is an empty preimage only before a durable intent exists.
export async function readOriginalNomBRollbackEnrollment({ plan, native, assertExclusive }) {
  check(digest(plan) === digest(planNomBRollbackEnrollment(plan)) && typeof assertExclusive === 'function', invalid);
  const target = fcosSalesforceEnvironment(plan.environment);
  const binding = { org: plan.org, actor: plan.actor, operator: plan.operator, operationId: plan.operation, planHash: digest(plan) };
  const own = () => assertExclusive({ ...binding, phase: 'verify-original-fixture-enrollment' });
  const exactIds = values => {
    check(values.every(id => nativeId.test(id ?? '')), unresolved);
    return '(' + values.map(id => "'" + id + "'").join(',') + ')';
  };
  const query = async soql => {
    const result = await native.query(soql);
    check(result?.done === true && Array.isArray(result.records) && result.totalSize === result.records.length, unresolved);
    return result.records;
  };
  async function verifyIdentity() {
    const identity = await native.verifyIdentity();
    check(identity?.org === target.orgId && identity.username === target.username && identity.userId === plan.operator
      && identity.isSandbox === (plan.environment === 'devee'), unresolved);
  }
  await own();
  await verifyIdentity();
  const audit = 'Id,CreatedById,CreatedDate';
  const rollbackMarker = 'FCOS NOM B ROLLBACK ' + plan.nonce + ' account';
  const oldMarker = 'FCOS NOM B Pilot ' + plan.operation;
  const [accounts, granted] = await Promise.all([
    query(`SELECT ${audit},Name FROM Account WHERE Name IN ('${rollbackMarker}','${oldMarker}') LIMIT 2`),
    query(`SELECT ${audit},LastModifiedById,OwnerId,Actor_Id__c,Organization_Id__c,Nomination_Id__c,File_SHA256__c,Expires_At__c
FROM FCOS_NomB_Pilot_Scope__c WHERE Actor_Id__c='${plan.actor}' LIMIT 3`),
  ]);
  if (!accounts.length && !granted.length) {
    await verifyIdentity();
    await own();
    return { ...binding, state: 'absent' };
  }
  const created = Date.parse(accounts[0]?.CreatedDate);
  const belongs = row => nativeId.test(row?.Id ?? '') && row.CreatedById === plan.operator
    && Date.parse(row.CreatedDate) >= created && Date.parse(row.CreatedDate) < Date.parse(plan.expiresAt);
  check(accounts.length === 1 && accounts[0].Name === rollbackMarker && belongs(accounts[0])
    && created >= Date.parse(plan.issuedAt) && granted.length === 2, unresolved);
  const [account] = accounts;
  const [stems, nominations] = await Promise.all([
    query(`SELECT ${audit},Name,Port__c FROM STEM__c WHERE Account__c='${account.Id}' LIMIT 3`),
    query(`SELECT ${audit},Name,STEM__c,Port__c,RecordType.DeveloperName,Received__c,Deprecated__c
FROM Nomination__c WHERE Account__c='${account.Id}' LIMIT 3`),
  ]);
  check(stems.length === 2 && nominations.length === 2 && stems.every(belongs) && nominations.every(belongs), unresolved);
  const portId = stems[0].Port__c;
  check(nativeId.test(portId ?? '') && stems.every(row => row.Port__c === portId && row.Name?.trim()), unresolved);
  const ordered = ['BODY', 'PDF'].map((label, index) => {
    const rows = nominations.filter(row => row.Name === 'FCOS NOM B ROLLBACK ' + label);
    check(rows.length === 1, unresolved);
    const [nomination] = rows;
    const matches = granted.filter(row => row.Nomination_Id__c === nomination.Id);
    check(stems.some(row => row.Id === nomination.STEM__c) && nomination.Port__c === portId
      && nomination.RecordType?.DeveloperName === 'Buyer' && nomination.Received__c === '🔴' && nomination.Deprecated__c === false
      && matches.length === 1, unresolved);
    const [scope] = matches;
    check(belongs(scope) && scope.LastModifiedById === plan.operator && scope.OwnerId === plan.actor
      && scope.Actor_Id__c === plan.actor && scope.Organization_Id__c === plan.org
      && scope.File_SHA256__c === revisionFixtureHashes[index] && Date.parse(scope.Expires_At__c) === Date.parse(plan.expiresAt), unresolved);
    return { nominationId: nomination.Id, stemId: nomination.STEM__c, scopeId: scope.Id };
  });
  const nominationIds = ordered.map(row => row.nominationId);
  const stemIds = ordered.map(row => row.stemId);
  const nomList = exactIds(nominationIds), stemList = exactIds(stemIds);
  const [ports, statuses, files, cash, payments, mailing] = await Promise.all([
    query(`SELECT ${audit},Port_Area__c,Country__c FROM Port__c WHERE Id='${portId}' LIMIT 2`),
    query(`SELECT ${audit},Nomination__c FROM Stem_Status__c WHERE Nomination__c IN ` + nomList + ' LIMIT 3'),
    query('SELECT Id FROM ContentDocumentLink WHERE LinkedEntityId IN ' + nomList + ' LIMIT 1'),
    query('SELECT Id FROM Cashflow__c WHERE STEM__c IN ' + stemList + ' LIMIT 1'),
    query('SELECT Id FROM STEM_Payment_Overview__c WHERE STEM__c IN ' + stemList + ' LIMIT 1'),
    query('SELECT Id FROM Mailing_Record__c WHERE STEM__c IN ' + stemList + ' LIMIT 1'),
  ]);
  check(ports.length === 1 && ports[0].Id === portId && belongs(ports[0]) && ports[0].Port_Area__c === 'SINGAPORE'
    && ports[0].Country__c === 'SINGAPORE' && statuses.length === 2
    && statuses.every(belongs)
    && nominationIds.every(id => statuses.filter(row => row.Nomination__c === id).length === 1)
    && [files, cash, payments, mailing].every(rows => rows.length === 0), unresolved);
  await verifyIdentity();
  await own();
  const observed = { ...binding, state: 'verified', transactionMode: 'all_or_none', postimageVerified: true,
    ids: { account: account.Id, port: portId, stems: stemIds, nominations: nominationIds, grants: ordered.map(row => row.scopeId) } };
  const ids = assertEnrolledPair(observed, binding);
  const statusIds = nominationIds.map(nomination => statuses.find(row => row.Nomination__c === nomination).Id);
  const allIds = [ids.account, ids.port, ...ids.stems, ...ids.nominations, ...ids.grants, ...statusIds];
  check(new Set(allIds.map(value => value.slice(0, 15))).size === allIds.length, unresolved);
  return { ...observed, statusIds };
}
