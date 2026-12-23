import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHostedDeveeBinding, requestHostedDeveeRehearsal, verifyHostedDeveeReceipt, DEVEE_HOSTED_ENDPOINT } from '../scripts/lib/rapid-release/outlook-devee-hosted-request.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { rollbackOwnerScope } from '../scripts/lib/rapid-release/outlook-devee-rollback-owner.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
const enrollment = () => ({ orgId: fcosSalesforceEnvironment('devee').orgId, isSandbox: true,
  actorId: rollbackOwnerScope.actorId, nominationIds: ['a00000000000000001', 'a00000000000000002'],
  unrelatedNominationId: 'a00000000000000003', expiresAt: 1100, operationDigest: 'a'.repeat(64) });
const receipt = b => {
  const body = { applicationSha: b.applicationSha, scopeHash: b.scopeHash, orgId: b.orgId, actorId: b.actorId,
  isSandbox: true, expiresAt: b.expiresAt, unrelatedNominationId: b.unrelatedNominationId, operationDigest: b.operationDigest,
  rolledBack: true, unrelatedRefused: true, swappedRefused: true,
  cases: b.nominationIds.map((nominationId, i) => ({ nominationId, sha256: b.caseHashes[i], bytes: i + 100, receivedVerified: true })),
  traceDigest: 'b'.repeat(64) };
  return { ...body, receiptDigest: digest(body) };
};

test('binding is pinned and requires sandbox, exact actor, unique scope and short expiry', () => {
  const b = createHostedDeveeBinding(enrollment(), 1000);
  assert.equal(b.applicationSha, '305c034b57f953001d2c338afb15d0669ee4a5c7');
  assert.equal(DEVEE_HOSTED_ENDPOINT, 'https://fcos-outlook-startup-pilot.vercel.app/api/outlook/nom-b-devee-rehearsal');
  assert.throws(() => createHostedDeveeBinding({ ...enrollment(), isSandbox: false }, 1000));
  assert.throws(() => createHostedDeveeBinding({ ...enrollment(), expiresAt: 301001 }, 1000));
  assert.throws(() => createHostedDeveeBinding({ ...enrollment(), unrelatedNominationId: enrollment().nominationIds[0] }, 1000));
});

test('receipt requires exact case identity, size, denial and rollback proofs', () => {
  const b = createHostedDeveeBinding(enrollment(), 1000); const r = receipt(b);
  assert.equal(verifyHostedDeveeReceipt(b, r, [100, 101]).passed, true);
  assert.throws(() => verifyHostedDeveeReceipt(b, { ...r, receiptDigest: 'c'.repeat(64) }, [100, 101]));
  assert.throws(() => verifyHostedDeveeReceipt(b, { ...r, swappedRefused: false }, [100, 101]));
  assert.throws(() => verifyHostedDeveeReceipt(b, { ...r, cases: [...r.cases].reverse() }, [100, 101]));
  assert.throws(() => verifyHostedDeveeReceipt(b, r, [101, 101]));
  assert.throws(() => verifyHostedDeveeReceipt(b, { ...r, operationDigest: 'd'.repeat(64) }, [100, 101]));
});

test('invalid private inputs and PDF bytes cannot make a request', async () => {
  let calls = 0;
  await assert.rejects(requestHostedDeveeRehearsal({ enrollment: enrollment(), now: () => 1000,
    signedAssertion: 'fake.assertion.signature', files: [{ filename: 'NOM B email body.pdf', bytes: Buffer.from('%PDF-synthetic') }],
    verifyLease: async () => true, fetchImpl: async () => { calls++; } }), /DEVEE_HOSTED_REQUEST_INVALID/);
  assert.equal(calls, 0);
});
