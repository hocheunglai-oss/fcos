import test from 'node:test';
import assert from 'node:assert/strict';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { assertSmokeProof } from '../scripts/lib/rapid-release/engine.mjs';
import { checkStaffPaymentStageBinding } from '../scripts/lib/rapid-release/smoke.mjs';
import { staffPaymentStageRecovery as pin } from '../scripts/lib/rapid-release/staff-payment-cutover-policy.mjs';
import { fxBuildAdoptionRunId } from '../scripts/lib/rapid-release/fx-verified-build-adoption.mjs';

const manifest = { targets: targets(), releaseId: pin.releaseId, build: { buildId: 'a'.repeat(64) },
  candidate: { sha: 'b'.repeat(40), sourceDigest: 'c'.repeat(64) }, selection: { normalRole: true, modules: ['cashflow_forecast'] } };
const staged = { id: 'dpl_new', url: 'https://fcos-abc123def-hocheunglai-6535s-projects.vercel.app',
  buildId: manifest.build.buildId, manifestHash: digest(manifest), sha: manifest.candidate.sha, target: 'production' };
const binding = { deploymentId: staged.id, manifestHash: digest(manifest), httpStatus: 401 };
test('replacement stage reaches the bound authentication check without a Salesforce or GitHub credential', async () => {
  const fetchImpl = async (url, req) => {
    assert.equal(url.href, staged.url + '/api/internal/staff-payment-readiness');
    assert.equal(req.credentials, 'omit');
    assert.equal(req.redirect, 'error');
    assert.deepEqual(req.headers, { 'content-type': 'application/json' });
    assert.deepEqual(JSON.parse(req.body), { version: 1, purpose: 'staff-payment-readiness', deploymentId: staged.id,
      buildId: staged.buildId, manifestHash: digest(manifest) });
    return Response.json({ ok: false }, { status: 401 });
  };
  assert.deepEqual(await checkStaffPaymentStageBinding({ manifest, staged, fetchImpl }), binding);
  for (const response of [Response.json({ ok: false }, { status: 404 }), new Response('Log in', { status: 401 }),
    Response.json({ ok: true }, { status: 401 }), Response.json({ ok: false, source: 'other' }, { status: 401 })]) {
    await assert.rejects(checkStaffPaymentStageBinding({ manifest, staged, fetchImpl: async () => response }),
      /STAFF_PAYMENT_STAGE_BINDING_UNVERIFIED/u);
  }
});
test('replacement stage requires fresh normal staff Cashflow Forecast data on the new deployment', () => {
  const read = { module: 'cashflow_forecast', path: '/api/functions/cashflowForecast', authenticated: true, dataVerified: true, status: 200 };
  const proof = { login: true, restrictedAccess: true, normalRole: true, businessWrites: 0, modules: ['cashflow_forecast'],
    passed: true, buildId: staged.buildId, deploymentId: staged.id, staffPaymentBinding: binding, normalRoleEvidence: { reads: [read] } };
  assertSmokeProof(proof, manifest, staged);
  for (const reads of [[], [read, read], [{ ...read, authenticated: false }], [{ ...read, dataVerified: false }],
    [{ ...read, path: '/wrong' }]]) {
    assert.throws(() => assertSmokeProof({ ...proof, normalRoleEvidence: { reads } }, manifest, staged), /FORECAST_REQUIRED/u);
  }
  assert.throws(() => assertSmokeProof({ ...proof, staffPaymentBinding: {} }, manifest, staged), /BINDING_UNVERIFIED/u);
  assert.equal(fxBuildAdoptionRunId(manifest), pin.qualityRun);
});
