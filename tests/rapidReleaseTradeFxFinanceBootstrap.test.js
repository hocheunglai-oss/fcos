import assert from 'node:assert/strict';
import test from 'node:test';
import { bindReviewedTradeFxRates,checkReviewedTradeFxObservedRates,assertReviewedTradeFxObservedRates } from '../scripts/lib/rapid-release/trade-fx-reviewed-rates.mjs';

const day='2026-12-01', gap='2026-12-02';
const eurId='00000000-0000-4000-8000-000000000001', hkdId='00000000-0000-4000-8000-000000000002';
const rate=(rate,rateId=null)=>({rate,rateId,effectiveFrom:day,effectiveTo:day});
const review=(eur,hkd)=>bindReviewedTradeFxRates([
  {pair:'EUR/USD',date:day,approvedRate:eur},
  {pair:'USD/HKD',date:day,approvedRate:hkd},
  {pair:'EUR/USD',date:gap,approvedRate:null},
]);
const observations=(...values)=>values.map(value=>({body:{rate:value}}));

test('reviewed terms can wait for independent approval, without inventing a revision',()=>{
  const cases=review(rate('1.2500'),rate('7.8'));
  assert.equal(cases[0].binding,'terms');
  assert.equal(checkReviewedTradeFxObservedRates(cases,observations(null,null,null),{allowPending:true}).pending,2);
  assert.throws(()=>assertReviewedTradeFxObservedRates(cases,observations(null,null,null)));
  const approved=observations(rate('1.25',eurId),rate('7.800000',hkdId),null);
  assert.doesNotThrow(()=>assertReviewedTradeFxObservedRates(cases,approved));
  assert.throws(()=>checkReviewedTradeFxObservedRates(cases,observations(rate('1.26',eurId),null,null),{allowPending:true}));
  assert.throws(()=>checkReviewedTradeFxObservedRates(cases,observations(null,null,{...rate('1.25',eurId),effectiveTo:gap}),{allowPending:true}));
  assert.throws(()=>assertReviewedTradeFxObservedRates(cases,observations(rate('1.25'),rate('7.8',hkdId),null)));
});

test('an exact previously approved revision cannot become a pending case or match another ID',()=>{
  const cases=review(rate('1.25',eurId),rate('7.8',hkdId));
  assert.throws(()=>checkReviewedTradeFxObservedRates(cases,observations(null,rate('7.8',hkdId),null),{allowPending:true}));
  assert.throws(()=>assertReviewedTradeFxObservedRates(cases,observations(rate('1.25',hkdId),rate('7.8',hkdId),null)));
  assert.doesNotThrow(()=>assertReviewedTradeFxObservedRates(cases,observations(rate('1.25',eurId),rate('7.8',hkdId),null)));
});
