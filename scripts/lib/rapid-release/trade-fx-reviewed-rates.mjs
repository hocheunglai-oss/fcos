import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const pairs = ['EUR/USD','USD/HKD'];
const digestPattern = /^[a-f0-9]{64}$/u;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

function calendarDate(date) {
  assert.match(date,/^(?!0000)\d{4}-\d{2}-\d{2}$/u);
  assert.equal(new Date(date+'T00:00:00Z').toISOString().slice(0,10),date);
}

function checkCases(cases, rateField) {
  assert.ok(Array.isArray(cases)&&cases.length===3);
  const positive=[], keys=new Set();
  for (const entry of cases) {
    const fields=[rateField,'date','pair'];
    if (rateField==='approvedRateDigest' && entry.binding==='terms') {
      fields.push('binding');
      assert.notEqual(entry[rateField],null);
    }
    assert.deepEqual(Object.keys(entry).sort(),fields.sort());
    assert.ok(pairs.includes(entry.pair));
    calendarDate(entry.date);
    const key=entry.pair+':'+entry.date;
    assert.ok(!keys.has(key));
    keys.add(key);
    if (entry[rateField] !== null) positive.push(entry.pair);
  }
  assert.deepEqual(positive.sort(),pairs);
}

function rateDigest(rate, date, { termsOnly=false, planned=false } = {}) {
  if (rate === null) return null;
  assert.deepEqual(Object.keys(rate).sort(),['effectiveFrom','effectiveTo','rate','rateId']);
  if (termsOnly && planned) assert.equal(rate.rateId,null);
  else assert.match(rate.rateId,idPattern);
  assert.match(rate.rate,/^[0-9]{1,3}(?:\.[0-9]{1,6})?$/u);
  assert.ok(Number(rate.rate)>0&&Number(rate.rate)<=100);
  calendarDate(rate.effectiveFrom);
  calendarDate(rate.effectiveTo);
  assert.ok(rate.effectiveFrom<=date&&date<=rate.effectiveTo);
  // Match the application callback's canonical decimal text independently.
  const [whole,fraction='']=rate.rate.split('.');
  const digits=fraction.replace(/0+$/u,'');
  const canonicalRate=digits?String(Number(whole))+'.'+digits:String(Number(whole));
  const identity=termsOnly ? 'fcos-finance-approved-terms/v1' : rate.rateId;
  return createHash('sha256').update(JSON.stringify([identity,canonicalRate,rate.effectiveFrom,rate.effectiveTo])).digest('hex');
}

export function bindReviewedTradeFxRates(cases) {
  checkCases(cases,'approvedRate');
  return cases.map(({pair,date,approvedRate})=>{
    const termsOnly=approvedRate?.rateId===null;
    return {pair,date,approvedRateDigest:rateDigest(approvedRate,date,{termsOnly,planned:true}),
      ...(termsOnly ? {binding:'terms'} : {})};
  });
}

export function validateReviewedTradeFxRateDigests(cases) {
  checkCases(cases,'approvedRateDigest');
  for (const {approvedRateDigest} of cases) assert.ok(approvedRateDigest === null || digestPattern.test(approvedRateDigest));
}

export function assertReviewedTradeFxObservedRates(cases, observations) {
  assert.equal(checkReviewedTradeFxObservedRates(cases,observations).pending,0);
}

/** A missing planned Finance approval may wait. Conflicting evidence always fails. */
export function checkReviewedTradeFxObservedRates(cases, observations, {allowPending=false} = {}) {
  validateReviewedTradeFxRateDigests(cases);
  assert.equal(observations.length,cases.length);
  let pending=0;
  for (const [index,{date,approvedRateDigest,binding}] of cases.entries()) {
    const observed=observations[index].body.rate;
    const termsOnly=binding==='terms';
    if (allowPending && termsOnly && observed===null) {
      pending++;
      continue;
    }
    assert.equal(rateDigest(observed,date,{termsOnly}),approvedRateDigest);
  }
  return {pending};
}
