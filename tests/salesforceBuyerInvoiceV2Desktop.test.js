import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const url = new URL('../force-app/main/default/lwc/fcbInvoiceForm/fcbInvoiceForm.js', import.meta.url);
const source = readFileSync(url, 'utf8');
const methods = source.slice(source.indexOf('    openBuyerV2('), source.indexOf('    loadVariableChargeReadiness('));

function fixture({ storage = new Map(), record, attach, review, loadDraft, saveDraft, savedProforma, versioned = true } = {}) {
    const calls = { records: [], proformaReviews: [], proformaRecords: [], attachments: [], refreshes: 0, savedDrafts: [] };
    const Form = runInNewContext(`(class BuyerInvoice { ${methods} })`, {
        sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
            removeItem: key => storage.delete(key) },
        userId: 'actor',
        crypto: { randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
        getSavedBuyerProformaV2: async () => savedProforma || null,
        reviewBuyerInvoiceV2: review || (async () => ({ fxFingerprint: 'a'.repeat(64), intentFingerprint: 'b'.repeat(64),
            currencyCode: 'EUR', nativeAmount: 80, accountingUsd: 100 })),
        reviewBuyerProformaV2: async request => {
            calls.proformaReviews.push(JSON.stringify(request));
            return { fxFingerprint: 'c'.repeat(64), intentFingerprint: 'd'.repeat(64),
                currencyCode: 'HKD', nativeAmount: 780, accountingUsd: 100 };
        },
        recordBuyerProformaV2: async request => {
            calls.proformaRecords.push(JSON.stringify(request));
            return record ? record() : { state: 'recorded', invoiceId: 'proforma' };
        },
        loadInvoiceDraft: loadDraft || (async () => null),
        saveInvoiceDraft: async request => {
            calls.savedDrafts.push(request);
            return saveDraft ? saveDraft(request) : { payload: request.payload, revision: 1 };
        },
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
        buyerV2ProformaAvailable: true,
        stem: { Delivery_Date__c: '2026-11-30', Invoice_Due_Date__c: '2026-12-31' },
        closeModal() { this.invoiceFormLoadSequence++; } });
    form.openBuyerV2('synthetic-stem', ['line-a', 'line-b'], versioned);
    return { form, calls };
}

function setDate(form, value) {
    form.handleBuyerV2Date({ target: { dataset: { field: 'invoiceDate' }, value } });
}

test('native proforma date changes enable Review and clearing the date disables it', async () => {
    const { form, calls } = fixture({ versioned: false });
    form.buyerV2Proforma = true;
    assert.equal(form.buyerV2ReviewDisabled, true);
    setDate(form, '2026-12-10');
    assert.equal(form.buyerV2ReviewDisabled, false);
    await form.handleReviewBuyerV2();
    assert.equal(JSON.parse(calls.proformaReviews[0]).invoiceDate, '2026-12-10');
    setDate(form, '');
    assert.equal(form.buyerV2Dates.invoiceDate, null);
    assert.equal(form.buyerV2Review, null);
    assert.equal(form.buyerV2ReviewDisabled, true);
});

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

test('a missing-rate buyer draft survives a new modal session and still needs a fresh review', async () => {
    const missing = fixture({ review: async () => ({ accountingUsd: null }) });
    await missing.form.loadBuyerV2Draft(1);
    setDate(missing.form, '2026-12-01');
    await missing.form.handleReviewBuyerV2();
    assert.equal(missing.form.buyerV2RateMissing, true);
    await missing.form.handleSaveBuyerV2Draft();
    assert.equal(missing.calls.savedDrafts.length, 1);
    assert.equal(missing.calls.records.length, 0);
    assert.equal(missing.calls.savedDrafts[0].expectedRevision, null);
    const restored = fixture({ loadDraft: async () => ({ payload: missing.calls.savedDrafts[0].payload, revision: 1 }) });
    await restored.form.loadBuyerV2Draft(1);
    assert.equal(restored.form.buyerV2Dates.invoiceDate, '2026-12-01');
    assert.equal(restored.form.buyerV2ActionDisabled, true);
    await restored.form.handleSaveBuyerV2Draft();
    assert.equal(restored.calls.savedDrafts[0].expectedRevision, 1);
    await restored.form.handleReviewBuyerV2();
    assert.equal(restored.form.buyerV2ActionDisabled, false);
});

test('late buyer draft reads do not overwrite the reopened form', async () => {
    let finish;
    const stale = fixture({ loadDraft: () => new Promise(resolve => { finish = resolve; }) });
    const pending = stale.form.loadBuyerV2Draft(1);
    stale.form.closeModal();
    stale.form.openBuyerV2('another-stem', ['new-line']);
    finish({ payload: JSON.stringify({ invoiceDate: '2026-12-01' }), revision: 1 });
    await pending;
    assert.equal(stale.form.buyerV2Dates.stemId, 'another-stem');
    assert.equal(stale.form.buyerV2Dates.invoiceDate, null);
    assert.equal(stale.form.buyerV2DraftRevision, null);
});

test('the buyer form reviews either a full-value proforma or paired deposit terms', async () => {
    const { form, calls } = fixture();
    form.isFinalInvoiceBlocked = true;
    form.handleBuyerV2Proforma({ target: { checked: true } });
    setDate(form, '2026-12-01');
    await form.handleReviewBuyerV2();
    const fullValue = JSON.parse(calls.proformaReviews[0]);
    assert.equal(fullValue.depositNative, null);
    assert.equal(fullValue.depositDueDate, null);
    assert.equal(form.buyerV2ActionDisabled, false);

    form.handleBuyerV2Deposit({ target: { dataset: { field: 'depositNative' }, value: '80.50' } });
    assert.equal(form.buyerV2ReviewDisabled, true);
    assert.equal(form.buyerV2ActionDisabled, true);
    form.handleBuyerV2Deposit({ target: { dataset: { field: 'depositDueDate' }, value: '2026-12-07' } });
    await form.handleReviewBuyerV2();
    const deposit = JSON.parse(calls.proformaReviews[1]);
    assert.equal(deposit.depositNative, '80.50');
    assert.equal(deposit.depositDueDate, '2026-12-07');
    assert.equal(form.buyerV2ActionDisabled, false);
    assert.equal(form.buyerV2CanSaveDraft, false);
});

test('ordinary USD uses its existing final form and can review a proforma without switching the trade side', async () => {
    const { form, calls } = fixture({ versioned: false });
    assert.equal(form.usesReviewedBuyerForm, false);
    assert.equal(form.buyerV2CanChooseProforma, true);
    form.handleBuyerV2Proforma({ target: { checked: true } });
    setDate(form, '2026-12-01');
    await form.handleReviewBuyerV2();
    assert.equal(form.usesReviewedBuyerForm, true);
    assert.equal(calls.proformaReviews.length, 1);
    form.handleBuyerV2Proforma({ target: { checked: false } });
    assert.equal(form.usesReviewedBuyerForm, false);
    assert.equal(form.buyerV2Review, null);
});

test('a lost proforma PDF response recovers the original document with the same deposit and intent', async () => {
    const storage = new Map();
    const first = fixture({ storage, attach: () => { throw new Error('PDF response lost'); } });
    first.form.handleBuyerV2Proforma({ target: { checked: true } });
    setDate(first.form, '2026-12-01');
    first.form.handleBuyerV2Deposit({ target: { dataset: { field: 'depositNative' }, value: '80.50' } });
    first.form.handleBuyerV2Deposit({ target: { dataset: { field: 'depositDueDate' }, value: '2026-12-07' } });
    await first.form.handleReviewBuyerV2();
    await first.form.handleIssueBuyerV2();
    assert.deepEqual(first.calls.attachments, ['proforma']);
    assert.equal(storage.size, 1);

    const retry = fixture({ storage });
    assert.equal(retry.form.buyerV2DatesLocked, true);
    assert.equal(retry.form.buyerV2ActionLabel, 'Recover proforma and PDF');
    await retry.form.handleIssueBuyerV2();
    assert.deepEqual(retry.calls.proformaRecords, first.calls.proformaRecords);
    assert.deepEqual(retry.calls.attachments, ['proforma']);
    assert.equal(retry.calls.records.length, 0);
    assert.equal(storage.size, 0);
});


test('existing reviewed proforma blocks duplicate review and recording and can finish its PDF', async () => {
    const saved = { invoiceId: 'existing', name: 'P-1', fileUrl: null };
    const { form, calls } = fixture({ savedProforma: saved });
    form.buyerV2Proforma = true;
    setDate(form, '2026-12-01');
    await form.handleReviewBuyerV2();
    assert.equal(form.savedBuyerProforma.invoiceId, 'existing');
    assert.equal(form.buyerV2ActionDisabled, true);
    await form.handleIssueBuyerV2();
    assert.equal(calls.proformaRecords.length, 0);
    await form.handleFinishSavedProformaPdf();
    assert.deepEqual(calls.attachments, ['existing']);
});

test('STEM row actions keep protected proformas out of legacy mutation paths', () => {
    const stemSource = readFileSync(new URL('../force-app/main/default/lwc/fcbStemProcessing/fcbStemProcessing.js', import.meta.url), 'utf8');
    assert.doesNotMatch(stemSource.slice(stemSource.indexOf('const INVOICE_COLS'), stemSource.indexOf('const PROFORMA_INVOICE_LABEL')), /fieldName:\s*['"]Deprecated__c['"]/);
    const start = stemSource.indexOf('  applyInvoiceActions() {');
    const end = stemSource.indexOf('\n  wiredInvoices', start);
    const Table = runInNewContext(`(class InvoiceTable { ${stemSource.slice(start, end)} })`);
    const table = Object.assign(new Table(), {
        invoiceRows: [
            { Id: 'reviewed-unsent', Proforma__c: true, Sent__c: false, Deprecated__c: false },
            { Id: 'reviewed-sent', Proforma__c: true, Sent__c: true, Deprecated__c: false },
            { Id: 'legacy', Proforma__c: false, Deprecated__c: false },
            { Id: 'deprecated', Proforma__c: false, Deprecated__c: true },
            { Id: 'legacy-proforma', Proforma__c: true, Deprecated__c: false },
        ],
    });
    const actionNames = () => Array.from(table.invoices, invoice => Array.from(invoice.invoiceActions, action => action.name));
    table.applyInvoiceActions();
    assert.deepEqual(actionNames(), [['viewRow'], ['viewRow'], ['viewRow'], ['viewRow'], ['viewRow']]);
    assert.deepEqual(Array.from(table.invoices, row => row.documentStatus), ['Checking status', 'Checking status', 'Checking status', 'Deprecated', 'Checking status']);
    table.reviewedProformaIds = new Set(['reviewed-unsent', 'reviewed-sent']);
    table.applyInvoiceActions();
    assert.deepEqual(actionNames(), [['viewRow', 'deleteProforma'], ['viewRow'], ['viewRow', 'toggleDeprecated', 'delete'], ['viewRow', 'toggleDeprecated', 'delete'], ['viewRow', 'toggleDeprecated', 'delete']]);
    assert.deepEqual(Array.from(table.invoices, row => row.documentStatus), ['Reviewed proforma', 'Reviewed proforma', 'Invoice', 'Deprecated', 'Proforma']);
});
