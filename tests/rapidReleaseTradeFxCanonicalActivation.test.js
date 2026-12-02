import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyActivationReadback } from '../scripts/lib/rapid-release/trade-fx-canonical-activation.mjs';

import { fixture } from './helpers/tradeFxCanonicalActivation.js';

test('accepts an exact two-rate, known-gap and cross-owner report with V2 entry closed',()=>{
  const result=verifyActivationReadback(fixture());
  assert.equal(result.verified,true);
  assert.equal(result.writesAuthorized,false);
});

const rejected = [
  ['changed alias', x=>{x.liveAfter.id='dpl_Different';}],
  ['missing completion setting', x=>{x.config.completionReadEnabled=false;}],
  ['unaliased callback accepted', x=>{x.stagedDenials.callback.status=200;}],
  ['unaliased report accepted', x=>{x.stagedDenials.cashReport.status=200;}],
  ['salesforce prematurely enabled', x=>{x.salesforce.valuationEntryEnabled=true;}],
  ['wrong org response', x=>{x.valuation[0].body.orgId='00D1m0000008kioEAA';}],
  ['wrong nonce', x=>{x.valuation[1].body.requestId='f'.repeat(32);}],
  ['duplicate nonce', x=>{x.valuation[1].sentRequestId=x.valuation[0].sentRequestId; x.valuation[1].body.requestId=x.valuation[0].sentRequestId;}],
  ['changed rate', x=>{x.valuation[1].body.rate.rate='7.81';}],
  ['malformed response', x=>{x.valuation[1].body.extra=true;}],
  ['invented missing-rate value', x=>{x.valuation[2].body.rate=x.valuation[1].body.rate;}],
  ['deploy operator substituted for runtime user', x=>{x.report.actorId='005000000000003AAA';}],
  ['record owned by runtime user', x=>{x.expected.event.ownerId=x.expected.runtimeActorId;x.report.rows[0].ownerId=x.expected.runtimeActorId;}],
  ['empty report', x=>{x.report.rows=[];}],
  ['unrelated valuation', x=>{x.report.rows[0].valuations[0].parentId='a00000000000003AAA';}],
  ['incomplete report', x=>{x.report.done=false;}],
  ['missing canonical Cashflow response', x=>{delete x.canonicalCashReport;}],
  ['canonical Cashflow response from previous deployment', x=>{x.canonicalCashReport.deploymentId='dpl_Previous';}],
  ['wrong payment-date USD amount', x=>{x.canonicalCashReport.body.events[0].usdAmount='124.00';}],
  ['unresolved USD in canonical report', x=>{x.canonicalCashReport.body.events[0].valuationStatus='pending';}],
  ['incorrect original payment currency', x=>{x.canonicalCashReport.body.events[0].nativeCurrency='USD';}],
  ['only partial events included in the daily totals', x=>{x.canonicalCashReport.body.daily[0].eventCount=0;}],
  ['incorrect aggregate USD cash', x=>{x.canonicalCashReport.body.totalsByDirection[0].valuedUsdCashFlow='-124.00';}],
  ['unexpected writes', x=>{x.report.businessWrites=1;}],
];
for (const [name, mutate] of rejected) test('rejects '+name,()=>{const value=fixture();mutate(value);assert.throws(()=>verifyActivationReadback(value));});

test('requires incomplete USD totals when another payment on the same day is pending',()=>{
  const proof=fixture();
  const { events,daily,totalsByDirection }=proof.canonicalCashReport.body;
  events.push({...events[0],id:'a00000000000003AAA',valuationStatus:'pending',usdAmount:null,usdCashFlow:null});
  for (const summary of [daily[0],totalsByDirection[0]]) {
    Object.assign(summary,{eventCount:2,pendingCount:1,usdComplete:false,usdCashFlow:null});
  }
  assert.doesNotThrow(()=>verifyActivationReadback(proof));
  daily[0].usdCashFlow='-125.00';
  assert.throws(()=>verifyActivationReadback(proof));
});
