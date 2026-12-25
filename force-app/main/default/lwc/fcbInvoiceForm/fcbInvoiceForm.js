import getSavedBuyerProformaV2 from "@salesforce/apex/InvoiceController.getSavedBuyerProformaV2";
import { LightningElement , api , track , wire} from 'lwc';
import jsPDF from '@salesforce/resourceUrl/jsPDF';
import {loadScript} from "lightning/platformResourceLoader";
import userId from '@salesforce/user/Id';
import { CurrentPageReference } from 'lightning/navigation';
import jspdfAutotable from '@salesforce/resourceUrl/jspdfAutotable';
import InvoiceHeaderLogo from '@salesforce/resourceUrl/InvoiceHeaderLogo';
import InvoiceRoundChop from '@salesforce/resourceUrl/InvoiceRoundChop';
import InvoiceRoundChopWithSignature from '@salesforce/resourceUrl/InvoiceRoundChopWithSignature';
import getStemInfo from "@salesforce/apex/InvoiceController.getStemInfo";
import getPaymentTerm from "@salesforce/apex/InvoiceController.getPaymentTerm";
import getDBSInfo from "@salesforce/apex/InvoiceController.getDBSInfo";
import getUBSInfo from "@salesforce/apex/InvoiceController.getUBSInfo";
import createInvoice from "@salesforce/apex/InvoiceController.createInvoice";
import createReviewedInvoice from "@salesforce/apex/InvoiceController.createReviewedInvoice";
import saveFinalBuyerInvoicePdf from "@salesforce/apex/InvoiceController.saveFinalBuyerInvoicePdf";
import generateInvoicePDF from "@salesforce/apex/InvoiceController.generateInvoicePDF";
import upsertLastInvoiceForm from "@salesforce/apex/InvoiceController.upsertLastInvoiceForm";
import getBDNBase64Strings from "@salesforce/apex/InvoiceController.getBDNBase64Strings";
import getVariableChargeInvoiceReadiness from "@salesforce/apex/InvoiceController.getVariableChargeInvoiceReadiness";
import getTradeDocument from "@salesforce/apex/InvoiceController.previewTradingDocument";
import buyerUsesInvoiceDateRates from "@salesforce/apex/InvoiceController.buyerUsesInvoiceDateRates";
import reviewBuyerInvoiceV2 from "@salesforce/apex/InvoiceController.reviewBuyerInvoiceV2";
import reviewBuyerProformaV2 from "@salesforce/apex/InvoiceController.reviewBuyerProformaV2";
import recordBuyerProformaV2 from "@salesforce/apex/InvoiceController.recordBuyerProformaV2";
import recordBuyerInvoiceV2 from "@salesforce/apex/InvoiceController.recordBuyerInvoiceV2";
import attachBuyerInvoicePdfV2 from "@salesforce/apex/InvoiceController.attachBuyerInvoicePdfV2";
import loadInvoiceDraft from "@salesforce/apex/FcosTradeDocumentService.loadInvoiceDraft";
import saveInvoiceDraft from "@salesforce/apex/FcosTradeDocumentService.saveInvoiceDraft";
import pdfLib from '@salesforce/resourceUrl/pdfLib';
import { fireEvent } from 'c/pubsub';
import { buildInvoiceVesselText, normalizeInvoiceVesselText } from './invoiceVesselText';
import { buildInvoicePaymentTerm, PARTIAL_CIA_BALANCE_TERM_ERROR, PARTIAL_CIA_FORM_TERM_ERROR } from './invoicePaymentTerms';

export default class FcbInvoiceForm extends LightningElement {
    stemId
    stem;
    products;
    total = {};
    balance;
    attn = {};
    infoText = {};
    vesselText = {};
    buyerName = {};
    todayDate;
    buyerName;
    brokerName;
    address = {};
    @track poVoyageNumber;
    @track poVoyageNumberNeeded = false;
    dbs;
    ubs;
    isModalOpen = false;
    actionExecuted = true;
    proforma = false;
    @track inputs = [];
    @track productInputs = [];
    lastInvoiceForm;
    @track isCreditNote = false;
    @track invoiceNumberLabel;
    isPDFLibLoaded = false;
    @track todayDateLabel;
    selectedProductInputs;
    isProductLineItemExisting;
    @track serviceDeliveryDateValue;

    @track showBalanceRows = false;
    @track variableChargeReadiness;
    invoiceNumber;
    paymentTerm;
    partialCiaPaymentTermInputId;
    formLoadError;
    generationError;
    pdfLibraryError;
    pdfLibraryLoadPromise;
    invoiceFormLoadSequence = 0;
    tradeDocument;
    @track tradeDocumentError;
    buyerV2 = false;
    buyerV2Dates;
    buyerV2Review;
    buyerV2Pending;
    buyerV2StorageKey;

    @wire(CurrentPageReference) pageRef;

    renderedCallback(){
        if (this.pdfLibraryLoadPromise) return;
        this.pdfLibraryLoadPromise = Promise.all([
            loadScript(this, jsPDF).then(() => loadScript(this, jspdfAutotable)),
            loadScript(this, pdfLib)
        ]).then(() => {
            this.isPDFLibLoaded = true;
        }).catch(() => {
            this.pdfLibraryError = 'Invoice PDF tools could not be loaded. Refresh the page before generating an invoice.';
        });
    }

    @api
    async openModal(stemId, products, proforma, isProductLineItemExisting, lastInvoiceForm, managedReadiness = false, proformaOptions = {}) {
        const loadSequence = ++this.invoiceFormLoadSequence;
        let loadingPaymentTerm = false;
        try {
            this.stemId = stemId;
            this.products = products;
            this.isModalOpen = true;
            this.actionExecuted = false;
            this.proforma = proforma;
            this.isCreditNote = products.length > 0 && products.every(product => product.total < 0);
            this.managedReadiness = managedReadiness;
            this.formLoadError = null;
            this.generationError = null;
            this.tradeDocument = undefined;
            this.tradeDocumentError = undefined;
            this.buyerV2 = false;
            this.buyerV2Proforma = false;
            this.buyerV2ProformaAvailable = false;
            this.buyerV2Dates = null;
            this.buyerV2Review = null;
            this.savedBuyerProforma = null;
            this.savedProformaLookupError = null;
            this.buyerV2Pending = null;
            this.buyerV2StorageKey = null;
            this.stem = null;
            this.paymentTerm = null;
            this.partialCiaPaymentTermInputId = null;
            this.inputs = [];
            this.productInputs = [];
            this.balance = null;
            this.showBalanceRows = false;
            this.lastInvoiceForm = lastInvoiceForm || null;
            this.variableChargeReadiness = null;
            this.isProductLineItemExisting = isProductLineItemExisting;
            this.serviceDeliveryDateValue = null;
            this.loadVariableChargeReadiness(loadSequence, stemId);
            const loadedStem = await getStemInfo({stemId});
            if (loadSequence !== this.invoiceFormLoadSequence) return;
            this.stem = loadedStem;
            this.invoiceNumber = this.stem.KeyStem__c;
            this.isCreditNote = products.length > 0 && products.every(product => product.total < 0);
            const lineIds = products.map(product => product.id)
                .filter(id => typeof id === 'string' && id.length > 7).sort();
            if (!this.isCreditNote && lineIds.length) {
                const versioned = await buyerUsesInvoiceDateRates({ stemId, lineIds });
                if (loadSequence !== this.invoiceFormLoadSequence) return;
                this.buyerV2ProformaAvailable = versioned || proformaOptions.available === true;
                if (this.buyerV2ProformaAvailable) {
                    this.openBuyerV2(stemId, lineIds, versioned, proformaOptions.defaultToProforma);
                    try {
                        const savedProforma = await getSavedBuyerProformaV2({ stemId, lineIds });
                        if (loadSequence !== this.invoiceFormLoadSequence) return;
                        this.savedBuyerProforma = savedProforma;
                    } catch (error) {
                        if (loadSequence !== this.invoiceFormLoadSequence) return;
                        this.savedProformaLookupError = error?.body?.message || error.message || 'Existing proforma could not be checked.';
                    }
                    if (versioned) {
                        await this.loadBuyerV2Draft(loadSequence);
                        return;
                    }
                    if (this.buyerV2Proforma && (this.proforma || this.buyerV2Pending)) return;
                }
            }
            if (!lastInvoiceForm || this.hasPartialCiaPaymentTerm) {
                if (this.hasPartialCiaPaymentTerm && !this.stem.Payment_Term__c) {
                    buildInvoicePaymentTerm(this.stem, null);
                }
                loadingPaymentTerm = true;
                const loadedPaymentTerm = await getPaymentTerm({paymentTerm: this.stem.Payment_Term__c});
                if (loadSequence !== this.invoiceFormLoadSequence) return;
                this.paymentTerm = loadedPaymentTerm;
                loadingPaymentTerm = false;
                if (this.hasPartialCiaPaymentTerm) buildInvoicePaymentTerm(this.stem, this.paymentTerm);
            }
            if (lastInvoiceForm) {
                this.fillLastForm(products);
                this.applyPartialCiaPaymentTerm();
            } else {
                const [dbs, ubs] = await Promise.all([getDBSInfo(), getUBSInfo()]);
                if (loadSequence !== this.invoiceFormLoadSequence) return;
                this.dbs = dbs;
                this.ubs = ubs;
                this.prefillInputs(this.paymentTerm, products);
            }
            this.actionExecuted = false;
            await this.loadTradeDocument(stemId, products, loadSequence);
        } catch (error) {
            if (loadSequence !== this.invoiceFormLoadSequence) return;
            this.formLoadError = loadingPaymentTerm && this.hasPartialCiaPaymentTerm
                ? PARTIAL_CIA_BALANCE_TERM_ERROR
                : error?.message?.startsWith('Partial CIA requires')
                ? error.message
                : 'Invoice form could not be loaded. Close and reopen the invoice; refresh the page if the problem continues.';
        } finally {
            if (loadSequence === this.invoiceFormLoadSequence) this.actionExecuted = true;
        }
    }

    openBuyerV2(stemId, lineIds, versioned = true, defaultToProforma = false) {
        this.buyerV2 = versioned;
        this.buyerV2DraftLoaded = false;
        this.buyerV2DraftRevision = null;
        this.buyerV2DraftStatus = '';
        this.buyerV2Proforma = Boolean(this.proforma || defaultToProforma);
        this.buyerV2Deposit = { depositNative: null, depositDueDate: null };
        this.buyerV2StorageKey = `fcos:buyer-invoice-v2:${userId}:${stemId}:${lineIds.join(',')}`;
        const stored = sessionStorage.getItem(this.buyerV2StorageKey);
        if (stored) {
            const pending = JSON.parse(stored);
            if (pending.stemId !== stemId || JSON.stringify(pending.lineIds) !== JSON.stringify(lineIds)
                || !/^[a-f0-9-]{36}$/.test(pending.operationId)
                || !/^[a-f0-9]{64}$/.test(pending.reviewedFx) || !/^[a-f0-9]{64}$/.test(pending.reviewedIntent)) {
                throw new Error('The saved invoice recovery request is invalid.');
            }
            this.buyerV2Pending = pending;
            this.buyerV2Proforma = pending.proforma === true;
            this.buyerV2Deposit = {
                depositNative: pending.depositNative || null,
                depositDueDate: pending.depositDueDate || null
            };
        }
        const pending = this.buyerV2Pending;
        this.buyerV2Dates = {
            stemId, lineIds,
            invoiceDate: pending?.invoiceDate || (this.buyerV2DeliveryDated ? this.stem.Delivery_Date__c : null),
            deliveryDate: pending?.deliveryDate ?? this.stem.Delivery_Date__c ?? null,
            invoiceDueDate: pending?.invoiceDueDate ?? this.stem.Invoice_Due_Date__c ?? null,
        };
    }

    get buyerV2DraftScope() {
        const { stemId, lineIds } = this.buyerV2Dates;
        return { stemId, lineIds, direction: 'Sell', supplierId: null };
    }

    async loadBuyerV2Draft(sequence) {
        if (this.buyerV2Pending || this.proforma) return;
        try {
            const draft = await loadInvoiceDraft(this.buyerV2DraftScope);
            if (sequence !== this.invoiceFormLoadSequence) return;
            if (draft) {
                const { invoiceDate, deliveryDate, invoiceDueDate } = JSON.parse(draft.payload);
                this.buyerV2Dates = { ...this.buyerV2Dates,
                    invoiceDate: this.buyerV2DeliveryDated ? this.buyerV2Dates.invoiceDate : invoiceDate,
                    deliveryDate, invoiceDueDate };
                this.buyerV2DraftRevision = draft.revision;
                this.buyerV2DraftStatus = 'Saved draft restored. Review the current rate before issuing.';
            }
            this.buyerV2DraftLoaded = true;
        } catch {
            if (sequence === this.invoiceFormLoadSequence) {
                this.buyerV2DraftStatus = 'Could not load saved drafts. Reopen this form to retry.';
            }
        }
    }

    get buyerV2SaveDraftDisabled() {
        return !this.buyerV2DraftLoaded || this.buyerV2ReviewDisabled;
    }

    async handleSaveBuyerV2Draft() {
        if (this.buyerV2SaveDraftDisabled) return;
        const sequence = this.invoiceFormLoadSequence;
        const { invoiceDate, deliveryDate, invoiceDueDate } = this.buyerV2Dates;
        const payload = JSON.stringify({ invoiceDate, deliveryDate, invoiceDueDate });
        this.actionExecuted = false;
        this.generationError = null;
        this.buyerV2DraftStatus = '';
        try {
            const draft = await saveInvoiceDraft({ ...this.buyerV2DraftScope,
                payload, expectedRevision: this.buyerV2DraftRevision });
            if (sequence === this.invoiceFormLoadSequence) {
                this.buyerV2DraftRevision = draft.revision;
                this.buyerV2DraftStatus = 'Invoice draft saved.';
            }
        } catch (error) {
            if (sequence === this.invoiceFormLoadSequence) {
                this.generationError = error?.body?.message || error.message || 'The draft could not be saved.';
            }
        } finally {
            if (sequence === this.invoiceFormLoadSequence) this.actionExecuted = true;
        }
    }

    get buyerV2DeliveryDated() {
        return !this.buyerV2Proforma && this.stem?.Mailing_Requirement__c?.includes('-3') === true;
    }

    get buyerV2CanSaveDraft() {
        return !this.buyerV2Proforma;
    }

    get buyerV2CanChooseProforma() {
        return (this.buyerV2ProformaAvailable || this.buyerV2) && !this.proforma && !this.formLoadError;
    }

    get legacyTradeDocumentError() {
        return !this.usesReviewedBuyerForm && this.tradeDocumentError;
    }

    get usesReviewedBuyerForm() {
        return this.buyerV2 || this.buyerV2Proforma;
    }

    get buyerV2Title() {
        return this.buyerV2Proforma ? 'Buyer proforma' : 'Buyer invoice';
    }

    get buyerV2DocumentDateLabel() {
        return this.buyerV2Proforma ? 'Proforma date' : 'Invoice date';
    }

    get buyerV2ReviewLabel() {
        return this.buyerV2Proforma ? 'Review proforma' : 'Review invoice';
    }

    get buyerV2DatesLocked() {
        return !this.actionExecuted || Boolean(this.buyerV2Pending);
    }

    get buyerV2InvoiceDateLocked() {
        return this.buyerV2DatesLocked || this.buyerV2DeliveryDated;
    }

    get showSavedBuyerProforma() { return this.buyerV2Proforma && Boolean(this.savedBuyerProforma); }

    get showBuyerV2Entry() { return Boolean(this.buyerV2Dates) && !this.showSavedBuyerProforma; }

    get savedProformaPdfDisabled() { return !this.actionExecuted; }

    get savedProformaRecordUrl() { return `/lightning/r/Invoice__c/${this.savedBuyerProforma?.invoiceId}/view`; }
    get savedFinalRecordUrl() { return `/lightning/r/Invoice__c/${this.savedBuyerProforma?.finalInvoiceId}/view`; }
    get savedProformaNeedsPdf() { return this.showSavedBuyerProforma && !this.savedBuyerProforma.fileUrl; }

    async handleFinishSavedProformaPdf() {
        if (!this.savedProformaNeedsPdf || !this.actionExecuted) return;
        const sequence = this.invoiceFormLoadSequence;
        const invoiceId = this.savedBuyerProforma.invoiceId;
        this.actionExecuted = false;
        this.generationError = null;
        try {
            await attachBuyerInvoicePdfV2({ invoiceId });
            const saved = await getSavedBuyerProformaV2({ stemId: this.buyerV2Dates.stemId, lineIds: this.buyerV2Dates.lineIds });
            if (sequence !== this.invoiceFormLoadSequence) return;
            this.savedBuyerProforma = saved;
            if (saved?.invoiceId === invoiceId && saved.fileUrl && this.buyerV2Pending?.proforma) {
                sessionStorage.removeItem(this.buyerV2StorageKey);
                this.buyerV2Pending = null;
            }
            fireEvent(this.pageRef, "refreshInvoices", true);
        } catch (error) {
            if (sequence === this.invoiceFormLoadSequence) this.generationError = error?.body?.message || error.message || "The PDF could not be saved. Try again.";
        } finally {
            if (sequence === this.invoiceFormLoadSequence) this.actionExecuted = true;
        }
    }

    get buyerV2ReviewDisabled() {
        return this.showSavedBuyerProforma || (this.buyerV2Proforma && Boolean(this.savedProformaLookupError)) || this.buyerV2DatesLocked || Boolean(this.formLoadError)
            || !this.buyerV2Dates?.invoiceDate || !this.buyerV2Dates?.invoiceDueDate
            || (this.buyerV2Proforma && Boolean(this.buyerV2Deposit.depositNative) !== Boolean(this.buyerV2Deposit.depositDueDate));
    }

    get buyerV2ActionDisabled() {
        return this.showSavedBuyerProforma || (this.buyerV2Proforma && Boolean(this.savedProformaLookupError) && !this.buyerV2Pending) || !this.actionExecuted || Boolean(this.formLoadError)
            || (!this.buyerV2Pending && (this.buyerV2Review?.accountingUsd == null || this.buyerV2Review?.requiresSettlementEvidence || (!this.buyerV2Proforma && this.isFinalInvoiceBlocked)));
    }

    get buyerV2RateMissing() {
        return Boolean(this.buyerV2Review) && this.buyerV2Review.accountingUsd == null;
    }

    get buyerV2RateLabel() {
        return this.buyerV2Review?.currencyCode === 'EUR' ? 'USD per EUR' : 'HKD per USD';
    }

    get buyerV2ActionLabel() {
        if (this.buyerV2Proforma) return this.buyerV2Pending ? 'Recover proforma and PDF' : 'Record proforma and save PDF';
        return this.buyerV2Pending ? 'Recover invoice and PDF' : 'Issue invoice and save PDF';
    }

    handleBuyerV2Proforma(event) {
        if (this.buyerV2DatesLocked || !this.buyerV2CanChooseProforma) return;
        this.buyerV2Proforma = event.target.checked;
        if (this.buyerV2DeliveryDated) {
            this.buyerV2Dates = { ...this.buyerV2Dates, invoiceDate: this.stem.Delivery_Date__c };
        }
        this.buyerV2Review = null;
        this.buyerV2DraftStatus = '';
        this.generationError = null;
    }

    handleBuyerV2Deposit(event) {
        if (this.buyerV2DatesLocked || !this.buyerV2Proforma) return;
        this.buyerV2Deposit = { ...this.buyerV2Deposit, [event.target.dataset.field]: event.target.value || null };
        this.buyerV2Review = null;
        this.generationError = null;
    }

    handleBuyerV2Date(event) {
        if (this.buyerV2DatesLocked) return;
        const field = event.target.dataset.field;
        this.buyerV2Dates = { ...this.buyerV2Dates, [field]: event.target.value || null };
        this.buyerV2DraftStatus = '';
        this.buyerV2Review = null;
        this.generationError = null;
    }

    async handleReviewBuyerV2() {
        if (this.buyerV2ReviewDisabled) return;
        const sequence = this.invoiceFormLoadSequence;
        this.buyerV2Review = null;
        this.generationError = null;
        this.actionExecuted = false;
        try {
            if (this.buyerV2Proforma) {
                const saved = await getSavedBuyerProformaV2({ stemId: this.buyerV2Dates.stemId, lineIds: this.buyerV2Dates.lineIds });
                if (sequence !== this.invoiceFormLoadSequence) return;
                this.savedBuyerProforma = saved;
                if (saved) return;
            }
            const review = this.buyerV2Proforma
                ? await reviewBuyerProformaV2({ ...this.buyerV2Dates, ...this.buyerV2Deposit })
                : await reviewBuyerInvoiceV2(this.buyerV2Dates);
            if (sequence === this.invoiceFormLoadSequence) this.buyerV2Review = review;
        } catch (error) {
            if (sequence === this.invoiceFormLoadSequence) {
                this.generationError = error?.body?.message || error.message || 'The invoice could not be reviewed.';
            }
        } finally {
            if (sequence === this.invoiceFormLoadSequence) this.actionExecuted = true;
        }
    }

    async handleIssueBuyerV2() {
        if (this.buyerV2ActionDisabled) return;
        const sequence = this.invoiceFormLoadSequence;
        const storageKey = this.buyerV2StorageKey;
        this.generationError = null;
        this.actionExecuted = false;
        try {
            if (!this.buyerV2Pending && this.buyerV2Proforma) {
                const saved = await getSavedBuyerProformaV2({ stemId: this.buyerV2Dates.stemId, lineIds: this.buyerV2Dates.lineIds });
                if (sequence !== this.invoiceFormLoadSequence) return;
                this.savedBuyerProforma = saved;
                if (saved) return;
            }
            if (!this.buyerV2Pending) {
                const pending = { ...this.buyerV2Dates, operationId: crypto.randomUUID(),
                    reviewedFx: this.buyerV2Review.fxFingerprint, reviewedIntent: this.buyerV2Review.intentFingerprint };
                if (this.buyerV2Proforma) Object.assign(pending, { ...this.buyerV2Deposit, proforma: true });
                // Record intent before making either request so a reload can recover an uncertain result.
                sessionStorage.setItem(storageKey, JSON.stringify(pending));
                this.buyerV2Pending = pending;
            }
            const { proforma, ...request } = this.buyerV2Pending;
            const result = proforma ? await recordBuyerProformaV2(request) : await recordBuyerInvoiceV2(request);
            if (result?.state === 'review_required') {
                sessionStorage.removeItem(storageKey);
                if (sequence === this.invoiceFormLoadSequence) {
                    this.buyerV2Pending = null;
                    this.buyerV2Review = null;
                    this.generationError = result.message;
                }
                return;
            }
            if (sequence !== this.invoiceFormLoadSequence) return;
            if (result?.state !== 'recorded' || !result.invoiceId) {
                throw new Error('The invoice outcome is unknown. Use the recovery action.');
            }
            await attachBuyerInvoicePdfV2({ invoiceId: result.invoiceId });
            sessionStorage.removeItem(storageKey);
            if (sequence !== this.invoiceFormLoadSequence) return;
            this.buyerV2Pending = null;
            this.closeModal();
            fireEvent(this.pageRef, 'refreshInvoices', true);
        } catch (error) {
            if (sequence === this.invoiceFormLoadSequence) {
                this.generationError = error?.body?.message || error.message || 'Use the recovery action to check the saved invoice.';
            }
        } finally {
            if (sequence === this.invoiceFormLoadSequence) this.actionExecuted = true;
        }
    }

    loadVariableChargeReadiness(loadSequence, stemId) {
        getVariableChargeInvoiceReadiness({ stemId })
            .then((readiness) => {
                if (loadSequence !== this.invoiceFormLoadSequence) return;
                this.variableChargeReadiness = readiness;
                if (this.managedReadiness && !this.proforma && !this.isCreditNote && readiness?.requiresVariableChargeReview && !readiness.ready) {
                    this.dispatchEvent(new CustomEvent('readinesschanged'));
                    this.closeModal();
                }
            })
            .catch(() => {
                if (loadSequence !== this.invoiceFormLoadSequence) return;
                this.variableChargeReadiness = {
                    ready: false,
                    requiresVariableChargeReview: true,
                    reason: 'Final Buyer Invoice readiness could not be checked. Refresh, then open the FCOS task if the problem continues.',
                    fcosUrl: `https://fcos.fcuno.com/payment-collections?tab=variable-charges&stemId=${stemId}`
                };
                if (this.managedReadiness && !this.proforma && !this.isCreditNote) {
                    this.dispatchEvent(new CustomEvent('readinesschanged'));
                    this.closeModal();
                }
            });
    }

    get isFinalInvoiceBlocked() {
        if (this.proforma || this.buyerV2Proforma || this.isCreditNote) return false;
        return !this.variableChargeReadiness || (this.variableChargeReadiness.requiresVariableChargeReview && !this.variableChargeReadiness.ready);
    }

    get readinessBannerVisible() {
        return this.isFinalInvoiceBlocked;
    }

    get variableChargeReadinessReason() {
        return this.variableChargeReadiness?.reason || 'Checking whether the final Buyer Invoice is ready.';
    }

    get variableChargeFcosUrl() {
        return this.variableChargeReadiness?.fcosUrl || `https://fcos.fcuno.com/payment-collections?tab=variable-charges&stemId=${this.stemId}`;
    }

    get isGenerateDisabled() {
        return !this.actionExecuted || this.isFinalInvoiceBlocked || Boolean(this.invoicePrerequisiteError) || Boolean(this.pdfLibraryLoadPromise && !this.isPDFLibLoaded);
    }

    get hasPartialCiaPaymentTerm() {
        return Boolean(this.stem?.Partial_CIA__c && !this.isCreditNote);
    }

    get invoiceFormError() {
        return this.generationError || this.invoicePrerequisiteError;
    }

    get invoicePrerequisiteError() {
        return this.formLoadError || (!this.usesReviewedBuyerForm && (this.tradeDocumentError || this.pdfLibraryError || this.partialCiaPaymentTermValidationError));
    }

    get partialCiaPaymentTermValidationError() {
        if (!this.hasPartialCiaPaymentTerm || !this.actionExecuted || this.formLoadError) return null;
        try {
            const expected = buildInvoicePaymentTerm(this.stem, this.paymentTerm);
            const paymentInputs = this.inputs.filter(input => String(input.label || '').trim().toUpperCase() === 'PAYMENT TERM');
            if (paymentInputs.length !== 1 || paymentInputs[0].id !== this.partialCiaPaymentTermInputId || paymentInputs[0].value !== expected || paymentInputs[0].isHidden || paymentInputs[0].isDisabled) {
                return PARTIAL_CIA_FORM_TERM_ERROR;
            }
        } catch (error) {
            return error.message;
        }
        return null;
    }

    applyPartialCiaPaymentTerm() {
        if (!this.hasPartialCiaPaymentTerm) return;
        const value = buildInvoicePaymentTerm(this.stem, this.paymentTerm);
        const previousInput = this.inputs.find(input => String(input.label || '').trim().toUpperCase() === 'PAYMENT TERM');
        const paymentInput = { ...previousInput, id: previousInput?.id || this.makeId(7), label: 'PAYMENT TERM', value, isHidden: false, isDisabled: false, isPaymentTermLocked: true };
        this.partialCiaPaymentTermInputId = paymentInput.id;
        this.inputs = previousInput
            ? this.inputs.filter(input => input === previousInput || String(input.label || '').trim().toUpperCase() !== 'PAYMENT TERM').map(input => input === previousInput ? paymentInput : input)
            : [paymentInput, ...this.inputs];
    }

    get isExtraCostOnly() {
        return this.isProductLineItemExisting === false;
    }

    get isHkdDocument() {
        return this.tradeDocument?.currencyCode === 'HKD';
    }

    get isManagedDocument() {
        return this.isHkdDocument || Boolean(this.tradeDocument?.reissueOfId
            || (this.tradeDocument?.currencyCode === 'USD' && this.tradeDocument.sideId && this.tradeDocument.confirmedAt));
    }

    get documentCurrencyCode() {
        return this.isHkdDocument ? 'HKD' : 'USD';
    }

    get unitPriceHeading() {
        return this.isHkdDocument ? 'UNIT PRICE (HKD)' : 'UNIT PRICE';
    }

    get amountHeading() {
        return this.isHkdDocument ? 'AMOUNT (HKD)' : 'AMOUNT';
    }

    async loadTradeDocument(stemId, products, loadSequence) {
        const lineIds = (products || [])
            .map(product => product.id)
            .filter(id => typeof id === 'string' && id.length > 7);
        try {
            const review = await getTradeDocument({ stemId, lineIds });
            if (loadSequence !== this.invoiceFormLoadSequence) return;
            this.applyTradeDocument(review);
        } catch (error) {
            if (loadSequence !== this.invoiceFormLoadSequence) return;
            this.tradeDocumentError = error?.body?.message || error?.message
                || 'The agreed document currency could not be loaded. Refresh the form and try again.';
        }
    }

    applyTradeDocument(review) {
        this.tradeDocument = review;
        if (!this.isManagedDocument) return;

        const linesById = new Map((review.lines || []).map(line => [line.id, line]));
        const formIds = new Set(this.productInputs.map(input => input.id));
        if (!review.fingerprint || !linesById.size || linesById.size !== review.lines.length || formIds.size !== this.productInputs.length
            || linesById.size !== formIds.size || [...formIds].some(id => !linesById.has(id))) {
            throw new Error('Refresh the invoice: every financial row must match the reviewed trading lines.');
        }
        this.productInputs = this.productInputs.map(input => {
            const line = linesById.get(input.id);
            if (!line) throw new Error('Refresh the invoice: every financial row must match the reviewed trading lines.');
            return {
                ...input,
                unitPrice: this.formatNativePrice(line.nativeUnitPrice),
                quantity: `${line.quantity ?? ''} ${line.unit || ''}`.trim(),
                amount: this.formatNativeAmount(line.nativeAmount)
            };
        });
        this.selectedProductInputs = JSON.parse(JSON.stringify(this.productInputs));
        this.total = {
            ...this.total,
            amount: this.formatNativeAmount(review.nativeTotal)
        };

        // Payments from the existing invoice query are USD-only. Keep their unit explicit
        // until the server provides each payment's stored historical FX snapshot.
        if (this.balance) {
            this.balance = this.balance.map(row => row.usdPayment
                ? row
                : { ...row, name: `${row.name} (USD)`, amountHeading: 'AMOUNT (USD)', usdPayment: true });
        }
    }

    formatNativePrice(value) {
        if (value === null || value === undefined) return '';
        return Number(value).toLocaleString('en-US', { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 8 });
    }

    formatNativeAmount(value) {
        if (value === null || value === undefined) return '';
        return Number(value).toFixed(2);
    }

    fillLastForm(products){
        this.attn = JSON.parse(this.lastInvoiceForm.Attn__c);
        this.infoText = this.lastInvoiceForm.Info_Text__c?.toUpperCase();
        this.total = JSON.parse(this.lastInvoiceForm.Total__c);
        this.productInputs = JSON.parse(this.lastInvoiceForm.Products__c);
        this.selectedProductInputs = JSON.parse(JSON.stringify(this.productInputs))
        this.inputs = JSON.parse(this.lastInvoiceForm.Inputs__c).map(input => ({ ...input, isPaymentTermLocked: false }));
        this.vesselText = normalizeInvoiceVesselText(this.lastInvoiceForm.Vessel_Text__c?.toUpperCase());
        this.todayDate = this.lastInvoiceForm.Today_Date__c?.toUpperCase();
        this.buyerName = this.lastInvoiceForm.Buyer_Name__c?.toUpperCase();
        this.brokerName = this.lastInvoiceForm.Broker_Name__c?.toUpperCase();
        this.address = this.lastInvoiceForm.Address__c?.toUpperCase();
        if (this.isExtraCostOnly) this.infoText = this.buildExtraCostInfoText();
        this.isCreditNote = products.length > 0 && products.every(product => product.total < 0);
        this.invoiceNumberLabel = this.isCreditNote ? 'CREDIT NOTE NO.' : 'INVOICE NO.';
        this.todayDateLabel = this.stem.Mailing_Requirement__c?.includes('-3') && this.isProductLineItemExisting ? 'Date ( =Delivery Date)' : 'Date'
        this.actionExecuted = true;
    }

    prefillInputs(paymentTerm, products){
        let totalAmount = 0;
        this.isCreditNote = products.length > 0 && products.every(product => product.total < 0);
        this.todayDateLabel = this.stem.Mailing_Requirement__c?.includes('-3') && this.isProductLineItemExisting ? 'Date ( =Delivery Date)' : 'Date'
        products.forEach(product => {
            totalAmount += this.isCreditNote ? Math.abs(product.total) : product.total;
            this.productInputs.push({
                id: product.id,
                name: this.stem.Mailing_Requirement__c?.includes('-4') ? '[BDN Product Name]': product.productName?.toUpperCase(),
                quantity: product.quantity ? this.numberWithCommas(product.quantity?.toFixed(3)) + ' ' + product.unitOfMeasure.toUpperCase() : '',
                unitPrice: product.unitSellAt ? Math.abs(Number(product.unitSellAt))?.toFixed(2) : '',
                amount: this.isCreditNote ? Math.abs(Number(product.total)).toFixed(2) : product.total.toFixed(2)
            });
        })
        this.selectedProductInputs = JSON.parse(JSON.stringify(this.productInputs))
        let imo = this.stem.Vessel__c
            ? Boolean(this.stem.Vessel__r.IMO__c)
                ? this.stem.Vessel__r.IMO__c
                : 'N/A'
            : ''
        this.vesselText = buildInvoiceVesselText(this.stem.Vessel__r?.Name?.toUpperCase(), imo);
        this.buyerName = this.stem.Account__r.Name?.toUpperCase();
        this.todayDate = this.stem.Mailing_Requirement__c?.includes('-3') && this.stem.Delivery_Date__c
            ? new Date(this.stem.Delivery_Date__c).toLocaleDateString('en-GB')
            : new Date().toLocaleDateString('en-GB');
        if(this.stem.Mailing_Requirement__c?.includes('-2')){
            this.poVoyageNumberNeeded = true;
            this.poVoyageNumber = this.stem.PO_Voyage_Number__c?.toUpperCase();
        }
        if (this.stem.Buyer_Broker__c &&
            this.stem.Buyer_Broker__r.Invoice_Format__c == 'Buyer C/O Broker') {
            this.brokerName = 'C/O ' + this.stem.Buyer_Broker__r.Name?.toUpperCase();
            this.address = this.stem.Buyer_Broker__r.Imported_Address__c?.toUpperCase();
            this.attn = {
                label: "ATTN", value: this.stem.Buyer_Broker__r.Attn_Override__c
                    ? this.stem.Buyer_Broker__r.Attn__c
                    : this.stem.Buyer_Broker__r.Default_Contact__c ? this.stem.Buyer_Broker__r.Default_Contact__r.Salutation != null
                        ? this.stem.Buyer_Broker__r.Default_Contact__r.Salutation + ' ' + this.stem.Buyer_Broker__r.Default_Contact__r.Name
                        : this.stem.Buyer_Broker__r.Default_Contact__r.Name : ''
            };
        } else {
            this.address = this.stem.Account__r.Imported_Address__c?.toUpperCase();
            this.attn = {
                label: "ATTN", value: this.stem.Account__r.Attn_Override__c
                    ? this.stem.Account__r.Attn__c
                    : this.stem.Contact__c ? this.stem.Contact__r.Salutation != null
                        ? this.stem.Contact__r.Salutation + ' ' + this.stem.Contact__r.Name
                        : this.stem.Contact__r.Name : ''
            };
        }
        this.infoText = this.isExtraCostOnly
            ? this.buildExtraCostInfoText()
            : this.isCreditNote
            ? 'RE M/V ' + this.stem.Vessel__r?.Name?.toUpperCase() + ' (IMO: ' + imo + ') AT ' + this.stem.Port__r.Name.toUpperCase() + ' ON ' + new Date(this.stem.Delivery_Date__c).toLocaleDateString('en-GB')
            : this.isProductLineItemExisting ?
                this.stem.Delivery_Date__c
                    ? 'FOR BUNKERS SUPPLIED TO ' + this.stem.Vessel__r?.Name?.toUpperCase() + ' (IMO: ' + imo + ') AT ' + this.stem.Port__r.Name.toUpperCase() + ' ON ' + new Date(this.stem.Delivery_Date__c).toLocaleDateString('en-GB')
                    : 'TO BE SUPPLIED TO ' + this.stem.Vessel__r?.Name?.toUpperCase() + ' (IMO: ' + imo + ') AT ' + this.stem.Port__r.Name.toUpperCase() + ' ON ' + this.setDateRange()
                : '';
        this.total = {id: this.makeId(7), name: "TOTAL", quantity: '', unitPrice: '', amount: Math.abs(totalAmount).toFixed(2)};

        if(this.stem.Partial_CIA__c && this.stem.Payments__r){
            this.showBalanceRows = true;
            this.balance = [];
            let paymentAmount = 0;
            this.stem.Payments__r.forEach(payment => {
                paymentAmount += payment.Amount__c;
                this.balance.push({id: this.makeId(7), name: "CASH IN ADVANCE PAID ON " + new Date(payment.Date__c).toLocaleDateString('en-GB'), quantity: '', unitPrice: '', amount: - payment.Amount__c.toFixed(2), amountHeading: 'AMOUNT'})
            })
            this.balance.push({id: this.makeId(7), name: "BALANCE", quantity: '', unitPrice: '', amount: (Math.abs(totalAmount) - paymentAmount).toFixed(2), amountHeading: 'AMOUNT'});
            console.log(this.balance);

        }
        this.inputs.push({id: this.makeId(7), label: "PAYMENT TERM", value: buildInvoicePaymentTerm(this.isCreditNote ? { Partial_CIA__c: false } : this.stem, paymentTerm) });
        this.applyPartialCiaPaymentTerm();
        this.inputs.push({id: this.makeId(7), label: "DUE DATE", value: this.stem.Invoice_Due_Date__c ? new Date(`${this.stem.Invoice_Due_Date__c}T00:00:00`).toLocaleDateString('en-GB') : ''});
        this.inputs.push({id: this.makeId(7), label: "BENEFICIARY BANK", value: this.stem.Account__r.Banking_Preference__c == 'DBS' ? this.dbs.Beneficiary_Bank__c?.toUpperCase() : this.ubs.Beneficiary_Bank__c?.toUpperCase()});
        if(this.stem.Account__r.Banking_Preference__c !== 'DBS'){
            this.inputs.push({id: this.makeId(7), label: "INTERMEDIARY BANK", value: this.ubs.Intermediary_Bank__c?.toUpperCase()});
        }
        this.inputs.push({id: this.makeId(7), label: "BENEFICIARY", value: this.stem.Account__r.Banking_Preference__c == 'DBS' ? this.dbs.Beneficiary__c?.toUpperCase() : this.ubs.Beneficiary__c?.toUpperCase()});
        this.inputs.push({id: this.makeId(7), label: "ACCOUNT NO", value: this.stem.Account__r.Banking_Preference__c == 'DBS' ? this.dbs.Account_No__c.toUpperCase() : this.ubs.Account_No__c.toUpperCase()});
        this.invoiceNumberLabel = this.isCreditNote ? 'CREDIT NOTE NO.' : 'INVOICE NO.';
        this.actionExecuted = true;
    }

    handleChangePoVoyageNumber(event){
        this.poVoyageNumber = event.detail.value.toUpperCase();
    }

    handleChangeAttnLabel(event){
        this.attn.label = event.detail.value.toUpperCase();
    }

    handleChangeAttnValue(event){
        this.attn.value = event.detail.value.toUpperCase();
    }

    handleChangeVesselText(event){
        this.vesselText = event.detail.value.toUpperCase();
    }

    handleChangeBuyerName(event){
        this.buyerName = event.detail.value.toUpperCase();
    }

    handleChangeTodayDate(event){
        this.todayDate = event.detail.value.toUpperCase();
    }

    handleChangeBrokerName(event){
        this.brokerName = event.detail.value.toUpperCase();
    }

    handleChangeAddress(event){
        this.address = event.detail.value.toUpperCase();
    }

    handleChangeInfoText(event){
        this.infoText = event.detail.value.toUpperCase();
    }

    handleChangeServiceDeliveryDate(event) {
        this.serviceDeliveryDateValue = event.detail.value || null;
        this.infoText = this.buildExtraCostInfoText();
    }

    buildExtraCostInfoText() {
        const vessel = String(this.stem?.Vessel__r?.Name || '').trim().toUpperCase();
        const imo = String(this.stem?.Vessel__r?.IMO__c || '').trim().toUpperCase();
        const port = String(this.stem?.Port__r?.Name || '').trim().toUpperCase();
        let wording = 'CHARGES IN CONNECTION WITH';
        if (vessel) wording += ` M/V ${vessel}`;
        if (imo) wording += ` (IMO: ${imo})`;
        if (port) wording += ` AT ${port}`;
        if (this.serviceDeliveryDateValue) {
            wording += ` ON ${new Date(`${this.serviceDeliveryDateValue}T00:00:00`).toLocaleDateString('en-GB')}`;
        }
        return wording;
    }

    handleChangeInputLabel(event){
        if (this.hasPartialCiaPaymentTerm && event.target.dataset.id === this.partialCiaPaymentTermInputId) return;
        this.inputs.find(input => input.id === event.target.dataset.id).label = event.detail.value.toUpperCase();
    }

    handleChangeInputValue(event){
        if (this.hasPartialCiaPaymentTerm && event.target.dataset.id === this.partialCiaPaymentTermInputId) return;
        this.inputs.find(input => input.id === event.target.dataset.id).value = event.detail.value.toUpperCase();
    }

    handleChangeProductName(event){
        this.productInputs.find(input => input.id === event.target.dataset.id).name = event.detail.value.toUpperCase();
    }

    handleChangeProductQuantity(event){
        this.productInputs.find(input => input.id === event.target.dataset.id).quantity = event.detail.value.toUpperCase();
    }

    handleChangeProductUnitPrice(event){
        this.productInputs.find(input => input.id === event.target.dataset.id).unitPrice = event.detail.value.toUpperCase();
    }

    handleChangeProductAmount(event){
        this.productInputs.find(input => input.id === event.target.dataset.id).amount = event.detail.value.toUpperCase();
    }

    handleChangeTotalName(event){
        this.total.name = event.detail.value.toUpperCase();
    }

    handleChangeTotalAmount(event){
        this.total.amount = event.detail.value.toUpperCase();
    }

    handleChangeBalanceName(event){
        this.balance.find(input => input.id === event.target.dataset.id).name = event.detail.value.toUpperCase();
    }

    handleChangeBalanceAmount(event){
        this.balance.find(input => input.id === event.target.dataset.id).amount = event.detail.value.toUpperCase();
    }

    handleChangeInvoiceNumber(event){
        this.invoiceNumber = event.detail.value.toUpperCase();
    }

    handleDragProductStart(event) {
        event.dataTransfer.setData('text/plain', event.target.dataset.id);
    }

    handleDragProductOver(event) {
        event.preventDefault();
    }

    handleProductDrop(event) {
        event.preventDefault();
        const draggedItemId = event.dataTransfer.getData('text/plain');
        const dropzoneId = event.target.dataset.id;
        const draggedIndex = this.productInputs.findIndex(input => input.id === draggedItemId);
        const dropzoneIndex = this.productInputs.findIndex(input => input.id === dropzoneId);

        if (draggedIndex > -1 && dropzoneIndex > -1) {
            const draggedItem = this.productInputs.splice(draggedIndex, 1)[0];
            this.productInputs.splice(dropzoneIndex, 0, draggedItem);
            this.productInputs = [...this.productInputs];
        }
    }

    handleDragStart(event) {
        event.dataTransfer.setData('text/plain', event.target.dataset.id);
    }

    handleDragOver(event) {
        event.preventDefault();
    }

    handleDrop(event) {
        event.preventDefault();
        const draggedItemId = event.dataTransfer.getData('text/plain');
        const dropzoneId = event.target.dataset.id;
        const draggedIndex = this.inputs.findIndex(input => input.id === draggedItemId);
        const dropzoneIndex = this.inputs.findIndex(input => input.id === dropzoneId);

        if (draggedIndex > -1 && dropzoneIndex > -1) {
            const draggedItem = this.inputs.splice(draggedIndex, 1)[0];
            this.inputs.splice(dropzoneIndex, 0, draggedItem);
            this.inputs = [...this.inputs];
        }
    }

    addNewProduct(){
        this.productInputs.push({id: this.makeId(7), name: "", quantity: '', unitPrice: '', amount: ''})
    }

    addNewInput(){
        this.inputs.push({id: this.makeId(7), label: "", value: ""});
    }

    removeProductInput(event){
        this.productInputs = this.productInputs.filter(input => {
            return input.id !== event.target.dataset.id;
        })
    }

    removeInput(event){
        if (this.hasPartialCiaPaymentTerm && event.target.dataset.id === this.partialCiaPaymentTermInputId) return;
        this.inputs = this.inputs.filter(input => {
            return input.id !== event.target.dataset.id;
        })
    }

    async handleGeneratePDF() {
        if (this.isGenerateDisabled) return;
        const operationSequence = this.invoiceFormLoadSequence;
        let invoice;
        let pdfSaved = false;
        const useAtomicFinalSave = !this.isManagedDocument && !this.proforma && !this.isCreditNote;
        this.generationError = null;
        this.actionExecuted = false;
        try {
            if (this.managedReadiness && !this.proforma && !this.isCreditNote) {
                const readiness = await getVariableChargeInvoiceReadiness({ stemId: this.stemId }).catch(() => null);
                if (operationSequence !== this.invoiceFormLoadSequence) return;
                if (readiness?.ready !== true) {
                    this.dispatchEvent(new CustomEvent('readinesschanged'));
                    this.closeModal();
                    return;
                }
            }
            this.vesselText = normalizeInvoiceVesselText(this.vesselText);
            const reviewedFxFingerprint = this.isManagedDocument ? this.tradeDocument.fingerprint : null;
            const createProforma = this.proforma;
            const includeDeliveryNotes = this.stem.Mailing_Requirement__c?.includes('-7');
            const deliveryNoteEntityIds = this.products.map(product => product.id);
            const { jsPDF } = window.jspdf;
            let doc = new jsPDF('p', 'pt', 'a4', true);
            doc.setFont('courier', 'bold');
            this.addHeader(doc);
            doc.setTextColor(0, 0, 0);
            doc.setFontSize(8);
            let maxRowLength = 700;
            let head = [];
            let invoiceText = this.isCreditNote ? 'CREDIT NOTE NO.' : 'INVOICE NO.';
            if (this.stem.Buyer_Broker__c &&
                this.stem.Buyer_Broker__r.Invoice_Format__c == 'Buyer C/O Broker') {
                if(this.stem.Mailing_Requirement__c?.includes('-2')){
                    head = [[this.vesselText, '', invoiceText, ': ' + this.invoiceNumber],
                    [this.buyerName, '', 'DATE', ': ' + this.todayDate],
                    [this.brokerName, '', 'P/O VOYAGE #', ': ' + this.poVoyageNumber],
                    [this.address]]
                } else{
                    head = [[this.vesselText, '', invoiceText, ': ' + this.invoiceNumber],
                    [this.buyerName, '', 'DATE', ': ' + this.todayDate],
                    [this.brokerName],
                    [this.address]]
                }
            } else {
                if(this.stem.Mailing_Requirement__c?.includes('-2')){
                    head = [[this.vesselText, '', invoiceText, ': ' + this.invoiceNumber],
                    [this.buyerName, '', 'DATE', ': ' + this.todayDate],
                    ['', '', 'P/O VOYAGE #', ': ' + this.poVoyageNumber],
                    [this.address]]
                } else{
                    head = [[this.vesselText, '', invoiceText, ': ' + this.invoiceNumber],
                    [this.buyerName, '', 'DATE', ': ' + this.todayDate],
                    [this.address]]
                }
            }
            doc.autoTable({
                head: head,
                tableWidth: 'auto',
                margin: { top: 160 },
                styles: { font: 'courier', fontSize: 8, textColor: [0, 0, 0], cellPadding: 2 },
                alternateRowStyles: { fillColor: [255, 255, 255] },
                tableLineColor: [255, 255, 255],
                headStyles: { fillColor: [255, 255, 255] },
            });

            if(this.proforma){
                doc.setFontSize(12);
                let text = "PROFORMA INVOICE"
                let xOffset = (doc.internal.pageSize.width / 2) - (doc.getStringUnitWidth(text) * doc.internal.getFontSize() / 2);
                doc.text(text, xOffset, doc.lastAutoTable.finalY + 10);
                doc.setFontSize(8);
            }
            doc.text(this.attn.label + ': ' + this.attn.value, 40, doc.lastAutoTable.finalY + 30);
            doc.text(this.infoText, 40, doc.lastAutoTable.finalY + 50)
            let tableRows = [['', '', this.documentCurrencyCode, this.documentCurrencyCode]];
            tableRows = tableRows.concat(
                this.productInputs.map(input => [
                    input.name,
                    input.quantity,
                    input.unitPrice ? this.numberWithCommas(this.isManagedDocument ? this.formatNativePrice(input.unitPrice) : Number(input.unitPrice).toFixed(2)) : '',
                    input.amount ? this.numberWithCommas(Number(input.amount).toFixed(2)) : ''
                ])
            );
            tableRows.push(['','','','']);
            tableRows.push([this.total.name, '', '', this.numberWithCommas(Number(this.total.amount).toFixed(2))])
            var equalsSymbols = "=".repeat(String(this.total.amount).length + 3);
            tableRows.push(['','','', equalsSymbols]);
            if(this.balance){
                this.balance.forEach(balanceRow => {
                    tableRows.push([balanceRow.name, '', '', this.numberWithCommas(Number(balanceRow.amount).toFixed(2))])
                })
            }

            let pageHeight = doc.lastAutoTable.finalY + 60;
            let marginTop = doc.lastAutoTable.finalY + 60;
            let currentRows = [];

            tableRows.forEach((tableRow) => {
                pageHeight = pageHeight + 13;
                if (pageHeight < maxRowLength) {
                    currentRows.push(tableRow);
                } else {
                    pageHeight = 50;
                    doc.autoTable({
                        head: [['DESCRIPTION', 'QUANTITY', this.unitPriceHeading, this.amountHeading]],
                        body: currentRows,
                        tableWidth: 'auto',
                        margin: { top: marginTop },
                        styles: { font: 'courier', fontStyle: 'bold', fontSize: 8, textColor: [0, 0, 0], cellPadding: 2 },
                        alternateRowStyles: { fillColor: [255, 255, 255] },
                        tableLineColor: [255, 255, 255],
                        headStyles: { lineWidth: {top: 10, right: 0, bottom: 10, left: 0}, lineColor: [255, 0, 0]},
                        didParseCell: (hookData) => {
                            if (hookData.column.index !== 0) {
                                hookData.cell.styles.halign = 'right';
                            }
                        },
                        willDrawCell: function (data) {
                            if (data.section === 'body') {
                                doc.setDrawColor(0, 0, 0);
                                doc.setLineWidth(0.5);

                                doc.line(
                                    data.cell.x,
                                    data.cell.y + data.cell.height,
                                    data.cell.x + data.cell.width,
                                    data.cell.y + data.cell.height
                                );
                            }
                        },
                    });
                    doc.addPage();
                    marginTop = 50;
                    currentRows = [tableRow];
                }
            })
            doc.autoTable({
                head: [['DESCRIPTION', 'QUANTITY', this.unitPriceHeading, this.amountHeading]],
                body: currentRows,
                tableWidth: 'auto',
                pageBreak: 'auto',
                rowPageBreak: 'avoid',
                startY: marginTop,
                styles: { font: 'courier', fontStyle: 'bold', fontSize: 8, textColor: [0, 0, 0], cellPadding: 2 },
                alternateRowStyles: { fillColor: [255, 255, 255] },
                tableLineColor: [255, 255, 255],
                headStyles: { fillColor: [255, 255, 255], lineWidth: {top: 1, right: 0, bottom: 1, left: 0}, lineColor: [0, 0, 0] },
                didParseCell: (hookData) => {
                    if (hookData.column.index === 1 || hookData.column.index === 2 || hookData.column.index === 3) {
                        hookData.cell.styles.halign = 'right';
                    }
                },
                willDrawCell: function (data) {
                    if (data.section === 'body') {
                        doc.setDrawColor(0, 0, 0);
                        doc.setLineWidth(0.5);

                        doc.line(
                            data.cell.x,
                            data.cell.y + data.cell.height,
                            data.cell.x + data.cell.width,
                            data.cell.y + data.cell.height
                        );
                    }
                },
            });
            if(!this.isCreditNote){
                doc.line(40, doc.lastAutoTable.finalY, 555, doc.lastAutoTable.finalY);
                doc.text('PLEASE MAKE PAYMENT BY TELEGRAPHIC TRANSFER, FREE OF ANY BANK CHARGES', 40, doc.lastAutoTable.finalY + 20);
                tableRows = this.inputs.map(input => [
                    input.label,
                    input.value ? `: ${input.value}` : ''
                ]);
                pageHeight = doc.lastAutoTable.finalY + 30;
                marginTop = doc.lastAutoTable.finalY + 30;
                currentRows = [];
                tableRows.forEach((tableRow) => {
                    pageHeight = pageHeight + 13;
                    if (pageHeight < maxRowLength) {
                        currentRows.push(tableRow);
                    } else {
                        pageHeight = 50;
                        doc.autoTable({
                            body: currentRows,
                            tableWidth: 'auto',
                            margin: { top: marginTop },
                            styles: { font: 'courier', fontStyle: 'bold', fontSize: 8, textColor: [0, 0, 0], cellPadding: 2 },
                            alternateRowStyles: { fillColor: [255, 255, 255] },
                            tableLineColor: [255, 255, 255],
                        });
                        doc.addPage();
                        marginTop = 50;
                        currentRows = [tableRow];
                    }
                })
                doc.autoTable({
                    body: currentRows,
                    tableWidth: 'auto',
                    pageBreak: 'auto',
                    rowPageBreak: 'avoid',
                    startY: marginTop ,
                    styles: { font: 'courier', fontStyle: 'bold', fontSize: 8, textColor: [0, 0, 0], cellPadding: 2 },
                    alternateRowStyles: { fillColor: [255, 255, 255] },
                    tableLineColor: [255, 255, 255]
                });

                let finalY = doc.lastAutoTable.finalY;
                this.addText(doc, finalY);
            }

            this.addFooters(doc);
            const base64String = doc.output('datauristring').split(',')[1];
            let fields = this.mapLastInvoiceFormFields();
            const selectedProducts = this.selectedProductInputs.map(product => product.id)
                .filter(id => typeof id === 'string' && id.length > 7);
            const invoiceRequest = {
                stemId: this.stemId,
                extraIds: selectedProducts,
                invoiceDate: this.stem.Mailing_Requirement__c?.includes('-3')
                    ? this._convertDate(new Date(this.stem.Delivery_Date__c))
                    : this._convertDate(new Date()),
                deliveryDate: this.isExtraCostOnly
                    ? this.serviceDeliveryDateValue
                    : this.stem.Delivery_Date__c
                    ? this._convertDate(new Date(this.stem.Delivery_Date__c))
                    : null,
                invoiceDueDate: this._convertDate(new Date(this.stem.Invoice_Due_Date__c)),
            };
            let pdfBody = base64String;
            if (includeDeliveryNotes) {
                const deliveryNotes = await getBDNBase64Strings({ entityIds: deliveryNoteEntityIds });
                const { PDFDocument } = window.pdfLib || window.PDFLib;
                const mergedPdf = await PDFDocument.create();
                for (const pdfFile of [base64String, ...deliveryNotes]) {
                    const bytes = Uint8Array.from(atob(pdfFile), character => character.charCodeAt(0));
                    const document = await PDFDocument.load(bytes);
                    const pages = await mergedPdf.copyPages(document, document.getPageIndices());
                    pages.forEach(page => mergedPdf.addPage(page));
                }
                const mergedBytes = await mergedPdf.save();
                let binary = '';
                for (let i = 0; i < mergedBytes.length; i += 8192) {
                    binary += String.fromCharCode(...mergedBytes.subarray(i, i + 8192));
                }
                pdfBody = btoa(binary);
            }
            if (useAtomicFinalSave) {
                invoice = await saveFinalBuyerInvoicePdf({ ...invoiceRequest, body: pdfBody });
            } else {
                const create = reviewedFxFingerprint ? createReviewedInvoice : createInvoice;
                invoice = await create({
                    ...invoiceRequest,
                    createProforma,
                    isCreditNote: this.isCreditNote,
                    ...(reviewedFxFingerprint ? { reviewedFxFingerprint } : {}),
                });
                await generateInvoicePDF({
                    invoiceId: invoice.Id,
                    invoiceVersionName: invoice.Name,
                    extraIds: selectedProducts,
                    body: pdfBody,
                    createProforma,
                    reviewedFxFingerprint,
                });
            }
            pdfSaved = true;
            await upsertLastInvoiceForm({ lastInvoiceForm: fields });
            if (operationSequence === this.invoiceFormLoadSequence) this.closeModal();
            fireEvent(this.pageRef, "refreshInvoices", true);
        } catch (error) {
            if (operationSequence !== this.invoiceFormLoadSequence) return;
            const body = error?.body;
            const errors = Array.isArray(body) ? body : [
                ...(body?.output?.errors ?? body?.pageErrors ?? []),
                ...Object.values(body?.output?.fieldErrors ?? body?.fieldErrors ?? {}).flat(),
            ];
            const detail = errors.map(issue => issue?.message).filter(Boolean).join(' ')
                || body?.message || error?.message || error?.statusText || 'Salesforce did not return an error message.';
            if (pdfSaved) {
                this.formLoadError = `Invoice ${invoice.Name} and its PDF were saved, but the last invoice form could not be saved. ${detail} Open the Invoices tab to view the invoice.`;
            } else if (invoice) {
                this.formLoadError = `Invoice record ${invoice.Name} was created, but PDF generation could not be confirmed. ${detail} Check that invoice in the Invoices tab before trying again.`;
            } else if (useAtomicFinalSave) {
                this.generationError = detail;
                if (this.managedReadiness) {
                    try {
                        const readiness = await getVariableChargeInvoiceReadiness({ stemId: this.stemId });
                        if (operationSequence === this.invoiceFormLoadSequence && readiness?.reason && !readiness.ready && detail.includes(readiness.reason)) {
                            this.dispatchEvent(new CustomEvent('readinesschanged'));
                            this.closeModal();
                        }
                    } catch (readinessError) {
                        // Preserve the original generation error when the check itself fails.
                    }
                }
            } else {
                this.formLoadError = detail;
            }
        } finally {
            if (operationSequence === this.invoiceFormLoadSequence) this.actionExecuted = true;
        }
    }

    saveByteArray(pdfName, byte) {
        var blob = new Blob([byte], { type: "application/pdf" });
        var link = document.createElement("a");
        link.href = window.URL.createObjectURL(blob);
        var fileName = pdfName;
        link.download = fileName;
        link.click();
    }

    addHeader(doc){
        doc.addImage(InvoiceHeaderLogo, 'JPEG', 150, 20, 280, 100, undefined, "FAST");
        doc.setTextColor(0,40,85);
        doc.setFontSize(10);
        let text = 'FRATELLI COSULICH BUNKERS (HK) LTD', xOffset = (doc.internal.pageSize.width / 2) - (doc.getStringUnitWidth(text) * doc.internal.getFontSize() / 2);
        doc.setFont('courier', 'bold');
        doc.text(text, xOffset, 135);
        doc.setFontSize(7);
        doc.line(40, 140, 555, 138);
        text = 'UNITS 02-03, 23/F, PLAZA 228, 228 WAN CHAI ROAD, HONG KONG   ; T +852-25299138 GENERAL@COSULICH.COM.HK';
        xOffset = (doc.internal.pageSize.width / 2) - (doc.getStringUnitWidth(text) * doc.internal.getFontSize() / 2);
        doc.text(text, xOffset, 147).setFont('courier', 'bold');
        doc.line(40, 150, 555, 150);
    }

    addText(doc, finalY){
        let interestRate = this.stem.Account__r.Interest_Rate__c ? Number(this.stem.Account__r.Interest_Rate__c).toFixed(2) + '%' : '1.0%'
        let interestText = this.proforma ? '' : '\nINTEREST WILL BE CHARGED AT ' + interestRate + ' PER MONTH PRORATED DAILY FOR LATE PAYMENT.'
        let wrappedText = doc.splitTextToSize('**IMPORTANT STATEMENT AND PAYMENT FRAUD PREVENTION ADVICE**\nWE SHALL MAINTAIN THE PRESENT BANK ACCOUNT IN THE FORESEEABLE FUTURE. PLEASE DO NOT ACCEPT ANY CHANGE ON THE PRESENT PAYMENT INSTRUCITON UNDER ANY CIRCUMSTANCES. IF YOU RECEIVE ANY NOTICE FOR CHANGE ON PAYMENT INSTRUCTION, DO NOT TRY TO VERIFY BY EMAIL BUT PLEASE CALL YOUR USUAL CONTACT IN OUR COMPANY BY PHONE.\n\nPLEASE MENTION OUR INVOICE REFERENCE NUMBER WHEN SENDING PAYMENT.' + interestText, 500);
        let iterations = 1;
        const defaultYJump = 10;
        let margin = finalY + 10;
        wrappedText.forEach((line) => {
        let posY = margin + defaultYJump * iterations++;
        if (posY > 730) {
            doc.addPage();
            iterations = 1;
            margin = 50;
            posY = 50;
        }
        doc.text(40, posY, line);
        });
    }

    addFooters(doc) {
        const pageCount = doc.internal.getNumberOfPages()
        for (var i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            if(this.stem.Account__r.Chop_Type_Buyer_Invoice__c === 'With Singature'){
                let img = new Image();
                img.src = InvoiceRoundChopWithSignature;
                doc.addImage(img, 'JPEG', 450, 730, 100, 90, undefined, "FAST");
            } else{
                let img = new Image();
                img.src = InvoiceRoundChop;
                doc.addImage(img, 'JPEG', 450, 730, 100, 100, undefined, "FAST");
            }
        }
    }

    mapLastInvoiceFormFields(){
        let fields = {};
        fields["Id"] = this.lastInvoiceForm ? this.lastInvoiceForm.Id : null;
        fields["Attn__c"] = JSON.stringify(this.attn);
        fields["Total__c"] = JSON.stringify(this.total);
        fields["Info_Text__c"] = this.infoText;
        fields["Products__c"] = JSON.stringify(this.productInputs);
        fields["Inputs__c"] = JSON.stringify(this.inputs);
        fields["STEM__c"] = this.stemId;
        fields["Vessel_Text__c"] = this.vesselText;
        fields["Today_Date__c"] = this.todayDate;
        fields["Buyer_Name__c"] = this.buyerName;
        fields["Broker_Name__c"] = this.brokerName;
        fields["Address__c"] = this.address;
        return fields;
    }

    closeModal() {
        this.invoiceFormLoadSequence++;
        this.inputs = [];
        this.productInputs = [];
        this.isModalOpen = false;
        this.actionExecuted = true;
        this.tradeDocument = undefined;
        this.tradeDocumentError = undefined;
    }

    makeId(length) {
        let result = "";
        let characters =
            "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
        let charactersLength = characters.length;
        for (let i = 0; i < length; i++) {
            result += characters.charAt(Math.floor(Math.random() * charactersLength));
        }
        return result;
    }

    setDateRange() {
        let startDateRange, endDateRange;
        let dateFields = [
            this.stem.ETA_Start_Date__c,
            this.stem.ETB_Start_Date__c,
            this.stem.ETCD_Start_Date__c,
            this.stem.ETD_Start_Date__c,
            this.stem.ETA_End_Date__c,
            this.stem.ETB_End_Date__c,
            this.stem.ETCD_End_Date__c,
            this.stem.ETD_End_Date__c,
        ];
        if (this.stem.ETA_ETB__c.value !== "PROMPT") {
            startDateRange = this.getMinDate(dateFields);
            endDateRange = this.getMaxDate(dateFields);
            return endDateRange && startDateRange && startDateRange !== endDateRange
                ? startDateRange + "-" + endDateRange
                : startDateRange
                    ? startDateRange
                    : "";
        } else if (this.stem.ETA_ETB__c.value === "PROMPT") {
            startDateRange = new Date(this.expectedDeliveryDateValue).toLocaleDateString('en-GB');
            endDateRange = this.getMaxDate(dateFields);
            return endDateRange && startDateRange && startDateRange !== endDateRange
                ? startDateRange + "-" + endDateRange
                : startDateRange
                    ? startDateRange
                    : "";
        }
    }

    getMinDate(dates) {
        dates = dates.filter(Boolean);
        if (dates.length === 0) return null;
        let startDate = new Date(
            Math.min(
                ...dates.map((date) => {
                    return new Date(date);
                })
            )
        );
        return startDate.toLocaleDateString('en-GB')
    }

    getMaxDate(dates) {
        dates = dates.filter(Boolean);
        if (dates.length === 0) return null;
        let endDate = new Date(
            Math.max(
                ...dates.map((date) => {
                    return new Date(date);
                })
            )
        );
        return endDate.toLocaleDateString('en-GB')
    }

    _convertDate(date) {
        if (!date) {
            return undefined
        } else {
            let day = date.getDate();
            day = day < 10 ? '0' + day : day;
            let month = date.getMonth() + 1;
            month = month < 10 ? '0' + month : month;
            let year = date.getFullYear();
            return year + '-' + month + '-' + day;
        }
    }

    numberWithCommas(num) {
        return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    }
}
