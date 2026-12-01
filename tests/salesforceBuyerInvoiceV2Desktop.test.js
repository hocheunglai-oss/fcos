import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const url = new URL('../force-app/main/default/lwc/fcbInvoiceForm/fcbInvoiceForm.js', import.meta.url);
const source = readFileSync(url, 'utf8');
const methods = source.slice(source.indexOf('    openBuyerV2('), source.indexOf('    loadVariableChargeReadiness('));

function fixture({ storage = new Map(), record, attach, review } = {}) {
    const calls = { records: [], attachments: [], refreshes: 0 };
    const Form = runInNewContext(`(class BuyerInvoice { ${methods} })`, {
        sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
            removeItem: key => storage.delete(key) },
        userId: 'actor',
        crypto: { randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
        reviewBuyerInvoiceV2: review || (async () => ({ fxFingerprint: 'a'.repeat(64), intentFingerprint: 'b'.repeat(64),
            currencyCode: 'EUR', nativeAmount: 80, accountingUsd: 100 })),
        recordBuyerInvoiceV2: async request => {
            calls.records.push(JSON.stringify(request));
            return record ? record() : { state: 'recorded', invoiceId: 'issued' };
        },
        attachBuyerInvoicePdfV2: async request => {
            calls.attachments.push(request.invoiceId);
            return attach?.();
        },
        fireEvent: () => calls.refreshes++,
    });
    const form = Object.assign(new Form(), { invoiceFormLoadSequence: 1, actionExecuted: true, isFinalInvoiceBlocked: false,
        stem: { Delivery_Date__c: '2026-11-30', Invoice_Due_Date__c: '2026-12-31' },
        closeModal() { this.invoiceFormLoadSequence++; } });
    form.openBuyerV2('synthetic-stem', ['line-a', 'line-b']);
    return { form, calls };
}

function setDate(form, value) {
    form.handleBuyerV2Date({ target: { dataset: { field: 'invoiceDate' } }, detail: { value } });
}

test('review uses the actual invoice date and changes invalidate approval before issuance', async () => {
    const { form, calls } = fixture();
    assert.equal(form.buyerV2ReviewDisabled, true);
    setDate(form, '2026-12-01');
    await form.handleReviewBuyerV2();
    assert.equal(form.buyerV2Review.currencyCode, 'EUR');
    assert.equal(form.buyerV2ActionDisabled, false);
    setDate(form, '2026-12-02');
    assert.equal(form.buyerV2ActionDisabled, true);
    await form.handleIssueBuyerV2();
    assert.equal(calls.records.length, 0);
});

test('an uncertain write followed by a lost PDF response replays the exact invoice after reload', async () => {
    const storage = new Map();
    const first = fixture({ storage, record: () => { throw new Error('response lost'); } });
    setDate(first.form, '2026-12-01');
    await first.form.handleReviewBuyerV2();
    await first.form.handleIssueBuyerV2();
    assert.equal(first.calls.attachments.length, 0);
    assert.equal(storage.size, 1);
    const second = fixture({ storage, attach: () => { throw new Error('PDF response lost'); } });
    assert.equal(second.form.buyerV2DatesLocked, true);
    await second.form.handleIssueBuyerV2();
    assert.deepEqual(second.calls.attachments, ['issued']);
    assert.equal(storage.size, 1);
    const third = fixture({ storage });
    await third.form.handleIssueBuyerV2();
    assert.equal(third.calls.records[0], second.calls.records[0]);
    assert.equal(third.calls.records[0], first.calls.records[0]);
    assert.equal(third.calls.refreshes, 1);
    assert.equal(storage.size, 0);
});

test('a missing Finance rate keeps a reviewed draft and blocks recording', async () => {
    const { form, calls } = fixture({ review: async () => ({ accountingUsd: null }) });
    setDate(form, '2026-12-01');
    await form.handleReviewBuyerV2();
    assert.equal(form.buyerV2RateMissing, true);
    await form.handleIssueBuyerV2();
    assert.equal(calls.records.length, 0);
});

test('only a confirmed server refusal clears recovery state and asks for fresh review', async () => {
    const storage = new Map();
    const { form, calls } = fixture({ storage, record: () => ({ state: 'review_required', message: 'Details changed' }) });
    setDate(form, '2026-12-01');
    await form.handleReviewBuyerV2();
    await form.handleIssueBuyerV2();
    assert.equal(form.buyerV2Review, null);
    assert.equal(form.buyerV2ActionDisabled, true);
    assert.equal(form.generationError, 'Details changed');
    assert.equal(calls.attachments.length, 0);
    assert.equal(storage.size, 0);
});
