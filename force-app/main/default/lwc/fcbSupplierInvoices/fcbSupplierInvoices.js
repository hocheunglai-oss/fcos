import { api, LightningElement, track, wire } from "lwc";
import {ShowToastEvent} from "lightning/platformShowToastEvent";
import { CurrentPageReference } from 'lightning/navigation';
import loadDraft from "@salesforce/apex/FcosTradeDocumentService.loadInvoiceDraft";
import saveDraft from "@salesforce/apex/FcosTradeDocumentService.saveInvoiceDraft";
import getSupplierInvoiceTemplates from "@salesforce/apex/StemProcessingController.getSupplierInvoiceTemplates";
import getSupplierInvoicesOptions from "@salesforce/apex/StemProcessingController.getSupplierInvoicesOptions";
import getSupplierRefcodeIndex from "@salesforce/apex/MyobDataExportController.getSupplierRefcodeIndex";
import { NavigationMixin } from "lightning/navigation";
import { fireEvent } from 'c/pubsub';
import { refreshApex } from "@salesforce/apex";
import { updateRecord , createRecord} from "lightning/uiRecordApi";
import previewTradeDocument from "@salesforce/apex/VariableChargeInvoiceReadinessService.previewSupplierTradingDocument";
import recordNativeSupplierInvoice from "@salesforce/apex/FcosTradeDocumentService.recordSupplierInvoice";
import supplierUsesInvoiceDateRates from "@salesforce/apex/FcosTradeDocumentService.supplierUsesInvoiceDateRates";
import reviewSupplierInvoiceV2 from "@salesforce/apex/FcosTradeDocumentService.reviewSupplierInvoiceV2";
import recordSupplierInvoiceV2 from "@salesforce/apex/FcosTradeDocumentService.recordSupplierInvoiceV2";
import pendingSupplierInvoiceV2Attachments from "@salesforce/apex/FcosTradeDocumentService.pendingSupplierInvoiceV2Attachments";
import attachSupplierInvoiceV2File from "@salesforce/apex/FcosTradeDocumentService.attachSupplierInvoiceV2File";
import getSupplierVariableChargeReadiness from "@salesforce/apex/VariableChargeInvoiceReadinessService.getSupplierReadiness";
import getSupplierMasterContractReadiness from "@salesforce/apex/MasterContractInvoiceReadinessService.getSupplierReadiness";


const COLS = [
  {
    label: 'Product Input',
    fieldName: 'productName',
    type: 'text',
  },
  {
    label: 'Input',
    fieldName: 'input',
    type: 'text',
  },
  {
    label: 'Issued',
    fieldName: 'issued',
    type: 'boolean',
  }
]

const FCBS_NAME = 'FRATELLI COSULICH BUNKERS (S) PTE LTD';
const KOREA_PORT = 'KOREA';

export default class FcbSupplierInvoices extends  NavigationMixin (
    LightningElement
){
  _recordId;
  @api get recordId() { return this._recordId; }
  set recordId(value) {
    if (value === this._recordId) return;
    this._recordId = value;
    if (this.resumingPendingAttachment) {
      this.createdNativeInvoiceId = null;
      this.resumingPendingAttachment = false;
      this.usesInvoiceDateRates = false;
      this.invoiceNumber = null;
    }
    this.pendingAttachments = [];
    this.attachmentLookupError = '';
    if (this.isConnected) this.loadPendingAttachments();
  }
  @api stem;
  @track error;
  @track productSuppliers;
  @track wiredProductSuppliers;
  @track supplierInvoices;
  @track supplierValue;
  @track optionValue;
  paymentTermValue;
  @track bankDetailsValue = '';
  isSaved = true;
  options;
  bankDetailOptions;
  totalSumForSupplierText = '';
  invoiceDateValue;
  @track deliveryDateValue;
  @track invoiceAmountValue;
  calculatedAmount;
  @track supplierVariableChargeReadiness;
  @track currencyReview;
  @track currencyReviewError = '';
  currencyReviewLoading = false;
  currencyReviewRequest = 0;
  createdNativeInvoiceId = null;
  usesInvoiceDateRates = false;
  reviewedV2Request = null;
  pendingV2Invoice = null;
  pendingAttachments = [];
  resumingPendingAttachment = false;
  attachmentLookupError = '';
  attachmentLookupSequence = 0;
  draftBusy = false;
  draftError = '';
  draftMessage = '';
  draftRevision = null;
  draftScopeKey = null;
  draftRequest = 0;
  draftLoadFailed = false;


  get isHkdInvoice() { return this.currencyReview?.currencyCode === 'HKD'; }
  get isManagedInvoice() { return this.usesInvoiceDateRates || this.isHkdInvoice || Boolean(this.currencyReview?.reissueOfId); }
  get nativeInvoiceRecorded() { return Boolean(this.createdNativeInvoiceId); }
  get invoiceDetailsLocked() { return this.draftBusy || !this.isSaved || this.nativeInvoiceRecorded || Boolean(this.pendingV2Invoice); }
  get invoiceAmountDisabled() { return this.isManagedInvoice || this.invoiceDetailsLocked; }
  get invoiceAmountLabel() {
    const currencyCode = this.currencyReview?.currencyCode;
    if (this.usesInvoiceDateRates && !currencyCode) return 'Invoice Amount';
    return `Invoice Amount (${currencyCode || 'USD'})`;
  }
  get createButtonLabel() {
    if (this.createdNativeInvoiceId) return 'Retry Invoice File Attachment';
    return this.pendingV2Invoice ? 'Recover Supplier Invoice' : 'Create Supplier Invoice';
  }
  get convertedChargeLines() {
    return this.currencyReview?.lines?.filter(line => line.originalChargeCurrency) || [];
  }

  get currencyReviewSummary() {
    if (!this.currencyReview) return '';
    if (this.usesInvoiceDateRates) {
      const accounting = this.currencyReview.usdTotal == null ? 'Pending Finance rate approval'
        : `USD reporting ${this._numberWithCommas(Number(this.currencyReview.usdTotal))}`;
      const settlement = this.currencyReview.nativeTotal == null ? 'Invoice total pending'
        : `${this.currencyReview.currencyCode} ${this._numberWithCommas(Number(this.currencyReview.nativeTotal))}`;
      return `${settlement} · ${accounting} · Invoice date ${this.currencyReview.invoiceDate}`;
    }
    return this.isHkdInvoice
      ? `HKD ${this._numberWithCommas(Number(this.currencyReview.nativeTotal))} · USD ${this._numberWithCommas(Number(this.currencyReview.usdTotal))} · Company rate ${this.currencyReview.rate} HKD per USD`
      : `USD ${this._numberWithCommas(Number(this.currencyReview.usdTotal))}`;
  }
  get showLegacyHkdReview() { return !this.usesInvoiceDateRates && this.isHkdInvoice; }
  get currencyConfirmedAt() { return this.currencyReview?.confirmedAt || ''; }

  get showPendingAttachments() {
    return !this.invoiceDetailsLocked && this.pendingAttachments.length > 0;
  }

  async loadPendingAttachments() {
    const stemId = this.recordId;
    const sequence = ++this.attachmentLookupSequence;
    if (!stemId) return;
    this.attachmentLookupError = '';
    try {
      const invoices = await pendingSupplierInvoiceV2Attachments({ stemId });
      if (sequence !== this.attachmentLookupSequence || stemId !== this.recordId) return;
      this.pendingAttachments = invoices.map(({ Name, Id }) => ({ label: Name, value: Id }));
    } catch {
      if (sequence !== this.attachmentLookupSequence || stemId !== this.recordId) return;
      this.attachmentLookupError = 'Pending invoice attachments could not be loaded.';
    }
  }

  handleResumeAttachment(event) {
    const invoice = this.pendingAttachments.find(({ value }) => value === event.detail.value);
    if (!invoice || this.invoiceDetailsLocked) return;
    this.resumingPendingAttachment = true;
    this.invoiceNumber = invoice.label;
    this.createdNativeInvoiceId = invoice.value;
    this.usesInvoiceDateRates = true;
    this.currencyReviewError = '';
  }

  get draftSaveDisabled() {
    return this.invoiceDetailsLocked || this.currencyReviewLoading || this.draftLoadFailed || !this.usesInvoiceDateRates
      || !this.invoiceDateValue || !this.supplierValue || !this.selectedProducts?.length || !this.draftScopeKey
      || Boolean(this.productInfo?.some(product => this.selectedProducts.includes(product.id) && product.issued));
  }

  currentDraftScope() {
    return { stemId: this.recordId, direction: 'Buy', supplierId: this.supplierValue, lineIds: [...this.selectedProducts].sort() };
  }

  resetDraftScope() {
    this.draftRequest += 1;
    this.draftScopeKey = null;
    this.draftRevision = null;
    this.draftError = '';
    this.draftMessage = '';
    this.draftLoadFailed = false;
    this.draftBusy = false;
  }

  async loadSelectedDraft() {
    const scope = this.currentDraftScope();
    const key = JSON.stringify(scope);
    if (this.draftScopeKey === key) return;
    const request = ++this.draftRequest;
    this.draftBusy = true;
    this.draftError = '';
    this.draftMessage = '';
    this.draftLoadFailed = false;
    this.draftScopeKey = null;
    this.draftRevision = null;
    try {
      const result = await loadDraft(scope);
      if (request !== this.draftRequest || key !== JSON.stringify(this.currentDraftScope())) return;
      if (result) {
        const payload = JSON.parse(result.payload);
        this.invoiceDateValue = payload.invoiceDate;
        this.deliveryDateValue = payload.deliveryDate;
        this.invoiceNumber = payload.reference;
        this.bankDetailsValue = payload.bankDetails;
        this.fcbsReference = payload.fcbsReference;
        this.draftRevision = result.revision;
        this.draftMessage = 'Saved draft restored. Review the currency rate before creating the invoice.';
        this.currencyReview = null;
        this.reviewedV2Request = null;
        this.invoiceAmountValue = null;
      }
      this.draftScopeKey = key;
    } catch (error) {
      if (request !== this.draftRequest) return;
      this.draftLoadFailed = true;
      this.draftError = error.body?.message || error.message || 'Unable to load the saved draft.';
    } finally { if (request === this.draftRequest) this.draftBusy = false; }
  }

  async handleSaveDraft() {
    if (this.draftSaveDisabled) return;
    const scope = this.currentDraftScope();
    const request = ++this.draftRequest;
    const payload = { invoiceDate: this.invoiceDateValue || null, deliveryDate: this.deliveryDateValue || null,
      reference: this.invoiceNumber || '', bankDetails: this.bankDetailsValue || '',
      fcbsReference: this.fcbsReferenceVisible ? this.fcbsReference || '' : '' };
    this.draftBusy = true;
    this.draftError = '';
    this.draftMessage = '';
    try {
      const result = await saveDraft({ ...scope, payload: JSON.stringify(payload), expectedRevision: this.draftRevision });
      if (request !== this.draftRequest) return;
      this.draftRevision = result.revision;
      this.draftMessage = 'Supplier invoice draft saved.';
    } catch (error) {
      if (request !== this.draftRequest) return;
      this.draftError = error.body?.message || error.message || 'Unable to save the draft.';
    } finally { if (request === this.draftRequest) this.draftBusy = false; }
  }

  selectedInvoiceDetails() {
    return { stemId: this.recordId, supplierId: this.supplierValue, lineIds: [...this.selectedProducts],
      invoiceDate: this.invoiceDateValue, deliveryDate: this.deliveryDateValue, reference: this.invoiceNumber || '',
      bankDetails: this.bankDetailsValue || '', fcbsReference: this.fcbsReferenceVisible ? this.fcbsReference || '' : '' };
  }

  invalidateV2Review() {
    if (this.invoiceDetailsLocked || (!this.usesInvoiceDateRates && !this.currencyReviewLoading)) return;
    this.currencyReviewRequest += 1;
    this.currencyReviewLoading = false;
    this.currencyReview = null;
    this.reviewedV2Request = null;
    this.currencyReviewError = '';
    if (this.usesInvoiceDateRates) this.invoiceAmountValue = null;
  }

  async refreshCurrencyReview(event) {
    if (this.invoiceDetailsLocked) return;
    const request = ++this.currencyReviewRequest;
    this.currencyReview = null;
    this.reviewedV2Request = null;
    this.currencyReviewError = '';
    if (!this.supplierValue || !this.selectedProducts?.length) {
      this.usesInvoiceDateRates = false;
      this.currencyReviewLoading = false;
      return;
    }
    this.currencyReviewLoading = true;
    try {
      const scope = { stemId: this.recordId, supplierId: this.supplierValue, lineIds: [...this.selectedProducts] };
      const versioned = await supplierUsesInvoiceDateRates(scope);
      if (request !== this.currencyReviewRequest) return;
      this.usesInvoiceDateRates = versioned;
      const details = this.selectedInvoiceDetails();
      if (versioned) {
        await this.loadSelectedDraft();
        if (request !== this.currencyReviewRequest) return;
        this.invoiceAmountValue = null;
        if (!event) return;
        if (this.partialCIA) throw new Error('Invoice-date valuation requires supported supplier payment terms.');
        const review = await reviewSupplierInvoiceV2(details);
        if (request !== this.currencyReviewRequest) return;
        this.reviewedV2Request = details;
        this.currencyReview = review;
        this.invoiceAmountValue = review.nativeTotal == null ? null : Number(review.nativeTotal);
        return;
      }
      const review = await previewTradeDocument(scope);
      if (request !== this.currencyReviewRequest) return;
      this.currencyReview = review;
      if (review.currencyCode === 'HKD' || review.reissueOfId) this.invoiceAmountValue = Number(review.nativeTotal);
    } catch (error) {
      if (request !== this.currencyReviewRequest) return;
      this.currencyReviewError = error.body?.message || error.message || 'Review and confirm supplier trading prices before creating the invoice.';
    } finally { if (request === this.currencyReviewRequest) this.currencyReviewLoading = false; }
  }

  async recordReviewedV2Invoice() {
    if (!this.pendingV2Invoice) {
      const review = this.currencyReview;
      if (review && review.usdTotal == null) throw new Error('Finance must approve an exchange rate for this date before issuance.');
      if (!this.reviewedV2Request || !review?.fxFingerprint || !review?.intentFingerprint
        || JSON.stringify(this.selectedInvoiceDetails()) !== JSON.stringify(this.reviewedV2Request)) {
        throw new Error('Review the exact supplier invoice details before recording it.');
      }
      this.pendingV2Invoice = { ...this.reviewedV2Request, reviewedFx: review.fxFingerprint, reviewedIntent: review.intentFingerprint,
        operationId: globalThis.crypto.randomUUID() };
    }
    this.createdNativeInvoiceId = await recordSupplierInvoiceV2(this.pendingV2Invoice);
    this.pendingV2Invoice = null;
    await this.finishNativeInvoice();
  }

  async finishNativeInvoice() {
    const stemId = this.recordId;
    const recovering = this.resumingPendingAttachment;
    const binder = recovering ? this.template.querySelector('[data-supplier-recovery-upload]')
      : this.template.querySelector('c-fcb-file-upload-binder');
    if (!binder) throw new Error('The invoice was recorded. Refresh and attach its supplier invoice file.');
    binder.relatedTo = this.createdNativeInvoiceId;
    if (this.usesInvoiceDateRates) {
      const invoiceId = this.createdNativeInvoiceId;
      const attached = await binder.bindWithParent(({ fileId }) => attachSupplierInvoiceV2File({ invoiceId, fileId }));
      if (!attached) throw new Error('Choose the supplier invoice PDF or image to complete the invoice.');
    } else {
      await binder.bindWithParent();
    }
    if (this.recordId !== stemId) return;
    const wasVersioned = this.usesInvoiceDateRates;
    const completedId = this.createdNativeInvoiceId;
    this.pendingAttachments = this.pendingAttachments?.filter(({ value }) => value !== completedId) || [];
    this.createdNativeInvoiceId = null;
    this.resumingPendingAttachment = false;
    this.handleReset();
    if (wasVersioned) await this.loadPendingAttachments();
    await Promise.all([refreshApex(this.wiredProductSuppliers), refreshApex(this.wiredSupplierInvoices)]);
    this.isSaved = true;
    this.dispatchEvent(new ShowToastEvent({ title: 'Supplier Invoice Saved', variant: 'success' }));
    fireEvent(this.pageRef, 'refreshSupplierInvoicesList', true);
  }

  @track productColumns = COLS;
  @track productInfo;
  @track selectedProducts;

  wiredSupplierInvoices;
  supplierInvoices;

  @track invoiceNumber;

  @track fcbsReferenceVisible = false;
  @track fcbsReference;

  @wire(CurrentPageReference) pageRef;

  @track partialCIA = false;
  @track partialAmount;

  connectedCallback(){
    this.invoiceDateValue = this._convertDate(new Date());
    this.loadPendingAttachments();
  }

  get supplierInvoiceCreateDisabled() {
    if (this.createdNativeInvoiceId || this.pendingV2Invoice) return !this.isSaved;
    return !this.isSaved || this.draftBusy || this.currencyReviewLoading || this.currencyReview?.requiresSettlementEvidence || (this.selectedProducts?.length > 0 && (!this.currencyReview || (this.usesInvoiceDateRates && this.currencyReview.usdTotal == null))) || (this.supplierVariableChargeReadiness && this.supplierVariableChargeReadiness.ready !== true);
  }

  async loadSupplierVariableChargeReadiness() {
    if (!this.recordId || !this.supplierValue) {
      this.supplierVariableChargeReadiness = null;
      return null;
    }
    try {
      const params = { stemId: this.recordId, supplierId: this.supplierValue };
      const [masterContract, variableCharges] = await Promise.all([
        getSupplierMasterContractReadiness(params),
        getSupplierVariableChargeReadiness(params),
      ]);
      if (masterContract && masterContract.ready !== true) {
        this.supplierVariableChargeReadiness = {
          ...masterContract,
          linkLabel: 'Open Master Contracts in FCOS',
        };
      } else {
        this.supplierVariableChargeReadiness = {
          ...variableCharges,
          linkLabel: 'Open FCOS task',
        };
      }
      return this.supplierVariableChargeReadiness;
    } catch (error) {
      this.supplierVariableChargeReadiness = {
        ready: false,
        requiresVariableChargeReview: true,
        reason: 'Supplier Invoice readiness could not be checked. Refresh, then open the FCOS task if the problem continues.',
        fcosUrl: `https://fcos.fcuno.com/master-contracts`,
        linkLabel: 'Open FCOS',
      };
      return this.supplierVariableChargeReadiness;
    }
  }

  @api
  refreshData(){
    this.handleReset();    
    refreshApex(this.wiredProductSuppliers);
    refreshApex(this.wiredSupplierInvoices);
  }


  @wire(getSupplierInvoicesOptions, { stemId: "$recordId" })
  getSupplierInvoices(result) {
    this.wiredSupplierInvoices = result;    
    if (result.data) {      
      this.supplierInvoices = result.data;
    } else {
      this.supplierInvoices = [];
    }
  };

  @wire(getSupplierInvoiceTemplates, { stemId: "$recordId" })
  wiredSupplierInvoiceTemplate(value) {
    const {data,error} = value;
    this.wiredProductSuppliers = value;
    if (data) {
      this.productSuppliers = data;
      this.error = undefined;
      let suppliersPicklist = [];
      this.productSuppliers.forEach(stemLineItem => {
        if (stemLineItem.supplierId) {
          suppliersPicklist.push({ label: stemLineItem.supplierName + ': ' + stemLineItem.paymentTerm,
             value: stemLineItem.supplierId + '_' + stemLineItem.paymentTerm,
             supplierId: stemLineItem.supplierId,
             paymentTerm: stemLineItem.paymentTerm})
        }
      })
      let filteredSuppliersPicklist = suppliersPicklist.filter((element , index, self)  =>
                                                         self.map(x => x.value)
                                                             .indexOf(element.value) === index);                                          
      this.options = filteredSuppliersPicklist;
      this.supplierValue = null;
    } else if (error) {
      console.error(error);
      
      this.error = error;
      this.productSuppliers = undefined;
    }
  }

  

  async handleSubmit(event) {
    try {
      this.isSaved = false;
      this.currencyReviewError = '';
      if (this.createdNativeInvoiceId) { await this.finishNativeInvoice(); return; }
      if (this.pendingV2Invoice) { await this.recordReviewedV2Invoice(); return; }
      const readiness = await this.loadSupplierVariableChargeReadiness();
      if (readiness && readiness.ready !== true) {
        this.dispatchEvent(new ShowToastEvent({
          title: 'Supplier Invoice verification required',
          message: readiness.reason,
          variant: 'error',
        }));
        this.isSaved = true;
        return;
      }
      if(this.productInfo.filter(product => this.selectedProducts.includes(product.id) && product.issued).length > 0){
        const evt = new ShowToastEvent({
          title: "Error",
          message: "Issued product has been selected",
          variant: "error"
        });
        this.dispatchEvent(evt);
        this.isSaved = true;
        return;
      }
      if (this.productInfo.some(product =>
          this.selectedProducts.includes(product.id) &&
          product.objectType === 'STEM Line Item' &&
          !product.quantityDeliveredPerBDN
      )) {
          const evt = new ShowToastEvent({
              title: "Error",
              message: "Selected products doesn't have Quantity Delivered per BDN set",
              variant: "error"
          });
          this.dispatchEvent(evt);
          this.isSaved = true;
          return;
      }
      if(!this.validateInputsAndGetValidationResult()){
        const evt = new ShowToastEvent({
          title: "Error",
          message: "Please fill all required fields",
          variant: "error"
        });
        this.dispatchEvent(evt);
        this.isSaved = true;
        return;
      }
      if(this.selectedProducts.length === 0){
        const evt = new ShowToastEvent({
          title: "Error",
          message: "Please select items",
          variant: "error"
        });
        this.dispatchEvent(evt);
        this.isSaved = true;
        return;
      }
      if (this.usesInvoiceDateRates) { await this.recordReviewedV2Invoice(); return; }
      const reviewedCurrency = this.currencyReview;
      const latest = await previewTradeDocument({ stemId: this.recordId, supplierId: this.supplierValue, lineIds: [...this.selectedProducts] });
      this.currencyReview = latest;
      if (latest.currencyCode === 'HKD' || latest.reissueOfId) this.invoiceAmountValue = Number(latest.nativeTotal);
      if (!reviewedCurrency || latest.fingerprint !== reviewedCurrency.fingerprint) {
        throw new Error('Supplier prices, selected lines or currency changed. Review the refreshed amount before creating the invoice.');
      }
      let products = this.productInfo.filter(product => this.selectedProducts.includes(product.id))
      const fields = {};
      fields.Name = this.invoiceNumber;
      fields.Invoice_Amount__c = this.isManagedInvoice ? Number(this.currencyReview.usdTotal) : this.invoiceAmountValue;
      fields.Bank_Details__c = this.bankDetailsValue ? this.bankDetailsValue : '';
      fields.FCBS_Reference__c = this.fcbsReferenceVisible ? this.fcbsReference : '';
      fields.Supplier__c = this.supplierValue;
      fields.Supplier_Delivery_Date__c = this.deliveryDateValue;
      fields.Invoice_Date__c = this.invoiceDateValue;
      fields.Payment_Term__c = this.paymentTermValue;
      fields.Partial_CIA__c = this.partialCIA;
      fields.Partial_Amount__c = this.partialCIA ? this.partialAmount : null;
      fields.Partial_Invoice_Due_Date__c = this.partialCIA ? this.deliveryDateValue : null;
      fields.Exported__c = products.some(product => product.exported);
      fields.Is_CSV_Info_Changed__c = fields.Exported__c
        && (products.length !== this.productInfo.length || this.invoiceAmountValue !== this.calculatedAmount 
          || products.some(product => product.isChanged)
        );
      fields.Refcode_Index__c = products.find(product => Boolean(product.refcodeIndex))?.refcodeIndex;
      if(Boolean(fields.Refcode_Index__c) === false){
        fields.Refcode_Index__c = await getSupplierRefcodeIndex({stemId: this.recordId, supplierId: this.supplierValue});
      }

      const daysToAdd = ['CIA', 'Deposit'].includes(this.paymentTermValue)
          ? 0
          : parseInt(this.paymentTermValue) || 0;

      const expectedDueDate = new Date(this.deliveryDateValue);
      expectedDueDate.setDate(expectedDueDate.getDate() + daysToAdd);

      const expectedDateStr = expectedDueDate.toISOString().split('T')[0];
      if (this.isManagedInvoice) {
        fields.Invoice_Due_Date__c = expectedDateStr;
        this.createdNativeInvoiceId = await recordNativeSupplierInvoice({ stemId: this.recordId, supplierId: this.supplierValue,
          lineIds: [...this.selectedProducts], reviewedFxFingerprint: this.currencyReview.fingerprint, invoiceFields: fields });
        await this.finishNativeInvoice();
        return;
      }
      const supplierInvoice = this.supplierInvoices.find(supplierInvoice => supplierInvoice.Supplier__c === this.supplierValue 
        && supplierInvoice.STEM__c === this.recordId && supplierInvoice.Supplier_Delivery_Date__c === this.deliveryDateValue
        && supplierInvoice.Invoice_Due_Date__c === expectedDateStr);
   
      if (supplierInvoice) {
        fields["Id"] = supplierInvoice.Id;
        fields["Invoice_Amount__c"] = supplierInvoice.Invoice_Amount__c + this.invoiceAmountValue;
        const recordToUpdate = { fields };
        updateRecord(recordToUpdate).then((result) => {
          this.handleSuccess(result);
        })
      } else {
        fields.STEM__c = this.recordId;
        const recordInput = { apiName: 'Supplier_Invoice__c', fields };
        createRecord(recordInput).then((result) => {
          this.handleSuccess(result);
        }).catch(error => {
          console.error('Full error: ', JSON.stringify(error, null, 2));
          
        })
      } 
    } catch (error) {
      this.currencyReviewError = `${this.createdNativeInvoiceId ? 'Invoice recorded; retry attaching the file. ' : this.pendingV2Invoice ? 'Recover this exact invoice before changing its details. ' : ''}${error.body?.message || error.message || 'Unable to create supplier invoice.'}`;
      this.dispatchEvent(new ShowToastEvent({ title: 'Supplier Invoice requires attention', message: this.currencyReviewError, variant: 'error' }));
      this.isSaved = true;
    }
  }



  handleSuccess(result) {
    try {
    let fileUploadBinder = this.template.querySelector('c-fcb-file-upload-binder');
    fileUploadBinder.relatedTo = result.id;
    fileUploadBinder.bindWithParent().then(() => {
      let recordsToUpdate = [];
      this.productInfo.forEach((product) => {
        const fields = {};
        fields.Id = product.id;
        if(this.selectedProducts.includes(product.id)){
          fields.Supplier_Input__c = '🟢';
          fields.Supplier_Issued__c = true;
          fields.Supplier_Invoice__c = result.id;
        }
        recordsToUpdate.push({ fields });
      });
      Promise.all(recordsToUpdate.map((record) => updateRecord(record)))
        .then((record) => {
          this.handleReset();
          refreshApex(this.wiredProductSuppliers);
          refreshApex(this.wiredSupplierInvoices);
          this.isSaved = true;
          const evt = new ShowToastEvent({
            title: "Supplier Invoice Saved",
            variant: "success"
          });
          this.dispatchEvent(evt);
          fireEvent(this.pageRef, 'refreshSupplierInvoicesList', true);
        }) 
    });   
    } catch (error) {
      console.error(error)
    }     
  }

  validateInputsAndGetValidationResult() {
    let fields = [...this.template.querySelectorAll('lightning-input-field'), ...this.template.querySelectorAll('lightning-input'),
      ...this.template.querySelectorAll('lightning-combobox')];
    let isValid = true;
    fields.forEach(field => {
      if (field.required && !field.value) {
        field.reportValidity();
        isValid = false;
      } else {
        field.reportValidity();
      }
    });
    return isValid;
  }

  handleChangeInvoiceNumber(event){
    if (this.invoiceDetailsLocked) return;
    this.invalidateV2Review();
    this.invoiceNumber = event.detail.value;
  }

  handleChangeDeliveryDate(event){
    if (this.invoiceDetailsLocked) return;
    this.invalidateV2Review();
    this.deliveryDateValue = event.detail.value;
  }

  handleChangeInvoiceDate(event){
    if (this.invoiceDetailsLocked) return;
    this.invalidateV2Review();
    this.invoiceDateValue = event.detail.value;
  }

  handleChangeFcbsReference(event){
    if (this.invoiceDetailsLocked) return;
    this.invalidateV2Review();
    this.fcbsReference = event.detail.value;
  }

  async handleChange(event){
    if (this.invoiceDetailsLocked) return;
    try {
      const [supplierId, paymentTerm] = event.detail.value.split('_');
      this.resetDraftScope();
      this.optionValue = event.detail.value;
      this.supplierValue = supplierId;
      this.paymentTermValue = paymentTerm
      let products = this.productSuppliers.filter(element => element.supplierId === this.supplierValue && element.paymentTerm === this.paymentTermValue);   
      this.productInfo = products;
      this.selectedProducts = []; 
      this.setBankDetailOptions(products);
      this.setFcsbReference(products);
      this.recaclulateInoviceAmountValue();
      await this.loadSupplierVariableChargeReadiness();
      await this.refreshCurrencyReview();
    } catch (error) {
      console.error(error)
    } 
  }

  setBankDetailOptions(products) {
    let bankD = products[0].bankDetails;
    let bankDetails = bankD ? bankD.split("\r\n") : [];
    let bankDetailsPicklist = [];
    bankDetailsPicklist.push({ label: "Not Provided", value: "Not Provided" })
    bankDetails.forEach(element => {
      bankDetailsPicklist.push({ label: element, value: element })
    })
    this.bankDetailOptions = bankDetailsPicklist;
  }

  setFcsbReference(products){
    this.fcbsReferenceVisible = products[0].supplierName === FCBS_NAME && this.stem.Port__r.value.fields.Country__c.value === KOREA_PORT;
  }

  recaclulateInoviceAmountValue(event){
    let products = this.productInfo.filter(product => this.selectedProducts.includes(product.id));
    let stemLineItemSum = 0, productExtraChargesSum = 0, stemExtraChargesSum = 0;
    this.partialAmount = 0;
    this.partialCIA = false;
    products.forEach(product => {
      if(product.objectType === "STEM Line Item"){
        stemLineItemSum += product.totalCost;
        if(product.partialCIA){
          this.partialCIA = true;
          this.partialAmount = product.partialAmount;
        }
      }
      else if (product.objectType === "Product Charge") {
        productExtraChargesSum += product.totalCost;
      } else {
        stemExtraChargesSum += product.totalCost;
      }
    })
    this.invoiceAmountValue = Number(stemLineItemSum.toFixed(2)) + Number(productExtraChargesSum.toFixed(2)) + Number(stemExtraChargesSum.toFixed(2));
    this.partialAmount = Number(this.partialAmount.toFixed(2));
    this.calculatedAmount = this.invoiceAmountValue
    this.totalSumForSupplierText =
      this._numberWithCommas(stemLineItemSum) +
      "$ + " +
      this._numberWithCommas(productExtraChargesSum) +
      "$ + " +
      this._numberWithCommas(stemExtraChargesSum) +
      "$";
    let stemLineItems = products.filter(product => product.objectType === "STEM Line Item");
    if(Array.isArray(stemLineItems) && stemLineItems.length > 0 && !Boolean(this.deliveryDateValue)){      
      let defaultDeliveryDate = stemLineItems[0].bdnDeliveryDate;
      this.deliveryDateValue = stemLineItems.every(stemLineItem => stemLineItem.bdnDeliveryDate === defaultDeliveryDate) ? defaultDeliveryDate : this.deliveryDateValue      
    } 
  }

  async handleProductChange(event) {
    if (this.invoiceDetailsLocked) return;
    try { 
      this.resetDraftScope();
      this.selectedProducts = event.detail.selectedRows.map(row => row.id);
      this.recaclulateInoviceAmountValue();
      await this.refreshCurrencyReview();
    } catch (error) {
      console.error(error)
    }

  }

  handleBankDetailChange(event){
    if (this.invoiceDetailsLocked) return;
    this.invalidateV2Review();
    this.bankDetailsValue = event.target.value;
  }
  
  handleChangeInvoiceAmount(event){
    if (this.isManagedInvoice) return;
    this.invoiceAmountValue = event.target.value;
  }

  handleError(event) {
    this.isSaved = true;
    const evt = new ShowToastEvent({
      title: "Error",
      message: event.detail.detail,
      variant: "error"
    });
    this.dispatchEvent(evt);
  }

  handleReset() {
    if (this.pendingV2Invoice || this.createdNativeInvoiceId) return;
    this.resetDraftScope();
    this.usesInvoiceDateRates = false;
    this.reviewedV2Request = null;
    this.currencyReviewRequest += 1;
    this.currencyReview = null;
    this.currencyReviewError = '';
    this.currencyReviewLoading = false;
    this.createdNativeInvoiceId = null;
    this.productInfo = null;
    this.invoiceNumber = null;
    this.selectedProducts = [];
    this.supplierValue = null;
    this.paymentTermValue = null;
    this.bankDetailsValue = null;
    this.deliveryDateValue = null;
    this.invoiceAmountValue = null;
    this.optionValue = null;
    this.fcbsReference = null;
    this.fcbsReferenceVisible = false;
    this.supplierVariableChargeReadiness = null;
    this.partialCIA = false;
    this.partialAmount = null;
    const inputFields = this.template.querySelectorAll(
        'lightning-input-field'
    );
    if (inputFields) {
      inputFields.forEach(field => {
        if (field.fieldName !== "STEM__c"){
          field.reset();
        }
      });
    }  
  }

  _convertDate(date) {
    let day = date.getDate();
    day = day < 10 ? '0' + day : day;
    let month = date.getMonth() + 1;
    month = month < 10 ? '0' + month : month;
    let year = date.getFullYear();
    return year + '-' + month + '-' + day;
  }

  _numberWithCommas(num) {
    return num.toFixed(2).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
}
