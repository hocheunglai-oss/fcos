import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import {
  createOutlookDeveeTransactionProvider, outlookDeveeTransactionPlan, runOutlookDeveeTransaction, verifyOutlookDeveePilotCompletion,
} from '../scripts/lib/rapid-release/outlook-devee-pilot-transaction.mjs';

import { createOutlookDeveeOfficeFixtureHandler } from '../scripts/lib/rapid-release/outlook-devee-pilot-office-handler.mjs';

const target = fcosSalesforceEnvironment('devee');
const actorId = '005000000000001AAA';
const actorUsername = 'fcos-outlook-pilot@cosulich.com.hk.devee';
const bytes = Buffer.from('%PDF-1.7 synthetic');
const recordIds = {
  accountId: '001000000000001AAA', portId: 'a01000000000001AAA', stemId: 'a02000000000001AAA',
  nominationId: 'a03000000000001AAA', contentDocumentId: '069000000000001AAA',
  contentVersionId: '068000000000001AAA', receiptId: 'a04000000000001AAA',
};

function fixture(sourceKind = 'body') {
  const plan = outlookDeveeTransactionPlan({
    orgId: target.orgId, actorId, actorUsername, sourceKind, sourceDigest: (sourceKind === 'body' ? 'a' : 'e').repeat(64),
    fileSha256: digest(bytes), fileSize: bytes.length, bridgeDigest: 'b'.repeat(64),
    fixturePlanHash: 'c'.repeat(64), expiresAt: 100_000,
  });
  const rows = [];
  const queries = [];
  const calls = [];
  const receipt = {
    orgId: plan.orgId, salesforceUserId: actorId, requestKey: plan.requestKey,
    requestHash: plan.hash, sourceKind, sha256: plan.fileSha256, rolledBack: true, ...recordIds,
  };
  const args = {
    plan, now: () => 50_000,
    withOwner: async (ownerPlan, execute) => {
      assert.equal(ownerPlan.hash, plan.hash);
      return execute(async () => 'd'.repeat(64));
    },
    readReviewedOfficeSource: async () => ({
      sourceKind, sourceDigest: plan.sourceDigest,
      file: { bytes, name: plan.fileName, mime: 'application/pdf' },
    }),
    readEnrollment: async () => ({
      orgId: plan.orgId, isSandbox: true, instanceUrl: target.instanceUrl, actorId, username: actorUsername,
      active: true, isAdmin: false, scopeCount: 1, scopeName: 'RollbackPilot', nominationId: null, fileSha256: plan.fileSha256,
      requestHash: plan.hash, bridgeDigest: plan.bridgeDigest, fixturePlanHash: plan.fixturePlanHash, expiresAt: plan.expiresAt,
    }),
    journal: {
      read: async () => rows.slice(),
      async append(event, data, { expectedPreviousHash }) {
        assert.equal(expectedPreviousHash, rows.at(-1)?.payload.recordHash ?? null);
        const row = { payload: { event, data, recordHash: digest([event, data, rows.length]) } };
        rows.push(row);
        return row;
      },
    },
    provider: {
      readIdentity: async () => ({ organization_id: plan.orgId, user_id: actorId, preferred_username: actorUsername, active: true }),
      async fileRollback(intent) {
        assert.equal(rows.at(-1)?.payload.event, 'outlook_devee_transaction.intent');
        calls.push(intent);
        return receipt;
      },
    },
    reader: {
      readIdentity: async () => ({
        orgId: plan.orgId, username: target.username, isSandbox: true, active: true, isAdmin: true, instanceUrl: target.instanceUrl,
      }),
      async queryAll(soql) {
        queries.push(soql);
        return { done: true, records: [], totalSize: 0 };
      },
    },
  };
  return { args, rows, queries, calls, receipt };
}

for (const sourceKind of ['body', 'attachment']) test(sourceKind + ' pins exact Office bytes and proves rolled-back IDs independently', async () => {
  const { args, rows, calls, queries } = fixture(sourceKind);
  const result = await runOutlookDeveeTransaction(args);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].requestKey, createHash('sha256').update(
    'fcos-outlook-devee-rollback-v1|' + args.plan.hash + '|' + sourceKind + '|' + args.plan.fileSha256).digest('hex'));
  assert.equal(calls[0].file.name, args.plan.fileName);
  assert.deepEqual(Buffer.from(calls[0].file.base64, 'base64'), bytes);
  assert.equal(queries.length, 7);
  assert.ok(queries.every(query => !query.includes('OutgoingEmail') && query.includes('WHERE Id =')));
  assert.equal(result.payload.data.mode, 'devee-rollback-only');
  assert.equal(rows.length, 3);
  assert.equal(await runOutlookDeveeTransaction(args), result);
  assert.equal(calls.length, 1);
});

test('wrong Office bytes or actor prevents any Salesforce write', async () => {
  const one = fixture();
  const supplied = await one.args.readReviewedOfficeSource();
  supplied.file.bytes = Buffer.from('%PDF-1.7 different');
  one.args.readReviewedOfficeSource = async () => supplied;
  await assert.rejects(runOutlookDeveeTransaction(one.args), /OFFICE_SOURCE_CHANGED/);
  const two = fixture();
  two.args.provider.readIdentity = async () => ({ organization_id: 'other' });
  await assert.rejects(runOutlookDeveeTransaction(two.args), /ACTOR_CHANGED/);
  for (const value of [one, two]) assert.equal(value.rows.length + value.calls.length, 0);
});

test('missing Salesforce acknowledgement preserves intent and blocks replay', async () => {
  const { args, rows, calls } = fixture();
  args.provider.fileRollback = async intent => {
    calls.push(intent);
    throw new Error('native acknowledgement lost');
  };
  await assert.rejects(runOutlookDeveeTransaction(args), /acknowledgement lost/);
  await assert.rejects(runOutlookDeveeTransaction(args), /OUTCOME_UNKNOWN/);
  assert.equal(rows.length, 1);
  assert.equal(calls.length, 1);
});

test('an independent read failure can resume from acknowledged rollback without filing again', async () => {
  const { args, rows, calls } = fixture();
  const good = args.reader.queryAll;
  args.reader.queryAll = async () => ({ done: false, totalSize: 0, records: [] });
  await assert.rejects(runOutlookDeveeTransaction(args), /RECORD_STILL_PRESENT/);
  assert.equal(rows.at(-1).payload.event, 'outlook_devee_transaction.rollback');
  args.reader.queryAll = good;
  await runOutlookDeveeTransaction(args);
  assert.equal(calls.length, 1);
});

test('a committed or mismatched Salesforce receipt cannot qualify the rollback pilot', async () => {
  const { args, rows, receipt } = fixture();
  receipt.rolledBack = false;
  await assert.rejects(runOutlookDeveeTransaction(args), /NATIVE_RESULT_INVALID/);
  assert.equal(rows.length, 1);
});

test('native transport uses the exact DEVEE host, verifies identity and spends a verified connection once', async () => {
  const visited = [];
  const provider = createOutlookDeveeTransactionProvider({
    acquirePilotAccess: async () => ({ instanceUrl: target.instanceUrl, access: 'fake.fixture.credential' }),
    async fetchImpl(url, init) {
      visited.push([url, init.method, init.redirect]);
      return { ok: true, json: async () => init.method === 'GET'
        ? { organization_id: target.orgId, preferred_username: actorUsername, user_id: actorId, active: true }
        : { rolledBack: true } };
    },
  });
  await assert.rejects(provider.fileRollback({ salesforceUserId: actorId }), /ACTOR_CHANGED/);
  await provider.readIdentity();
  assert.deepEqual(await provider.fileRollback({ salesforceUserId: actorId }), { rolledBack: true });
  await assert.rejects(provider.fileRollback({ salesforceUserId: actorId }), /ACTOR_CHANGED/);
  assert.deepEqual(visited, [
    [target.instanceUrl + '/services/oauth2/userinfo', 'GET', 'error'],
    [target.instanceUrl + '/services/apexrest/fcos/nomination-filing/v1/fixture', 'POST', 'error'],
  ]);
});

test('readiness requires two distinct sources, two exact scope removals and verified bridge restoration', async () => {
  const inputs = [fixture('body'), fixture('attachment')];
  for (const { args } of inputs) await runOutlookDeveeTransaction(args);
  const cases = inputs.map(({ args, rows }) => ({ plan: args.plan, journal: rows }));
  const { fixturePlanHash: hash, bridgeDigest: installedBridge } = cases[0].plan;
  const fixturePlan = { hash, installedBridge };
  const scopeJournal = cases.map(({ plan }) => ({ payload: {
    event: 'outlook_devee_scope_delete.result', recordHash: digest(plan.requestKey),
    data: { planHash: plan.hash, operationId: plan.requestKey + ':scope-delete', scopeId: 'a05000000000001AAA' },
  } }));
  const restoreJournal = [{ payload: {
    event: 'release.complete', recordHash: 'f'.repeat(64),
    data: { state: 'devee_pilot_restored', environment: 'devee', planHash: hash, deploymentDigest: '9'.repeat(64) },
  } }];
  const args = { fixturePlan, cases, scopeJournal, restoreJournal };
  assert.match(verifyOutlookDeveePilotCompletion(args).evidenceDigest, /^[0-9a-f]{64}$/);
  assert.throws(() => verifyOutlookDeveePilotCompletion({ ...args, cases: [cases[0], cases[0]] }), /BOTH_SOURCES_REQUIRED/);
  assert.throws(() => verifyOutlookDeveePilotCompletion({ ...args, scopeJournal: scopeJournal.slice(1) }), /VERIFIED_CASE_REQUIRED/);
  assert.throws(() => verifyOutlookDeveePilotCompletion({ ...args, restoreJournal: [] }), /BRIDGE_RESTORE_REQUIRED/);

  const separateWindows = cases.map((source, index) => {
    const fixtureReceiptId = 100 + index;
    const prepared = { payload: {
      event: 'release.prepared', recordHash: digest(fixtureReceiptId), data: { planHash: hash, fixtureReceiptId },
    } };
    const complete = { payload: {
      ...restoreJournal[0].payload, recordHash: digest({ fixtureReceiptId }),
      data: { ...restoreJournal[0].payload.data, fixtureReceiptId },
    } };
    return {
      ...source, fixtureReceiptId, scopeJournal: [prepared, scopeJournal[index]], restoreJournal: [prepared, complete],
    };
  });
  assert.match(verifyOutlookDeveePilotCompletion({ fixturePlan, cases: separateWindows }).evidenceDigest, /^[0-9a-f]{64}$/);
  const wrongWindow = { ...separateWindows[0], restoreJournal: separateWindows[1].restoreJournal };
  assert.throws(() => verifyOutlookDeveePilotCompletion({ fixturePlan, cases: [wrongWindow, separateWindows[1]] }),
    /BRIDGE_RESTORE_REQUIRED/);
});

test('private Outlook handler binds mailbox, origin, native snapshot and bytes to a rollback-only receipt', async () => {
  const { args, calls } = fixture();
  const origin = 'https://localhost:9443';
  const mailbox = { tenantId: '00000000-0000-4000-8000-000000000001', objectId: '00000000-0000-4000-8000-000000000002' };
  const handle = createOutlookDeveeOfficeFixtureHandler({ origin, mailbox, plan: args.plan,
    officeItemId: 'email-pdf', transaction: args, now: args.now,
    verifyMailbox: async () => ({ ...mailbox, expiresAt: 99_000 }),
  });
  const payload = { sourceKind: 'body', reviewedFile: { id: 'email-pdf', sourceId: args.plan.sourceDigest,
    name: args.plan.fileName, mime: 'application/pdf', base64: bytes.toString('base64') } };
  const send = (sourceOrigin, body) => handle(new Request(origin + '/outlook-pilot-api/fixture', {
    method: 'POST', headers: { origin: sourceOrigin, 'sec-fetch-site': 'same-origin',
      authorization: 'Bearer test.fixture', 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  assert.equal((await send('https://elsewhere.test', payload)).status, 409);
  assert.equal((await send(origin, { ...payload, sourceKind: 'attachment' })).status, 409);
  assert.equal(calls.length, 0);
  const response = await send(origin, payload);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const proof = await response.json();
  assert.equal(proof.mode, 'devee-rollback-only');
  assert.equal(proof.cleanupVerified, true);
  assert.equal('recordId' in proof, false);
  assert.equal(calls.length, 1);
});
