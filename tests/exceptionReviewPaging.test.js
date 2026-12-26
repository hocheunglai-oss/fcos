import test from 'node:test';
import assert from 'node:assert/strict';
import { completeExceptionScan } from '../src/lib/exceptionReviewWorkflow.js';

const rows = Array.from({ length: 3354 }, (_, i) => ({ Id: String(i).padStart(18, '0') }));
const page = start => ({
  recentStems: rows.slice(start, start + 750),
  stemTotal: rows.length - start,
  exceptionNextId: rows[start + 750] ? rows[start + 749].Id : null,
});
test('all 3354 rows retain their original scope and order', async () => {
  const result = await completeExceptionScan(page(0), { mode: 'exception_review' }, async (_, payload) => {
    assert.equal(payload.mode, 'exception_review');
    return { data: page(Number(payload.exceptionAfterId) + 1) };
  }, () => true);
  assert.deepEqual(result.recentStems, rows);
});
test('reject truncated, overlapping and changing scans', async () => {
  for (const data of [page(0), { ...page(750), exceptionNextId: null },
    { ...page(750), stemTotal: 12 }, { ...page(750), recentStems: [rows[0]] }]) {
    await assert.rejects(completeExceptionScan(page(0), {}, async () => ({ data }), () => true), /Incomplete/);
  }
});

import { classifyExceptionReviewStem } from '../src/lib/exceptionReviewClassifier.js';
test('inactive rows remain visible and independent loss alerts survive', () => {
  const base = { _Has_Uncancelled_Line_Product_Item: false, _ReviewNoActiveItems: true, __netPnlCalc: -10 };
  const keys = row => classifyExceptionReviewStem(row).reviewReasons.map(r => r.key);
  assert.deepEqual(keys(base), ['check-activity', 'negative-gross']);
  for (const changed of [{ Delivery_Date__c: '2026-01-01' }, { _Has_Uncancelled_Line_Product_Item: true }, { _ReviewNoActiveItems: false }]) {
    assert.ok(keys({ ...base, ...changed }).includes('missing-buyer'));
  }
  assert.deepEqual(keys({ ...base, Total_Invoice_Amount__c: 10 }), ['missing-supplier', 'negative-gross']);
});

test('only a confirmed empty cancellation clears invoice checks', () => {
  const empty = { Invoice_Status__c: 'Cancelled', _Has_Uncancelled_Line_Product_Item: false,
    _ReviewNoActiveItems: true, _ReviewNoDocuments: true };
  const keys = changes => classifyExceptionReviewStem({ ...empty, ...changes }).reviewReasons.map(r => r.key);
  assert.deepEqual(keys({}), []);
  assert.deepEqual(keys({ __netPnlCalc: -2 }), ['negative-gross']);
  for (const change of [{ _ReviewNoDocuments: undefined }, { _ReviewNoDocuments: false },
    { Invoice_Status__c: 'Un-Invoiced' }, { Delivery_Date__c: '2026-01-01' }, { _ReviewNoActiveItems: false },
    { Total_Invoice_Amount__c: 50 }, { _Has_Uncancelled_Line_Product_Item: true }]) assert.ok(keys(change).length);
});

import { dashboardReviewQueries } from '../api/_dashboardReviewQueries.js';
test('review count and page share scope, dashboard keeps its own cap', () => {
  const scope = { whereClause: 'WHERE Id > X', plFields: ['Id'] };
  const review = dashboardReviewQueries({ ...scope, exceptionReviewMode: true });
  assert.match(review[0].soql, /WHERE Id > X/);
  assert.match(review[3].soql, /WHERE Id > X ORDER BY Id ASC LIMIT 750/);
  assert.equal(review[3].softFail, false);
  assert.match(dashboardReviewQueries(scope)[3].soql, /LIMIT 3000$/);
});
