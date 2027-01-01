import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { MemoryJournal } from '../scripts/lib/rapid-release/journal.mjs';
import { bindNomBForwardHostedCases } from '../scripts/lib/rapid-release/outlook-nom-b-forward-hosted-client.mjs';
import { isolatedNomBJwtScope } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-scope.mjs';

test('the hosted client records exact outbound denial and reads shutdown without another filing', async () => {
  const sf = fcosSalesforceEnvironment('devee');
  const now = Date.parse('2027-01-01T00:00:00Z');
  const identity = { deployment: 'dpl_SyntheticHosted', controllerReceipt: 42, reviewDigest: digest('approved review') };
  const expected = { stagedDeployment: identity.deployment, controllerReceipt: identity.controllerReceipt,
    manifestHash: identity.reviewDigest, org: sf.orgId, actor: '005HF000006agBlYAI',
    username: 'fcos-nom-b-filing@cosulich.com.hk.devee' };
  const pdf = Buffer.from('%PDF-1.4 synthetic');
  const cases = ['email_body', 'pdf_attachment'].map((source, index) => ({
    nominationId: 'a0N00000000000' + (index + 1) + 'AAA',
    review: { source, pdfDigest: digest(index ? Buffer.from('attachment') : pdf) },
  }));
  const fixtureDigest = digest(cases.map(item => [item.nominationId, item.review.pdfDigest]));
  const operationId = digest({ ...identity, operation: 'email_body' });
  const journal = new MemoryJournal();
  await journal.append('outlook_nom_b_live_rehearsal.intent', { ...identity, operationId });
  const trace = [];
  const { privateKey: operatorSigner } = generateKeyPairSync('ed25519');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const closure = {
    deployment: identity.deployment, reviewDigest: identity.reviewDigest, switchedOff: true, pendingClaims: 0,
    closedAt: new Date(now).toISOString(), newRequestsRejected: true, lateEnrollmentDenied: true, unclaimedSources: ['pdf_attachment'],
  };
  const bound = await bindNomBForwardHostedCases({
    expected, identity, cases, plan: { expiresAt: new Date(now + 180_000).toISOString() },
    fixtureDigest, captureDigest: digest('signed capture'), journal, assertExclusive: async () => {},
    readPilotAccess: async () => ({}),
    fixtureCli: {
      caseGuard: () => async plan => {
        assert.deepEqual(plan.scope.cases.map(item => item.nominationId), cases.map(item => item.nominationId));
        trace.push('native inventory guard');
      },
      readInventory: async () => ({ account: { id: '001000000000001AAA' },
        cases: cases.map(row => ({ nomination: { id: row.nominationId }, stem: { id: 'a0H000000000001AAA' } })) }),
    },
    readHost: async () => ({ id: identity.deployment, hostname: 'synthetic-host.vercel.app', state: 'READY',
      qualificationDigest: isolatedNomBJwtScope.qualificationDigest, productionAlias: false, protectionVerified: true,
      rollbackEnvironment: 'devee', switchedOff: true, rollbackReviewDigest: identity.reviewDigest }),
    operatorSigner, automationAccess: 'test-automation-access', now: () => now,
    salesforceSigning: { clientId: 'test-devee-client-id-only', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) },
    async fetchImpl(_url, request) {
      const scope = JSON.parse(request.body);
      trace.push(scope.action);
      if (scope.action === 'rollback-close-receipt') return Response.json(closure);
      assert.equal(scope.action, 'rollback');
      assert.equal(scope.scope.cases[0].nominationId, cases[0].nominationId);
      const denied = (await journal.read()).find(row => row.payload.event === 'outlook_nom_b_live_rehearsal.denials');
      assert.equal(denied.payload.data.proofType, 'protected_outbound_tuple_guard');
      assert.equal(denied.payload.data.operationId, operationId);
      return Response.json({ ...identity, operationId, sourceKind: 'email_body', terminal: true,
        installedReceipt: 8975974812, sessionRevoked: true, serverSavepointVerified: true });
    },
  });
  await bound.hosted.runRollback(expected, { scope: bound.rollbackScope, sourceKind: 'email_body', operationId, bytes: pdf });
  const denial = await bound.readDenialProof({ operationId, entry: cases[0] });
  assert.deepEqual([denial.unrelatedRecordDenied, denial.swappedSourceDenied], [true, true]);
  assert.equal(await bound.verifyMailboxRetryDenied({ receipt: closure }), true);
  assert.deepEqual(trace, ['native inventory guard', 'rollback', 'rollback-close-receipt']);
});
