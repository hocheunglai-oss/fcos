import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { revisionFixtureHashes } from '../scripts/lib/rapid-release/outlook-devee-rollback-fixture.mjs';
import { digest } from '../scripts/lib/rapid-release/outlook-devee-wire.mjs';
import { createOutlookDeveePilotJwtRollback, createOutlookPilotJwtReadback, createOutlookPilotJwtRollback } from '../scripts/lib/rapid-release/outlook-nom-b-pilot-jwt-transport.mjs';

const now = Date.parse('2026-12-31T12:00:00Z');
function input() {
  const org = fcosSalesforceEnvironment('production');
  const scope = {
    actor: '005000000000001AAA', mailbox: 'fcos-outlook-pilot@cosulich.com.hk',
    installedReceipt: 8975974812, deployment: 'dpl_Isolated', expiresAt: new Date(now + 300_000).toISOString(),
    cases: ['email_body', 'pdf_attachment'].map((source, index) => ({
      source, nominationId: ['a0X000000000001AAA', 'a0X000000000002AAA'][index],
      pdfDigest: revisionFixtureHashes[index], sourceId: digest(source), expectedSnapshot: digest(source + ' snapshot'),
    })),
  };
  const expected = { org: org.orgId, actor: scope.actor, scopeDigest: digest(scope), liveDeployment: 'dpl_Live',
    stagedHostname: 'isolated.vercel.app', username: 'synthetic-pilot@example.test' };
  const env = { VERCEL: '1', VERCEL_ENV: 'production', VERCEL_DEPLOYMENT_ID: scope.deployment,
    VERCEL_URL: expected.stagedHostname, FCOS_ENABLE_NOMINATION_FILING: 'false',
    FCOS_NOM_B_SALESFORCE_USERNAME: expected.username, FCOS_NOM_B_SALESFORCE_USER_ID: expected.actor,
    FCOS_NOM_B_SALESFORCE_CLIENT_ID: 'synthetic-client-for-testing',
    FCOS_NOM_B_SALESFORCE_PRIVATE_KEY: '-----BEGIN TEST ONLY-----' };
  return { scope, expected, env, now: () => now, assertExclusive: () => assert.fail('unexpected owner operation'),
    requestToken: () => assert.fail('unexpected JWT request'), fetchImpl: () => assert.fail('unexpected provider request') };
}

test('the existing hosted receipt probe exposes no rollback or committing operation', () => {
  const client = createOutlookPilotJwtReadback(input());
  assert.deepEqual(Object.keys(client).sort(), ['close', 'readReceiptStatus', 'verifyIdentity']);
});

test('the rollback transport rejects a changed review, live alias, PDF substitution or expired lease before JWT', () => {
  for (const mutate of [
    setup => { setup.scope.actor = '005000000000002AAA'; },
    setup => { setup.expected.liveDeployment = setup.scope.deployment; },
    setup => { setup.scope.cases[0].pdfDigest = digest('substitute'); setup.expected.scopeDigest = digest(setup.scope); },
    setup => { setup.now = () => now + 300_000; },
  ]) {
    const setup = input();
    mutate(setup);
    assert.throws(() => createOutlookPilotJwtRollback(setup), /ROLLBACK_SCOPE_REFUSED/);
  }
});

test('substituted bytes and unreviewed cases stop before any provider request', async () => {
  const rollback = createOutlookPilotJwtRollback(input());
  const bytes = Buffer.alloc(618);
  bytes.write('%PDF-');
  await assert.rejects(rollback({ source: 'pdf_attachment', bytes, operationId: digest('request') }), /ROLLBACK_SCOPE_REFUSED/);
  await assert.rejects(rollback({ source: 'unknown', bytes, operationId: digest('request') }), /ROLLBACK_SCOPE_REFUSED/);
});


test('the DEVEE rollback worker accepts only its dedicated sandbox actor and cannot inherit Production routing', () => {
  const target = fcosSalesforceEnvironment('devee');
  const setup = input();
  Object.assign(setup.scope, { org: target.orgId, actor: '005HF000006agBlYAI' });
  Object.assign(setup.expected, { org: target.orgId, actor: setup.scope.actor,
    username: 'fcos-nom-b-filing@cosulich.com.hk.devee', scopeDigest: digest(setup.scope) });
  Object.assign(setup.env, { FCOS_NOM_B_ROLLBACK_ENVIRONMENT: 'devee',
    FCOS_NOM_B_SALESFORCE_USERNAME: setup.expected.username, FCOS_NOM_B_SALESFORCE_USER_ID: setup.scope.actor });
  assert.throws(() => createOutlookDeveePilotJwtRollback(setup), /ROLLBACK_SCOPE_REFUSED/u);
  setup.delegated = { clientId: 'test-client-id-dev-only', assertion: 'synthetic.assertion.only' };
  assert.equal(typeof createOutlookDeveePilotJwtRollback(setup), 'function');
  assert.throws(() => createOutlookPilotJwtRollback(setup), /ROLLBACK_SCOPE_REFUSED/u);
  assert.throws(() => createOutlookDeveePilotJwtRollback(input()), /ROLLBACK_SCOPE_REFUSED/u);
  assert.throws(() => createOutlookPilotJwtReadback(setup), /RUNTIME_ADMISSION_FAILED/u);
  const wrongUser = { ...setup, expected: { ...setup.expected, username: 'another-user@example.test' } };
  assert.throws(() => createOutlookDeveePilotJwtRollback(wrongUser), /ROLLBACK_SCOPE_REFUSED/u);
});
