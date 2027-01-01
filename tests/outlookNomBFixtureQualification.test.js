import assert from 'node:assert/strict';
import test from 'node:test';
import { pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { nomBFixtureDeveeValidation } from '../scripts/lib/rapid-release/nom-b-fixture-devee-adoption.mjs';
import { assertOutlookFixtureReleaseEvidence, outlookFixtureRelease as pin } from '../scripts/lib/rapid-release/outlook-nom-b-fixture-qualification.mjs';
import { withOutlookFixtureOperator } from '../scripts/lib/rapid-release/outlook-nom-b-fixture-operator.mjs';
import { rehearseOutlookNomBProtectedFixtures } from '../scripts/lib/rapid-release/outlook-nom-b-fixture-rehearsal.mjs';

const ownerId = 265701760;
const botId = 41898282;
const hash = char => char.repeat(64);
const operator = { id: '005000000000001AAA', permissionSetId: '0PS000000000001AAA' };
const recordId = '0Pa000000000001AAA';
const time = Date.parse('2026-12-29T12:00:00.000Z');
const expiresAt = new Date(time + 540_000).toISOString();

function evidence() {
  const mirror = { pullRequest: 9, commit: pin.mirror };
  const packageProof = { packageSha256: pin.packageSha256 };
  const record = (id, event, data, char) => ({
    id, sha: pin.candidate, creator: { id: botId },
    payload: { event, releaseId: pin.releaseId, manifestHash: pin.manifestHash, recordHash: hash(char), data },
  });
  const original = record(pin.sandboxReceipt, 'release.waiting', {
    controllerSha: pin.controller, state: 'salesforce_metadata_awaiting_production', mirror,
    devee: { ...packageProof, validationJob: nomBFixtureDeveeValidation.id }, qat: packageProof,
  }, 'b');
  const validated = record(20, 'salesforce.checkpoint', {
    stage: 'production', operation: 'validation', outcome: 'resolved', job: { id: pin.productionValidation },
  }, 'c');
  const applied = record(21, 'salesforce.checkpoint', {
    stage: 'production', operation: 'deployment', outcome: 'resolved',
    job: { id: pin.productionDeployment, validationId: pin.productionValidation },
  }, 'd');
  const installed = record(pin.installedReceipt, 'release.complete', {
    state: 'salesforce_metadata_live', runId: pin.installedRun, controllerSha: pin.controller,
    sandboxReceiptId: pin.sandboxReceipt, mirror,
    production: { ...packageProof, validationJob: pin.productionValidation, deploymentJob: pin.productionDeployment },
  }, 'e');
  return {
    chain: [original, validated, applied, installed], publishedReceipt: structuredClone(installed),
    run: { id: pin.installedRun, run_attempt: 1, head_sha: pin.dispatcher, head_branch: 'main',
      event: 'workflow_dispatch', path: '.github/workflows/fcos-salesforce-metadata-release.yml',
      repository: { id: 1278654816 }, actor: { id: ownerId }, triggering_actor: { id: ownerId },
      display_title: 'FCOS Salesforce metadata production ' + pin.manifestHash, status: 'completed', conclusion: 'success' },
    jobs: ['preflight', 'sandbox-evidence', 'production'].map(name => ({
      name, run_id: pin.installedRun, run_attempt: 1, status: 'completed', conclusion: 'success',
    })),
    reviews: [{ user: { id: ownerId }, state: 'approved',
      comment: 'Approve FCOS Salesforce metadata production ' + pin.manifestHash + ' after sandbox receipt ' + pin.sandboxReceipt,
      environments: [{ id: 23178773471 }] }],
  };
}

test('qualifies only the installed Production receipt and its exact sandbox, jobs and approval', () => {
  assert.equal(assertOutlookFixtureReleaseEvidence(evidence()).installedReceipt, pin.installedReceipt);
  const variants = [
    f => { f.chain.at(-1).payload.data.production.packageSha256 = hash('a'); },
    f => { f.chain[0].payload.data.devee.validationJob = pin.productionValidation; },
    f => { f.chain[2].payload.data.job.validationId = 'different'; },
    f => { f.reviews[0].comment = 'approved'; },
    f => { f.run.run_attempt = 2; },
    f => { f.jobs[1].conclusion = 'skipped'; },
  ];
  for (const change of variants) {
    const fixture = evidence();
    change(fixture);
    assert.throws(() => assertOutlookFixtureReleaseEvidence(fixture), /NOM_B_FIXTURE_/u);
  }
});

function assignmentHarness() {
  const events = [], operations = [];
  let row;
  const provider = {
    async readAssignments() { return row ? [row] : []; },
    async grant() {
      operations.push('grant');
      row = { id: recordId, userId: operator.id, permissionSetId: operator.permissionSetId, expiresAt, active: true };
      return row.id;
    },
    async revoke(id) {
      assert.equal(id, recordId);
      operations.push('revoke');
      row = undefined;
    },
  };
  const parameters = {
    owner: { assertExclusive: async () => {}, assertInstalledFixturePackage: async () => {} },
    journal: {
      async read() { return events.slice(); },
      async append(event, data) { events.push({ payload: { event, data, recordHash: digest(data) } }); },
    },
    provider, planHash: hash('a'), operator, expiresAt, now: () => time,
    async bind() { assert.equal(pendingOperations(events).length, 1); operations.push('bind'); return { pair: ['body', 'pdf'] }; },
  };
  return { parameters, provider, operations, events, row: () => row, modify: values => Object.assign(row, values) };
}

test('issues one expiring operator grant and revokes it after the exact pair binds', async () => {
  const f = assignmentHarness();
  assert.deepEqual(await withOutlookFixtureOperator(f.parameters), { status: 'closed', result: { pair: ['body', 'pdf'] } });
  assert.deepEqual(f.operations, ['grant', 'bind', 'revoke']);
  assert.equal(f.row(), undefined);
  assert.deepEqual(pendingOperations(f.events), []);
  assert.deepEqual(await withOutlookFixtureOperator(f.parameters), { status: 'closed' });
  assert.deepEqual(f.operations, ['grant', 'bind', 'revoke']);
});

test('DEVEE enrollment and cleanup use separate original grants in the same protected journal', async () => {
  const f = assignmentHarness();
  await withOutlookFixtureOperator({ ...f.parameters, deveePhase: 'enroll' });
  await withOutlookFixtureOperator({ ...f.parameters, deveePhase: 'cleanup' });
  assert.deepEqual(f.operations, ['grant', 'bind', 'revoke', 'grant', 'bind', 'revoke']);
  const intents = f.events.filter(row => row.payload.event.endsWith('.grant.intent'));
  assert.deepEqual(intents.map(row => row.payload.data.deveePhase), ['enroll', 'cleanup']);
  assert.notEqual(intents[0].payload.data.operationId, intents[1].payload.data.operationId);
  assert.deepEqual(pendingOperations(f.events), []);
  await withOutlookFixtureOperator({ ...f.parameters, deveePhase: 'cleanup' });
  assert.equal(f.operations.filter(value => value === 'grant').length, 2);
});

test('reconciles lost grant and revoke responses without repeating either write', async () => {
  const f = assignmentHarness();
  const { grant, revoke } = f.provider;
  f.provider.grant = async () => { await grant(); throw Error('lost write acknowledgement'); };
  f.provider.revoke = async id => { await revoke(id); throw Error('lost delete acknowledgement'); };
  await withOutlookFixtureOperator(f.parameters);
  assert.deepEqual(f.operations, ['grant', 'bind', 'revoke']);
  assert.equal(f.row(), undefined);
});

test('revokes the verified grant if the binder fails', async () => {
  const f = assignmentHarness();
  f.parameters.bind = async () => { throw Error('fixture readback failed'); };
  await assert.rejects(withOutlookFixtureOperator(f.parameters), /fixture readback failed/u);
  assert.deepEqual(f.operations, ['grant', 'revoke']);
  assert.equal(f.row(), undefined);
});

test('a changed Salesforce deadline can never be used, and the acknowledged grant is removed', async () => {
  const f = assignmentHarness();
  const { grant } = f.provider;
  f.provider.grant = async () => {
    const id = await grant();
    f.modify({ expiresAt: new Date(time + 86_400_000).toISOString() });
    return id;
  };
  await assert.rejects(withOutlookFixtureOperator(f.parameters), /NOM_B_FIXTURE_OPERATOR_DEADLINE_CHANGED/u);
  assert.deepEqual(f.operations, ['grant', 'revoke']);
  assert.equal(f.row(), undefined);
});

test('no hosted readback route means no fixture or grant operation', async () => {
  const fail = () => assert.fail('fixture or grant operation ran before hosted admission');
  await assert.rejects(rehearseOutlookNomBProtectedFixtures({
    owner: { assertExclusive: async () => {}, assertInstalledFixturePackage: async () => {} },
    fixtureJournal: { read: fail }, operatorJournal: { read: fail }, fixtureProvider: { readOriginal: fail },
    operatorProvider: { grant: fail }, hosted: { readPreflight: async () => ({ protectionVerified: false }) },
    plan: { installedReceipt: pin.installedReceipt, deveePackageSha256: pin.packageSha256,
      org: '00D2x000000Ei4oEAC', baseline: { stagedDeployment: 'dpl_synthetic', actor: operator.id } }, operator,
  }), /NOM_B_FIXTURE_HOSTED_PROBE_UNAVAILABLE/u);
});

test('rehearses the exact pair and checks closed state with one hosted read per nomination', async () => {
  const f = assignmentHarness();
  const org = '00D2x000000Ei4oEAC';
  const baseline = { org, actor: '005000000000002AAA', mailbox: 'fixture@example.test', controller: 'controller',
    liveDeployment: 'dpl_live', stagedDeployment: 'dpl_protected', filingOff: true, originalPreviewsProtected: 2,
    pilotGrants: 0, actorSessions: 0, actorHasAccountAccess: false };
  const devee = { org: '00D1m0000008kioEAA', jobId: nomBFixtureDeveeValidation.id, checkOnly: true,
    status: 'Succeeded', testsPassed: 14, normalTriggers: true, fixtureCount: 2, backgroundJobs: 0,
    businessWritesAfterRollback: 0, ordinaryStemStillQueuesMovement: true, protectedOperatorVerified: true,
    expiredAndDuplicateDenied: true, packageSha256: pin.packageSha256 };
  const reviewed = ['email_body', 'pdf_attachment'].map((sourceKind, index) => ({ sourceKind,
    name: 'Synthetic ' + sourceKind, recordType: 'Buyer', slot: 'NOM B', bytes: 800, reviewedPdfSha256: hash(String(index + 1)) }));
  const plan = { baseline, org, reviewed, installedReceipt: pin.installedReceipt, prepareExpiresAt: expiresAt,
    nativeDeveeFixtureEvidence: digest(devee), deveePackageSha256: pin.packageSha256, transactionMode: 'all_or_none',
    parentMode: 'protected_fixture_factory', fixtureIntent: hash('a'), nominationPrefix: 'a0N' };
  const parents = reviewed.map(({ sourceKind }, index) => ({ sourceKind, org, fixtureIntent: plan.fixtureIntent,
    stem: 'a0H00000000000' + (index + 1) + 'AAA', account: '001000000000001AAA' }));
  const rows = parents.map((parent, index) => ({ ...parent, id: 'a0N00000000000' + (index + 1) + 'AAA',
    name: reviewed[index].name, recordType: 'Buyer', deprecated: false, received: false, contentLinks: 0,
    filingReceipts: 0, stemStatusRows: 1, activeActorGrant: false }));
  let operation = null;
  let nativeReads = 0;
  const events = [];
  const fixtureJournal = { async read() { return events.slice(); },
    async append(event, data) { events.push({ payload: { event, data, recordHash: digest(data) } }); } };
  const owner = {
    async assertExclusive({ planHash }) { assert.equal(planHash, digest(plan)); },
    async assertInstalledFixturePackage({ packageSha256 }) { assert.equal(packageSha256, pin.packageSha256); },
    async readClosedState() { return baseline; },
    async readDeveeQualification() { return devee; },
    async readRollbackState({ pairDigest }) {
      assert.equal(f.row(), undefined);
      return { ...baseline, fixtureDigest: pairDigest, journalReconciled: true, activeRecordingLease: false,
        receiptHistoryPreserved: true, pairSnapshotsRestored: true, publicLinks: 0 };
    },
  };
  const fixtureProvider = {
    async readOriginal(operationId) {
      nativeReads += 1;
      return operation === operationId ? { outcome: 'applied', operationId, fixtureIntent: plan.fixtureIntent,
        transactionMode: 'all_or_none', rows, parents } : null;
    },
    async verifyCreatePreimage() { assert.equal(f.row()?.userId, operator.id); },
    async createOnce({ operationId }) { assert.equal(operation, null); operation = operationId; f.operations.push('bind'); },
  };
  const renewPlan = { ...plan, prepareExpiresAt: new Date(Date.now() + 300_000).toISOString() };
  plan.prepareExpiresAt = renewPlan.prepareExpiresAt;
  const provider = { ...f.provider, async grant(input) {
    await f.provider.grant(input);
    f.modify({ expiresAt: input.expiresAt });
    return recordId;
  }};
  const seen = [];
  const hosted = {
    async readPreflight(expected) {
      return { deployment: expected.stagedDeployment, manifestHash: expected.manifestHash,
        filingOff: true, protectionVerified: true, supportsScopedReceiptReadback: true, hasDedicatedCredentials: true,
        org: expected.org, actor: expected.actor, oauthIdentityVerified: true, sessionRevoked: true,
        actorSessionsAfter: 0, businessWrites: 0 };
    },
    async readReceiptStatus({ expected, pairDigest, recordId, key, requestHash }) {
      assert.equal(f.row(), undefined);
      seen.push(recordId);
      return { ...expected, deployment: expected.stagedDeployment, pairDigest, tupleDigest: digest({ recordId, key, requestHash }),
        filingOff: true, rollbackTargetPreserved: true, sessionRevoked: true, actorSessionsAfter: 0,
        oauthIdentityVerified: true, onlyReceiptStatusRead: true, receiptCommitted: false, businessWrites: 0 };
    },
  };
  const result = await rehearseOutlookNomBProtectedFixtures({ owner, fixtureJournal, operatorJournal: f.parameters.journal,
    fixtureProvider, operatorProvider: provider, hosted, plan, operator });
  assert.deepEqual(f.operations, ['grant', 'bind', 'revoke']);
  assert.deepEqual(seen, rows.map(row => row.id));
  assert.deepEqual(result.hostedProof.map(proof => proof.sourceKind), reviewed.map(item => item.sourceKind));
  assert.equal(result.rollbackReadbackVerified, true);
  assert.equal(result.rollbackExercised, false);
  assert.equal(nativeReads, 3);
  assert.deepEqual(pendingOperations([...events, ...f.events]), []);
});
