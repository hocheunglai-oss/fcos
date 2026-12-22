import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { createProductionNominationPilotTransport, productionNominationPilotConnection } from '../api/_nominationPilotSalesforce.js';

const org = fcosSalesforceEnvironment('production');
const user = '005000000000001AAA';
const otherUser = '005000000000002AAA';
const fixture = {
  FCOS_NOM_B_SALESFORCE_USERNAME: 'nom-b-fixture@example.test',
  FCOS_NOM_B_SALESFORCE_USER_ID: user,
  FCOS_NOM_B_SALESFORCE_CLIENT_ID: 'test-pilot-client',
  FCOS_NOM_B_SALESFORCE_PRIVATE_KEY: 'test-pilot-key',
  SALESFORCE_JWT_CLIENT_ID: 'test-shared-client',
  SALESFORCE_JWT_PRIVATE_KEY: 'test-shared-key',
  SALESFORCE_JWT_USERNAME: 'shared@example.test',
};
const endpoint = '/apexrest/fcos/nomination-filing/v1';
const receipt = endpoint + '/receipt?key=test';
const oauth = { id: 'https://login.salesforce.com/id/' + org.orgId + '/' + user,
  instance_url: org.instanceUrl, access_token: 'synthetic-token' };

test('a missing or shared Salesforce credential cannot configure the Production pilot', () => {
  for (const change of [
    { FCOS_NOM_B_SALESFORCE_CLIENT_ID: '' },
    { FCOS_NOM_B_SALESFORCE_USERNAME: org.username },
    { FCOS_NOM_B_SALESFORCE_USERNAME: fixture.SALESFORCE_JWT_USERNAME },
    { FCOS_NOM_B_SALESFORCE_CLIENT_ID: fixture.SALESFORCE_JWT_CLIENT_ID },
    { FCOS_NOM_B_SALESFORCE_PRIVATE_KEY: fixture.SALESFORCE_JWT_PRIVATE_KEY },
  ]) assert.equal(productionNominationPilotConnection({ ...fixture, ...change }), null);
});

test('a valid actor can read the exact bridge and handle a missing receipt', async () => {
  const transport = createProductionNominationPilotTransport({
    env: fixture,
    requestToken: async input => {
      assert.equal(input.username, fixture.FCOS_NOM_B_SALESFORCE_USERNAME);
      assert.equal(input.loginUrl, org.instanceUrl);
      return oauth;
    },
    fetchImpl: async (url, init) => {
      assert.equal(url, org.instanceUrl + '/services' + receipt);
      assert.equal(init.headers.Authorization, 'Bearer synthetic-token');
      assert.equal(init.redirect, 'error');
      return Response.json(null);
    },
  });
  assert.equal(await transport.request(receipt), null);
});

test('provider actor or instance substitution is refused before the bridge is called', async () => {
  for (const substitute of [
    { id: 'https://login.salesforce.com/id/' + org.orgId + '/' + otherUser },
    { id: 'https://example.test/id/' + org.orgId + '/' + user },
    { instance_url: 'https://example.test' },
  ]) {
    const transport = createProductionNominationPilotTransport({
      env: fixture, requestToken: async () => ({ ...oauth, ...substitute }),
      fetchImpl: async () => assert.fail('Bridge must not be called'),
    });
    await assert.rejects(transport.request(receipt), { code: 'NOMINATION_PILOT_SALESFORCE_UNAVAILABLE' });
  }
});

test('unbound record actor and unrelated requests are refused without authentication', async () => {
  const transport = createProductionNominationPilotTransport({
    env: fixture, requestToken: async () => assert.fail('Salesforce must not be called'),
  });
  await assert.rejects(transport.request(endpoint + '/snapshot?userId=' + otherUser), { code: 'NOMINATION_PILOT_SALESFORCE_UNAVAILABLE' });
  await assert.rejects(transport.request(endpoint, { method: 'POST', body: { salesforceUserId: otherUser } }),
    { code: 'NOMINATION_PILOT_SALESFORCE_UNAVAILABLE' });
  await assert.rejects(transport.request('/sobjects/Contact'), { code: 'NOMINATION_PILOT_SALESFORCE_UNAVAILABLE' });
});

test('a failed commit performs one request and reports a confirmed native rollback', async () => {
  let calls = 0;
  const transport = createProductionNominationPilotTransport({
    env: fixture, requestToken: async () => oauth,
    fetchImpl: async () => {
      calls += 1;
      return Response.json({ code: 'FCOS_FILING_ROLLED_BACK' }, { status: 409 });
    },
  });
  await assert.rejects(transport.request(endpoint, { method: 'POST', body: { salesforceUserId: user } }),
    { code: 'FCOS_FILING_ROLLED_BACK' });
  assert.equal(calls, 1);
});
