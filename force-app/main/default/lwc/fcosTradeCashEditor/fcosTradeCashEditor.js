import { api, LightningElement } from 'lwc';
import { CloseActionScreenEvent } from 'lightning/actions';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import entryContext from '@salesforce/apex/FcosTradeCashService.entryContext';
import previewCash from '@salesforce/apex/FcosTradeCashService.previewCash';
import recordCash from '@salesforce/apex/FcosTradeCashService.recordCash';
import cashPosition from '@salesforce/apex/FcosTradeCashService.cashPosition';
import previewAllocation from '@salesforce/apex/FcosTradeCashService.previewAllocation';
import allocate from '@salesforce/apex/FcosTradeCashService.allocate';
import previewReversal from '@salesforce/apex/FcosTradeCashService.previewReversal';
import reverseAllocation from '@salesforce/apex/FcosTradeCashService.reverseAllocation';
import invoiceCashOptions from '@salesforce/apex/FcosTradeCashService.invoiceCashOptions';
import invoiceCashReport from '@salesforce/apex/FcosTradeCashService.invoiceCashReport';
import previewV2CashForEditor from '@salesforce/apex/FcosTradeCashService.previewV2CashForEditor';
import recordV2CashForEditor from '@salesforce/apex/FcosTradeCashService.recordV2CashForEditor';
import reportedV2CashEvents from '@salesforce/apex/FcosTradeCashService.reportedV2CashEvents';
import previewV2CompletionForEditor from '@salesforce/apex/FcosTradeCashService.previewV2CompletionForEditor';
import completeV2CashForEditor from '@salesforce/apex/FcosTradeCashService.completeV2CashForEditor';

const MODE_OPTIONS = [
    { label: 'Record actual cash', value: 'payment' },
    { label: 'Refund unallocated cash', value: 'refund' },
    { label: 'Apply cash to a final invoice', value: 'allocation' },
];
const BANK_CURRENCY_OPTIONS = [
    { label: 'USD bank account', value: 'USD' },
    { label: 'HKD bank account', value: 'HKD' },
];

function message(error) {
    return error?.body?.message || error?.message || 'The native cash review could not be completed.';
}

function money(value, currency = 'USD') {
    if (value == null || value === '' || !Number.isFinite(Number(value))) return '—';
    return new Intl.NumberFormat('en-HK', {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(Number(value));
}

function eventCurrency(row) {
    return row?.Currency__c || 'USD';
}

function eventNative(row) {
    return eventCurrency(row) === 'HKD' ? row?.Cash_HKD_Amount__c : row?.Cash_USD_Amount__c;
}

function allocationNative(row) {
    return row?.Currency__c === 'HKD' ? row?.Allocated_HKD__c : row?.Allocated_Cash_USD__c;
}

function inputValue(event) {
    return event.detail?.value ?? event.target?.value ?? '';
}

export default class FcosTradeCashEditor extends LightningElement {
    _recordId;
    context;
    mode = 'payment';
    selectedSideId = '';
    selectedCashId = '';
    selectedInvoiceId = '';
    selectedAllocationId = '';
    nativeAmount = '';
    paymentDate = '';
    bankName = '';
    bankCurrencyCode = '';
    bankNativeAmount = '';
    bankEvidence = '';
    reference = '';
    position;
    v2Events;
    invoiceReport;
    invoiceReportEvents;
    invoiceReportError;
    invoiceChoices = [];
    selectedReportInvoiceId;
    invoiceReportSequence = 0;
    completionReview;
    cashReview;
    allocationReview;
    reversalFingerprint;
    reviewedCashRequestJson;
    pendingCashOperationId;
    pendingAllocationOperationId;
    pendingReversalOperationId;
    error;
    isLoading = false;
    isSaving = false;
    contextSequence = 0;
    positionSequence = 0;
    reportSequence = 0;
    completionSequence = 0;

    @api
    set recordId(value) {
        if (value === this._recordId) return;
        ++this.contextSequence;
        ++this.positionSequence;
        this.clearV2Report();
        this.context = undefined;
        this.invoiceReport = undefined;
        this.invoiceReportEvents = undefined;
        this.invoiceChoices = [];
        this.selectedReportInvoiceId = undefined;
        this.invoiceReportError = undefined;
        this.position = undefined;
        this.selectedSideId = '';
        this.selectedCashId = '';
        this.selectedInvoiceId = '';
        this.resetReviews();
        this._recordId = value;
        if (value) this.loadContext();
        else this.isLoading = false;
    }

    get recordId() {
        return this._recordId;
    }

    get modeOptions() {
        if (this.context?.staffPaymentEntryEnabled) {
            const existing = { label: 'Review existing payment valuations', value: 'history' };
            return this.context.legacyCashEnabled === false ? [existing]
                : [existing, ...MODE_OPTIONS.filter(option => option.value !== 'payment')];
        }
        return this.context?.legacyCashEnabled === false
            ? MODE_OPTIONS.filter(option => option.value === 'payment')
            : MODE_OPTIONS;
    }

    get bankCurrencyOptions() {
        if (this.isV2Payment) return [{ label: `${this.selectedSide.currencyCode} bank account`, value: this.selectedSide.currencyCode }];
        return BANK_CURRENCY_OPTIONS;
    }

    get bankOptions() {
        return this.context?.banks || [];
    }

    get sideOptions() {
        return (this.context?.sides || []).map((side) => ({
            label: side.needsConfirmation ? `${side.label} — confirm currency first` : side.label,
            value: side.value,
            disabled: Boolean(side.needsConfirmation),
        }));
    }

    get cashOptions() {
        return (this.context?.events || [])
            .filter((row) => row.Kind__c === 'Payment')
            .map((row) => ({
                value: row.Id,
                label: `${row.Reference__c || row.Name || 'Cash'} — ${row.Direction__c} ${money(eventNative(row), eventCurrency(row))} on ${row.Payment_Date__c}`,
            }));
    }

    get invoiceOptions() {
        const selected = this.selectedCashEvent;
        return (this.context?.invoices || [])
            .filter((row) => !selected || (row.Supplier__c ? 'Buy' : 'Sell') === selected.Direction__c
                && row.Document_Currency__c === selected.Currency__c)
            .map((row) => ({ value: row.Id,
                label: `${row.Supplier__c ? 'Supplier' : 'Buyer'}: ${row.Name} — ${row.Document_Currency__c}` }));
    }

    get selectedSide() {
        return (this.context?.sides || []).find((side) => side.value === this.selectedSideId);
    }

    get selectedCashEvent() {
        return (this.context?.events || []).find((row) => row.Id === this.selectedCashId);
    }

    get selectedAllocation() {
        return (this.position?.allocations || []).find((row) => row.Id === this.selectedAllocationId);
    }

    get showPayment() {
        return this.mode === 'payment' || this.mode === 'history';
    }

    get showPaymentInputs() {
        return this.mode === 'refund' || (this.mode === 'payment' && !this.context?.staffPaymentEntryEnabled);
    }

    get isV2Payment() {
        return this.showPayment && Boolean(this.selectedSide?.valuationV2);
    }

    get showReference() { return !this.isV2Payment; }
    get cashReviewV2Status() { return this.cashReview?.pending ? 'Pending approved payment-date rate' : 'Valued'; }

    get v2ReportRows() {
        return (this.v2Events || []).map((row) => ({ ...row,
            nativeDisplay: money(row.nativeAmount, row.currencyCode),
            usdDisplay: row.valuationStatus === 'Pending' ? 'USD pending' : money(row.cashUsd, 'USD'),
            canComplete: row.valuationStatus === 'Pending',
        }));
    }

    get v2CashTotalIncomplete() {
        return (this.v2Events || []).some(row => row.valuationStatus === 'Pending');
    }

    get hasV2ReportRows() { return this.v2ReportRows.length > 0; }
    get showCompletionReview() { return Boolean(this.completionReview); }
    get completionNative() { return money(this.completionReview?.nativeAmount, this.completionReview?.currencyCode); }
    get completionUsd() { return money(this.completionReview?.cashUsd, 'USD'); }
    get completionDisabled() { return this.controlsDisabled || !this.completionReview?.fingerprint || this.completionReview?.pending; }
    get completionStatus() { return this.completionReview?.pending ? 'No approved rate covers the payment date.' : 'Approved rate found'; }

    get showRefund() {
        return this.mode === 'refund';
    }

    get showAllocation() {
        return this.mode === 'allocation';
    }

    get showCashForm() {
        return Boolean(this.context) && (this.showPayment || this.showRefund);
    }

    get showPosition() {
        return Boolean(this.position && this.selectedCashEvent);
    }

    get showCashReview() {
        return Boolean(this.cashReview);
    }

    get showAllocationReview() {
        return Boolean(this.allocationReview);
    }

    get showReversalReview() {
        return Boolean(this.reversalFingerprint && this.selectedAllocation);
    }

    get controlsDisabled() {
        return !this.context || this.isLoading || this.isSaving;
    }

    get cashCommitDisabled() {
        return this.controlsDisabled || !this.cashReview || !this.reviewedCashRequestJson;
    }

    get allocationCommitDisabled() {
        return this.controlsDisabled || !this.allocationReview;
    }

    get reversalCommitDisabled() {
        return this.controlsDisabled || !this.reversalFingerprint;
    }

    get cashNativeLabel() {
        const currency = this.cashReview?.currencyCode || this.selectedSide?.currencyCode || this.selectedCashEvent?.Currency__c;
        return currency ? `${currency} cash amount` : 'Native cash amount';
    }

    get allocationNativeLabel() {
        const currency = this.selectedCashEvent?.Currency__c;
        return currency ? `${currency} amount to apply` : 'Native amount to apply';
    }

    get cashReviewNative() {
        return money(this.cashReview?.nativeAmount, this.cashReview?.currencyCode);
    }

    get cashReviewUsd() {
        return money(this.cashReview?.cashUsd, 'USD');
    }

    get cashReviewOriginalUsd() {
        return money(this.cashReview?.originalCarryingUsd, 'USD');
    }

    get cashReviewSettlementFx() {
        return money(this.cashReview?.settlementFxUsd, 'USD');
    }

    get cashReviewRate() {
        if (!this.cashReview) return '—';
        return this.cashReview.currencyCode === 'USD'
            ? 'USD organisation base currency'
            : `${this.cashReview.rate} HKD per USD · ${this.cashReview.rateId} · effective ${this.cashReview.effectiveAt}`;
    }

    get selectedEventNative() {
        return money(eventNative(this.selectedCashEvent), eventCurrency(this.selectedCashEvent));
    }

    get selectedEventUsd() {
        return money(this.selectedCashEvent?.Cash_USD_Amount__c, 'USD');
    }

    get selectedEventRate() {
        if (!this.selectedCashEvent) return '—';
        return this.selectedCashEvent.Currency__c === 'USD'
            ? 'USD organisation base currency'
            : `${this.selectedCashEvent.FX_Rate__c} HKD per USD · ${this.selectedCashEvent.FX_Revision__c} · effective ${this.selectedCashEvent.FX_Effective_At__c}`;
    }

    get positionNative() {
        return money(this.position?.nativeRemaining, eventCurrency(this.selectedCashEvent));
    }

    get positionUsd() {
        return money(this.position?.cashUsdRemaining, 'USD');
    }

    get positionBank() {
        return money(this.position?.bankRemaining, this.selectedCashEvent?.Bank_Currency__c || eventCurrency(this.selectedCashEvent));
    }

    get allocationCashUsd() {
        return money(this.allocationReview?.cashUsd, 'USD');
    }

    get allocationCarryingUsd() {
        return money(this.allocationReview?.carryingUsd, 'USD');
    }

    get allocationSettlementFx() {
        return money(this.allocationReview?.settlementFxUsd, 'USD');
    }

    get allocationBankAmount() {
        return money(this.allocationReview?.bankAmount,
            this.selectedCashEvent?.Bank_Currency__c || this.allocationReview?.currencyCode);
    }

    get allocationNativeReviewed() {
        return money(this.allocationReview?.nativeAmount, this.allocationReview?.currencyCode);
    }

    get allocationAvailableCash() {
        return money(this.allocationReview?.availableCashNative, this.allocationReview?.currencyCode);
    }

    get allocationInvoiceRemaining() {
        return money(this.allocationReview?.invoiceRemainingNative, this.allocationReview?.currencyCode);
    }

    get allocationRows() {
        const rows = this.position?.allocations || [];
        const reversed = new Set(rows.filter((row) => row.Kind__c === 'Reversal').map((row) => row.Reverses_Allocation__c));
        return rows.map((row) => ({
            id: row.Id,
            name: row.Name || row.Id,
            kind: row.Kind__c,
            amount: money(allocationNative(row), row.Currency__c),
            cashUsd: money(row.Allocated_Cash_USD__c, 'USD'),
            carryingUsd: money(row.Invoice_Carrying_USD__c, 'USD'),
            settlementFx: money(row.Settlement_FX_USD__c, 'USD'),
            date: row.Allocation_Date__c,
            invoice: row.Buyer_Invoice__r?.Name || row.Supplier_Invoice__r?.Name || row.Buyer_Invoice__c || row.Supplier_Invoice__c,
            canReverse: row.Kind__c === 'Applied' && !reversed.has(row.Id),
        }));
    }

    get refundRows() {
        return (this.position?.refunds || []).map((row) => ({
            id: row.Id,
            amount: money(eventNative(row), row.Currency__c),
            cashUsd: money(row.Cash_USD_Amount__c, 'USD'),
            settlementFx: money(row.Settlement_FX_USD__c, 'USD'),
            date: row.Payment_Date__c,
            bank: row.Bank__c,
            bankAmount: money(row.Bank_Native_Amount__c, row.Bank_Currency__c),
        }));
    }

    get hasAllocationRows() {
        return this.allocationRows.length > 0;
    }

    get hasRefundRows() {
        return this.refundRows.length > 0;
    }

    get reversalAmount() {
        return money(allocationNative(this.selectedAllocation), this.selectedAllocation?.Currency__c);
    }

    get invoiceReportRows() {
        return (this.invoiceReport?.cashLines || []).map(row => ({
            ...row,
            nativeDisplay: money(row.nativeAmount, this.invoiceReport.invoiceCurrencyCode),
            usdDisplay: row.pending ? 'USD pending' : money(row.cashUsd, 'USD'),
        }));
    }

    get invoiceCashUsdDisplay() {
        return this.invoiceReport?.pending ? 'Incomplete · approved rate pending' : money(this.invoiceReport?.cashUsdTotal, 'USD');
    }

    get invoiceCarryingUsdDisplay() {
        return money(this.invoiceReport?.invoiceUsdAmount, 'USD');
    }

    get hasInvoiceChoices() { return this.invoiceChoices.length > 0; }

    async loadInvoiceChoices(context, sequence) {
        try {
            const choices = await invoiceCashOptions({ stemId: context.stemId });
            if (sequence === this.contextSequence) this.invoiceChoices = choices;
        } catch (error) {
            if (sequence === this.contextSequence) this.invoiceReportError = message(error);
        }
    }

    selectInvoice(event) {
        const next = event.detail.value;
        if (next === this.selectedReportInvoiceId || !this.invoiceChoices.some(choice => choice.value === next)) return;
        this.selectedReportInvoiceId = next;
        this.invoiceReport = undefined;
        this.invoiceReportEvents = undefined;
        this.loadInvoiceReport(this.context, this.contextSequence, next);
    }

    async loadInvoiceReport(context, sequence, invoiceId = context.versionedInvoiceId) {
        const reportSequence = ++this.invoiceReportSequence;
        const isCurrent = () => sequence === this.contextSequence && reportSequence === this.invoiceReportSequence;
        this.invoiceReportError = undefined;
        try {
            const [report, events] = await Promise.all([
                invoiceCashReport({ stemId: context.stemId, invoiceId }),
                reportedV2CashEvents({ stemId: context.stemId }),
            ]);
            if (isCurrent()) {
                this.invoiceReport = report;
                this.invoiceReportEvents = events;
            }
        } catch (error) {
            if (isCurrent()) this.invoiceReportError = message(error);
        }
    }

    async handleApplicationSaved() {
        if (this.selectedReportInvoiceId) await this.loadInvoiceReport(this.context, this.contextSequence, this.selectedReportInvoiceId);
    }

    async loadContext() {
        const sequence = ++this.contextSequence;
        this.clearV2Report();
        this.invoiceReport = undefined;
        this.invoiceReportEvents = undefined;
        this.invoiceChoices = [];
        this.selectedReportInvoiceId = undefined;
        this.invoiceReportError = undefined;
        this.isLoading = true;
        this.error = undefined;
        try {
            const result = await entryContext({ recordId: this.recordId });
            if (sequence !== this.contextSequence) return;
            this.context = result;
            if (!this.modeOptions.some(option => option.value === this.mode)) this.mode = this.modeOptions[0].value;
            if (result.versionedInvoiceId) {
                this.selectedReportInvoiceId = result.versionedInvoiceId;
                this.loadInvoiceReport(result, sequence);
            } else if (result.versionedCashEnabled) {
                this.loadInvoiceChoices(result, sequence);
            }
            if (!this.paymentDate) this.paymentDate = result.hongKongDate;
            if (!this.selectedSideId && result.sides?.length === 1 && !result.sides[0].needsConfirmation) {
                this.selectedSideId = result.sides[0].value;
            }
            if (this.isV2Payment) {
                this.bankCurrencyCode = this.selectedSide.currencyCode;
                this.loadV2Report();
            }
        } catch (error) {
            if (sequence === this.contextSequence) this.error = message(error);
        } finally {
            if (sequence === this.contextSequence) this.isLoading = false;
        }
    }

    async loadPosition() {
        if (!this.selectedCashId) {
            this.position = undefined;
            return;
        }
        const sequence = ++this.positionSequence;
        this.isLoading = true;
        this.error = undefined;
        try {
            const result = await cashPosition({ cashEventId: this.selectedCashId });
            if (sequence === this.positionSequence) this.position = result;
        } catch (error) {
            if (sequence === this.positionSequence) {
                this.position = undefined;
                this.error = message(error);
            }
        } finally {
            if (sequence === this.positionSequence) this.isLoading = false;
        }
    }

    resetReviews() {
        this.cashReview = undefined;
        this.allocationReview = undefined;
        this.reversalFingerprint = undefined;
        this.selectedAllocationId = '';
        this.reviewedCashRequestJson = undefined;
        this.pendingCashOperationId = undefined;
        this.pendingAllocationOperationId = undefined;
        this.pendingReversalOperationId = undefined;
        this.error = undefined;
    }

    invalidateCashReview() {
        this.cashReview = undefined;
        this.reviewedCashRequestJson = undefined;
        this.pendingCashOperationId = undefined;
        this.error = undefined;
    }

    invalidateAllocationReview() {
        this.allocationReview = undefined;
        this.pendingAllocationOperationId = undefined;
        this.reversalFingerprint = undefined;
        this.pendingReversalOperationId = undefined;
        this.selectedAllocationId = '';
        this.error = undefined;
    }

    handleModeChange(event) {
        if (!this.modeOptions.some(option => option.value === event.detail.value)) return;
        this.mode = event.detail.value;
        this.selectedCashId = '';
        this.selectedInvoiceId = '';
        this.position = undefined;
        this.clearV2Report();
        this.nativeAmount = '';
        this.resetReviews();
        if (this.isV2Payment) {
            this.bankCurrencyCode = this.selectedSide.currencyCode;
            this.loadV2Report();
        }
    }

    handleSideChange(event) {
        this.selectedSideId = event.detail.value;
        this.bankCurrencyCode = this.isV2Payment ? this.selectedSide.currencyCode : '';
        this.clearV2Report();
        this.invalidateCashReview();
        if (this.isV2Payment) this.loadV2Report();
    }

    async loadV2Report() {
        const sequence = ++this.reportSequence;
        const recordId = this.recordId;
        const stemId = this.context?.stemId;
        const sideId = this.selectedSideId;
        try {
            const rows = await reportedV2CashEvents({ stemId });
            if (sequence === this.reportSequence && recordId === this.recordId && stemId === this.context?.stemId && sideId === this.selectedSideId && this.isV2Payment) this.v2Events = rows;
        } catch (error) {
            if (sequence === this.reportSequence && recordId === this.recordId && stemId === this.context?.stemId && sideId === this.selectedSideId && this.isV2Payment) this.error = message(error);
        }
    }

    clearV2Report() {
        ++this.reportSequence;
        ++this.completionSequence;
        this.v2Events = undefined;
        this.completionReview = undefined;
    }

    async handleReviewCompletion(event) {
        if (this.controlsDisabled) return;
        const eventId = event.currentTarget.dataset.id;
        const stemId = this.context?.stemId;
        const recordId = this.recordId;
        const sequence = ++this.completionSequence;
        this.completionReview = undefined;
        this.error = undefined;
        this.isLoading = true;
        try {
            const review = await previewV2CompletionForEditor({ stemId, eventId });
            if (sequence === this.completionSequence && recordId === this.recordId && stemId === this.context?.stemId && this.isV2Payment) this.completionReview = review;
        } catch (error) {
            if (sequence === this.completionSequence && recordId === this.recordId) this.error = message(error);
        } finally {
            if (sequence === this.completionSequence) this.isLoading = false;
        }
    }

    async handleCompleteCash() {
        if (this.completionDisabled) return;
        const review = this.completionReview;
        const stemId = this.context.stemId;
        const recordId = this.recordId;
        const sequence = this.completionSequence;
        this.isSaving = true;
        this.error = undefined;
        try {
            await completeV2CashForEditor({ stemId, eventId: review.eventId, reviewedFingerprint: review.fingerprint });
            if (sequence === this.completionSequence && recordId === this.recordId && stemId === this.context?.stemId) {
                this.completionReview = undefined;
                this.toast('Cash valuation completed', 'The original payment-date valuation was recorded.');
                await this.loadV2Report();
                if (sequence === this.completionSequence && recordId === this.recordId && this.context?.stemId === stemId) {
                    await this.handleApplicationSaved();
                }
            }
        } catch (error) {
            if (sequence === this.completionSequence && recordId === this.recordId) this.error = `${message(error)} Retry this unchanged review to recover the same completion safely.`;
        } finally {
            this.isSaving = false;
        }
    }

    handleCashChange(event) {
        this.selectedCashId = event.detail.value;
        this.selectedInvoiceId = '';
        this.nativeAmount = '';
        this.resetReviews();
        this.loadPosition();
    }

    handleInvoiceChange(event) {
        this.selectedInvoiceId = event.detail.value;
        this.invalidateAllocationReview();
    }

    handleNativeChange(event) {
        this.nativeAmount = inputValue(event);
        if (this.showCashForm) this.invalidateCashReview();
        else this.invalidateAllocationReview();
    }

    handlePaymentDateChange(event) {
        this.paymentDate = inputValue(event);
        this.invalidateCashReview();
    }

    handleBankChange(event) {
        this.bankName = event.detail.value;
        this.invalidateCashReview();
    }

    handleBankCurrencyChange(event) {
        this.bankCurrencyCode = event.detail.value;
        this.invalidateCashReview();
    }

    handleBankAmountChange(event) {
        this.bankNativeAmount = inputValue(event);
        this.invalidateCashReview();
    }

    handleBankEvidenceChange(event) {
        this.bankEvidence = inputValue(event);
        this.invalidateCashReview();
    }

    handleReferenceChange(event) {
        this.reference = inputValue(event);
        this.invalidateCashReview();
    }

    validate(selector) {
        return [...this.template.querySelectorAll(selector)].every((control) => {
            control.reportValidity();
            return control.checkValidity();
        });
    }

    cashRequest() {
        if (this.isV2Payment) return {
            anchorId: this.selectedSide.tradeRecordId, direction: this.selectedSide.direction,
            nativeAmount: this.nativeAmount, paymentDate: this.paymentDate, bankName: this.bankName,
            bankCurrencyCode: this.bankCurrencyCode, bankNativeAmount: this.bankNativeAmount,
            bankEvidence: this.bankEvidence,
        };
        const refund = this.showRefund;
        return {
            tradeRecordId: refund ? null : this.selectedSide?.tradeRecordId,
            direction: refund ? this.selectedCashEvent?.Direction__c : this.selectedSide?.direction,
            proformaId: null,
            originalCashId: refund ? this.selectedCashId : null,
            kind: refund ? 'Refund' : 'Payment',
            nativeAmount: this.nativeAmount,
            paymentDate: this.paymentDate,
            reviewedRateId: null,
            bankName: this.bankName,
            bankCurrencyCode: this.bankCurrencyCode,
            bankNativeAmount: this.bankNativeAmount,
            bankEvidence: this.bankEvidence,
            reference: this.reference || null,
        };
    }

    async handlePreviewCash() {
        if (!this.showPaymentInputs || this.controlsDisabled || !this.validate('.cash-input')) return;
        if (this.showPayment && !this.selectedSide) {
            this.error = 'Select a confirmed trading side.';
            return;
        }
        if (this.showRefund && !this.selectedCashEvent) {
            this.error = 'Select the original cash event to refund.';
            return;
        }
        const requestJson = JSON.stringify(this.cashRequest());
        this.isLoading = true;
        this.error = undefined;
        try {
            this.cashReview = this.isV2Payment ? await previewV2CashForEditor({ requestJson }) : await previewCash({ requestJson });
            this.reviewedCashRequestJson = requestJson;
            this.pendingCashOperationId = undefined;
        } catch (error) {
            this.cashReview = undefined;
            this.reviewedCashRequestJson = undefined;
            this.error = message(error);
        } finally {
            this.isLoading = false;
        }
    }

    async handleRecordCash() {
        if (!this.showPaymentInputs || this.cashCommitDisabled) return;
        this.isSaving = true;
        this.error = undefined;
        if (!this.pendingCashOperationId) this.pendingCashOperationId = crypto.randomUUID();
        try {
            const originalCashId = this.showRefund ? this.selectedCashId : null;
            const args = { requestJson: this.reviewedCashRequestJson,
                reviewedFingerprint: this.cashReview.fingerprint, operationId: this.pendingCashOperationId };
            const eventId = this.isV2Payment ? await recordV2CashForEditor(args) : await recordCash(args);
            this.toast(this.showRefund ? 'Cash refund recorded' : 'Actual cash recorded', `Cash event ${eventId} was recorded.`);
            await this.afterCashMutation(originalCashId);
        } catch (error) {
            this.error = `${message(error)} Retry this unchanged reviewed request to recover the same operation safely.`;
        } finally {
            this.isSaving = false;
        }
    }

    async handlePreviewAllocation() {
        if (this.controlsDisabled || !this.validate('.allocation-input') || !this.selectedCashEvent) return;
        this.isLoading = true;
        this.error = undefined;
        try {
            this.allocationReview = await previewAllocation({ cashEventId: this.selectedCashId,
                invoiceId: this.selectedInvoiceId, nativeAmount: this.nativeAmount });
            this.pendingAllocationOperationId = undefined;
        } catch (error) {
            this.allocationReview = undefined;
            this.error = message(error);
        } finally {
            this.isLoading = false;
        }
    }

    async handleAllocate() {
        if (this.allocationCommitDisabled) return;
        this.isSaving = true;
        this.error = undefined;
        if (!this.pendingAllocationOperationId) this.pendingAllocationOperationId = crypto.randomUUID();
        try {
            const allocationId = await allocate({ cashEventId: this.selectedCashId, invoiceId: this.selectedInvoiceId,
                nativeAmount: this.nativeAmount, reviewedFingerprint: this.allocationReview.fingerprint,
                operationId: this.pendingAllocationOperationId });
            this.toast('Cash applied', `Allocation ${allocationId} was recorded against the final invoice.`);
            this.allocationReview = undefined;
            this.pendingAllocationOperationId = undefined;
            this.nativeAmount = '';
            await this.loadContext();
            await this.loadPosition();
        } catch (error) {
            this.error = `${message(error)} Retry this unchanged reviewed allocation to recover the same operation safely.`;
        } finally {
            this.isSaving = false;
        }
    }

    async handlePreviewReversal(event) {
        if (this.controlsDisabled) return;
        this.selectedAllocationId = event.currentTarget.dataset.id;
        this.reversalFingerprint = undefined;
        this.pendingReversalOperationId = undefined;
        this.isLoading = true;
        this.error = undefined;
        try {
            this.reversalFingerprint = await previewReversal({ allocationId: this.selectedAllocationId });
        } catch (error) {
            this.selectedAllocationId = '';
            this.error = message(error);
        } finally {
            this.isLoading = false;
        }
    }

    async handleReverseAllocation() {
        if (this.reversalCommitDisabled) return;
        this.isSaving = true;
        this.error = undefined;
        if (!this.pendingReversalOperationId) this.pendingReversalOperationId = crypto.randomUUID();
        try {
            const reversalId = await reverseAllocation({ allocationId: this.selectedAllocationId,
                reviewedFingerprint: this.reversalFingerprint, operationId: this.pendingReversalOperationId });
            this.toast('Application reversed', `Reversal ${reversalId} restored the cash to the on-account balance.`);
            this.reversalFingerprint = undefined;
            this.pendingReversalOperationId = undefined;
            this.selectedAllocationId = '';
            await this.loadContext();
            await this.loadPosition();
        } catch (error) {
            this.error = `${message(error)} Retry this unchanged reviewed reversal to recover the same operation safely.`;
        } finally {
            this.isSaving = false;
        }
    }

    async afterCashMutation(originalCashId) {
        this.pendingCashOperationId = undefined;
        this.cashReview = undefined;
        this.reviewedCashRequestJson = undefined;
        this.nativeAmount = '';
        this.bankNativeAmount = '';
        this.bankEvidence = '';
        this.reference = '';
        await this.loadContext();
        if (originalCashId) {
            this.selectedCashId = originalCashId;
            await this.loadPosition();
        }
    }

    toast(title, toastMessage) {
        this.dispatchEvent(new ShowToastEvent({ title, message: toastMessage, variant: 'success' }));
    }

    handleClose() {
        if (!this.isSaving) this.dispatchEvent(new CloseActionScreenEvent());
    }
}
