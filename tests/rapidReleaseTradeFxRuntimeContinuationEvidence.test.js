import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import {
  buildTradeFxContinuationApex,
  verifyTradeFxContinuationSignedRead,
  verifyTradeFxRuntimeContinuation,
  verifyResumedPromotion,
} from '../scripts/lib/rapid-release/trade-fx-runtime-continuation-evidence.mjs';
import { tradeFxRuntimeProfileBinding } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';

const expected = Object.freeze({
  deploymentId: 'dpl_restaged',
  buildId: 'b'.repeat(64),
  commit: 'c'.repeat(40),
  actorHash: 'a'.repeat(64),
});
const nonce = 'e'.repeat(32);
const response = Object.freeze({
  ok: true, version: 3, purpose: 'reporting-readiness', requestId: nonce,
  ...expected, orgId: fcosSalesforceEnvironment('production').orgId,
  completeEmptyProjection: true, businessWrites: 0,
});
const native = body => ({
  status: 0,
  result: {
    compiled: true,
    success: true,
    logs: '12:34:56.000|USER_DEBUG|[34]|ERROR|FCOS_TRADE_FX_CONTINUATION_READ=' + JSON.stringify({ nonce, body }),
  },
});

test('continuation reads under open V2 settings without a cash witness or entry mutation', () => {
  const apex = buildTradeFxContinuationApex(expected);
  assert.ok(apex.includes(targets().origin + '/api/salesforce/company-fx'));
  assert.match(apex, /'purpose'=>'reporting-readiness'/u);
  assert.match(apex, /assertEquals\(true,settingsBefore\[0\]\.get\('Valuation_V2_Entry_Enabled__c'\)\)/u);
  assert.match(apex, /assertEquals\(settingsBefore,settingsAfter\)/u);
  assert.match(apex, /assertEquals\(0,Limits.getDmlStatements\(\)\)/u);
  assert.doesNotMatch(apex, /Trade_Cash_Event|reporting-witness|\b(?:insert|update|upsert|delete)\b/u);
  assert.throws(() => buildTradeFxContinuationApex({ ...expected, deploymentId: "dpl_';" }),
    /TRADE_FX_RUNTIME_CONTINUATION_LIVE_UNVERIFIED/u);
});

test('signed readback requires the exact app identity, reporter and empty permissions projection', () => {
  assert.doesNotThrow(() => verifyTradeFxContinuationSignedRead(native(response), expected));
  for (const mutation of [
    { actorHash: 'f'.repeat(64) }, { deploymentId: 'dpl_prior' }, { buildId: 'e'.repeat(64) },
    { commit: 'a'.repeat(40) }, { completeEmptyProjection: false }, { businessWrites: 1 }, { cashReportVerified: true },
  ]) {
    assert.throws(() => verifyTradeFxContinuationSignedRead(native({ ...response, ...mutation }), expected),
      /TRADE_FX_RUNTIME_CONTINUATION_LIVE_UNVERIFIED/u);
  }
  const ambiguous = native(response);
  ambiguous.result.logs += '\n' + ambiguous.result.logs;
  assert.throws(() => verifyTradeFxContinuationSignedRead(ambiguous, expected),
    /TRADE_FX_RUNTIME_CONTINUATION_LIVE_UNVERIFIED/u);
});

test('evidence helper rejects any phase outside the protected continuation', async () => {
  const unreachable = () => assert.fail('unexpected provider access');
  await assert.rejects(verifyTradeFxRuntimeContinuation({
    manifest: { runtimeProfile: 'eur-hkd-signed-runtime-v1' },
    github: { identity: unreachable },
    phase: 'stage',
  }), /TRADE_FX_RUNTIME_CONTINUATION_LINEAGE_UNVERIFIED/u);
  await assert.rejects(verifyTradeFxRuntimeContinuation({
    manifest: { runtimeProfile: 'eur-hkd-signed-continuation-v1' },
    github: { identity: unreachable },
    phase: 'rollback',
  }), /TRADE_FX_RUNTIME_CONTINUATION_LINEAGE_UNVERIFIED/u);
});

test('protected observation distinguishes the original upload acknowledgement from the verified promotion', () => {
  const sha = '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead';
  const deploymentId = 'dpl_fixtureRestoration';
  const previousDeploymentId = 'dpl_6rNAoPh7S6VpdUobRYgvpy2A8nxG';
  const buildId = '3db49929de1c347dc3e8c649eef0c8e35ddb718e8922d140471d81a6064d4197';
  const releaseId = 'rapid-61b883c04f0e-fx-runtime-continuation';
  const manifest = {
    releaseId, runtimeProfile: 'eur-hkd-signed-continuation-v1', candidate: { sha },
    previous: { sha, deploymentId: previousDeploymentId }, paths: [], prerequisites: null,
    selection: { salesforce: false, database: false, normalRole: true, modules: ['markets'] }, build: { buildId },
  };
  const manifestHash = digest(manifest);
  const staged = {
    id: deploymentId, sha, buildId, manifestHash, state: 'READY', target: 'production',
    operationId: releaseId + '-stage', artifactDigest: '3e85d4daa4baf57d90154a5d18f2a00bd2fc3439c1da0dbd7508d01df1c147c2',
    ...tradeFxRuntimeProfileBinding(manifest),
  };
  const request = { deploymentId, buildId, previousDeploymentId };
  const events = (stageSubmission = { ...staged, state: 'BUILDING' }, promoted = staged) => [
    { event: 'stage.result', data: { outcome: 'applied', result: stageSubmission } },
    { event: 'smoke.passed', data: { deploymentId, buildId, passed: true, login: true, restrictedAccess: true,
      normalRole: true, businessWrites: 0, modules: ['markets'], tradeFxStagedDenials: {
        callback: { status: 404, code: 'SALESFORCE_COMPANY_FX_UNAVAILABLE' },
        cashReport: { status: 403, code: 'FCOS_DEPLOYMENT_READ_ONLY' },
      } } },
    { event: 'approval.accepted', data: { ...request, manifestHash, nativeReviewVerified: true } },
    { event: 'promote.intent', data: { operationId: releaseId + '-promote', requestHash: digest(request), request } },
    { event: 'promote.result', data: { operationId: releaseId + '-promote', outcome: 'applied', result: promoted } },
  ].map(payload => ({ payload }));
  assert.doesNotThrow(() => verifyResumedPromotion(events(), manifest, staged, 'live'));
  assert.doesNotThrow(() => verifyResumedPromotion(events(staged), manifest, staged, 'live'));
  for (const changed of [{ state: 'ERROR' }, { artifactDigest: 'a'.repeat(64) }, { operationId: releaseId + '-promote' }]) {
    assert.throws(() => verifyResumedPromotion(events({ ...staged, ...changed }), manifest, staged, 'live'),
      /TRADE_FX_RUNTIME_CONTINUATION_ALIAS_CHANGED/u);
  }
  assert.throws(() => verifyResumedPromotion(events(staged, { ...staged, state: 'BUILDING' }), manifest, staged, 'live'),
    /TRADE_FX_RUNTIME_CONTINUATION_ALIAS_CHANGED/u);
});

test('closeout requires independent full-duration health and the signed reporting read', async () => {
  const { checkedFxObservation, fxObservation } = await import('../scripts/lib/rapid-release/trade-fx-observation-closure.mjs');
  const manifest = { runtimeProfile: 'eur-hkd-signed-continuation-v1' };
  const staged = { id: fxObservation.deploymentId, buildId: 'a'.repeat(64) };
  const history = { manifest, staged, smoke: {} };
  const proof = {
    passed: true, deploymentId: staged.id, buildId: staged.buildId, observationMs: 300000, businessWrites: 0,
    tradeFxRuntimeContinuation: { manifestHash: digest(manifest), deploymentId: staged.id, buildId: staged.buildId,
      signedReadVerified: true, cashWitnessPending: true, businessWrites: 0 },
  };
  assert.deepEqual(checkedFxObservation(history, proof), proof);
  for (const changed of [{ observationMs: 299999 }, { businessWrites: 1 }, { deploymentId: 'dpl_other' },
    { tradeFxRuntimeContinuation: { ...proof.tradeFxRuntimeContinuation, signedReadVerified: false } },
    { tradeFxRuntimeContinuation: { ...proof.tradeFxRuntimeContinuation, cashWitnessPending: false } }]) {
    assert.throws(() => checkedFxObservation(history, {...proof,...changed}), /^Error: (FX_OBSERVATION|TRADE_FX)_/u);
  }
});
