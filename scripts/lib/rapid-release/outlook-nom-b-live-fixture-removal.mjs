import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { revisionFixtureHashes } from './outlook-devee-wire.mjs';
import { planNomBRollbackEnrollment } from './outlook-nom-b-live-fixture-enrollment.mjs';

const refused = 'NOM_B_ROLLBACK_REMOVAL_SCOPE_REFUSED';
const nativeId = /^[a-zA-Z0-9]{18}$/u;
const quote = value => "'" + value + "'";

export function buildNomBRollbackRemoval({ plan, preimage }) {
  const { preimageDigest, ...scope } = preimage;
  const { ids, statusIds } = scope;
  const target = fcosSalesforceEnvironment(plan.environment);
  check(digest(plan) === digest(planNomBRollbackEnrollment(plan)) && scope.operationId === plan.operation
    && scope.planHash === digest(plan) && digest(scope) === preimageDigest && isDigest(scope.enrollmentReceiptHash)
    && Number.isFinite(Date.parse(scope.closedAt)) && Date.parse(scope.closedAt) >= Date.parse(plan.issuedAt)
    && Object.keys(ids ?? {}).sort().join(',') === 'account,grants,nominations,port,stems'
    && [ids.grants, ids.nominations, ids.stems, statusIds].every(pair => Array.isArray(pair) && pair.length === 2), refused);
  const allIds = [ids.account, ids.port, ...ids.stems, ...ids.nominations, ...ids.grants, ...statusIds];
  check(allIds.every(id => nativeId.test(id ?? '')) && new Set(allIds.map(id => id.slice(0, 15))).size === allIds.length
    && scope.fixtureDigest === digest(ids.nominations.map((id, index) => [id, revisionFixtureHashes[index]])), refused);

  const byId = (type, key, id, conditions) => {
    const where = ['Id=' + quote(id), 'CreatedById=' + quote(plan.operator), ...conditions].join(' AND ');
    return `List<${type}> ${key} = [SELECT Id FROM ${type} WHERE ${where} WITH USER_MODE FOR UPDATE];
System.assertEquals(1, ${key}.size());`;
  };
  const paired = ids.nominations.map((nomination, index) => ({
    scope: byId('FCOS_NomB_Pilot_Scope__c', 'scope' + index, ids.grants[index], [
      'Organization_Id__c=' + quote(plan.org), 'Actor_Id__c=' + quote(plan.actor), 'OwnerId=' + quote(plan.actor),
      'Nomination_Id__c=' + quote(nomination), 'File_SHA256__c=' + quote(revisionFixtureHashes[index]),
      'Expires_At__c=' + plan.expiresAt,
    ]),
    status: byId('Stem_Status__c', 'status' + index, statusIds[index], ['Nomination__c=' + quote(nomination)]),
    nomination: byId('Nomination__c', 'nomination' + index, nomination, [
      'Name=' + quote('FCOS NOM B ROLLBACK ' + ['BODY', 'PDF'][index]),
      'STEM__c=' + quote(ids.stems[index]), 'Account__c=' + quote(ids.account), 'Port__c=' + quote(ids.port),
    ]),
    stem: byId('STEM__c', 'stem' + index, ids.stems[index], ['Account__c=' + quote(ids.account), 'Port__c=' + quote(ids.port)]),
  }));
  const lock = [
    byId('Account', 'account', ids.account, ['Name=' + quote('FCOS NOM B ROLLBACK ' + plan.nonce + ' account')]),
    byId('Port__c', 'port', ids.port, ["Port_Area__c='SINGAPORE'", "Country__c='SINGAPORE'"]),
    ...['stem', 'nomination', 'status', 'scope'].flatMap(group => paired.map(row => row[group])),
  ].join('\n');
  const sandbox = plan.environment === 'devee';
  const nominations = '(' + ids.nominations.map(quote).join(',') + ')';
  const stems = '(' + ids.stems.map(quote).join(',') + ')';
  const del = ['scope0', 'scope1', 'status0', 'status1', 'nomination0', 'nomination1', 'stem0', 'stem1', 'port', 'account']
    .map(name => '    delete as user ' + name + ';').join('\n');
  const apex = `System.assertEquals(Id.valueOf('${plan.org}'), Id.valueOf(UserInfo.getOrganizationId()));
System.assertEquals(Id.valueOf('${plan.operator}'), UserInfo.getUserId());
System.assertEquals('${target.username}', UserInfo.getUserName());
System.assertEquals(${sandbox}, [SELECT IsSandbox FROM Organization LIMIT 1].IsSandbox);
System.assert(FeatureManagement.checkPermission('FCOS_Outlook_Pilot_Fixture_Operator'));
System.assert(Datetime.now().getTime() >= ${Date.parse(scope.closedAt)}L);
${lock}
Id pilot = Id.valueOf('${plan.actor}');
System.assertEquals(0, [SELECT COUNT() FROM AuthSession WHERE UsersId=:pilot WITH USER_MODE]);
System.assertEquals(2, [SELECT COUNT() FROM FCOS_NomB_Pilot_Scope__c WHERE Actor_Id__c='${plan.actor}' WITH USER_MODE]);
System.assertEquals(2, [SELECT COUNT() FROM Stem_Status__c WHERE Nomination__c IN ${nominations} WITH USER_MODE]);
System.assertEquals(0, [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId IN ${nominations} WITH USER_MODE]);
System.assertEquals(0, [SELECT COUNT() FROM Cashflow__c WHERE STEM__c IN ${stems} WITH USER_MODE]);
System.assertEquals(0, [SELECT COUNT() FROM STEM_Payment_Overview__c WHERE STEM__c IN ${stems} WITH USER_MODE]);
System.assertEquals(0, [SELECT COUNT() FROM Mailing_Record__c WHERE STEM__c IN ${stems} WITH USER_MODE]);
Savepoint point = Database.setSavepoint();
Integer queued = Limits.getQueueableJobs(), emailed = Limits.getEmailInvocations();
Integer called = Limits.getCallouts(), futures = Limits.getFutureCalls();
try {
${del}
    System.assertEquals(queued, Limits.getQueueableJobs());
    System.assertEquals(emailed, Limits.getEmailInvocations());
    System.assertEquals(called, Limits.getCallouts());
    System.assertEquals(futures, Limits.getFutureCalls());
} catch (Exception error) {
    Database.rollback(point);
    throw error;
}
`;
  return { apex, apexDigest: digest(Buffer.from(apex)), preimageDigest };
}

const rehearsalEvent = 'outlook_nom_b_live_rehearsal';
const submissionEvent = 'outlook_nom_b_fixture_removal.prepared';
const unresolved = 'NOM_B_FIXTURE_REMOVAL_REQUIRES_ORIGINAL_READBACK';

// The outer rehearsal already owns cleanup intent and terminal readback.
// The same journal pins the native Apex bytes before their single submission.
export async function submitNomBRollbackRemovalOnce({ journal, identity, cleanupOperationId, closure, owner, prepare, submit }) {
  const { deployment, reviewDigest, controllerReceipt } = identity;
  check(/^dpl_[a-zA-Z0-9]+$/u.test(deployment ?? '') && isDigest(reviewDigest)
    && Number.isSafeInteger(controllerReceipt) && controllerReceipt > 0 && closure?.reviewDigest === reviewDigest
    && closure.deployment === deployment && isDigest(closure.fixtureDigest), refused);
  const scope = { deployment, reviewDigest, controllerReceipt };
  const key = operation => digest({ ...scope, operation });
  check(cleanupOperationId === key('cleanup'), refused);

  function verifyOriginal(rows) {
    const original = operation => rows.filter(({ payload }) => payload.data.operationId === key(operation));
    const matches = ({ payload }) => Object.entries(scope).every(([name, value]) => payload.data[name] === value);
    const cleanup = original('cleanup'), stop = original('switch-off');
    check(cleanup.length === 1 && cleanup[0].payload.event === rehearsalEvent + '.intent' && matches(cleanup[0])
      && stop.length === 2 && stop[0].payload.event === rehearsalEvent + '.intent'
      && stop[1].payload.event === rehearsalEvent + '.result' && stop.every(matches)
      && stop[1].payload.data.proof?.closedAt === closure.closedAt
      && stop[1].payload.data.proof?.newRequestsRejected === true && stop[1].payload.data.proof?.lateEnrollmentDenied === true
      && stop[1].payload.data.proof?.mailboxRetryDenied === true
      && rows.indexOf(stop[1]) < rows.indexOf(cleanup[0])
      && isDigest(cleanup[0].payload.recordHash), unresolved);
    return cleanup[0].payload.recordHash;
  }
  const prepared = rows => rows.filter(({ payload }) => payload.event === submissionEvent
    && payload.data.cleanupOperationId === cleanupOperationId);
  const owns = phase => owner.assertExclusive({ ...scope, operationId: cleanupOperationId, phase });
  await owns('native-removal-prepare');
  const first = await journal.read();
  const intentHash = verifyOriginal(first);
  check(prepared(first).length === 0, unresolved);
  const { apex, apexDigest, preimageDigest } = await prepare();
  check(typeof apex === 'string' && digest(Buffer.from(apex)) === apexDigest && isDigest(preimageDigest), refused);
  await owns('native-removal-submit');
  const before = await journal.read();
  check(verifyOriginal(before) === intentHash && prepared(before).length === 0, unresolved);
  const record = { ...scope, cleanupOperationId, intentHash, apexDigest, preimageDigest, fixtureDigest: closure.fixtureDigest };
  await journal.append(submissionEvent, record, { expectedPreviousHash: before.at(-1)?.payload.recordHash ?? null });
  await owns('native-removal-submit');
  const after = await journal.read();
  const receipt = prepared(after);
  check(verifyOriginal(after) === intentHash && receipt.length === 1 && digest(receipt[0].payload.data) === digest(record), unresolved);
  await submit(apex); // Any interruption is resolved by the outer cleanup readback only.
}
