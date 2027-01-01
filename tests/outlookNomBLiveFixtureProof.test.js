import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { createNomBDeveeFixtureCli, createNomBLiveFixtureCli } from '../scripts/lib/rapid-release/outlook-nom-b-live-fixture-cli.mjs';
import { digest, revisionFixtureHashes } from '../scripts/lib/rapid-release/outlook-devee-wire.mjs';
import { createNativeNomBRollbackCaseGuard, readNomBLiveFixtureCleanup, readNomBLiveFixtureInventory } from '../scripts/lib/rapid-release/outlook-nom-b-live-fixture-native.mjs';
import { createNomBRollbackCaseGuard, verifyNomBLiveFixture } from '../scripts/lib/rapid-release/outlook-nom-b-live-fixture-proof.mjs';

const id = (prefix, n) => prefix + String(n).padStart(12, '0') + 'AAA';
const now = Date.parse('2026-12-31T12:00:00Z');
const expiresAt = new Date(now + 180_000).toISOString();
const plan = { org: fcosSalesforceEnvironment('production').orgId, actor: id('005', 1), operator: id('005', 2),
  nonce: 'a'.repeat(32), reviewDigest: digest('review'), controllerReceipt: 8995527819, expiresAt };
const expected = { actor: plan.actor, org: plan.org, stagedDeployment: 'dpl_Isolated', manifestHash: plan.reviewDigest,
  controllerReceipt: plan.controllerReceipt };
const row = (prefix, n) => ({ id: id(prefix, n), createdBy: plan.operator, createdAt: new Date(now - 10_000).toISOString() });
function fixture() {
  const account = { ...row('001', 1), name: 'FCOS NOM B ROLLBACK ' + plan.nonce + ' account' };
  const port = { ...row('a0P', 1), area: 'SINGAPORE', country: 'SINGAPORE' };
  const cases = ['BODY','PDF'].map((name, index) => {
    const stem = { ...row('a0H', index), account: account.id, port: port.id, name: 'Synthetic STEM' };
    const nomination = { ...row('a0N', index), stem: stem.id, account: account.id, port: port.id, recordType: 'Buyer',
      recordTypeLabel: 'Buyer', received: '🔴', deprecated: false, name: 'FCOS NOM B ROLLBACK ' + name };
    return { stem, nomination };
  });
  const grants = cases.map(({ nomination }, index) => ({ ...row('a0G', index), nomination: nomination.id,
    org: plan.org, actor: plan.actor, owner: plan.actor, modifiedBy: plan.operator, pdfDigest: revisionFixtureHashes[index], expiresAt }));
  return { complete: true, org: plan.org, isSandbox: false, operator: plan.operator, derivedFiles: 0,
    filingReceipts: 0, account, port, cases, grants };
}

test('fixture proof binds the two exact PDFs, owners, parents and expiry to the rollback adapter', () => {
  const inventory = fixture();
  const proof = verifyNomBLiveFixture({ plan, inventory, now });
  assert.deepEqual(proof.cases.map(row => row.pdfDigest), revisionFixtureHashes);
  assert.equal(proof.cases[0].snapshotDigest, 'c31a0f1af7ebd919b84d4b10e223c93e834c8fc23170f8ee1dda7a165c1bf316');
  assert.equal(proof.digest, digest(proof.cases.map(row => [row.nominationId, row.pdfDigest])));
  for (const alter of [
    item => { item.account.name = 'FCOS NOM B Pilot legacy name'; },
    item => { item.grants[0].pdfDigest = item.grants[1].pdfDigest; },
    item => { item.cases[1].stem.port = id('a0P', 99); },
    item => { delete item.cases[0].nomination.recordTypeLabel; },
    item => { item.grants[0].modifiedBy = plan.actor; },
    item => { item.filingReceipts = 1; },
    item => { item.cases[0].nomination.createdAt = new Date(now + 1).toISOString(); },
  ]) {
    const item = fixture();
    alter(item);
    assert.throws(() => verifyNomBLiveFixture({ plan, inventory: item, now }), /FIXTURE_SCOPE_UNVERIFIED/);
  }
});

test('the hosted case guard refuses a swapped case or a committing Salesforce grant', async () => {
  const inventory = fixture();
  const proof = verifyNomBLiveFixture({ plan, inventory, now });
  const access = { actor: plan.actor, rollbackClassAccess: true, committingClassAccess: false, noBroadAccountAccess: true, sessionClosed: true };
  const phases = [];
  const guard = createNomBRollbackCaseGuard({ plan, expected, now: () => now,
    readInventory: () => inventory, readActorAccess: () => access, assertExclusive: input => phases.push(input.phase) });
  const scope = { deployment: expected.stagedDeployment, org: expected.org, actor: expected.actor, expiresAt, installedReceipt: 8975974812,
    controllerReceipt: plan.controllerReceipt,
    mailbox: 'fcos-outlook-pilot@cosulich.com.hk', cases: proof.cases.map(item => ({ ...item, expectedSnapshot: item.snapshotDigest,
      sourceId: digest(item.source) })) };
  const request = { expected, scope, sourceKind: 'email_body', operationId: digest('body operation'), pdfDigest: revisionFixtureHashes[0] };
  await guard(request);
  assert.deepEqual(phases, ['native-rollback-case', 'native-rollback-case']);
  plan.reviewDigest = digest('different review');
  await assert.rejects(guard(request), /FIXTURE_SCOPE_UNVERIFIED/);
  plan.reviewDigest = expected.manifestHash;
  await assert.rejects(guard({ ...request, scope: { ...scope, cases: scope.cases.toReversed() } }), /FIXTURE_SCOPE_UNVERIFIED/);
  const changedCases = scope.cases.map(item => ({ ...item, expectedSnapshot: digest('other snapshot') }));
  await assert.rejects(guard({ ...request, scope: { ...scope, cases: changedCases } }), /FIXTURE_SCOPE_UNVERIFIED/);
  access.committingClassAccess = true;
  await assert.rejects(guard(request), /FIXTURE_SCOPE_UNVERIFIED/);
});

function nativeFixture(change = state => state) {
  const fixtureData = fixture();
  const ids = { account: fixtureData.account.id, port: fixtureData.port.id,
    stems: fixtureData.cases.map(row => row.stem.id), nominations: fixtureData.cases.map(row => row.nomination.id),
    grants: fixtureData.grants.map(row => row.id) };
  const identity = { org: plan.org, isSandbox: false, userId: plan.operator, username: fcosSalesforceEnvironment('production').username };
  const audit = row => ({ Id: row.id, CreatedById: row.createdBy, CreatedDate: row.createdAt });
  const state = change({
    identity,
    records: {
      Account: [{ ...audit(fixtureData.account), Name: fixtureData.account.name }],
      Port__c: [{ ...audit(fixtureData.port), Port_Area__c: fixtureData.port.area, Country__c: fixtureData.port.country }],
      STEM__c: fixtureData.cases.map(({ stem }) => ({ ...audit(stem), Name: stem.name, Account__c: stem.account, Port__c: stem.port })),
      Nomination__c: fixtureData.cases.map(({ nomination: row }) => ({ ...audit(row), Name: row.name, STEM__c: row.stem,
        Account__c: row.account, Port__c: row.port, RecordType: { Name: row.recordTypeLabel, DeveloperName: row.recordType },
        Received__c: row.received, Deprecated__c: row.deprecated })),
      FCOS_NomB_Pilot_Scope__c: fixtureData.grants.map(row => ({ ...audit(row), Organization_Id__c: row.org,
        Actor_Id__c: row.actor, OwnerId: row.owner, LastModifiedById: row.modifiedBy, Nomination_Id__c: row.nomination,
        File_SHA256__c: row.pdfDigest, Expires_At__c: row.expiresAt })),
      ContentDocumentLink: [],
      FCOS_Nomination_Filing__c: [],
    },
  });
  const statements = [];
  const ownership = [];
  let identityChecks = 0;
  const native = {
    verifyIdentity: () => {
      identityChecks += 1;
      return state.identity;
    },
    query: sql => {
      statements.push(sql);
      const records = state.records[sql.match(/FROM (\w+) WHERE/u)[1]];
      return { done: state.incomplete !== true, totalSize: records.length, records };
    },
  };
  return { ids, statements, ownership, identityChecks: () => identityChecks, native,
    assertExclusive: step => ownership.push(step) };
}

test('native fixture reader binds provider identity and reads only enrolled fixture IDs', async () => {
  const mock = nativeFixture();
  const inventory = await readNomBLiveFixtureInventory({ ...mock, plan, now: () => now });
  assert.deepEqual(verifyNomBLiveFixture({ plan, inventory, now }).cases.map(row => row.nominationId), mock.ids.nominations);
  assert.equal(mock.identityChecks(), 2);
  assert.deepEqual(mock.ownership.map(item => [item.phase, item.ids]), [
    ['native-fixture-readback', mock.ids], ['native-fixture-readback', mock.ids],
  ]);
  const links = mock.statements.find(statement => statement.includes('FROM ContentDocumentLink'));
  assert.ok(links.includes('WHERE LinkedEntityId IN'));
  assert.ok(mock.ids.nominations.every(id => links.includes(id)));
  assert.ok(mock.statements.every(statement => statement.includes(' WHERE ') && statement.startsWith('SELECT ')));
});

test('the protected case guard uses a fresh Salesforce read of its originally enrolled pair', async () => {
  const mock = nativeFixture();
  const proof = verifyNomBLiveFixture({ plan, inventory: fixture(), now });
  const rollback = createNativeNomBRollbackCaseGuard({ ...mock, plan, expected, now: () => now,
    readActorAccess: () => ({ actor: plan.actor, rollbackClassAccess: true, committingClassAccess: false,
      noBroadAccountAccess: true, sessionClosed: true }) });
  mock.ids.nominations[0] = id('a0N', 100);
  await rollback({ expected, sourceKind: 'email_body', operationId: digest('scoped rollback'), pdfDigest: revisionFixtureHashes[0],
    scope: { deployment: expected.stagedDeployment, org: plan.org, actor: plan.actor, expiresAt, installedReceipt: 8975974812,
      controllerReceipt: plan.controllerReceipt,
      mailbox: 'fcos-outlook-pilot@cosulich.com.hk', cases: proof.cases.map(row => ({ ...row,
        expectedSnapshot: row.snapshotDigest, sourceId: digest(row.source) })) } });
  assert.ok(mock.statements.every(sql => !sql.includes(mock.ids.nominations[0])));
  assert.deepEqual(mock.ownership.map(item => item.phase),
    ['native-rollback-case', 'native-fixture-readback', 'native-fixture-readback', 'native-rollback-case']);
});

test('native fixture reader rejects a mismatched environment, incomplete read, extra scope or retained file', async () => {
  for (const alter of [
    state => { state.identity.isSandbox = true; return state; },
    state => { state.incomplete = true; return state; },
    state => { state.records.FCOS_NomB_Pilot_Scope__c.push({ Id: id('a0G', 100) }); return state; },
    state => { state.records.ContentDocumentLink.push({ Id: id('06A', 1) }); return state; },
  ]) {
    const mock = nativeFixture(alter);
    await assert.rejects(readNomBLiveFixtureInventory({ ...mock, plan, now: () => now }),
      /NOM_B_LIVE_FIXTURE_(SCOPE_UNVERIFIED|NATIVE_READ_REFUSED)/u);
  }
  const wrongOrg = nativeFixture();
  await assert.rejects(readNomBLiveFixtureInventory({ ...wrongOrg, plan: { ...plan, org: 'unbound' }, now: () => now }),
    /NOM_B_LIVE_FIXTURE_NATIVE_READ_REFUSED/u);
  assert.equal(wrongOrg.statements.length, 0);
});

function cleanupFixture(retainedObject) {
  const mock = nativeFixture(state => {
    for (const object of [...Object.keys(state.records), 'Stem_Status__c', 'ContentDocument',
      'ContentVersion', 'ContentDistribution', 'AuthSession']) state.records[object] = [];
    if (retainedObject) state.records[retainedObject] = [{ Id: id('069', 1) }];
    return state;
  });
  const closure = { closedAt: new Date(now - 1).toISOString(), terminal: true, newRequestsRejected: true,
    lateEnrollmentDenied: true, unresolvedRequests: 0, reviewDigest: plan.reviewDigest,
    fixtureDigest: digest(mock.ids.nominations.map((value, index) => [value, revisionFixtureHashes[index]])),
    cases: [
      { nominationId: mock.ids.nominations[0], outcome: 'rolled-back', documentId: id('069', 1), versionId: id('068', 1) },
      { nominationId: mock.ids.nominations[1], outcome: 'no-effect', documentId: null, versionId: null },
    ] };
  return { ...mock, closure, plan, now: () => now };
}

test('cleanup independently checks the original file even after all nomination links are absent', async () => {
  const mock = cleanupFixture();
  const proof = await readNomBLiveFixtureCleanup(mock);
  assert.deepEqual(proof, { fixtureDigest: mock.closure.fixtureDigest, activeGrants: 0, activeSessions: 0,
    residualFixtureRecords: 0, residualFiles: 0, observedAt: new Date(now).toISOString() });
  assert.ok(mock.statements.some(statement => statement.includes("FROM ContentVersion WHERE ContentDocumentId IN ('" + id('069', 1))));
  assert.ok(mock.statements.some(statement => statement.includes('FROM AuthSession WHERE UsersId IN')));
  assert.deepEqual(mock.ownership.map(item => item.closure), [mock.closure, mock.closure]);
});

test('cleanup refuses unresolved work, replaced fixture evidence and orphaned documents', async () => {
  const pending = cleanupFixture();
  pending.closure.unresolvedRequests = 1;
  await assert.rejects(readNomBLiveFixtureCleanup(pending), /NOM_B_LIVE_FIXTURE_NATIVE_READ_REFUSED/u);
  assert.equal(pending.statements.length, 0);
  const wrongPair = cleanupFixture();
  wrongPair.closure.fixtureDigest = digest('wrong pair');
  await assert.rejects(readNomBLiveFixtureCleanup(wrongPair), /NOM_B_LIVE_FIXTURE_NATIVE_READ_REFUSED/u);
  assert.equal(wrongPair.statements.length, 0);
  await assert.rejects(readNomBLiveFixtureCleanup(cleanupFixture('ContentDocument')), /NOM_B_LIVE_FIXTURE_NATIVE_READ_REFUSED/u);
});

test('installed-wrapper cleanup rejects a user-supplied lookalike witness before reading Salesforce', async () => {
  const mock = cleanupFixture();
  await assert.rejects(readNomBLiveFixtureCleanup({ ...mock, plan: { ...plan, receiptEvidence: 'installed-wrapper' },
    wrapperWitness: { fixtureDigest: mock.closure.fixtureDigest, installedReceipt: 8975974812, cases: mock.closure.cases } }),
  /WRAPPER_RECEIPT_PROOF_UNVERIFIED/u);
  assert.equal(mock.statements.length, 0);
});

test('explicit wrapper admission leaves the private receipt check to the verified Apex transaction', async () => {
  const mock = nativeFixture();
  const wrapped = { ...mock, plan: { ...plan, receiptEvidence: 'installed-wrapper' }, now: () => now };
  await assert.rejects(readNomBLiveFixtureInventory(wrapped), /NOM_B_LIVE_FIXTURE_NATIVE_READ_REFUSED/u);
  assert.equal(mock.statements.length, 0);
  let verified = false;
  const approved = await readNomBLiveFixtureInventory({ ...wrapped, verifyWrapper: async () => { verified = true; } });
  assert.equal(verified, true);
  assert.equal(approved.filingReceipts, null);
  assert.ok(mock.statements.every(sql => !sql.includes('FROM FCOS_Nomination_Filing__c')));
});

test('the pinned CLI preflight refuses a receipt field Salesforce does not expose', async () => {
  const target = fcosSalesforceEnvironment('production');
  const calls = [];
  const ownerChecks = [];
  const cli = createNomBLiveFixtureCli({ command: 'sf', plan, ids: nativeFixture().ids,
    assertExclusive: async scope => ownerChecks.push(scope.phase),
    run: (command, args) => {
      assert.equal(command, 'sf');
      assert.deepEqual(args.slice(-3), ['--target-org', target.alias, '--json']);
      calls.push(args.slice(0, 2).join(' '));
      const result = {
        'org display': () => ({ id: target.orgId, username: target.username, instanceUrl: target.instanceUrl }),
        'data query': () => ({ done: true, totalSize: 1, records: args[3].includes(' FROM Organization ')
          ? [{ Id: target.orgId, IsSandbox: false }] : [{ Id: plan.operator, Username: target.username, IsActive: true }] }),
        'sobject describe': () => ({ name: 'FCOS_Nomination_Filing__c', queryable: true, fields: [{ name: 'Id' }] }),
      }[calls.at(-1)]();
      return JSON.stringify({ status: 0, result });
    },
  });
  await assert.rejects(cli.verifyFixtureReader({ reviewDigest: plan.reviewDigest }), /NATIVE_RECEIPT_FIELD_UNAVAILABLE/u);
  assert.deepEqual(calls, ['org display', 'data query', 'data query', 'sobject describe']);
  assert.deepEqual(ownerChecks, ['native-fixture-reader-preflight']);
});

test('the DEVEE fixture reader requires exact sandbox identity and the installed wrapper', async () => {
  const target = fcosSalesforceEnvironment('devee');
  const sandboxPlan = { ...plan, org: target.orgId, environment: 'devee', receiptEvidence: 'installed-wrapper' };
  let counted = 0;
  const input = {
    command: 'sf', plan: sandboxPlan, ids: nativeFixture().ids, assertExclusive: async () => {},
    run: (command, args) => {
      counted++;
      assert.equal(command, 'sf');
      assert.deepEqual(args.slice(-3), ['--target-org', target.alias, '--json']);
      const result = args[0] === 'org' ? { id: target.orgId, username: target.username, instanceUrl: target.instanceUrl }
        : { done: true, totalSize: 1, records: [{ Id: target.orgId, IsSandbox: false }] };
      return JSON.stringify({ status: 0, result });
    },
  };
  assert.throws(() => createNomBLiveFixtureCli(input), /FIXTURE_CLI_READ_REFUSED/u);
  assert.throws(() => createNomBDeveeFixtureCli({ ...input, plan }), /FIXTURE_CLI_READ_REFUSED/u);
  assert.equal(counted, 0);
  await assert.rejects(createNomBDeveeFixtureCli(input).verifyFixtureReader({ reviewDigest: plan.reviewDigest }),
    /FIXTURE_CLI_READ_REFUSED/u);
  assert.equal(counted, 3);

  const inventory = fixture();
  Object.assign(inventory, { org: target.orgId, isSandbox: true, filingReceipts: null });
  for (const grant of inventory.grants) grant.org = target.orgId;
  const proof = verifyNomBLiveFixture({ plan: sandboxPlan, inventory, now });
  assert.deepEqual(proof.cases.map(item => item.pdfDigest), revisionFixtureHashes);
  assert.throws(() => verifyNomBLiveFixture({ plan, inventory, now }), /FIXTURE_SCOPE_UNVERIFIED/u);
});
