import assert from 'node:assert/strict';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';

const approvedPairs = ['EUR/USD', 'USD/HKD'];
const expectedEnvelopeKeys = [
  'environment', 'ok', 'orgId', 'pair', 'purpose', 'rate', 'requestId', 'valuationDate', 'version',
];
const yyyyMmDd = /^(?!0000)\d{4}-\d{2}-\d{2}$/u;
const exactId = /^[a-zA-Z0-9]{18}$/u;
const rateId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

function calendarDate(value) {
  assert.match(value, yyyyMmDd);
  const instant = new Date(value + 'T00:00:00.000Z');
  assert.ok(Number.isFinite(+instant));
  assert.equal(instant.toISOString().slice(0, 10), value);
}

function rateEvidence(evidence, date) {
  assert.deepEqual(Object.keys(evidence).sort(), ['effectiveFrom', 'effectiveTo', 'rate', 'rateId']);
  assert.match(evidence.rateId, rateId);
  assert.match(evidence.rate, /^[0-9]{1,3}(?:\.[0-9]{1,6})?$/u);
  assert.ok(Number(evidence.rate) > 0 && Number(evidence.rate) <= 100);
  calendarDate(evidence.effectiveFrom);
  calendarDate(evidence.effectiveTo);
  assert.ok(evidence.effectiveFrom <= date && date <= evidence.effectiveTo);
}

export function verifyCanonicalValuation({ orgId, cases, observations, allowMissingApprovals = false }) {
  assert.equal(orgId, fcosSalesforceEnvironment('production').orgId);
  assert.equal(cases.length, 3);
  assert.equal(observations.length, cases.length);
  if (!allowMissingApprovals) {
    assert.deepEqual(cases.filter(({ approvedRate }) => approvedRate !== null).map(({ pair }) => pair).sort(), approvedPairs);
  }
  const keys = new Set();
  const requestIds = new Set();
  for (const [index, { pair, date, approvedRate }] of cases.entries()) {
    assert.ok(approvedPairs.includes(pair));
    calendarDate(date);
    assert.ok(!keys.has(pair + ':' + date));
    keys.add(pair + ':' + date);
    const { httpStatus, sentRequestId, body } = observations[index];
    assert.equal(httpStatus, 200);
    assert.match(sentRequestId, /^[a-f0-9]{32}$/u);
    assert.ok(!requestIds.has(sentRequestId));
    requestIds.add(sentRequestId);
    assert.deepEqual(Object.keys(body).sort(), expectedEnvelopeKeys);
    assert.deepEqual([body.ok, body.version, body.purpose, body.environment, body.orgId, body.requestId, body.pair, body.valuationDate],
      [true, 2, 'valuation', 'production', orgId, sentRequestId, pair, date]);
    if (approvedRate !== null) rateEvidence(approvedRate, date);
    assert.deepEqual(body.rate, approvedRate);
  }
}

export function assertTradeFxStagedDenials(denials) {
  assert.deepEqual(Object.keys(denials ?? {}).sort(), ['callback', 'cashReport']);
  assert.deepEqual(denials.callback, { status:404, code:'SALESFORCE_COMPANY_FX_UNAVAILABLE' });
  assert.equal(denials.cashReport?.status, 403);
  assert.ok(['FCOS_DEPLOYMENT_READ_ONLY', 'FCOS_CI_READ_ONLY'].includes(denials.cashReport.code));
  assert.deepEqual(Object.keys(denials.cashReport).sort(), ['code', 'status']);
}

export function assertCanonicalTradeCashReport(response, { event, deploymentId, buildId }) {
  assert.equal(response.status, 200);
  assert.equal(response.deploymentId, deploymentId);
  assert.equal(response.buildId, buildId);
  assert.equal(response.businessWrites, 0);
  const { filters, events, daily, totalsByDirection } = response.body;
  assert.deepEqual(filters, { fromDate:event.paymentDate, toDate:event.paymentDate, direction:event.direction });
  assert.ok(Array.isArray(events) && events.length > 0 && events.length <= 5000);
  assert.equal(new Set(events.map(row => row.id)).size, events.length);
  assert.ok(events.every(row => row.paymentDate === event.paymentDate && row.direction === event.direction));
  const matches = events.filter(row => row.id === event.id);
  assert.equal(matches.length, 1);
  assert.ok(['EUR', 'HKD'].includes(event.nativeCurrency));
  assert.match(event.nativeAmount, /^[0-9]+\.[0-9]{2}$/u);
  assert.match(event.usdAmount, /^[0-9]+\.[0-9]{2}$/u);
  assert.match(event.fxRevision, rateId);
  const [match] = matches;
  assert.deepEqual([match.kind, match.basis, match.valuationStatus, match.nativeCurrency, match.nativeAmount, match.usdAmount, match.fxRevision],
    ['Payment', 'cash-date-v2', 'valued', event.nativeCurrency, event.nativeAmount, event.usdAmount, event.fxRevision]);
  let pendingCount = 0;
  let valuedUsdCents = 0n;
  for (const row of events) {
    if (row.valuationStatus === 'pending') {
      assert.equal(row.usdAmount, null);
      assert.equal(row.usdCashFlow, null);
      pendingCount++;
    } else {
      assert.equal(row.valuationStatus, 'valued');
      assert.match(row.usdCashFlow, /^-?[0-9]+\.[0-9]{2}$/u);
      valuedUsdCents += BigInt(row.usdCashFlow.replace('.', ''));
    }
  }
  assert.ok(Array.isArray(daily) && daily.length === 1 && daily[0].paymentDate === event.paymentDate);
  assert.ok(Array.isArray(totalsByDirection) && totalsByDirection.length === 1);
  for (const summary of [daily[0], totalsByDirection[0]]) {
    assert.deepEqual([summary.direction, summary.eventCount, summary.pendingCount, summary.usdComplete],
      [event.direction, events.length, pendingCount, pendingCount === 0]);
    assert.match(summary.valuedUsdCashFlow, /^-?[0-9]+\.[0-9]{2}$/u);
    assert.equal(BigInt(summary.valuedUsdCashFlow.replace('.', '')), valuedUsdCents);
    assert.equal(summary.usdCashFlow, pendingCount === 0 ? summary.valuedUsdCashFlow : null);
  }
}

/** Verify a canonical runtime witness using already collected, independently authenticated evidence. */
export function verifyActivationReadback({ expected, liveBefore, liveAfter, stagedDenials, valuation, report, canonicalCashReport, salesforce, config }) {
  const { candidateSha, buildId, deploymentId, orgId, runtimeActorId, event, cases } = expected;
  assert.match(candidateSha, /^[a-f0-9]{40}$/u);
  assert.ok(typeof buildId === 'string' && buildId.length >= 16);
  assert.match(deploymentId, /^dpl_[a-zA-Z0-9]+$/u);
  assert.equal(orgId, fcosSalesforceEnvironment('production').orgId);
  assert.match(runtimeActorId, exactId);
  for (const live of [liveBefore, liveAfter]) {
    assert.deepEqual([live.sha, live.buildId, live.id], [candidateSha, buildId, deploymentId]);
  }
  assert.deepEqual(config, { rangesEnabled: true, completionReadEnabled: true });
  assertTradeFxStagedDenials(stagedDenials);
  assert.equal(salesforce.orgId, orgId);
  assert.equal(salesforce.valuationEnabled, false);
  assert.equal(salesforce.valuationEntryEnabled, false);
  verifyCanonicalValuation({ orgId, cases, observations: valuation });
  assert.equal(report.orgId, orgId);
  assert.equal(report.actorId, runtimeActorId);
  assert.match(event.id, exactId);
  assert.match(event.ownerId, exactId);
  assert.match(event.childId, exactId);
  assert.notEqual(event.ownerId, runtimeActorId);
  calendarDate(event.paymentDate);
  assert.ok(['Buy','Sell'].includes(event.direction));
  assert.deepEqual(report.scope, { fromDate: event.paymentDate, toDate: event.paymentDate, direction: event.direction });
  assert.equal(report.done, true);
  assert.equal(report.hasRequiredReadGrant, true);
  assert.equal(report.rows.length, 1);
  assert.deepEqual(report.rows[0], { id:event.id, ownerId:event.ownerId, paymentDate:event.paymentDate,
    direction:event.direction, valuations:[{ id:event.childId, parentId:event.id }] });
  assertCanonicalTradeCashReport(canonicalCashReport, { event, deploymentId, buildId });
  const counts = [report.businessWrites,salesforce.businessWrites];
  assert.ok(counts.every(count => count === 0));
  return { verified:true, candidateSha, buildId, deploymentId, orgId, canonicalValuationCases: 3,
    crossOwnerReportCases: 1, observedBeforeBusinessEntry: true, writesAuthorized: false };
}
