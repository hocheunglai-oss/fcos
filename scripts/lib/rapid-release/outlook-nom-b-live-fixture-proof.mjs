import { createHash } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check, revisionFixtureHashes } from './outlook-devee-wire.mjs';

const nativeId = /^[a-zA-Z0-9]{18}$/u;
const userId = /^005[a-zA-Z0-9]{15}$/u;
const marker = 'FCOS NOM B ROLLBACK ';
const refused = 'NOM_B_LIVE_FIXTURE_SCOPE_UNVERIFIED';
const expected = [
  { source: 'email_body', name: marker + 'BODY', pdfDigest: revisionFixtureHashes[0] },
  { source: 'pdf_attachment', name: marker + 'PDF', pdfDigest: revisionFixtureHashes[1] },
];

// The installed bridge fingerprints the empty slot as a JSON array. The
// rollback-only actor cannot read the committing API's snapshot endpoint.
export function emptyNomBSnapshotDigest(nomination, stem) {
  const fields = [nomination.id, nomination.name, stem.id, stem.name,
    nomination.recordTypeLabel, nomination.recordType, nomination.received,
    'NOM B', null, null, 0, null, null, null];
  return createHash('sha256').update(JSON.stringify(fields), 'utf8').digest('hex');
}

// The protected owner supplies the complete, target-locked Salesforce
// inventory. These bindings mirror the installed rollback adapter.
export function verifyNomBLiveFixture({ plan, inventory, now = Date.now() }) {
  const expiry = Date.parse(plan?.expiresAt);
  const sandbox = plan?.environment === 'devee';
  check(sandbox || plan?.environment === undefined || plan.environment === 'production', refused);
  const target = fcosSalesforceEnvironment(sandbox ? 'devee' : 'production');
  check(plan?.org === target.orgId && userId.test(plan.actor ?? '') && userId.test(plan.operator ?? '')
    && plan.actor !== plan.operator && /^[a-f0-9]{32}$/u.test(plan.nonce ?? '') && isDigest(plan.reviewDigest)
    && Number.isFinite(expiry) && expiry > now && expiry - now <= 300_000
    && inventory?.complete === true && inventory.org === plan.org && inventory.isSandbox === sandbox
    && inventory.operator === plan.operator && inventory.derivedFiles === 0
    && (plan.receiptEvidence === 'installed-wrapper' ? inventory.filingReceipts === null
      : plan.receiptEvidence === undefined && inventory.filingReceipts === 0),
  refused);
  const { account, port, cases, grants } = inventory;
  const createdAt = Date.parse(account?.createdAt);
  const belongs = row => {
    const rowCreatedAt = Date.parse(row?.createdAt);
    return nativeId.test(row?.id ?? '') && row.createdBy === plan.operator
      && rowCreatedAt >= createdAt && rowCreatedAt <= now;
  };
  check(createdAt >= expiry - 300_000 && createdAt <= now && belongs(account) && belongs(port)
    && account.name === marker + plan.nonce + ' account' && port.area === 'SINGAPORE' && port.country === 'SINGAPORE'
    && Array.isArray(cases) && cases.length === 2 && Array.isArray(grants) && grants.length === 2, refused);
  const ids = [account.id, port.id];
  const approved = expected.map(({ source, name, pdfDigest }) => {
    const matches = cases.filter(row => row?.nomination?.name === name);
    check(matches.length === 1, refused);
    const { nomination, stem } = matches[0];
    check(belongs(nomination) && belongs(stem) && typeof stem.name === 'string' && stem.name.trim().length > 0
      && stem.account === account.id && stem.port === port.id && nomination.stem === stem.id
      && nomination.account === account.id && nomination.port === port.id && nomination.recordType === 'Buyer'
      && typeof nomination.recordTypeLabel === 'string' && nomination.recordTypeLabel.trim().length > 0
      && nomination.received === '🔴' && nomination.deprecated === false, refused);
    const matchingGrants = grants.filter(row => row?.nomination === nomination.id);
    check(matchingGrants.length === 1, refused);
    const grant = matchingGrants[0];
    check(belongs(grant) && grant.org === plan.org && grant.actor === plan.actor && grant.owner === plan.actor
      && grant.modifiedBy === plan.operator && grant.pdfDigest === pdfDigest && Date.parse(grant.expiresAt) === expiry, refused);
    ids.push(stem.id, nomination.id, grant.id);
    return { source, nominationId: nomination.id, pdfDigest, snapshotDigest: emptyNomBSnapshotDigest(nomination, stem) };
  });
  check(new Set(ids.map(id => id.slice(0, 15))).size === ids.length, refused);
  return { cases: approved, digest: digest(approved.map(row => [row.nominationId, row.pdfDigest])), expiresAt: plan.expiresAt };
}

// The signed client consults this guard before supplying PDF bytes to the
// host. It obtains the fixture and effective access from the native owner.
export function createNomBRollbackCaseGuard({ plan, expected, readInventory, readActorAccess, assertExclusive, now = Date.now }) {
  return async ({ expected: submitted, scope, sourceKind, operationId, pdfDigest }) => {
    check(digest(submitted ?? null) === digest(expected) && isDigest(operationId)
      && scope?.deployment === expected.stagedDeployment && scope.org === expected.org
      && scope.actor === expected.actor && scope.expiresAt === plan.expiresAt
      && plan.org === expected.org && plan.actor === expected.actor && plan.reviewDigest === expected.manifestHash
      && Number.isSafeInteger(plan.controllerReceipt) && plan.controllerReceipt > 0
      && plan.controllerReceipt === expected.controllerReceipt && scope.controllerReceipt === plan.controllerReceipt
      && scope.installedReceipt === 8975974812 && scope.mailbox === 'fcos-outlook-pilot@cosulich.com.hk',
    refused);
    await assertExclusive({ plan, phase: 'native-rollback-case', operationId });
    const [inventory, access] = await Promise.all([readInventory(plan), readActorAccess(plan)]);
    const proof = verifyNomBLiveFixture({ plan, inventory, now: now() });
    const selected = proof.cases.find(row => row.source === sourceKind);
    check(access?.actor === plan.actor && access.rollbackClassAccess === true && access.committingClassAccess === false
      && access.noBroadAccountAccess === true && access.sessionClosed === true
      && selected?.pdfDigest === pdfDigest && Array.isArray(scope.cases) && scope.cases.length === proof.cases.length
      && scope.cases.every((row, index) => row.source === proof.cases[index].source && row.nominationId === proof.cases[index].nominationId
        && row.pdfDigest === proof.cases[index].pdfDigest && row.expectedSnapshot === proof.cases[index].snapshotDigest
        && isDigest(row.sourceId)), refused);
    await assertExclusive({ plan, phase: 'native-rollback-case', operationId });
  };
}
