import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check } from './contract.mjs';

const target = fcosSalesforceEnvironment('devee');
const mode = 'devee-rollback-only';
const pilot = 'fcos-outlook-pilot@cosulich.com.hk.devee';
const cases = Object.freeze({
  body: 'FCOS-DEVEE-synthetic-body-NOM-B.pdf',
  attachment: 'FCOS-DEVEE-synthetic-NOM-B.pdf',
});
const objects = Object.freeze({
  accountId: 'Account',
  portId: 'Port__c',
  stemId: 'STEM__c',
  nominationId: 'Nomination__c',
  contentDocumentId: 'ContentDocument',
  contentVersionId: 'ContentVersion',
  receiptId: 'FCOS_Nomination_Filing__c',
});
const ids = Object.keys(objects);
const isId = (value, prefix = '') => typeof value === 'string' && value.startsWith(prefix) && /^[A-Za-z0-9]{18}$/.test(value);
const exact = (value, keys) => value && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function outlookDeveeTransactionPlan(input) {
  const { orgId, actorId, actorUsername, sourceKind, sourceDigest, fileSha256, bridgeDigest, fixturePlanHash, fileSize, expiresAt } = input;
  check(target.isSandbox && orgId === target.orgId && isId(actorId, '005') && actorUsername === pilot
    && Object.hasOwn(cases, sourceKind) && [sourceDigest, fileSha256, bridgeDigest, fixturePlanHash].every(isDigest)
    && Number.isSafeInteger(fileSize) && fileSize >= 6 && fileSize <= 524288 && Number.isSafeInteger(expiresAt),
  'OUTLOOK_DEVEE_TRANSACTION_PLAN_INVALID');
  const fields = { mode, orgId, actorId, actorUsername, sourceKind, sourceDigest, fileSha256, bridgeDigest, fixturePlanHash, fileSize, expiresAt };
  const hash = digest(fields);
  return Object.freeze({ ...fields, hash, requestKey: digest('fcos-outlook-devee-rollback-v1|' + hash + '|' + sourceKind + '|' + fileSha256), fileName: cases[sourceKind] });
}

function assertEnrollment(plan, enrollment, now) {
  check(enrollment?.orgId === plan.orgId && enrollment.isSandbox === true && enrollment.instanceUrl === target.instanceUrl
    && enrollment.actorId === plan.actorId && enrollment.username === pilot && enrollment.active === true && enrollment.isAdmin === false
    && enrollment.scopeCount === 1 && enrollment.scopeName === 'RollbackPilot' && enrollment.nominationId === null
    && enrollment.fileSha256 === plan.fileSha256 && enrollment.requestHash === plan.hash
    && enrollment.bridgeDigest === plan.bridgeDigest && enrollment.fixturePlanHash === plan.fixturePlanHash
    && enrollment.expiresAt === plan.expiresAt && now < plan.expiresAt && plan.expiresAt <= now + 900000,
  'OUTLOOK_DEVEE_TRANSACTION_ENROLLMENT_INVALID');
}

function verifyNative(plan, result) {
  check(exact(result, ['orgId', 'salesforceUserId', 'requestKey', 'requestHash', 'sourceKind', 'sha256', 'rolledBack', ...ids])
    && result.orgId === plan.orgId && result.salesforceUserId === plan.actorId && result.requestKey === plan.requestKey
    && result.requestHash === plan.hash && result.sourceKind === plan.sourceKind && result.sha256 === plan.fileSha256
    && result.rolledBack === true && ids.every(key => isId(result[key])) && new Set(ids.map(key => result[key])).size === ids.length
    && result.accountId.startsWith('001') && result.contentDocumentId.startsWith('069') && result.contentVersionId.startsWith('068'),
  'OUTLOOK_DEVEE_TRANSACTION_NATIVE_RESULT_INVALID');
  return Object.fromEntries(ids.map(key => [key, result[key]]));
}

// The reader must use a separately verified DEVEE admin client, never the pilot's token.
export async function readOutlookDeveeTransactionAbsence({ plan, recordIds, readIdentity, queryAll }) {
  const identity = await readIdentity();
  check(identity.orgId === target.orgId && identity.instanceUrl === target.instanceUrl && identity.username === target.username
    && identity.isSandbox === true && identity.active === true && identity.isAdmin === true,
  'OUTLOOK_DEVEE_TRANSACTION_READER_INVALID');
  const reads = await Promise.all(ids.map(async key => {
    const id = recordIds[key];
    check(isId(id), 'OUTLOOK_DEVEE_TRANSACTION_RECORD_INVALID');
    const response = await queryAll('SELECT Id FROM ' + objects[key] + " WHERE Id = '" + id + "'");
    check(response?.done === true && response.totalSize === 0 && Array.isArray(response.records) && response.records.length === 0,
      'OUTLOOK_DEVEE_TRANSACTION_RECORD_STILL_PRESENT');
    return { object: objects[key], id, count: 0 };
  }));
  return { orgId: plan.orgId, requestKey: plan.requestKey, reads };
}

// withOwner holds the protected DEVEE operation lock for this whole callback.
// Journal and browser provenance are supplied by the trusted operator boundary.
export async function runOutlookDeveeTransaction({
  plan: suppliedPlan, readReviewedOfficeSource, readEnrollment, withOwner, journal, provider, reader, now = Date.now,
}) {
  const plan = outlookDeveeTransactionPlan(suppliedPlan);
  check(suppliedPlan.hash === plan.hash && suppliedPlan.requestKey === plan.requestKey,
    'OUTLOOK_DEVEE_TRANSACTION_PLAN_CHANGED');
  return withOwner(plan, async assertOwner => {
    const chain = await journal.read();
    const operation = chain.filter(row => row.payload.data.operationId === plan.requestKey);
    const intent = operation.find(row => row.payload.event === 'outlook_devee_transaction.intent');
    const acknowledged = operation.find(row => row.payload.event === 'outlook_devee_transaction.rollback');
    const completed = operation.find(row => row.payload.event === 'outlook_devee_transaction.result');
    if (completed) return completed;
    check(!intent || acknowledged, 'OUTLOOK_DEVEE_TRANSACTION_OUTCOME_UNKNOWN');

    let native;
    if (acknowledged) {
      native = acknowledged.payload.data.native;
    } else {
      const reviewed = await readReviewedOfficeSource(plan);
      const file = reviewed?.file;
      check(reviewed?.sourceKind === plan.sourceKind && reviewed.sourceDigest === plan.sourceDigest
        && file?.bytes instanceof Uint8Array && file.bytes.length === plan.fileSize && digest(Buffer.from(file.bytes)) === plan.fileSha256
        && file.name === plan.fileName && file.mime === 'application/pdf', 'OUTLOOK_DEVEE_TRANSACTION_OFFICE_SOURCE_CHANGED');
      const bytes = Buffer.from(file.bytes);
      check(bytes.subarray(0, 5).toString('ascii') === '%PDF-', 'OUTLOOK_DEVEE_TRANSACTION_PDF_INVALID');
      assertEnrollment(plan, await readEnrollment(plan), now());
      const principal = await provider.readIdentity();
      check(principal?.organization_id === plan.orgId && principal.user_id === plan.actorId
        && principal.preferred_username === pilot && principal.active === true, 'OUTLOOK_DEVEE_TRANSACTION_ACTOR_CHANGED');
      const ownerDigest = await assertOwner();
      check(isDigest(ownerDigest), 'OUTLOOK_DEVEE_TRANSACTION_OWNER_INVALID');
      const recorded = await journal.append('outlook_devee_transaction.intent', {
        operationId: plan.requestKey, mode, planHash: plan.hash, sourceKind: plan.sourceKind, ownerDigest,
      }, { expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null });
      native = await provider.fileRollback({
        requestKey: plan.requestKey, requestHash: plan.hash, salesforceUserId: plan.actorId, sourceKind: plan.sourceKind,
        file: { id: plan.sourceKind === 'body' ? 'email-pdf' : 'enrolled-attachment', sourceId: 'FCOS-OUTLOOK-PILOT-' + plan.sourceDigest,
          name: plan.fileName, mime: file.mime, size: bytes.length, sha256: plan.fileSha256, base64: bytes.toString('base64') },
      });
      verifyNative(plan, native);
      check(isDigest(await assertOwner()), 'OUTLOOK_DEVEE_TRANSACTION_OWNER_INVALID');
      await journal.append('outlook_devee_transaction.rollback', {
        operationId: plan.requestKey, mode, planHash: plan.hash, native,
      }, { expectedPreviousHash: recorded.payload.recordHash });
    }

    const recordIds = verifyNative(plan, native);
    const absence = await readOutlookDeveeTransactionAbsence({ plan, recordIds, readIdentity: reader.readIdentity, queryAll: reader.queryAll });
    const latest = await journal.read();
    const verified = latest.find(row => row.payload.event === 'outlook_devee_transaction.result'
      && row.payload.data.operationId === plan.requestKey);
    if (verified) return verified;
    check(isDigest(await assertOwner()), 'OUTLOOK_DEVEE_TRANSACTION_OWNER_INVALID');
    return journal.append('outlook_devee_transaction.result', {
      operationId: plan.requestKey, mode, planHash: plan.hash, sourceKind: plan.sourceKind, absenceDigest: digest(absence),
    }, { expectedPreviousHash: latest.at(-1)?.payload.recordHash ?? null });
  });
}

// Construct one private pilot connection. The credential stays inside the
// request closure and cannot be supplied through the reviewed Office payload.
export function createOutlookDeveeTransactionProvider({ acquirePilotAccess, fetchImpl = fetch }) {
  let connection;
  async function request(path, body, token) {
    const response = await fetchImpl(target.instanceUrl + path, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: { authorization: 'Bearer ' + token, accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    check(response.ok, 'OUTLOOK_DEVEE_TRANSACTION_PROVIDER_REFUSED');
    return response.json();
  }

  return {
    async readIdentity() {
      connection = undefined;
      const credential = await acquirePilotAccess();
      check(credential?.instanceUrl === target.instanceUrl && /^[A-Za-z0-9.!_~+/=-]{12,4096}$/.test(credential.access || ''),
        'OUTLOOK_DEVEE_TRANSACTION_CREDENTIAL_SCOPE_INVALID');
      const identity = await request('/services/oauth2/userinfo', undefined, credential.access);
      check(identity.organization_id === target.orgId && identity.preferred_username === pilot && identity.active === true,
        'OUTLOOK_DEVEE_TRANSACTION_ACTOR_CHANGED');
      connection = { actorId: identity.user_id, access: credential.access };
      return identity;
    },
    async fileRollback(input) {
      check(connection && input.salesforceUserId === connection.actorId, 'OUTLOOK_DEVEE_TRANSACTION_ACTOR_CHANGED');
      const { access } = connection;
      connection = undefined;
      return request('/services/apexrest/fcos/nomination-filing/v1/fixture', input, access);
    },
  };
}

// Call from the pilot staging admission after validating both native journal
// chains and the original bridge restore receipt with their allowed actors.
export function verifyOutlookDeveePilotCompletion({ fixturePlan, cases: completedCases, scopeJournal, restoreJournal }) {
  check(completedCases?.length === 2, 'OUTLOOK_DEVEE_BOTH_SOURCES_REQUIRED');
  const scopeOrRestore = (chain, event, fixtureReceiptId) => {
    check(Array.isArray(chain), 'OUTLOOK_DEVEE_BRIDGE_RESTORE_REQUIRED');
    const matches = chain.filter(row => row.payload.event === event
      && row.payload.data.planHash === fixturePlan.hash
      && (fixtureReceiptId === undefined || row.payload.data.fixtureReceiptId === fixtureReceiptId));
    check(matches.length === 1 && isDigest(matches[0].payload.recordHash), 'OUTLOOK_DEVEE_BRIDGE_RESTORE_REQUIRED');
    return matches[0].payload;
  };
  const proofs = completedCases.map(({ plan: input, journal, fixtureReceiptId, scopeJournal: caseScope, restoreJournal: caseRestore }) => {
    const isolated = fixtureReceiptId !== undefined;
    check(!isolated || Number.isSafeInteger(fixtureReceiptId) && fixtureReceiptId > 0
      && Array.isArray(caseScope) && Array.isArray(caseRestore), 'OUTLOOK_DEVEE_FIXTURE_WINDOW_INVALID');
    const currentScope = isolated ? caseScope : scopeJournal;
    const currentRestore = isolated ? caseRestore : restoreJournal;
    if (isolated) {
      const scopeStart = scopeOrRestore(currentScope, 'release.prepared', fixtureReceiptId);
      const restoreStart = scopeOrRestore(currentRestore, 'release.prepared', fixtureReceiptId);
      check(scopeStart.recordHash === restoreStart.recordHash, 'OUTLOOK_DEVEE_FIXTURE_WINDOW_INVALID');
    }
    check(Array.isArray(currentScope), 'OUTLOOK_DEVEE_VERIFIED_CASE_REQUIRED');
    const plan = outlookDeveeTransactionPlan(input);
    check(input.hash === plan.hash && input.requestKey === plan.requestKey
      && plan.fixturePlanHash === fixturePlan.hash && plan.bridgeDigest === fixturePlan.installedBridge,
    'OUTLOOK_DEVEE_TRANSACTION_PLAN_CHANGED');
    const select = (chain, event, operationId) => {
      const matches = chain.filter(row => row.payload.event === event && row.payload.data.operationId === operationId);
      check(matches.length === 1 && isDigest(matches[0].payload.recordHash)
        && matches[0].payload.data.planHash === plan.hash, 'OUTLOOK_DEVEE_VERIFIED_CASE_REQUIRED');
      return matches[0].payload;
    };
    const intent = select(journal, 'outlook_devee_transaction.intent', plan.requestKey);
    const rollback = select(journal, 'outlook_devee_transaction.rollback', plan.requestKey);
    verifyNative(plan, rollback.data.native);
    const verified = select(journal, 'outlook_devee_transaction.result', plan.requestKey);
    const removal = select(currentScope, 'outlook_devee_scope_delete.result', plan.requestKey + ':scope-delete');
    check(intent.data.mode === mode && rollback.data.mode === mode && verified.data.mode === mode
      && verified.data.sourceKind === plan.sourceKind && isDigest(verified.data.absenceDigest)
      && isId(removal.data.scopeId), 'OUTLOOK_DEVEE_VERIFIED_CASE_REQUIRED');
    const restored = scopeOrRestore(currentRestore, 'release.complete', fixtureReceiptId);
    check(restored.data.state === 'devee_pilot_restored' && restored.data.environment === 'devee'
      && isDigest(restored.data.deploymentDigest), 'OUTLOOK_DEVEE_BRIDGE_RESTORE_REQUIRED');
    return { sourceKind: plan.sourceKind, sourceDigest: plan.sourceDigest,
      result: verified.recordHash, removedScope: removal.recordHash, restored: restored.recordHash };
  });
  check(new Set(proofs.map(proof => proof.sourceKind)).size === 2
    && new Set(proofs.map(proof => proof.sourceDigest)).size === 2, 'OUTLOOK_DEVEE_BOTH_SOURCES_REQUIRED');
  return { mode, fixturePlanHash: fixturePlan.hash,
    evidenceDigest: digest({ proofs, restored: proofs.map(proof => proof.restored) }) };
}
