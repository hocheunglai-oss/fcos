import test from 'node:test';
import assert from 'node:assert/strict';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { buildCashWitnessApex, readCashWitness } from '../scripts/lib/rapid-release/trade-fx-cash-witness.mjs';
import { tradeFxRuntimeActorHash } from '../scripts/lib/rapid-release/trade-fx-signed-runtime-readiness.mjs';

const expected = { deploymentId:'dpl_Synthetic1', buildId:'fcos-synthetic',
  commit:'f'.repeat(40), actorHash:'a'.repeat(64) };
const input = { ...expected, cashEventId:'a00000000000001AAA' };
const nonce = '1'.repeat(32);
const digest = '2'.repeat(64);
const body = { ok:true, version:3, purpose:'reporting-witness', requestId:nonce,
  ...expected, orgId:fcosSalesforceEnvironment('production').orgId,
  witnessDigest:digest, cashReportVerified:true, businessWrites:0 };

function native(proof) {
  return { status:0, result:{ compiled:true, success:true,
    logs:'00:00:00.000|USER_DEBUG|[86]|ERROR|FCOS_CANONICAL_CASH_WITNESS='+JSON.stringify(proof) } };
}

test('cash witness source constrains the exact event and cross-owner native reads', () => {
  const apex = buildCashWitnessApex(input);
  assert.match(apex, /WHERE Id=:cashId LIMIT 2/);
  assert.match(apex, /WHERE Cash_Event__c=:cashId LIMIT 2/);
  assert.match(apex, /assertNotEquals\('[a-f0-9]{64}',ownerHash\)/);
  assert.equal(apex.match(/AccessLevel.USER_MODE/g).length, 4);
  assert.equal(apex.match(/assertEquals\(true,flags\[0\]/g).length, 4);
  assert.match(apex, /signWithCertificate/);
  assert.match(apex, /getDmlStatements/);
  assert.doesNotMatch(apex, /\b(?:insert|update|upsert|delete)\b/i);
  assert.throws(() => buildCashWitnessApex({ ...input, cashEventId:"' OR Id != null" }));
  assert.throws(() => buildCashWitnessApex({ ...input, buildId:'bad\\build' }));
});

test('native and application evidence must agree and omit record data', () => {
  assert.deepEqual(readCashWitness(native({ body, digest, nonce }), expected), {
    deploymentId:expected.deploymentId, buildId:expected.buildId, witnessDigest:digest,
    cashReportVerified:true, businessWrites:0,
  });
  for (const altered of [
    { witnessDigest:'3'.repeat(64) }, { actorHash:'4'.repeat(64) }, { requestId:'5'.repeat(32) },
    { deploymentId:'dpl_Elsewhere' }, { businessWrites:1 }, { cashEventId:input.cashEventId },
  ]) {
    assert.throws(() => readCashWitness(native({ body:{ ...body, ...altered }, digest, nonce }), expected));
  }
  assert.throws(() => readCashWitness(native({ body, digest, nonce, cashEventId:input.cashEventId }), expected));
  const repeated = native({ body, digest, nonce });
  repeated.result.logs += '\n' + repeated.result.logs;
  assert.throws(() => readCashWitness(repeated, expected));
});

test('automatic selection is bounded to completed cross-owner payments after entry', () => {
  const reportingActorId='005000000000001AAA';
  const actorHash=tradeFxRuntimeActorHash(reportingActorId);
  const automatic={ ...expected, actorHash, reportingActorId, openedAt:'2026-12-01T08:01:02.345Z' };
  const apex=buildCashWitnessApex(automatic);
  assert.match(apex,/CreatedDate >= :opened AND OwnerId != :reporter/u);
  assert.match(apex,/Cash_USD_Amount__c != null AND FX_Rate__c != null AND FX_Revision__c != null/u);
  assert.match(apex,/SELECT Cash_Event__c FROM Trade_Cash_Valuation__c WHERE CreatedDate >= :opened/u);
  assert.match(apex,/ORDER BY CreatedDate, Id LIMIT 1/u);
  assert.match(apex,/originalAmount.divide\(rate,2,RoundingMode.HALF_UP\)/u);
  assert.match(apex,/2026-12-01 08:01:02/u);
  assert.throws(()=>buildCashWitnessApex({...automatic,actorHash:expected.actorHash}));
  assert.throws(()=>buildCashWitnessApex({...automatic,openedAt:'2026-12-01'}));
  assert.deepEqual(readCashWitness(native({pending:true}),expected),{pending:true});
  assert.throws(()=>readCashWitness(native({pending:true,body}),expected));
});
