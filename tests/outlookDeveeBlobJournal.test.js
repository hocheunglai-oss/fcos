import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { createDeveeBlobLease, createHostedDeveeBlobJournal } from '../scripts/lib/rapid-release/outlook-devee-blob-journal.mjs';
import { createHostedDeveeBinding } from '../scripts/lib/rapid-release/outlook-devee-hosted-request.mjs';
import { rollbackOwnerScope } from '../scripts/lib/rapid-release/outlook-devee-rollback-owner.mjs';

const storeId = 'store_test4Journal';
const pathname = 'nom-b-devee/lease-123.json';
const binding = createHostedDeveeBinding({
  orgId: fcosSalesforceEnvironment('devee').orgId, isSandbox: true, actorId: rollbackOwnerScope.actorId,
  nominationIds: ['a00000000000000001', 'a00000000000000002'], unrelatedNominationId: 'a00000000000000003',
  expiresAt: 3000, operationDigest: 'a'.repeat(64),
}, 1000);

function resultFor(traceDigest) {
  return {
    applicationSha: binding.applicationSha, scopeHash: binding.scopeHash, orgId: binding.orgId,
    actorId: binding.actorId, isSandbox: true, expiresAt: binding.expiresAt,
    unrelatedNominationId: binding.unrelatedNominationId, operationDigest: binding.operationDigest,
    rolledBack: true, unrelatedRefused: true, swappedRefused: true, traceDigest,
    cases: binding.nominationIds.map((nominationId, index) => ({
      nominationId, sha256: binding.caseHashes[index], bytes: [3454, 618][index], receivedVerified: true,
    })),
  };
}

function storage() {
  let body = JSON.stringify(createDeveeBlobLease({ binding, expiresAt: 2500 }));
  let version = 1, written = 0, attempts = 0, remainingLostAcks = 0, now = 1100;
  let representationTag = value => value;
  let concurrentReads, finishReads;
  const etag = () => String(version).padStart(4, '0');

  const get = async (path, options) => {
    assert.equal(path, pathname);
    assert.deepEqual(options, { access: 'private', storeId, useCache: false, headers: { 'accept-encoding': 'identity' } });
    const observed = body === null ? null : {
      statusCode: 200, stream: new Response(body).body, blob: { pathname, etag: representationTag('"' + etag() + '"', JSON.parse(body)) },
    };
    if (concurrentReads) {
      const barrier = concurrentReads;
      if (finishReads) {
        finishReads();
        concurrentReads = null;
        finishReads = null;
      } else {
        finishReads = barrier.release;
      }
      await barrier.promise;
    }
    return observed;
  };
  const put = async (path, value, options) => {
    attempts += 1;
    assert.equal(path, pathname);
    assert.deepEqual(options, { access: 'private', storeId, contentType: 'application/json', addRandomSuffix: false,
      allowOverwrite: true, ifMatch: options.ifMatch });
    if (options.ifMatch !== '"' + etag() + '"') throw new Error('precondition failed');
    body = value;
    version += 1;
    written += 1;
    if (remainingLostAcks > 0) {
      remainingLostAcks -= 1;
      throw new Error('acknowledgement lost after write');
    }
  };
  const remove = async (path, options) => {
    assert.equal(path, pathname);
    assert.deepEqual(options, { storeId, ifMatch: '"' + etag() + '"' });
    body = null;
    throw new Error('acknowledgement lost after deletion');
  };
  const factory = () => createHostedDeveeBlobJournal({ get, put, remove, storeId, pathname, now: () => now });
  return {
    get, put, factory, setNow: value => { now = value; }, replaceBody: value => { body = value; },
    setRepresentationTag: transform => { representationTag = transform; },
    loseAcks: count => { remainingLostAcks = count; },
    syncFirstReads: () => {
      let release;
      const promise = new Promise(resolve => { release = resolve; });
      concurrentReads = { promise, release };
    },
    stats: () => ({ written, attempts, body }),
  };
}

test('two workers racing a shared ETag have exactly one durable claim', async () => {
  const provider = storage();
  provider.syncFirstReads();
  const workers = Array.from({ length: 2 }, () => provider.factory());
  const races = await Promise.allSettled(workers.map(worker => worker.claim(binding, 2800)));
  const claims = races.filter(item => item.status === 'fulfilled').map(item => item.value);
  assert.equal(claims.length, 1);
  assert.deepEqual(claims[0], { claimed: true, traceDigest: JSON.parse(provider.stats().body).traceDigest, expiresAt: 2500 });
  assert.match(races.find(item => item.status === 'rejected').reason.message, /CLAIM_REFUSED/u);
  assert.equal(provider.stats().written, 1);
  assert.equal(provider.stats().attempts, 2);
  await assert.rejects(workers[0].claim(binding, 2800), /CLAIM_REFUSED/u);
  assert.equal(provider.stats().attempts, 2);
});

test('lost claim and completion acknowledgements are reconciled by reading the original writes', async () => {
  const provider = storage();
  provider.loseAcks(2);
  const worker = provider.factory();
  const claim = await worker.claim(binding, 2200);
  const result = resultFor(claim.traceDigest);
  assert.equal(await worker.complete({ binding, traceDigest: claim.traceDigest, result }), digest(result));
  assert.equal(provider.stats().written, 2);
  assert.equal(provider.stats().attempts, 2);
  provider.setNow(3100);
  const independent = provider.factory();
  assert.deepEqual(await independent.readResult(binding), { ...result, receiptDigest: digest(result) });
  assert.equal(await independent.complete({ binding, traceDigest: claim.traceDigest, result }), digest(result));
  assert.equal(provider.stats().attempts, 2);
  await assert.rejects(independent.claim(binding, 2200), /CLAIM_REFUSED/u);
});

test('a committed receipt remains readable when its response lacks a strong mutation ETag', async () => {
  const provider = storage();
  provider.setRepresentationTag((tag, record) => record.state === 'complete' ? 'W/' + tag : tag);
  const worker = provider.factory();
  const { traceDigest } = await worker.claim(binding, 2200);
  const result = resultFor(traceDigest);
  provider.loseAcks(1);
  assert.equal(await worker.complete({ binding, traceDigest, result }), digest(result));
  assert.deepEqual(await provider.factory().readResult(binding), { ...result, receiptDigest: digest(result) });
  assert.equal(await provider.factory().readFailure(binding), null);
  provider.setRepresentationTag(() => undefined);
  assert.equal(await worker.complete({ binding, traceDigest, result }), digest(result));
  assert.deepEqual(await worker.readResult(binding), { ...result, receiptDigest: digest(result) });
  assert.equal(provider.stats().attempts, 2);
});

test('weak or missing ETags cannot authorize a conditional journal mutation', async () => {
  const provider = storage();
  const worker = provider.factory();
  provider.setRepresentationTag(tag => 'W/' + tag);
  await assert.rejects(worker.claim(binding, 2200), /ETAG_REFUSED/u);
  assert.equal(provider.stats().attempts, 0);
  provider.setRepresentationTag(tag => tag);
  const { traceDigest } = await worker.claim(binding, 2200);
  const result = resultFor(traceDigest);
  provider.setRepresentationTag(() => undefined);
  await assert.rejects(worker.complete({ binding, traceDigest, result }), /ETAG_REFUSED/u);
  await assert.rejects(worker.recordFailure({ binding, traceDigest, diagnostic: { stage: 'filing', revocation: 'verified' } }), /ETAG_REFUSED/u);
  assert.equal(provider.stats().attempts, 1);
  provider.setRepresentationTag(tag => tag);
  const receipt = await worker.complete({ binding, traceDigest, result });
  provider.setNow(3000);
  provider.setRepresentationTag(tag => 'W/' + tag);
  await assert.rejects(worker.removeCompleted(binding, receipt), /ETAG_REFUSED/u);
  assert.equal(JSON.parse(provider.stats().body).state, 'complete');
});

test('journal rejects foreign or expired leases, missing rows, and invalid receipt data without a write', async () => {
  const provider = storage();
  const worker = provider.factory();
  assert.throws(() => createHostedDeveeBlobJournal({ get: provider.get, put: provider.put, pathname }), /CONFIGURATION_REFUSED/u);
  assert.throws(() => createHostedDeveeBlobJournal({ get: provider.get, put: provider.put, storeId, pathname: '../other.json' }), /CONFIGURATION_REFUSED/u);
  assert.equal(await worker.readResult(binding), null);
  await assert.rejects(worker.claim({ ...binding, operationDigest: 'b'.repeat(64) }, 2000), /RECORD_REFUSED/u);
  await assert.rejects(worker.claim({ ...binding, nominationIds: ['bad-id', binding.nominationIds[1]] }, 2000));
  await assert.rejects(worker.claim(binding, 1100), /CLAIM_REFUSED/u);
  assert.equal(provider.stats().attempts, 0);

  const claim = await worker.claim(binding, 2300);
  const result = resultFor(claim.traceDigest);
  for (const dirty of [{ ...result, salesforceToken: 'secret-example' },
    { ...result, cases: [{ ...result.cases[0], base64: 'PDF-example' }, result.cases[1]] },
    { ...result, cases: [{ ...result.cases[0], bytes: 1 }, result.cases[1]] }]) {
    await assert.rejects(worker.complete({ binding, traceDigest: claim.traceDigest, result: dirty }));
  }
  provider.setNow(2300);
  await assert.rejects(worker.complete({ binding, traceDigest: claim.traceDigest, result }), /RECEIPT_REFUSED/u);
  assert.equal(provider.stats().attempts, 1);
  assert.doesNotMatch(provider.stats().body, /secret-example|PDF-example|salesforceToken|base64/u);
  provider.replaceBody(null);
  await assert.rejects(worker.readResult(binding), /RECORD_REFUSED/u);
});

test('owner removal requires the exact retained receipt and an expired binding', async () => {
  const provider = storage();
  const worker = provider.factory();
  const { traceDigest } = await worker.claim(binding, 2000);
  const receipt = await worker.complete({ binding, traceDigest, result: resultFor(traceDigest) });
  await assert.rejects(worker.removeCompleted(binding, receipt), /REMOVAL_REFUSED/u);
  provider.setNow(3000);
  await assert.rejects(worker.removeCompleted(binding, 'b'.repeat(64)), /REMOVAL_REFUSED/u);
  assert.deepEqual(await worker.removeCompleted(binding, receipt), { removed: true });
  assert.equal(provider.stats().body, null);
});

test('a post-claim diagnostic survives a lost acknowledgement and does not allow another filing', async () => {
  const provider = storage();
  const worker = provider.factory();
  const { traceDigest } = await worker.claim(binding, 2200);
  const diagnostic = { stage: 'filing', httpStatus: 403, revocation: 'verified' };
  await assert.rejects(worker.recordFailure({ binding, traceDigest, diagnostic: { ...diagnostic, rawBody: 'private' } }));
  await assert.rejects(worker.recordFailure({ binding, traceDigest: 'f'.repeat(64), diagnostic }));
  assert.equal(provider.stats().written, 1);

  provider.setNow(3000);
  provider.loseAcks(1);
  await worker.recordFailure({ binding, traceDigest, diagnostic });
  assert.deepEqual(await provider.factory().readFailure(binding), diagnostic);
  assert.equal(await worker.readResult(binding), null);
  await assert.rejects(worker.claim(binding, 2300));
  await assert.rejects(worker.complete({ binding, traceDigest, result: resultFor(traceDigest) }));
  assert.equal(provider.stats().attempts, 2);
});
