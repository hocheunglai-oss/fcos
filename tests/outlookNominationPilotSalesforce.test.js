import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { createNominationPilotTransport, nominationPilotConnection } from '../api/_nominationPilotSalesforce.js';
import { createNominationGateway } from '../api/_nominationFilingGateway.js';

const org = fcosSalesforceEnvironment('production');
const user = '005000000000001AAA';
const otherUser = '005000000000002AAA';
const fixture = {
  FCOS_NOMINATION_FILING_ENVIRONMENT: 'production',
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
const commit = { method: 'POST', body: { salesforceUserId: user, destination: { environment: 'production', slot: 'NOM B' } } };
const oauth = { id: 'https://login.salesforce.com/id/' + org.orgId + '/' + user,
  instance_url: org.instanceUrl, access_token: 'synthetic-token' };
const userInfo = (environment = org, overrides = {}) => Response.json({
  organization_id: environment.orgId, user_id: user, preferred_username: fixture.FCOS_NOM_B_SALESFORCE_USERNAME, ...overrides,
});

test('a missing or shared Salesforce credential cannot configure the Production pilot', () => {
  for (const change of [
    { FCOS_NOM_B_SALESFORCE_CLIENT_ID: '' },
    { FCOS_NOM_B_SALESFORCE_USERNAME: org.username },
    { FCOS_NOM_B_SALESFORCE_USERNAME: fcosSalesforceEnvironment('devee').username },
    { FCOS_NOM_B_SALESFORCE_USERNAME: fixture.SALESFORCE_JWT_USERNAME },
    { FCOS_NOM_B_SALESFORCE_CLIENT_ID: fixture.SALESFORCE_JWT_CLIENT_ID },
    { FCOS_NOM_B_SALESFORCE_PRIVATE_KEY: fixture.SALESFORCE_JWT_PRIVATE_KEY },
    { FCOS_NOMINATION_FILING_ENVIRONMENT: 'qat' },
    { FCOS_NOMINATION_FILING_ENVIRONMENT: 'devee', VERCEL_ENV: 'production' },
  ]) assert.equal(nominationPilotConnection({ ...fixture, ...change }), null);
});

test('a valid actor can read the exact bridge and handle a missing receipt', async () => {
  const transport = createNominationPilotTransport({
    env: fixture,
    requestToken: async input => {
      assert.equal(input.username, fixture.FCOS_NOM_B_SALESFORCE_USERNAME);
      assert.equal(input.loginUrl, org.instanceUrl);
      return oauth;
    },
    fetchImpl: async (url, init) => {
      assert.equal(init.headers.Authorization, 'Bearer synthetic-token');
      assert.equal(init.redirect, 'error');
      if (url === org.instanceUrl + '/services/oauth2/userinfo') return userInfo();
      assert.equal(url, org.instanceUrl + '/services' + receipt);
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
    const transport = createNominationPilotTransport({
      env: fixture, requestToken: async () => ({ ...oauth, ...substitute }),
      fetchImpl: async () => assert.fail('Bridge must not be called'),
    });
    await assert.rejects(transport.request(receipt), { code: 'NOMINATION_PILOT_SALESFORCE_UNAVAILABLE' });
  }
});

test('unbound record actor and unrelated requests are refused without authentication', async () => {
  const transport = createNominationPilotTransport({
    env: fixture, requestToken: async () => assert.fail('Salesforce must not be called'),
  });
  await assert.rejects(transport.request(endpoint + '/snapshot?userId=' + otherUser), { code: 'NOMINATION_PILOT_SALESFORCE_UNAVAILABLE' });
  await assert.rejects(transport.request(endpoint, { method: 'POST', body: { salesforceUserId: otherUser } }),
    { code: 'NOMINATION_PILOT_SALESFORCE_UNAVAILABLE' });
  for (const destination of [{ environment: 'production', slot: 'CON S' }, { environment: 'devee', slot: 'NOM B' }]) {
    await assert.rejects(transport.request(endpoint, { ...commit, body: { ...commit.body, destination } }),
      { code: 'NOMINATION_PILOT_SALESFORCE_UNAVAILABLE' });
  }
  await assert.rejects(transport.request('/sobjects/Contact'), { code: 'NOMINATION_PILOT_SALESFORCE_UNAVAILABLE' });
});

test('DEVEE uses its dedicated sandbox JWT and never accepts the Production org response', async () => {
  const devee = fcosSalesforceEnvironment('devee');
  const env = { ...fixture, FCOS_NOMINATION_FILING_ENVIRONMENT: 'devee' };
  const wrongOrg = createNominationPilotTransport({ env, requestToken: async () => oauth,
    fetchImpl: async () => assert.fail('Wrong-org token must never reach the bridge') });
  await assert.rejects(wrongOrg.request(receipt), { code: 'NOMINATION_PILOT_SALESFORCE_UNAVAILABLE' });
  const transport = createNominationPilotTransport({ env,
    requestToken: async input => {
      assert.equal(input.loginUrl, devee.instanceUrl);
      return { id: `https://test.salesforce.com/id/${devee.orgId}/${user}`, instance_url: devee.instanceUrl, access_token: oauth.access_token };
    },
    fetchImpl: async url => {
      if (url === devee.instanceUrl + '/services/oauth2/userinfo') return userInfo(devee);
      assert.equal(url, devee.instanceUrl + '/services' + receipt);
      return Response.json(null);
    },
  });
  assert.equal(await transport.request(receipt), null);
});

test('only an exact single HTTP 409 commit response proves native rollback', async () => {
  const rollback = 'FCOS_FILING_ROLLED_BACK';
  const refused = 'NOMINATION_PILOT_SALESFORCE_REFUSED';
  for (const [path, options, status, payload, code] of [
    [endpoint, commit, 409, { code: rollback }, rollback],
    [endpoint, commit, 409, { errorCode: rollback }, rollback],
    [endpoint, commit, 409, [{ errorCode: rollback }], rollback],
    [endpoint, commit, 409, [{ errorCode: rollback }, { errorCode: 'OTHER' }], refused],
    [endpoint, commit, 409, { errorCode: 'OTHER', code: rollback }, refused],
    [endpoint, commit, 409, { errorCode: null, code: rollback }, refused],
    [endpoint, commit, 500, { errorCode: rollback }, refused],
    [receipt, undefined, 409, { errorCode: rollback }, refused],
  ]) {
    let calls = 0;
    const transport = createNominationPilotTransport({
      env: fixture, requestToken: async () => oauth,
      fetchImpl: async url => {
        if (url === org.instanceUrl + '/services/oauth2/userinfo') return userInfo();
        calls++;
        return Response.json(payload, { status });
      },
    });
    await assert.rejects(transport.request(path, options), { code, status });
    assert.equal(calls, 1);
  }
});

test('the ordinary gateway verifies the dedicated actor without querying Organization', async () => {
  const calls = [];
  const env = {
    ...fixture,
    FCOS_ENABLE_NOMINATION_FILING: 'true',
    FCOS_NOMINATION_FILING_APPROVED_SOURCE_HASH: 'a'.repeat(64),
    FCOS_NOMINATION_FILING_DEPLOYED_SOURCE_HASH: 'a'.repeat(64),
  };
  const transport = createNominationPilotTransport({
    env, requestToken: async () => oauth,
    fetchImpl: async url => {
      calls.push(url);
      if (url === org.instanceUrl + '/services/oauth2/userinfo') return userInfo();
      assert.equal(url, org.instanceUrl + '/services' + receipt);
      return Response.json(null);
    },
  });
  const gateway = createNominationGateway({ ...transport, env });
  await gateway.verifyEnvironment(org);
  await gateway.reconcile('test', org);
  assert.deepEqual(calls, [org.instanceUrl + '/services/oauth2/userinfo', org.instanceUrl + '/services' + receipt]);
});

test('the dedicated transport refuses mismatched UserInfo before calling the bridge', async () => {
  for (const wrong of [
    { organization_id: fcosSalesforceEnvironment('devee').orgId },
    { user_id: otherUser },
    { preferred_username: 'different@example.test' },
  ]) {
    const transport = createNominationPilotTransport({
      env: fixture, requestToken: async () => oauth,
      fetchImpl: async url => {
        assert.equal(url, org.instanceUrl + '/services/oauth2/userinfo');
        return userInfo(org, wrong);
      },
    });
    await assert.rejects(transport.request(receipt), { code: 'NOMINATION_PILOT_SALESFORCE_UNAVAILABLE' });
  }
});
