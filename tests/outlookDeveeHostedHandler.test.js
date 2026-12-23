import assert from 'node:assert/strict';
import test from 'node:test';
import { createHostedDeveeRehearsalHandler } from '../scripts/lib/rapid-release/outlook-devee-hosted-handler.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { rollbackOwnerScope } from '../scripts/lib/rapid-release/outlook-devee-rollback-owner.mjs';
import { createHostedDeveeBinding, DEVEE_HOSTED_ENDPOINT } from '../scripts/lib/rapid-release/outlook-devee-hosted-request.mjs';

test('hosted DEVEE handler refuses mismatched host, unsigned request and unauthorised mailbox before entering its owner', async () => {
  let verified = 0;
  const handler = createHostedDeveeRehearsalHandler({
    verifyMailbox: async () => { verified += 1; return 0; },
    claim: async () => assert.fail('No native owner claim expected'),
    rollback: async () => assert.fail('No Salesforce effect expected'),
    readReceipt: async () => assert.fail('No successful receipt expected'),
    readReadiness: async () => assert.fail('No readiness read expected'),
  });
  const binding = createHostedDeveeBinding({ orgId: fcosSalesforceEnvironment('devee').orgId,
    actorId: rollbackOwnerScope.actorId, isSandbox: true, nominationIds: ['a03HF0000000001AAA','a03HF0000000002AAA'],
    unrelatedNominationId: 'a03HF0000000003AAA', expiresAt: Date.now() + 60000, operationDigest: 'c'.repeat(64),
  }, Date.now());
  const make = (url, value) => new Request(url, { method: 'POST',
    headers: { origin: new URL(DEVEE_HOSTED_ENDPOINT).origin, 'content-type': 'application/json',
      ...(value && { authorization: value }) },
    body: JSON.stringify({ binding, files: [{}, {}] }),
  });
  assert.equal((await handler(make('https://fcos.fcuno.com/api/outlook/nom-b-devee-rehearsal', 'Bearer mock.test.signature'))).status, 409);
  assert.equal((await handler(make(DEVEE_HOSTED_ENDPOINT))).status, 409);
  assert.equal(verified, 0);
  assert.equal((await handler(make(DEVEE_HOSTED_ENDPOINT, 'Bearer mock.test.signature'))).status, 409);
  assert.equal(verified, 1);
});
