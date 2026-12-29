import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { bindPreparedNominations, digestPair, verifyClosedBaseline, verifyHostedJwt, verifyRollback } from '../scripts/lib/rapid-release/outlook-nom-b-pilot-admission.mjs';
import { probeHostedJwt } from '../scripts/lib/rapid-release/outlook-nom-b-pilot-hosted-jwt.mjs';
import { assertOutlookPilotDeveeQualification, bindOutlookProductionFixtures, checkOutlookProductionRollback } from '../scripts/lib/rapid-release/outlook-nom-b-pilot-fixtures.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { MemoryJournal, pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { createOutlookPilotJwtReadback } from '../scripts/lib/rapid-release/outlook-nom-b-pilot-jwt-transport.mjs';
import { createOutlookPilotNativeFixtureProvider } from '../scripts/lib/rapid-release/outlook-nom-b-pilot-salesforce-native.mjs';
import { nomBPilotFixtureFiles, reviewedNomBPilotFixtureScope } from '../scripts/lib/salesforce-nom-b-fixture-scope.mjs';
import { nomBFixtureDeveeValidation, verifyNomBFixtureAdoptionScope } from '../scripts/lib/rapid-release/nom-b-fixture-devee-adoption.mjs';

const id = (prefix, suffix) => prefix + String(suffix).padStart(15, '0');
const org = fcosSalesforceEnvironment('production').orgId;
const fixtureIntent = 'a'.repeat(64);
const baseline = {
  org, actor: id('005', 1), mailbox: 'synthetic@example.test', controller: 'controller', liveDeployment: 'live',
  stagedDeployment: 'protected-preview', filingOff: true, originalPreviewsProtected: 2, pilotGrants: 0,
  actorSessions: 0, actorHasAccountAccess: false,
};

function input() {
  const sourceKinds = ['email_body', 'pdf_attachment'];
  const reviewed = sourceKinds.map((sourceKind, index) => ({
    sourceKind, name: 'Synthetic ' + sourceKind, recordType: 'Buyer', slot: 'NOM B', bytes: 800,
    reviewedPdfSha256: String(index + 1).repeat(64),
  }));
  const preparedParents = sourceKinds.map((sourceKind, index) => ({
    sourceKind, org, fixtureIntent, stem: id('a0H', index + 1), account: id('001', 1),
  }));
  const nativeRows = reviewed.map((proof, index) => ({
    ...preparedParents[index], id: id('a0Y', index + 1), name: proof.name, recordType: 'Buyer',
    deprecated: false, received: false, contentLinks: 0, filingReceipts: 0, stemStatusRows: 1,
    activeActorGrant: false,
  }));
  return { reviewed, preparedParents, nativeRows, org, fixtureIntent, nominationPrefix: 'a0Y' };
}

test('two verified source hashes bind to two distinct empty Buyer nominations', () => {
  const pair = bindPreparedNominations(input());
  assert.deepEqual(pair.map(row => [row.sourceKind, row.id, row.pdfSha256[0]]),
    [['email_body', id('a0Y', 1), '1'], ['pdf_attachment', id('a0Y', 2), '2']]);
});

for (const [name, mutate] of [
  ['missing protected intent', data => { data.fixtureIntent = ''; }],
  ['duplicate record', data => { data.nativeRows[1].id = data.nativeRows[0].id; }],
  ['duplicate signed hash', data => { data.reviewed[1].reviewedPdfSha256 = data.reviewed[0].reviewedPdfSha256; }],
  ['swapped parent', data => { data.nativeRows.reverse().forEach((row, index) => { row.sourceKind = data.reviewed[index].sourceKind; }); }],
  ['foreign org', data => { data.nativeRows[0].org = id('00D', 2); }],
  ['existing attachment', data => { data.nativeRows[0].contentLinks = 1; }],
  ['unaccounted automation', data => { data.nativeRows[0].stemStatusRows = 2; }],
  ['active filing grant', data => { data.nativeRows[0].activeActorGrant = true; }],
]) {
  test('binding rejects ' + name, () => {
    const data = input();
    mutate(data);
    assert.throws(() => bindPreparedNominations(data), /PILOT_|FIXTURE_INTENT/u);
  });
}

test('hosted JWT requires exact hosted deployment, scoped identity and closed session', () => {
  const manifestHash = '3'.repeat(64);
  const expected = { ...baseline, manifestHash };
  const proof = {
    manifestHash, deployment: baseline.stagedDeployment, org, actor: baseline.actor, filingOff: true,
    rollbackTargetPreserved: true, sessionRevoked: true, actorSessionsAfter: 0, oauthIdentityVerified: true,
    onlyReceiptStatusRead: true, receiptCommitted: false, businessWrites: 0,
  };
  verifyHostedJwt(proof, expected);
  assert.throws(() => verifyHostedJwt({ ...proof, deployment: 'local' }, expected), /HOSTED_JWT_UNVERIFIED/u);
  assert.throws(() => verifyHostedJwt({ ...proof, actorSessionsAfter: 1 }, expected), /HOSTED_JWT_UNVERIFIED/u);
  assert.throws(() => verifyHostedJwt({ ...proof, receiptCommitted: true }, expected), /HOSTED_JWT_UNVERIFIED/u);
});

test('closed baseline and rollback require retained protection and the exact restored pair', () => {
  const pair = bindPreparedNominations(input());
  const after = { ...baseline, fixtureDigest: digestPair(pair), journalReconciled: true, publicLinks: 0,
    activeRecordingLease: false, receiptHistoryPreserved: true, pairSnapshotsRestored: true };
  verifyRollback(baseline, after, pair);
  assert.throws(() => verifyClosedBaseline({ ...baseline, originalPreviewsProtected: 1 }, baseline), /NOT_CLOSED/u);
  assert.throws(() => verifyRollback(baseline, { ...after, pilotGrants: 1 }, pair), /NOT_CLOSED/u);
  assert.throws(() => verifyRollback(baseline, { ...after, publicLinks: 1 }, pair), /ROLLBACK_UNVERIFIED/u);
  assert.throws(() => verifyRollback(baseline, after, [...pair].reverse()), /ROLLBACK_UNVERIFIED/u);
});

test('hosted probe performs one negative status read and closes the session even on failure', async () => {
  const expected = { ...baseline, manifestHash: '3'.repeat(64) };
  const admission = {
    deployment: expected.stagedDeployment, manifestHash: expected.manifestHash, liveDeployment: expected.liveDeployment,
    filingOff: true, originalPreviewsProtected: 2, actor: expected.actor, org, activeActorScopes: 0, actorSessions: 0,
  };
  const absentTuple = { recordId: id('a0Y', 123), key: '0'.repeat(64), requestHash: '1'.repeat(64) };
  const calls = [];
  const owner = {
    readAdmission: async () => admission,
    assertSyntheticTupleAbsent: async value => assert.deepEqual(value, absentTuple),
  };
  const transport = {
    verifyIdentity: async () => ({ org, actor: expected.actor }),
    readReceiptStatus: async () => { calls.push('status'); return { committed: false }; },
    close: async () => calls.push('close'),
  };
  assert.equal((await probeHostedJwt({ owner, expected, transport, absentTuple })).receiptCommitted, false);
  await assert.rejects(probeHostedJwt({
    owner, expected, transport: { ...transport, readReceiptStatus: async () => { throw Error('transport_failure'); } },
    absentTuple,
  }), /transport_failure/u);
  assert.deepEqual(calls, ['status', 'close', 'close']);
  await assert.rejects(probeHostedJwt({
    owner: { ...owner, readAdmission: async () => ({ ...admission, activeActorScopes: 1 }) }, expected, transport, absentTuple,
  }), /ADMISSION_CHANGED/u);
  assert.deepEqual(calls, ['status', 'close', 'close']);
});

function fixtureOperation({ loseAcknowledgment = false } = {}) {
  const { nativeRows, preparedParents, ...frozen } = input();
  const proof = { org: fcosSalesforceEnvironment('devee').orgId, jobId: id('0Af', 1), checkOnly: true,
    status: 'Succeeded', testsPassed: 1, normalTriggers: true, fixtureCount: 2, backgroundJobs: 0,
    businessWritesAfterRollback: 0, ordinaryStemStillQueuesMovement: true, protectedOperatorVerified: true,
    expiredAndDuplicateDenied: true, packageSha256: '9'.repeat(64) };
  const plan = { ...frozen, baseline, transactionMode: 'all_or_none', nativeDeveeFixtureEvidence: digest(proof),
    deveePackageSha256: proof.packageSha256, parentMode: 'protected_fixture_factory' };
  const journal = new MemoryJournal();
  let submitted = 0;
  let original = null;
  const owner = {
    assertExclusive: async ({ planHash }) => assert.equal(planHash, digest(plan)),
    readClosedState: async () => baseline,
    readDeveeQualification: async () => proof,
    readRollbackState: async ({ pairDigest }) => ({ ...baseline, fixtureDigest: pairDigest,
      journalReconciled: true, activeRecordingLease: false, receiptHistoryPreserved: true,
      pairSnapshotsRestored: true, publicLinks: 0 }),
  };
  const provider = {
    verifyCreatePreimage: async ({ plan: reviewedPlan }) => assert.deepEqual(reviewedPlan, plan),
    readOriginal: async () => original,
    createOnce: async ({ operationId, plan: attempted }) => {
      assert.deepEqual(attempted, plan);
      assert.equal(pendingOperations(await journal.read())[0].data.operationId, operationId);
      submitted++;
      original = { operationId, fixtureIntent, transactionMode: 'all_or_none', outcome: 'applied',
        rows: nativeRows, parents: preparedParents };
      if (loseAcknowledgment) throw Error('provider_ack_lost');
    },
  };
  return { plan, owner, provider, journal, count: () => submitted };
}

test('DEVEE admission rejects failed, effectful or mismatched native evidence', async () => {
  const operation = fixtureOperation();
  const proof = await operation.owner.readDeveeQualification();
  assertOutlookPilotDeveeQualification(operation.plan, proof);
  for (const change of [{ status: 'Failed' }, { backgroundJobs: 1 }, { normalTriggers: false },
    { checkOnly: false }, { ordinaryStemStillQueuesMovement: false }, { protectedOperatorVerified: false },
    { expiredAndDuplicateDenied: false }, { packageSha256: '0'.repeat(64) }]) {
    const changed = { ...proof, ...change };
    assert.throws(() => assertOutlookPilotDeveeQualification({ ...operation.plan,
      nativeDeveeFixtureEvidence: digest(changed),
    }, changed), /DEVEE_FIXTURE_NOT_QUALIFIED/u);
  }
});

test('fixture ownership recovers an acknowledged-lost transaction by readback only', async () => {
  const operation = fixtureOperation({ loseAcknowledgment: true });
  await assert.rejects(bindOutlookProductionFixtures(operation), /provider_ack_lost/u);
  const { pair, pairDigest } = await bindOutlookProductionFixtures(operation);
  assert.equal(pair.length, 2);
  assert.equal(operation.count(), 1);
  assert.equal(pendingOperations(await operation.journal.read()).length, 0);
  assert.equal((await bindOutlookProductionFixtures(operation)).pairDigest, pairDigest);
  assert.equal(operation.count(), 1);
  const checked = await checkOutlookProductionRollback({
    ...operation, pair, hostedProof: { manifestHash: digest(operation.plan), actorSessionsAfter: 0,
      filingOff: true, sessionRevoked: true },
  });
  assert.deepEqual(checked, { pairDigest, filingOff: true, rollbackVerified: true });
});

test('unresolved fixture intent stops before another write', async () => {
  const operation = fixtureOperation();
  operation.provider.createOnce = async () => { throw Error('provider_outcome_unknown'); };
  await assert.rejects(bindOutlookProductionFixtures(operation), /provider_outcome_unknown/u);
  operation.provider.createOnce = async () => assert.fail('unexpected replay');
  await assert.rejects(bindOutlookProductionFixtures(operation), /ORIGINAL_OUTCOME_UNRESOLVED/u);
});

test('hosted Salesforce transport accepts only the protected runtime and makes only receipt and revocation calls', async () => {
  const target = fcosSalesforceEnvironment('production');
  const stagedHostname = 'fcos-staged.example-vercel.vercel.app'.replace('example-vercel.', '');
  const expected = { org, actor: baseline.actor, username: 'filing@example.test', stagedHostname };
  const env = { VERCEL: '1', VERCEL_ENV: 'production', VERCEL_URL: stagedHostname, FCOS_ENABLE_NOMINATION_FILING: 'false',
    FCOS_NOM_B_SALESFORCE_USERNAME: expected.username, FCOS_NOM_B_SALESFORCE_USER_ID: expected.actor,
    FCOS_NOM_B_SALESFORCE_CLIENT_ID: 'test-client-'.padEnd(25, '0'),
    FCOS_NOM_B_SALESFORCE_PRIVATE_KEY: '-----BEGIN synthetic test value' };
  const calls = [];
  const fetchImpl = async (url, options) => {
    assert.equal(new URL(url).origin, target.instanceUrl);
    assert.equal(options.redirect, 'error');
    const path = new URL(url).pathname;
    calls.push([path, options.method]);
    if (path.endsWith('/userinfo')) return Response.json({ organization_id: org, user_id: expected.actor, preferred_username: expected.username });
    if (path.endsWith('/receipt-status')) return Response.json({ committed: false });
    assert.equal(path, '/services/oauth2/revoke');
    return new Response(null, { status: 200 });
  };
  const requestToken = async () => ({
    access_token: 'synthetic-session', instance_url: target.instanceUrl,
    id: 'https://login.salesforce.com/id/' + org + '/' + expected.actor,
  });
  for (const changed of [{ VERCEL_ENV: 'preview' }, { VERCEL_URL: 'other.vercel.app' }, { FCOS_ENABLE_NOMINATION_FILING: 'true' }]) {
    assert.throws(() => createOutlookPilotJwtReadback({ env: { ...env, ...changed }, expected, fetchImpl, requestToken }), /RUNTIME_ADMISSION_FAILED/u);
  }
  const transport = createOutlookPilotJwtReadback({ env, expected, fetchImpl, requestToken });
  const tuple = { recordId: id('a0Y', 111), key: '0'.repeat(64), requestHash: '1'.repeat(64) };
  await assert.rejects(transport.readReceiptStatus(tuple), /JWT_READ_REFUSED/u);
  assert.deepEqual(await transport.verifyIdentity(), { org, actor: expected.actor });
  assert.deepEqual(await transport.readReceiptStatus(tuple), { committed: false });
  await assert.rejects(transport.readReceiptStatus(tuple), /JWT_READ_REFUSED/u);
  await transport.close();
  assert.deepEqual(calls, [
    ['/services/oauth2/userinfo', 'GET'], ['/services/apexrest/fcos/nomination-filing/v1/receipt-status', 'GET'],
    ['/services/oauth2/revoke', 'POST'],
  ]);
});

test('native fixture client sends only the bound operation and refuses an expired window', async () => {
  const target = fcosSalesforceEnvironment('production');
  const expectedOperator = { id: id('005', 900), username: 'native-operator@example.test' };
  const operationId = '2'.repeat(64);
  const now = Date.parse('2026-12-20T12:00:00.000Z');
  const installed = '3'.repeat(64);
  const checks = [];
  let apexFile;
  const invoked = (...args) => {
    const [, argv] = args;
    assert.deepEqual(argv.slice(-3), ['--target-org', target.alias, '--json']);
    let result;
    if (argv[0] === 'org') result = { id: org, instanceUrl: target.instanceUrl, username: expectedOperator.username };
    if (argv[0] === 'data') {
      const soql = argv[3];
      let records;
      if (soql.endsWith('FROM Organization')) records = [{ Id: org, IsSandbox: false }];
      else if (soql.includes('FROM User WHERE')) records = [{ Id: expectedOperator.id, Username: expectedOperator.username, IsActive: true }];
      else if (soql.includes('FROM PermissionSetAssignment')) records = [{ AssigneeId: expectedOperator.id }];
      else assert.fail('unreviewed SOQL call');
      result = { records, totalSize: records.length, done: true };
    }
    if (argv[0] === 'apex') {
      apexFile = argv[3];
      assert.equal(readFileSync(apexFile,'utf8'), "FcosOutlookPilotStemFactory.createReviewedPair('" + operationId +
        "', Datetime.valueOfGmt('2026-12-20 12:05:00'));\n");
      checks.push('submit');
      result = { compiled: true, success: true };
    }
    return JSON.stringify({ status: 0, result });
  };
  const owner = {
    assertInstalledFixturePackage: async ({ packageSha256 }) => { assert.equal(packageSha256, installed); checks.push('installed'); },
    assertExclusive: async () => checks.push('owner'),
    assertFixtureIntent: async item => { assert.equal(item.operationId, operationId); checks.push('intent'); },
  };
  const provider = createOutlookPilotNativeFixtureProvider({ command: 'sf', commandEnvironment: {}, cwd: '/private/tmp',
    owner, expectedOperator, now: () => now, run: invoked });
  const plan = { org, baseline, deveePackageSha256: installed, prepareExpiresAt: '2026-12-20T12:05:00.000Z' };
  await provider.createOnce({ operationId, plan });
  assert.deepEqual(checks, ['installed', 'owner', 'intent', 'submit']);
  assert.equal(existsSync(apexFile), false);
  await assert.rejects(provider.createOnce({ operationId, plan: { ...plan, prepareExpiresAt: '2026-12-20T11:59:00.000Z' } }),
    /DEADLINE_INVALID/u);
  assert.equal(checks.filter(value => value === 'submit').length, 1);
});

test('protected metadata admission accepts only the qualified fixture package and rejects unrelated changes', () => {
  const components = ['ApexClass:FcosOutlookPilotFixtureTest','ApexClass:FcosOutlookPilotStemFactory','ApexClass:StemTriggerHandler',
    'CustomPermission:FCOS_Outlook_Pilot_Fixture_Operator','PermissionSet:FCOS_Outlook_Pilot_Fixture_Operator'];
  const tests = { tests: ['StemTriggerHandlerTest','FcosOutlookPilotFixtureTest'], minimumTests: 14 };
  const handler = 'classes/StemTriggerHandler.cls';
  const baseline = { files: {
    [handler]: { sha256: '52c1086aafe1c9765079d73d84c43c1334a437c9775585d6939240e7d8e228e9' },
    [handler + '-meta.xml']: { sha256: 'a1499a395f5cb2b7d6f5bf91daccbe6b14f400fa35d2fb86675f3a3651cd1d65' },
    'classes/Other.cls': { sha256: '1'.repeat(64) },
  } };
  const candidate = { files: { ...baseline.files,
    ...Object.fromEntries(Object.entries(nomBPilotFixtureFiles).map(([path, sha256]) => [path, { sha256 }])),
  } };
  assert.equal(reviewedNomBPilotFixtureScope(components, baseline, candidate, tests), true);
  assert.equal(reviewedNomBPilotFixtureScope([...components, 'CustomPermission:Other'], baseline, candidate, tests), false);
  assert.equal(reviewedNomBPilotFixtureScope(components, baseline, candidate, { ...tests, minimumTests: 13 }), false);
  for (const path of ['classes/Other.cls', 'permissionsets/FCOS_Outlook_Pilot_Fixture_Operator.permissionset-meta.xml']) {
    const drift = { files: { ...candidate.files, [path]: { sha256: '0'.repeat(64) } } };
    assert.equal(reviewedNomBPilotFixtureScope(components, baseline, drift, tests), false);
  }
  const pin=nomBFixtureDeveeValidation;
  const scope={ releaseId:pin.releaseId,liveAppSha:pin.liveAppSha,priorMirror:{pullRequest:9,commit:pin.mirror,ownedSourceSha256:pin.baseline},
    ownedSourceSha256:pin.postimage,convertedPackageSha256:pin.packageSha256,reviewedFingerprint:'7'.repeat(64) };
  const plan={ manifest:components,baselineInventory:baseline,finalInventory:candidate,binding:{testPlan:tests},fingerprint:scope.reviewedFingerprint };
  assert.equal(verifyNomBFixtureAdoptionScope(scope,plan),true);
  assert.throws(()=>verifyNomBFixtureAdoptionScope({...scope,releaseId:'routine-other'},plan),/FIXTURE_ADOPTION_SCOPE_CHANGED/u);
  assert.throws(()=>verifyNomBFixtureAdoptionScope({...scope,convertedPackageSha256:'6'.repeat(64)},plan),/FIXTURE_ADOPTION_SCOPE_CHANGED/u);
  assert.throws(()=>verifyNomBFixtureAdoptionScope({...scope,priorMirror:{...scope.priorMirror,commit:'b'.repeat(40)}},plan),/FIXTURE_ADOPTION_SCOPE_CHANGED/u);
});
