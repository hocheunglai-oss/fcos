import assert from 'node:assert/strict';
import test from 'node:test';
import { createOutlookDeveeHostedWorker } from '../scripts/lib/rapid-release/outlook-devee-hosted-worker.mjs';
import { DEVEE_HOSTED_ENDPOINT } from '../scripts/lib/rapid-release/outlook-devee-hosted-request.mjs';

const origin = new URL(DEVEE_HOSTED_ENDPOINT).origin;
const identity = origin + '/api/outlook/nom-b-startup-identity';
const pilotId = '11111111-1111-1111-1111-111111111111';
const env = {
  BLOB_STORE_ID: 'store_ksedF91Vhuo5ATAb',
  BLOB_READ_WRITE_TOKEN: 'legacy-fixture',
  VERCEL_ENV: 'production',
  VERCEL_DEPLOYMENT_ID: 'dpl_Fixture',
  FCOS_DEVEE_WORKER_CONTROLLER_SHA: 'a'.repeat(40),
  FCOS_DEVEE_WORKER_OAUTH_CLIENT_SHA: 'b'.repeat(64),
  FCOS_DEVEE_WORKER_OPERATOR_CERT: 'test-fixture',
  FCOS_OUTLOOK_PILOT_APP_ID: pilotId,
  FCOS_OUTLOOK_PILOT_TENANT_ID: pilotId,
  FCOS_OUTLOOK_PILOT_MAILBOX_ID: pilotId,
  FCOS_OUTLOOK_PILOT_FCOS_USER_ID: pilotId,
};

test('hosted worker fails closed without OIDC despite a legacy Blob token', () => {
  assert.throws(() => createOutlookDeveeHostedWorker({ env }), /DEVEE_WORKER_WRONG_DEPLOYMENT/);
});

test('hosted worker uses the current OIDC credential on each private read', async () => {
  const runtime = { ...env, VERCEL_OIDC_TOKEN: 'first-fixture' };
  const options = [];
  const worker = createOutlookDeveeHostedWorker({
    env: runtime,
    getBlob: async (_path, config) => { options.push(config); return null; },
    putBlob: async () => assert.fail('No write expected'),
  });
  const request = () => new Request(identity, { method: 'POST', headers: { origin } });
  assert.equal((await worker(request())).status, 409);
  runtime.VERCEL_OIDC_TOKEN = 'rotated-fixture';
  assert.equal((await worker(request())).status, 409);
  assert.deepEqual(options.map(config => [config.oidcToken, config.access, config.token]), [
    ['first-fixture', 'private', undefined],
    ['rotated-fixture', 'private', undefined],
  ]);
});
