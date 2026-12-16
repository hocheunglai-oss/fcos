import test from 'node:test';
import assert from 'node:assert/strict';
import { fcosConnectionIdentifier, FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { runWithDeploymentRequestSafety } from '../api/_deploymentReadOnly.js';
import { AI_MODELS_FOR_RELEASE, readStagedAiModelAccess } from '../api/_openAiResponses.js';

const env = {
  VERCEL: '1',
  VERCEL_ENV: 'production',
  VERCEL_URL: 'fcos-fixture.vercel.app',
  VERCEL_PROJECT_ID: fcosConnectionIdentifier('vercel', 'Project ID'),
  VERCEL_DEPLOYMENT_ID: 'dpl_fixture',
  OPENAI_API_KEY: 'test-only',
};
const verify = ({ host = env.VERCEL_URL, override, administrator = true, fetchImpl } = {}) => {
  const runtime = { ...env, ...override };
  return runWithDeploymentRequestSafety({ headers: { host } },
    () => readStagedAiModelAccess({ administrator, env: runtime, fetchImpl }), runtime);
};

test('model verification runs one metadata read and returns only requested model statuses', async () => {
  const requests = [];
  const result = await verify({ fetchImpl: async (url, options) => {
    requests.push([url, options.method, options.redirect]);
    const data = [...AI_MODELS_FOR_RELEASE.slice(1).map(id => ({ id })), { id: 'unrelated' }];
    return { ok: true, json: async () => ({ object: 'list', data }) };
  } });
  assert.deepEqual(requests, [['https://api.openai.com/v1/models', 'GET', 'error']]);
  assert.equal(result.deploymentId, env.VERCEL_DEPLOYMENT_ID);
  assert.deepEqual(result.models, Object.fromEntries(AI_MODELS_FOR_RELEASE.map((id, i) => [id, i > 0])));
});

test('canonical, preview, foreign project, mismatched deployment hostname and normal staff cannot invoke verification', async () => {
  const fetchImpl = () => assert.fail('Forbidden request reached OpenAI');
  for (const input of [
    { host: new URL(FCOS_CONNECTION_POLICY.attestation.endpoint).hostname },
    { override: { VERCEL_ENV: 'preview' } },
    { override: { VERCEL_PROJECT_ID: 'prj_other' } },
    { host: 'other.vercel.app' },
    { administrator: false },
  ]) {
    await assert.rejects(verify({ ...input, fetchImpl }), { code: 'AI_MODEL_ACCESS_SCOPE_REQUIRED' });
  }
});

test('provider errors are reported without credentials or provider response details', async () => {
  await assert.rejects(verify({ fetchImpl: async () => { throw new Error('provider detail'); } }), {
    message: 'Unable to verify the FCOS runtime model list.',
    code: 'AI_MODEL_ACCESS_UNAVAILABLE',
  });
});
