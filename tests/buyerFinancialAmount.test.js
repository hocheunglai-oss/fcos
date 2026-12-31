import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { isFinalBuyerInvoice, resolveBuyerFinancialAmount } from '../api/_buyerFinancialAmount.js';

test('final buyer invoices remain authoritative over calculated child totals', () => {
  assert.deepEqual(resolveBuyerFinancialAmount({
    salesforceAmount: 100,
    calculatedAmount: 125,
    finalInvoiceIssued: true,
  }), {
    amount: 100,
    source: 'issued_invoice',
    calculatedAmount: 125,
  });
});

test('unissued buyer invoices use the calculated buyer-side amount even after delivery', () => {
  assert.deepEqual(resolveBuyerFinancialAmount({
    salesforceAmount: 0,
    calculatedAmount: 359_092.91,
    finalInvoiceIssued: false,
  }), {
    amount: 359_092.91,
    source: 'calculated_unissued',
    calculatedAmount: 359_092.91,
  });
});

test('proformas and credit notes do not make the final buyer invoice authoritative', () => {
  assert.equal(isFinalBuyerInvoice({ Name: '27315T-P-1', Proforma__c: true }), false);
  assert.equal(isFinalBuyerInvoice({ Name: '27315T-CN-1', Proforma__c: false }), false);
  assert.equal(isFinalBuyerInvoice({ Name: '27315T-INV-1', Proforma__c: false }), true);
  assert.equal(isFinalBuyerInvoice({ Name: '27315T-INV-1', Deprecated__c: true }), false);
});

test('Dashboard, P&L, disputes, and STEM detail no longer use Delivery Date as invoice evidence', async () => {
  const source = await readFile(new URL('../api/functions/[name].js', import.meta.url), 'utf8');

  assert.match(source, /resolveBuyerFinancialAmount/);
  assert.match(source, /FROM Invoice__c WHERE STEM__c/);
  assert.doesNotMatch(source, /!delivered\s*&&\s*calculatedBuyer/);
  assert.doesNotMatch(source, /!s\.Delivery_Date__c\s*&&\s*calculatedBuyer/);
  assert.doesNotMatch(source, /!stem\.Delivery_Date__c\s*&&\s*calculatedBuyerInvoice/);
  assert.doesNotMatch(source, /!recordRaw\.Delivery_Date__c\s*&&\s*calculatedUndatedBuyerInvoice/);
});

test('verified issued buyer amounts replace proformas and keep signed credits and offsets', async () => {
  const { projectBuyerReceivables } = await import('../api/_buyerFinancialAmount.js');
  const stem = { Id: 'a0H000000000001', Total_Invoice_Amount__c: 186924, Receivable_Balance__c: 93396 };
  const doc = (number, fields) => ({
    Id: `a0K00000000000${number}`, STEM__c: stem.Id, Proforma__c: false, Deprecated__c: false, Original_Invoice__c: null, File__c: null, ...fields,
  });
  const proforma = doc(1, { Amount__c: 93528, Proforma__c: true });
  const issued = doc(2, { Amount__c: 93396, File__c: 'issued' });
  const credit = doc(3, { Amount__c: -75, Original_Invoice__c: issued.Id });
  const deprecated = doc(4, { Amount__c: 25000, Deprecated__c: true });
  assert.deepEqual(projectBuyerReceivables([stem], [proforma, issued, deprecated]), [{
    ...stem, Total_Invoice_Amount__c: 93396, Receivable_Balance__c: -132, _Buyer_Invoice_Issued: true,
  }]);
  assert.deepEqual(projectBuyerReceivables([{ ...stem, Total_Invoice_Amount__c: 186849, Receivable_Balance__c: 93321 }],
    [proforma, issued, credit])[0].Receivable_Balance__c, -207);
  const zero = projectBuyerReceivables([{ ...stem, Total_Invoice_Amount__c: 93528 }],
    [proforma, { ...issued, Amount__c: 0 }])[0];
  assert.equal(zero.Total_Invoice_Amount__c, 0);
  assert.equal(zero._Buyer_Invoice_Issued, true);
  const draft = projectBuyerReceivables([stem], [proforma, { ...issued, File__c: null }])[0];
  assert.equal(draft.Total_Invoice_Amount__c, 93528);
  assert.equal(draft._Buyer_Invoice_Issued, false);
  const { File__c: _file, ...incompleteFinal } = issued;
  assert.throws(() => projectBuyerReceivables([stem], [proforma, incompleteFinal]),
    { code: 'BUYER_RECEIVABLE_EVIDENCE_INCOMPLETE' });
  assert.throws(() => projectBuyerReceivables([{ ...stem, Total_Invoice_Amount__c: 1 }], [issued, proforma]),
    { code: 'BUYER_RECEIVABLE_EVIDENCE_INCOMPLETE' });
});

test('receivable reads reject incomplete batches and never query a STEM outside the admitted scope', async () => {
  const { readBuyerReceivables } = await import('../api/_buyerFinancialAmount.js');
  const stem = { Id: 'a0H000000000001', Total_Invoice_Amount__c: 0 };
  await assert.rejects(readBuyerReceivables([stem], async ([batch]) => {
    assert.match(batch.soql, /STEM__c IN \('a0H000000000001'\)/);
    assert.doesNotMatch(batch.soql, /\bLIMIT\b/);
    assert.equal(batch.softFail, false);
    return [{ records: [], totalSize: 1 }];
  }), { code: 'BUYER_RECEIVABLE_EVIDENCE_INCOMPLETE' });
});
