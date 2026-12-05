import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import {
  buildTradeFxContinuationApex,
  verifyTradeFxContinuationSignedRead,
  verifyTradeFxRuntimeContinuation,
} from '../scripts/lib/rapid-release/trade-fx-runtime-continuation-evidence.mjs';
import { targets } from '../scripts/lib/rapid-release/contract.mjs';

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
