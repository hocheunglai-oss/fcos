import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const url = new URL('../force-app/main/default/lwc/fcosTradeCashEditor/fcosTradeCashEditor.js', import.meta.url);
const source = readFileSync(url, 'utf8');
const reporting = source.slice(source.indexOf('    async loadV2Report('), source.indexOf('    handleCashChange('));
const request = source.slice(source.indexOf('    cashRequest('), source.indexOf('    async handlePreviewCash('));
const refreshInvoiceReport = source.slice(source.indexOf('    async handleApplicationSaved('), source.indexOf('    async loadContext('));

test('V2-only cash entry offers the cash form without legacy allocation and refund modes', () => {
    const options = source.slice(source.indexOf('const MODE_OPTIONS'), source.indexOf('const BANK_CURRENCY_OPTIONS'));
    const getter = source.slice(source.indexOf('    get modeOptions('), source.indexOf('    get bankCurrencyOptions('));
    const Cash = runInNewContext(options + '(class Cash {' + getter + '})');
    const cash = new Cash();
    cash.context = { legacyCashEnabled: false, versionedCashEnabled: true };
    assert.deepEqual(Array.from(cash.modeOptions, option => option.value), ['payment']);
    cash.context = { legacyCashEnabled: true, versionedCashEnabled: false };
    assert.deepEqual(Array.from(cash.modeOptions, option => option.value), ['payment', 'refund', 'allocation']);
    cash.context.staffPaymentEntryEnabled = true;
    assert.deepEqual(Array.from(cash.modeOptions, option => option.value), ['history', 'refund', 'allocation']);
    cash.context.legacyCashEnabled = false;
    assert.deepEqual(Array.from(cash.modeOptions, option => option.value), ['history']);
});

test('the cash form waits for the Lightning record context before rendering date fields', () => {
    const visibility = source.slice(source.indexOf('    get showPayment('), source.indexOf('    get cashCommitDisabled('));
    const Cash = runInNewContext('(class Cash {' + visibility + '})');
    const cash = Object.assign(new Cash(), { mode: 'payment', isLoading: false, isSaving: false });

    assert.equal(cash.showCashForm, false);
    assert.equal(cash.controlsDisabled, true);

    cash.isLoading = true;
    assert.equal(cash.showCashForm, false);
    assert.equal(cash.controlsDisabled, true);

    cash.context = { hongKongDate: '2026-12-01' };
    cash.isLoading = false;
    assert.equal(cash.showCashForm, true);
    assert.equal(cash.controlsDisabled, false);

    cash.context = undefined;
    assert.equal(cash.showCashForm, false);
    assert.equal(cash.controlsDisabled, true);
});

function fixture({ report = async () => [], complete = async () => {} } = {}) {
    const calls = [];
    const Cash = runInNewContext(`(class Cash { ${reporting} ${request} ${refreshInvoiceReport} })`, {
        reportedV2CashEvents: report,
        previewV2CompletionForEditor: async ({ eventId }) => ({ eventId, fingerprint: 'a'.repeat(64), accountingUsd: 100 }),
        completeV2CashForEditor: async args => { calls.push(JSON.stringify(args)); return complete(calls.length); },
        message: error => error.message,
    });
    const cash = Object.assign(new Cash(), {
        isV2Payment: true,
        selectedSideId: 'sell',
        selectedSide: { tradeRecordId: 'line', direction: 'Sell', currencyCode: 'EUR' },
        recordId: 'stem-1',
        context: { stemId: 'stem-1' },
        reportSequence: 0,
        completionSequence: 0,
        paymentDate: '2026-11-30',
        bankName: 'Synthetic bank',
        bankCurrencyCode: 'EUR',
        nativeAmount: '80.00',
        bankNativeAmount: '80.00',
        bankEvidence: 'synthetic-proof',
        toast() {},
    });
    return { cash, calls };
}

test('v2 capture binds the original amount, currency, bank evidence and actual payment date', () => {
    const { cash } = fixture();
    assert.deepEqual(JSON.parse(JSON.stringify(cash.cashRequest())), {
        anchorId: 'line',
        direction: 'Sell',
        nativeAmount: '80.00',
        paymentDate: '2026-11-30',
        bankName: 'Synthetic bank',
        bankCurrencyCode: 'EUR',
        bankNativeAmount: '80.00',
        bankEvidence: 'synthetic-proof',
    });
});

test('a late cash report cannot appear on a different STEM', async () => {
    let finishReport;
    const { cash } = fixture({ report: () => new Promise(resolve => { finishReport = resolve; }) });
    const inflight = cash.loadV2Report();
    cash.clearV2Report();
    cash.recordId = 'stem-2';
    cash.context = { stemId: 'stem-2' };
    finishReport([{ eventId: 'original-stem-event' }]);
    await inflight;
    assert.equal(cash.v2Events, undefined);
});

test('completion retries the exact reviewed event after an uncertain response', async () => {
    const { cash, calls } = fixture({ complete: count => {
        if (count === 1) throw new Error('response lost');
    } });
    await cash.handleReviewCompletion({ currentTarget: { dataset: { id: 'cash-event' } } });
    await cash.handleCompleteCash();
    assert.equal(cash.completionReview.eventId, 'cash-event');
    await cash.handleCompleteCash();
    assert.equal(calls[0], calls[1]);
    assert.equal(cash.completionReview, undefined);
});

test('invoice report keeps invoice valuation and payment dates separate and ignores a stale response', async () => {
    let finish;
    const methods = source.slice(source.indexOf('    get invoiceReportRows('), source.indexOf('    async loadContext('));
    const requests = [];
    const Cash = runInNewContext(`(class Cash { ${methods} })`, {
        reportedV2CashEvents: async () => [],
        invoiceCashReport: args => new Promise(resolve => {
            requests.push(args);
            finish = resolve;
        }),
        money: (amount, currency) => `${currency} ${amount}`,
        message: error => error.message,
    });
    const cash = Object.assign(new Cash(), { contextSequence: 1, invoiceReportSequence: 0 });
    const old = cash.loadInvoiceReport({ stemId: 'stem-a', versionedInvoiceId: 'invoice-a' }, 1);
    cash.contextSequence = 2;
    finish({ invoiceUsdAmount: 1000 });
    await old;
    assert.equal(cash.invoiceReport, undefined);
    const current = cash.loadInvoiceReport({ stemId: 'stem-b', versionedInvoiceId: 'invoice-b' }, 2);
    finish({ invoiceUsdAmount: 125, invoiceCurrencyCode: 'EUR', pending: true,
        cashLines: [{ cashDate: '2026-11-26', nativeAmount: 30, cashUsd: 36, pending: false },
            { cashDate: '2026-11-27', nativeAmount: 50, cashUsd: null, pending: true }] });
    await current;
    assert.equal(requests[1].invoiceId, 'invoice-b');
    assert.equal(cash.invoiceCarryingUsdDisplay, 'USD 125');
    assert.match(cash.invoiceCashUsdDisplay, /Incomplete/);
    assert.equal(cash.invoiceReportRows[0].cashDate, '2026-11-26');
    assert.equal(cash.invoiceReportRows[0].usdDisplay, 'USD 36');
    assert.equal(cash.invoiceReportRows[1].usdDisplay, 'USD pending');
});

test('switching invoices on the same STEM ignores the prior invoice response', async () => {
    const methods = source.slice(source.indexOf('    get invoiceReportRows('), source.indexOf('    async loadContext('));
    const pending = new Map();
    const Cash = runInNewContext(`(class Cash { ${methods} })`, {
        reportedV2CashEvents: async () => [],
        invoiceCashReport: ({ invoiceId }) => new Promise(resolve => pending.set(invoiceId, resolve)),
        message: error => error.message,
    });
    const cash = Object.assign(new Cash(), {
        contextSequence: 1, invoiceReportSequence: 0, context: { stemId: 'stem-a' },
        invoiceChoices: [{ value: 'invoice-a' }, { value: 'invoice-b' }],
    });
    cash.selectInvoice({ detail: { value: 'invoice-a' } });
    cash.selectInvoice({ detail: { value: 'invoice-b' } });
    pending.get('invoice-b')({ invoiceUsdAmount: 125 });
    await new Promise(resolve => setImmediate(resolve));
    pending.get('invoice-a')({ invoiceUsdAmount: 200 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cash.selectedReportInvoiceId, 'invoice-b');
    assert.equal(cash.invoiceReport.invoiceUsdAmount, 125);
});

test('legacy allocation controls cannot change the payment-date report target', async () => {
    const reportMethods = source.slice(source.indexOf('    selectInvoice('), source.indexOf('    async loadContext('));
    const legacyMethod = source.slice(source.indexOf('    handleInvoiceChange('), source.indexOf('    handleNativeChange('));
    const requests = [];
    const Cash = runInNewContext(`(class Cash { ${reportMethods} ${legacyMethod} })`, {
        invoiceCashReport: async args => { requests.push(args.invoiceId); return { invoiceId: args.invoiceId }; },
        reportedV2CashEvents: async () => [],
    });
    const cash = Object.assign(new Cash(), {
        context: { stemId: 'stem-a' },
        contextSequence: 1,
        invoiceReportSequence: 0,
        invoiceChoices: [{ value: 'versioned-invoice' }],
        invalidateAllocationReview() {},
    });
    cash.selectInvoice({ detail: { value: 'versioned-invoice' } });
    cash.handleInvoiceChange({ detail: { value: 'legacy-invoice' } });
    assert.equal(cash.selectedInvoiceId, 'legacy-invoice');
    assert.equal(cash.selectedReportInvoiceId, 'versioned-invoice');

    await cash.handleApplicationSaved();

    assert.deepEqual(requests, ['versioned-invoice', 'versioned-invoice']);
    assert.equal(cash.invoiceReport.invoiceId, 'versioned-invoice');
    const template = readFileSync(new URL('fcosTradeCashEditor.html', url), 'utf8');
    assert.match(template, /<c-fcos-trade-invoice-cash-actions[^>]+invoice-id=\{selectedReportInvoiceId\}/);
    assert.match(template, /label="Final invoice" value=\{selectedInvoiceId\}/);
});

test('rate completion refreshes the selected invoice report from a STEM', async () => {
    const { cash } = fixture();
    const requests = [];
    cash.contextSequence = 3;
    cash.selectedReportInvoiceId = 'selected-versioned-invoice';
    cash.loadInvoiceReport = async (context, sequence, invoiceId) => {
        requests.push([context.stemId, sequence, invoiceId]);
    };

    await cash.handleReviewCompletion({ currentTarget: { dataset: { id: 'cash-event' } } });
    await cash.handleCompleteCash();

    assert.deepEqual(requests, [['stem-1', 3, 'selected-versioned-invoice']]);
});
