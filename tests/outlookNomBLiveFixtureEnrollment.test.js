import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { MemoryJournal, pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { revisionFixtureHashes } from '../scripts/lib/rapid-release/outlook-devee-wire.mjs';
import { createNomBRollbackEnrollmentCli } from '../scripts/lib/rapid-release/outlook-nom-b-live-enrollment-cli.mjs';
import { readNomBDeveeActorPreimage } from '../scripts/lib/rapid-release/outlook-nom-b-devee-actor-preimage.mjs';
import { buildNomBRollbackRemoval, submitNomBRollbackRemovalOnce } from '../scripts/lib/rapid-release/outlook-nom-b-live-fixture-removal.mjs';
import { readNomBRollbackTeardown } from '../scripts/lib/rapid-release/outlook-nom-b-live-fixture-teardown.mjs';
import { createNomBRollbackEnrollmentApex, enrollNomBRollbackFixtures, planNomBRollbackEnrollment, readOriginalNomBRollbackEnrollment }
  from '../scripts/lib/rapid-release/outlook-nom-b-live-fixture-enrollment.mjs';

const reviewed = { environment: 'production', actor: '005fu00000OCWKrAAP', operator: '005000000000001AAA',
  reviewDigest: digest('synthetic fixture review'), issuedAt: '2027-01-01T01:00:00.000Z', expiresAt: '2027-01-01T01:05:00.000Z' };

test('reuses the quiet Salesforce factory and adapts only its returned synthetic pair before enrollment', () => {
  const plan = planNomBRollbackEnrollment(reviewed);
  const apex = createNomBRollbackEnrollmentApex(plan);
  const target = fcosSalesforceEnvironment('production');
  assert.equal(plan.org, target.orgId);
  assert.ok(apex.indexOf('AuthSession WHERE') < apex.indexOf('FcosOutlookPilotStemFactory.createReviewedPair'));
  assert.match(apex, /System.assertEquals\(false, \[SELECT IsSandbox FROM Organization/u);
  assert.ok(apex.includes('FCOS NOM B ROLLBACK ' + plan.nonce + ' account'));
  for (const expected of ['pair.bodyStemId', 'pair.pdfStemId', 'pair.bodyNominationId', 'pair.pdfNominationId',
    'FCOS NOM B ROLLBACK BODY', 'FCOS NOM B ROLLBACK PDF', ...revisionFixtureHashes]) assert.ok(apex.includes(expected));
  assert.equal(apex.match(/new FCOS_NomB_Pilot_Scope__c\(/gu).length, 2);
  assert.match(apex, /Database.rollback\(point\)/u);
  assert.doesNotMatch(apex, /skipTriggers|System.debug|delete |assertEnrolledPair|export async/u);
});

test('refuses transplanted actors, longer windows, arbitrary IDs, and altered operation commitments', () => {
  for (const drift of [{ environment: 'qat' }, { actor: '005000000000002AAA' }, { operator: "005\n'" },
    { expiresAt: '2027-01-01T01:05:01.000Z' }]) {
    assert.throws(() => planNomBRollbackEnrollment({ ...reviewed, ...drift }), /ROLLBACK_ENROLLMENT_PLAN_INVALID/u);
  }
  const devee = planNomBRollbackEnrollment({ ...reviewed, environment: 'devee', actor: '005HF000006agBlYAI' });
  assert.match(createNomBRollbackEnrollmentApex(devee), /System.assertEquals\(true, \[SELECT IsSandbox FROM Organization/u);
  assert.throws(() => createNomBRollbackEnrollmentApex({ ...devee, operation: digest('other operation') }), /ROLLBACK_ENROLLMENT_PLAN_INVALID/u);
});

function enrollmentHarness({ initiallyPresent = false, unknown = false } = {}) {
  const plan = planNomBRollbackEnrollment(reviewed);
  const journal = new MemoryJournal();
  const id = (prefix, n) => prefix + String(n).padStart(12, '0') + 'AAA';
  const ids = { account: id('001', 1), port: id('a0P', 1), grants: [id('a0G', 1), id('a0G', 2)],
    nominations: [id('a0N', 1), id('a0N', 2)], stems: [id('a0H', 1), id('a0H', 2)] };
  let submitted = 0, visible = initiallyPresent;
  const provider = {
    async readOriginal(binding) {
      return visible ? { ...binding, state: 'verified', ids: structuredClone(ids), transactionMode: 'all_or_none', postimageVerified: true }
        : { ...binding, state: submitted > 0 ? 'unknown' : 'absent' };
    },
    async submitOnce(binding) {
      const [intent] = await journal.read();
      assert.equal(intent.payload.data.operationId, binding.operationId);
      assert.equal(intent.payload.data.apexDigest, digest(Buffer.from(binding.apex)));
      submitted++;
      if (!unknown) visible = true;
      throw Error('synthetic missing acknowledgement');
    },
  };
  const args = { owner: { assertExclusive: async () => {} }, journal, plan, provider,
    now: () => Date.parse(plan.issuedAt) };
  return { args, journal, ids, submissions: () => submitted, confirmOriginal: () => { visible = true; } };
}

test('a lost enrollment response adopts the same pair and stores only ID digests', async () => {
  const f = enrollmentHarness();
  const receipt = await enrollNomBRollbackFixtures(f.args);
  assert.deepEqual(receipt.ids, f.ids);
  assert.equal(receipt.idsDigest, digest(f.ids));
  assert.deepEqual(await enrollNomBRollbackFixtures(f.args), receipt);
  assert.equal(f.submissions(), 1);
  const journal = await f.journal.read();
  assert.equal(journal.length, 2);
  assert.equal(pendingOperations(journal).length, 0);
  assert.ok(!JSON.stringify(journal).includes(f.ids.nominations[0]));
});

test('an unacknowledged enrollment blocks resubmission, even after expiry', async () => {
  const f = enrollmentHarness({ unknown: true });
  await assert.rejects(enrollNomBRollbackFixtures(f.args), /ORIGINAL_REQUIRES_READBACK/u);
  const expired = { ...f.args, now: () => Date.parse(reviewed.expiresAt) + 1 };
  await assert.rejects(enrollNomBRollbackFixtures(expired), /ORIGINAL_REQUIRES_READBACK/u);
  assert.equal(f.submissions(), 1);
  assert.equal(pendingOperations(await f.journal.read()).length, 1);
  f.confirmOriginal();
  assert.equal((await enrollNomBRollbackFixtures(expired)).outcome, 'verified');
  assert.equal(f.submissions(), 1);
});

test('an existing pair without a matching original intent is refused before any write', async () => {
  const f = enrollmentHarness({ initiallyPresent: true });
  await assert.rejects(enrollNomBRollbackFixtures(f.args), /ORIGINAL_REQUIRES_READBACK/u);
  assert.deepEqual(await f.journal.read(), []);
  assert.equal(f.submissions(), 0);
});

test('the extended DEVEE budget preserves the Production cap and refuses a late intent without writing', async () => {
  const expiresAt = '2027-01-01T01:08:00.000Z';
  assert.throws(() => planNomBRollbackEnrollment({ ...reviewed, expiresAt }), /PLAN_INVALID/u);
  const plan = planNomBRollbackEnrollment({ ...reviewed, environment: 'devee', actor: '005HF000006agBlYAI', expiresAt });
  const journal = new MemoryJournal();
  const diagnostics = [];
  await assert.rejects(enrollNomBRollbackFixtures({
    plan, journal, now: () => Date.parse('2027-01-01T01:04:31.000Z'),
    owner: { assertExclusive: async () => {} },
    provider: { readOriginal() { assert.fail('insufficient time before fixture readback'); } },
    diagnose: record => diagnostics.push(record),
  }), /DEVEE_FIXTURE_TIME_BUDGET/u);
  assert.deepEqual(await journal.read(), []);
  assert.deepEqual(diagnostics, [{ phase: 'enrollment-entry', status: 'insufficient_time', remainingMs: 209_000 }]);
});

test('early DEVEE setup waits without an intent until the installed rollback wrapper can accept fixtures', async () => {
  const plan = planNomBRollbackEnrollment({ ...reviewed, environment: 'devee', actor: '005HF000006agBlYAI',
    expiresAt: '2027-01-01T01:08:00.000Z' });
  const journal = new MemoryJournal();
  const nativeStart = Date.parse('2027-01-01T01:03:00.000Z');
  const diagnostics = [];
  let clock = Date.parse(plan.issuedAt);
  assert.ok(createNomBRollbackEnrollmentApex(plan).includes(`>= ${nativeStart}L`));
  await assert.rejects(enrollNomBRollbackFixtures({
    plan, journal, now: () => clock, owner: { assertExclusive: async () => {} },
    async wait(ms) {
      assert.deepEqual(await journal.read(), []);
      assert.equal(ms, 180_000);
      clock += ms;
    },
    provider: { async readOriginal(binding) {
      assert.equal(clock, nativeStart);
      return { ...binding, state: 'absent' };
    }, submitOnce() { throw Error('synthetic uncertain acknowledgement'); } },
    diagnose: record => diagnostics.push(record),
  }), /ORIGINAL_REQUIRES_READBACK/u);
  assert.deepEqual(diagnostics[0], { phase: 'enrollment-entry', status: 'waiting_for_native_window', waitMs: 180_000 });
  assert.equal(pendingOperations(await journal.read()).length, 1);
});

test('a delayed DEVEE ownership check after the intent never calls Salesforce or retries the original', async () => {
  const plan = planNomBRollbackEnrollment({ ...reviewed, environment: 'devee', actor: '005HF000006agBlYAI',
    expiresAt: '2027-01-01T01:08:00.000Z' });
  const journal = new MemoryJournal();
  const diagnostics = [];
  let clock = Date.parse('2027-01-01T01:04:03.000Z');
  const input = {
    plan, journal, now: () => clock,
    owner: { async assertExclusive({ phase }) {
      if (phase === 'fixture-enrollment-submit') clock = Date.parse('2027-01-01T01:05:31.000Z');
    } },
    provider: { async readOriginal(binding) { return { ...binding, state: 'absent' }; },
      submitOnce() { assert.fail('expired submission budget must not reach Salesforce'); } },
    diagnose: record => diagnostics.push(record),
  };
  await assert.rejects(enrollNomBRollbackFixtures(input), /DEVEE_FIXTURE_TIME_BUDGET/u);
  assert.equal(pendingOperations(await journal.read()).length, 0);
  assert.equal((await journal.read()).at(-1).payload.data.outcome, 'not_applied');
  await assert.rejects(enrollNomBRollbackFixtures(input), /ORIGINAL_REQUIRES_READBACK/u);
  assert.equal((await journal.read()).length, 2);
  assert.deepEqual(diagnostics.at(-1), { phase: 'enrollment-preflight', status: 'insufficient_time', remainingMs: 149_000 });
});

test('the native DEVEE timeout records the phase without exposing subprocess output', async () => {
  const plan = planNomBRollbackEnrollment({ ...reviewed, environment: 'devee', actor: '005HF000006agBlYAI',
    expiresAt: '2027-01-01T01:08:00.000Z' });
  const apex = createNomBRollbackEnrollmentApex(plan);
  const claim = { operationId: plan.operation, planHash: digest(plan), apexDigest: digest(Buffer.from(apex)) };
  const journal = new MemoryJournal();
  await journal.append('outlook_nom_b_production_fixture.intent', claim);
  const diagnostics = [];
  const cli = createNomBRollbackEnrollmentCli({ plan, journal, command: 'sf', now: () => Date.parse(plan.issuedAt),
    owner: { assertExclusive: async () => {} }, diagnose: record => diagnostics.push(record),
    readPilotAccess() { assert.fail('identity has not passed'); },
    run(_command, args) {
      assert.deepEqual(args.slice(0, 2), ['org', 'display']);
      throw Object.assign(Error('private-command-output'), { code: 'ETIMEDOUT' });
    },
  });
  await assert.rejects(cli.submitOnce({ ...claim, apex, org: plan.org, actor: plan.actor, operator: plan.operator }),
    /DEVEE_FIXTURE_CLI_TIMEOUT/u);
  assert.deepEqual(diagnostics.at(-1), { phase: 'native-identity', status: 'stopped',
    outcome: 'cli_timeout', remainingMs: 480_000 });
  assert.doesNotMatch(JSON.stringify(diagnostics), /private-command-output/u);
});

function nativeEnrollment({ partial = false, absent = false, background = false, foreignStatus = false } = {}) {
  const plan = planNomBRollbackEnrollment(reviewed);
  const { ids } = enrollmentHarness();
  const fields = Id => ({ Id, CreatedDate: reviewed.issuedAt, CreatedById: plan.operator });
  const target = fcosSalesforceEnvironment('production');
  const replies = {
    Account: absent ? [] : [{ ...fields(ids.account), Name: 'FCOS NOM B ROLLBACK ' + plan.nonce + ' account' }],
    FCOS_NomB_Pilot_Scope__c: absent || partial ? [] : ids.grants.map((id, index) => ({ ...fields(id),
      LastModifiedById: plan.operator, OwnerId: plan.actor, Actor_Id__c: plan.actor, Organization_Id__c: plan.org,
      Nomination_Id__c: ids.nominations[index], File_SHA256__c: revisionFixtureHashes[index], Expires_At__c: plan.expiresAt })),
    STEM__c: ids.stems.map(id => ({ ...fields(id), Name: 'Synthetic stem', Port__c: ids.port })),
    Nomination__c: ids.nominations.map((id, index) => ({ ...fields(id), Name: 'FCOS NOM B ROLLBACK ' + ['BODY', 'PDF'][index],
      STEM__c: ids.stems[index], Port__c: ids.port, RecordType: { DeveloperName: 'Buyer' }, Received__c: '🔴', Deprecated__c: false })),
    Port__c: [{ ...fields(ids.port), Port_Area__c: 'SINGAPORE', Country__c: 'SINGAPORE' }],
    Stem_Status__c: ids.nominations.map((Nomination__c, index) => ({
      ...fields('a0C' + String(index + 1).padStart(12, '0') + 'AAA'), Nomination__c,
      ...(foreignStatus ? { CreatedById: plan.actor } : {}),
    })),
    ContentDocumentLink: [], Cashflow__c: background ? [{ Id: 'a0C000000000001AAA' }] : [], STEM_Payment_Overview__c: [], Mailing_Record__c: [],
  };
  const calls = [];
  const input = { plan, assertExclusive: async () => {}, native: {
    verifyIdentity: async () => ({ org: plan.org, username: target.username, userId: plan.operator, isSandbox: false }),
    async query(sql) {
      calls.push(sql);
      const records = replies[sql.match(/FROM (\w+) WHERE/u)[1]];
      return { done: true, totalSize: records.length, records };
    },
  } };
  return { input, ids, calls };
}

test('native readback discovers the exact pair through its nonce and closed relationship inventory', async () => {
  const { input, ids, calls } = nativeEnrollment();
  const receipt = await readOriginalNomBRollbackEnrollment(input);
  assert.deepEqual(receipt.ids, ids);
  assert.deepEqual(receipt.statusIds, ['a0C000000000001AAA', 'a0C000000000002AAA']);
  assert.equal(receipt.postimageVerified, true);
  assert.ok(calls.some(sql => sql.includes(input.plan.nonce)));
  assert.ok(calls.every(sql => sql.startsWith('SELECT ') && sql.includes(' WHERE ')));
  const empty = await readOriginalNomBRollbackEnrollment(nativeEnrollment({ absent: true }).input);
  assert.equal(empty.state, 'absent');
});

test('a partial fixture, generated cashflow or foreign status cannot resolve enrollment', async () => {
  for (const change of [{ partial: true }, { background: true }, { foreignStatus: true }]) {
    await assert.rejects(readOriginalNomBRollbackEnrollment(nativeEnrollment(change).input), /ORIGINAL_REQUIRES_READBACK/u);
  }
});

test('the native CLI reads the original nonce without admitting an unjournaled or edited Apex submission', async () => {
  const plan = planNomBRollbackEnrollment(reviewed);
  const journal = new MemoryJournal();
  const target = fcosSalesforceEnvironment('production');
  const calls = [];
  const provider = createNomBRollbackEnrollmentCli({ plan, journal, command: 'sf', readPilotAccess: async () => {
    assert.fail('must not read access before a matching journal intent');
  }, now: () => Date.parse(plan.issuedAt), owner: { assertExclusive: async () => {} },
  run: (command, args) => {
    assert.equal(command, 'sf');
    assert.deepEqual(args.slice(-3), ['--target-org', target.alias, '--json']);
    calls.push(args.slice(0, 2).join(' '));
    const rows = args[3]?.includes(' FROM Organization ') ? [{ Id: target.orgId, IsSandbox: false }]
      : args[3]?.includes(' FROM User ') ? [{ Id: plan.operator, Username: target.username, IsActive: true }] : [];
    assert.ok(args[0] === 'org' || args[0] === 'data', 'A Salesforce write was attempted');
    return JSON.stringify({ status: 0, result: args[0] === 'org' ? { id: target.orgId, username: target.username,
      instanceUrl: target.instanceUrl } : { done: true, records: rows, totalSize: rows.length } });
  } });
  const apex = createNomBRollbackEnrollmentApex(plan);
  const request = { operationId: plan.operation, planHash: digest(plan), apexDigest: digest(Buffer.from(apex)),
    org: plan.org, operator: plan.operator, actor: plan.actor, apex };
  assert.equal((await provider.readOriginal(request)).state, 'absent');
  const count = calls.length;
  await assert.rejects(provider.submitOnce({ ...request, apex: apex + 'altered' }), /ORIGINAL_REQUIRES_READBACK/u);
  await assert.rejects(provider.submitOnce(request), /ORIGINAL_REQUIRES_READBACK/u);
  assert.equal(calls.length, count);
});


test('teardown preimage refuses a copied closure witness before reading Salesforce or the journal', async () => {
  const plan = planNomBRollbackEnrollment(reviewed);
  const unexpected = () => assert.fail('unverified cleanup must not read a provider');
  const closure = { terminal: true, unresolvedRequests: 0, reviewDigest: plan.reviewDigest, cases: [] };
  await assert.rejects(() => readNomBRollbackTeardown({
    plan, closure, wrapperWitness: { ...closure }, assertExclusive: unexpected,
    native: { query: unexpected }, journal: { read: unexpected },
  }), /WRAPPER_RECEIPT_PROOF_UNVERIFIED/u);
});


test('the removal transaction locks all original records before deleting children first in user mode', () => {
  const plan = planNomBRollbackEnrollment(reviewed);
  const { ids } = enrollmentHarness();
  const scope = {
    operationId: plan.operation, planHash: digest(plan), enrollmentReceiptHash: 'a'.repeat(64),
    fixtureDigest: digest(ids.nominations.map((value, index) => [value, revisionFixtureHashes[index]])),
    closedAt: plan.expiresAt, ids, statusIds: ['a0C000000000001AAA', 'a0C000000000002AAA'],
  };
  const preimage = { ...scope, preimageDigest: digest(scope) };
  const { apex, apexDigest } = buildNomBRollbackRemoval({ plan, preimage });
  assert.equal(apexDigest, digest(Buffer.from(apex)));
  assert.equal(apex.match(/WITH USER_MODE FOR UPDATE/gu).length, 10);
  assert.ok(apex.includes('Id=' + "'" + scope.statusIds[1] + "'"));
  assert.deepEqual([...apex.matchAll(/delete as user (\w+);/gu)].map(match => match[1]),
    ['scope0', 'scope1', 'status0', 'status1', 'nomination0', 'nomination1', 'stem0', 'stem1', 'port', 'account']);
  assert.ok(apex.lastIndexOf('FOR UPDATE') < apex.indexOf('delete as user'));
  assert.match(apex, /Database.rollback\(point\)/u);
  assert.doesNotMatch(apex, /skipTriggers|delete as user (?:doc|receipt)/iu);
  assert.throws(() => buildNomBRollbackRemoval({ plan, preimage: { ...preimage, statusIds: preimage.statusIds.toReversed() } }),
    /REMOVAL_SCOPE_REFUSED/u);
  const unrelated = { ...scope, ids: { ...ids, nominations: [ids.nominations[0], '0a0000000000000AAA'] } };
  assert.throws(() => buildNomBRollbackRemoval({ plan, preimage: { ...unrelated, preimageDigest: digest(unrelated) } }),
    /REMOVAL_SCOPE_REFUSED/u);
});


test('an interrupted cleanup keeps the exact native submission checkpoint and cannot submit twice', async () => {
  const identity = { deployment: 'dpl_fixture', reviewDigest: 'd'.repeat(64), controllerReceipt: 91 };
  const key = operation => digest({ ...identity, operation });
  const closure = { ...identity, closedAt: reviewed.expiresAt, fixtureDigest: 'e'.repeat(64),
    newRequestsRejected: true, lateEnrollmentDenied: true, mailboxRetryDenied: true };
  const rows = [];
  const append = (event, data) => {
    const previous = rows.at(-1)?.payload.recordHash ?? null;
    rows.push({ payload: { event, data, recordHash: digest({ event, data, previous }) } });
  };
  append('outlook_nom_b_live_rehearsal.intent', { ...identity, operationId: key('switch-off') });
  append('outlook_nom_b_live_rehearsal.result', { ...identity, operationId: key('switch-off'), proof: closure });
  const journal = {
    read: async () => rows.slice(),
    async append(event, data, options) {
      assert.equal(options.expectedPreviousHash, rows.at(-1).payload.recordHash);
      append(event, data);
    },
  };
  let submissions = 0;
  const apex = '// exact fixture transaction';
  const input = { journal, identity, cleanupOperationId: key('cleanup'), closure, owner: { assertExclusive: async () => {} },
    prepare: async () => ({ apex, apexDigest: digest(Buffer.from(apex)), preimageDigest: 'f'.repeat(64) }),
    async submit(source) {
      assert.equal(source, apex);
      assert.equal(rows.at(-1).payload.event, 'outlook_nom_b_fixture_removal.prepared');
      assert.equal(rows.at(-1).payload.data.apexDigest, digest(Buffer.from(apex)));
      submissions += 1;
      throw Error('native response lost');
    },
  };
  await assert.rejects(() => submitNomBRollbackRemovalOnce(input), /ORIGINAL_READBACK/u);
  append('outlook_nom_b_live_rehearsal.intent', { ...identity, operationId: key('cleanup') });
  await assert.rejects(() => submitNomBRollbackRemovalOnce(input), /native response lost/u);
  await assert.rejects(() => submitNomBRollbackRemovalOnce(input), /ORIGINAL_READBACK/u);
  assert.equal(submissions, 1);
  assert.equal(rows.length, 4);
});


test('DEVEE pilot preimage never reads a Production org or a substituted sandbox administrator', async () => {
  const devee = fcosSalesforceEnvironment('devee');
  for (const observed of [
    { org: fcosSalesforceEnvironment('production').orgId, username: devee.username, isSandbox: true },
    { org: devee.orgId, username: 'someone@example.test', isSandbox: true },
    { org: devee.orgId, username: devee.username, isSandbox: false },
  ]) {
    await assert.rejects(readNomBDeveeActorPreimage({ native: {
      verifyIdentity: async () => ({ ...observed, userId: reviewed.operator }),
      query: async () => assert.fail('unexpected pilot query on unverified native target'),
    } }), /DEVEE_ACTOR_PREIMAGE_CHANGED/u);
  }
});
