import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { revisionFixtureHashes } from './outlook-devee-wire.mjs';
import { createNomBRollbackCaseGuard, verifyNomBLiveFixture } from './outlook-nom-b-live-fixture-proof.mjs';
import { assertNomBWrapperCleanupWitness } from './outlook-nom-b-wrapper-receipt-proof.mjs';

const refused = 'NOM_B_LIVE_FIXTURE_NATIVE_READ_REFUSED';
const nativeId = /^[A-Za-z0-9]{18}$/u;
const nativeUser = /^005[A-Za-z0-9]{15}$/u;
const audit = 'Id,CreatedById,CreatedDate';

function requirePinnedIds(ids) {
  check(ids && Object.keys(ids).sort().join(',') === 'account,grants,nominations,port,stems'
    && [ids.grants, ids.nominations, ids.stems].every(pair => Array.isArray(pair) && pair.length === 2), refused);
  const entries = [ids.account, ids.port, ...ids.stems, ...ids.nominations, ...ids.grants];
  check(entries.every(id => nativeId.test(id ?? ''))
    && new Set(entries.map(id => id.slice(0, 15))).size === entries.length, refused);
}

const quoted = value => "'" + value + "'";
const exactList = values => '(' + values.map(quoted).join(',') + ')';
const nativeRow = row => ({ id: row.Id, createdBy: row.CreatedById, createdAt: row.CreatedDate });

function createFixtureReader({ native, plan, ids, assertExclusive, phase }) {
  requirePinnedIds(ids);
  const sandbox = plan?.environment === 'devee';
  check(sandbox || plan?.environment === undefined || plan.environment === 'production', refused);
  const target = fcosSalesforceEnvironment(sandbox ? 'devee' : 'production');
  check(plan?.org === target.orgId && nativeUser.test(plan?.operator ?? '') && nativeUser.test(plan?.actor ?? '')
    && plan.operator !== plan.actor && typeof assertExclusive === 'function', refused);
  const owned = () => assertExclusive({ plan, ids, phase });
  async function verifyIdentity() {
    const actor = await native.verifyIdentity();
    check(actor?.org === target.orgId && actor.isSandbox === sandbox && actor.userId === plan.operator
      && actor.username === target.username, refused);
  }
  async function query(sql) {
    const result = await native.query(sql);
    check(result?.done === true && Array.isArray(result.records) && result.totalSize === result.records.length, refused);
    return result.records;
  }
  return { owned, verifyIdentity, query, target, sandbox };
}

// The caller supplies the native owner bound to the protected rehearsal. The
// IDs come from its enrollment receipt. This adapter only reads those records.
export async function readNomBLiveFixtureInventory({ native, plan, ids, assertExclusive, verifyWrapper, now = Date.now }) {
  const { owned, verifyIdentity, query, target, sandbox } = createFixtureReader({ native, plan, ids, assertExclusive, phase: 'native-fixture-readback' });
  async function exact(fields, object, requested) {
    const records = await query(`SELECT ${fields} FROM ${object} WHERE Id IN ${exactList(requested)} LIMIT ${requested.length + 1}`);
    check(records.length === requested.length && requested.every(id => records.filter(row => row.Id === id).length === 1), refused);
    return requested.map(id => records.find(row => row.Id === id));
  }
  await owned();
  await verifyIdentity();
  const wrapper = plan.receiptEvidence === 'installed-wrapper';
  if (wrapper) {
    check(typeof verifyWrapper === 'function', refused);
    await verifyWrapper();
  }
  const [[account], [port], stems, nominations, grants, fileLinks, filingReceipts] = await Promise.all([
    exact(audit + ',Name', 'Account', [ids.account]),
    exact(audit + ',Port_Area__c,Country__c', 'Port__c', [ids.port]),
    exact(audit + ',Name,Account__c,Port__c', 'STEM__c', ids.stems),
    exact(audit + ',Name,STEM__c,Account__c,Port__c,RecordType.Name,RecordType.DeveloperName,Received__c,Deprecated__c', 'Nomination__c', ids.nominations),
    exact(audit + ',Organization_Id__c,Actor_Id__c,OwnerId,LastModifiedById,Nomination_Id__c,File_SHA256__c,Expires_At__c',
      'FCOS_NomB_Pilot_Scope__c', ids.grants),
    query('SELECT Id FROM ContentDocumentLink WHERE LinkedEntityId IN ' + exactList(ids.nominations) + ' LIMIT 1'),
    wrapper ? null : query('SELECT Id FROM FCOS_Nomination_Filing__c WHERE Nomination__c IN ' + exactList(ids.nominations) + ' LIMIT 1'),
  ]);
  const scopes = await query('SELECT Id FROM FCOS_NomB_Pilot_Scope__c WHERE Organization_Id__c=' + quoted(target.orgId)
    + ' AND Actor_Id__c=' + quoted(plan.actor) + ' LIMIT 3');
  check(scopes.length === ids.grants.length && ids.grants.every(id => scopes.filter(row => row.Id === id).length === 1), refused);
  const inventory = {
    org: target.orgId, operator: plan.operator, isSandbox: sandbox, complete: true,
    account: { ...nativeRow(account), name: account.Name },
    port: { ...nativeRow(port), area: port.Port_Area__c, country: port.Country__c },
    cases: nominations.map(nomination => {
      const stem = stems.find(row => row.Id === nomination.STEM__c);
      check(stem, refused);
      return {
        stem: { ...nativeRow(stem), name: stem.Name, account: stem.Account__c, port: stem.Port__c },
        nomination: { ...nativeRow(nomination), name: nomination.Name, stem: nomination.STEM__c,
          account: nomination.Account__c, port: nomination.Port__c, recordTypeLabel: nomination.RecordType?.Name,
          recordType: nomination.RecordType?.DeveloperName, received: nomination.Received__c, deprecated: nomination.Deprecated__c },
      };
    }),
    grants: grants.map(grant => ({
      ...nativeRow(grant), org: grant.Organization_Id__c, actor: grant.Actor_Id__c, owner: grant.OwnerId,
      modifiedBy: grant.LastModifiedById, nomination: grant.Nomination_Id__c, pdfDigest: grant.File_SHA256__c, expiresAt: grant.Expires_At__c,
    })),
    derivedFiles: fileLinks.length,
    // The exact installed wrapper checks receipt absence inside the transaction.
    filingReceipts: filingReceipts?.length ?? null,
  };
  await verifyIdentity();
  await owned();
  verifyNomBLiveFixture({ plan, inventory, now: now() });
  return inventory;
}

// Cleanup is accepted only on the original fenced operation. Document IDs from
// the signed rollback evidence allow an independent orphan-file check after the
// nomination links have been deleted.
export async function readNomBLiveFixtureCleanup({ native, plan, ids, assertExclusive, closure, wrapperWitness, now = Date.now }) {
  const { owned, verifyIdentity, query } = createFixtureReader({ native, plan, ids,
    assertExclusive: input => assertExclusive({ ...input, closure }), phase: 'native-fixture-cleanup-readback' });
  const closedAt = Date.parse(closure?.closedAt);
  check(closure?.terminal === true && closure.newRequestsRejected === true && closure.lateEnrollmentDenied === true
    && closure.unresolvedRequests === 0 && Number.isFinite(closedAt) && closedAt <= now()
    && closure.reviewDigest === plan.reviewDigest && closure.fixtureDigest === digest(ids.nominations.map((id, index) =>
      [id, revisionFixtureHashes[index]])) && Array.isArray(closure.cases) && closure.cases.length === ids.nominations.length
    && closure.cases.every((row, index) => row?.nominationId === ids.nominations[index]
      && (row.outcome === 'no-effect' ? row.documentId === null && row.versionId === null
        : row.outcome === 'rolled-back' && /^069[A-Za-z0-9]{15}$/u.test(row.documentId ?? '')
        && /^068[A-Za-z0-9]{15}$/u.test(row.versionId ?? ''))),
  refused);
  const absent = async (object, field, values) => {
    if (values.length === 0) return;
    const records = await query(`SELECT Id FROM ${object} WHERE ${field} IN ${exactList(values)} LIMIT 1`);
    check(records.length === 0, refused);
  };
  const recorded = closure.cases.filter(row => row.outcome === 'rolled-back');
  const docs = recorded.map(row => row.documentId);
  const versions = recorded.map(row => row.versionId);
  check(new Set(docs).size === recorded.length && new Set(versions).size === recorded.length, refused);
  if (plan.receiptEvidence === 'installed-wrapper') assertNomBWrapperCleanupWitness({ witness: wrapperWitness, closure });
  else check(plan.receiptEvidence === undefined && wrapperWitness === undefined, refused);
  await owned();
  await verifyIdentity();
  await Promise.all([
    absent('Account', 'Id', [ids.account]), absent('Port__c', 'Id', [ids.port]),
    absent('STEM__c', 'Id', ids.stems), absent('Nomination__c', 'Id', ids.nominations),
    absent('Stem_Status__c', 'Nomination__c', ids.nominations),
    absent('FCOS_NomB_Pilot_Scope__c', 'Id', ids.grants),
    absent('FCOS_NomB_Pilot_Scope__c', 'Actor_Id__c', [plan.actor]),
    absent('AuthSession', 'UsersId', [plan.actor]),
    ...(plan.receiptEvidence === 'installed-wrapper' ? [] : [absent('FCOS_Nomination_Filing__c', 'Nomination__c', ids.nominations)]),
    absent('ContentDocumentLink', 'LinkedEntityId', ids.nominations),
    absent('ContentDocument', 'Id', docs), absent('ContentVersion', 'Id', versions),
    absent('ContentVersion', 'ContentDocumentId', docs), absent('ContentDocumentLink', 'ContentDocumentId', docs),
    absent('ContentDistribution', 'ContentDocumentId', docs),
  ]);
  await verifyIdentity();
  await owned();
  return { fixtureDigest: closure.fixtureDigest, activeGrants: 0, activeSessions: 0, residualFixtureRecords: 0,
    residualFiles: 0, observedAt: new Date(now()).toISOString() };
}

export function createNativeNomBRollbackCaseGuard({ native, plan, ids, expected, readActorAccess, assertExclusive, verifyWrapper, now = Date.now }) {
  requirePinnedIds(ids);
  const pinnedIds = structuredClone(ids);
  return createNomBRollbackCaseGuard({ plan, expected, readActorAccess, assertExclusive, now,
    readInventory: () => readNomBLiveFixtureInventory({ native, plan, ids: pinnedIds, assertExclusive, verifyWrapper, now }),
  });
}
