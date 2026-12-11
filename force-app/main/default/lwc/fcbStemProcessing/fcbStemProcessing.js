import getReviewedBuyerProformaIds from "@salesforce/apex/InvoiceController.getReviewedBuyerProformaIds";
import deleteReviewedBuyerProforma from "@salesforce/apex/InvoiceController.deleteReviewedBuyerProforma";
import LightningConfirm from "lightning/confirm";
import buyerReviewedProformaAvailable from "@salesforce/apex/InvoiceController.buyerReviewedProformaAvailable";
import getBuyerInvoiceTabReadiness from "@salesforce/apex/InvoiceController.getBuyerInvoiceTabReadiness";
import sendBuyerChargeReminder from "@salesforce/apex/InvoiceController.sendBuyerChargeReminder";
import { LightningElement, api, wire, track } from "lwc";
import { ShowToastEvent } from "lightning/platformShowToastEvent";
import { getRecord } from "lightning/uiRecordApi";
import getStemLineItemsByStemId from "@salesforce/apex/StemDetailController.getStemLineItemsByStemId";
import getStemExtraCostsByStemId from "@salesforce/apex/StemDetailController.getStemExtraCostsByStemId"
import getProductInfo from "@salesforce/apex/StemProcessingController.getProductInfo"
import getInvoices from "@salesforce/apex/StemProcessingController.getInvoices"
import getLastInvoiceForm from "@salesforce/apex/StemProcessingController.getLastInvoiceForm"
import updateAllStemExtraCosts from "@salesforce/apex/StemProcessingController.updateAllStemExtraCosts"
import getPaymentTermOptions from '@salesforce/apex/SupplierBidManagerController.getPaymentTermOptions';
import getEarliestSupplierDeliveryDate from '@salesforce/apex/StemProcessingController.getEarliestSupplierDeliveryDate';
import getStemBuyerBrokers from '@salesforce/apex/StemProcessingController.getStemBuyerBrokers';
import getTraderText from '@salesforce/apex/StemProcessingController.getTraderText';
//import putDeletedInvoiceToChangesCSV from '@salesforce/apex/MyobDataExportController.putDeletedInvoiceToChangesCSV';
import { NavigationMixin } from 'lightning/navigation';
import { updateRecord , deleteRecord } from "lightning/uiRecordApi";
import { refreshApex } from "@salesforce/apex";
import { registerListener } from "c/pubsub";
import { CurrentPageReference } from "lightning/navigation";
import { getPicklistValues } from 'lightning/uiObjectInfoApi';
import { getObjectInfo } from 'lightning/uiObjectInfoApi';
import STEM_OBJECT from '@salesforce/schema/STEM__c';
import DISPUTE_STATUS_FIELD from '@salesforce/schema/STEM__c.Dispute_Status__c';
import { calculatedStemInvoiceDueDate, resolveBdnDeliveryDate } from './invoiceDueDate';

const FIELDS = ['STEM__c.Port__r.Id', 'STEM__c.Port__r.Country__c', 'STEM__c.Payment_Delay__c', 'STEM__c.Invoice_Due_Date__c', 'STEM__c.Payment_Term__c', 'STEM__c.Delivery_Date__c', 'STEM__c.Due_Date_Override__c',
                'STEM__c.Agent__c', 'STEM__c.ETA_End_Date__c', 'STEM__c.ETA_End_Time__c', 'STEM__c.ETA_Start_Date__c', 'STEM__c.ETA_Start_Time__c',
                'STEM__c.ETA_ETB__c', 'STEM__c.ETB_End_Date__c', 'STEM__c.ETB_End_Time__c', 'STEM__c.ETB_Start_Date__c', 'STEM__c.ETB_Start_Time__c', 'STEM__c.ETCD_End_Date__c',
                'STEM__c.ETCD_End_Time__c', 'STEM__c.ETCD_Start_Date__c', 'STEM__c.ETCD_Start_Time__c', 'STEM__c.ETD_End_Date__c', 'STEM__c.ETD_End_Time__c',
                'STEM__c.ETD_Start_Date__c', 'STEM__c.ETD_Start_Time__c', 'STEM__c.Expected_Delivery_Date__c', 'STEM__c.Dispute_Status__c', 'STEM__c.Account__c', 'STEM__c.Account__r.Name',
                'STEM__c.Account__r.Inactive_Suspended__c', 'STEM__c.Factoring_Invoice__c', 'STEM__c.Invoice_Status__c', 'STEM__c.Receivable_Balance__c', 'STEM__c.Enquiry__c', 
                'STEM__c.Buyer_Broker__c', 'STEM__c.Buyer_Broker__r.Name', 'STEM__c.Mailing_Requirement__c', 'STEM__c.Acknowledge_Receipt__c', 'STEM__c.FCBS_Reference__c',
                'STEM__c.Partial_CIA__c', 'STEM__c.Partial_Lumpsum_Sell_At__c', 'STEM__c.Message__c', 'STEM__c.Hold_Payment__c']


const FCBS_NAME = 'FRATELLI COSULICH BUNKERS (S) PTE LTD';
const KOREA_PORT = 'KOREA';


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
    type: 'boolean'
  }
]

const INVOICE_COLS = [
    {
    label: 'Invoice Name',
    fieldName: 'File__c',
    typeAttributes: {
      label: {fieldName: "Name"},
      tooltip: {fieldName: "Name"},
      target: "_blank"
    },
    type: 'url',
    sortable: true
  },
  {
    label: 'Invoice Date',
    fieldName: 'Invoice_Date',
    type: 'text'
  },
  {
    label: 'Delivery Date',
    fieldName: 'Delivery_Date',
    type: 'text'
  },
  {
    label: 'Invoice Due Date',
    fieldName: 'Invoice_Due_Date',
    type: 'text'
  },
  {
    label: 'Deprecated',
    fieldName: 'Deprecated__c',
    type: 'boolean',
    editable: false
  },
  { label: 'Document status', fieldName: 'documentStatus', type: 'text' },
  {
    label: 'Sent',
    fieldName: 'Sent__c',
    type: 'boolean',
  },
  {
    label: 'Amount',
    fieldName: 'Amount__c',
    type: 'currency'
  },
  {
    type: "action",
    typeAttributes: {
      rowActions: { fieldName: 'invoiceActions' }
    }
  }
]

const PROFORMA_INVOICE_LABEL = 'Create Proforma Invoice'
const INVOICE_LABEL = 'Create Invoice'

function getErrorMessage(error) {
  const detail = error?.detail || error;
  const body = detail?.body || detail;
  const fieldErrors = body?.output?.fieldErrors;

  if (fieldErrors) {
    for (const errors of Object.values(fieldErrors)) {
      if (errors?.[0]?.message) {
        return errors[0].message;
      }
    }
  }

  return body?.output?.errors?.[0]?.message
    || body?.pageErrors?.[0]?.message
    || body?.message
    || detail?.message
    || error?.message
    || 'An unexpected error occurred.';
}

export default class FcbStemProcessing extends NavigationMixin(LightningElement) {
  @api recordId;
  @api stemId;  
  @track recordTypeId;
  showQuantityBDN = true;
  notShowQuantityBDN = false;
  showSaveButton = false;
  isCanceled = false;
  showSaveAllButton = false;
  isSavingBdnDetails = false;
  showSaveAllCommissionButton = false;
  isSaveAllCancelled = false;
  isSaveAllCommissionsCancelled = false;
  isLoading = false;
  openEmail = false;
  productDisabled = true;
  proformaDisabled = true;
  invoiceReadiness = null;
  readinessSequence = 0;
  reminderInFlight = false;
  reminderRequestId = null;
  reminderResult = '';
  savingInvoiceDetails = false;

  get finalReadinessBlocked() {
    return !this.invoiceReadiness || this.invoiceReadiness.ready !== true || this.invoiceReadiness.pendingBuyerApproval === true;
  }
  get isCreditSelection() {
    return this.selectedProducts.length > 0 && this.selectedProducts.every(product => product.total < 0);
  }
  get readinessApplies() { return this.invoiceButtonLabel !== PROFORMA_INVOICE_LABEL && !this.isCreditSelection; }
  get canReviewProforma() {
    return this.buyerProformaAccess?.data === true && !this.isCreditSelection;
  }
  get invoiceActionDisabled() {
    return this.createInvoiceDisabled || this.savingInvoiceDetails
      || (this.readinessApplies && this.finalReadinessBlocked && !this.canReviewProforma);
  }
  get lastInvoiceActionDisabled() { return this.disabledLastInvoiceForm || this.savingInvoiceDetails || (this.readinessApplies && this.finalReadinessBlocked); }
  get readinessMessage() { return this.invoiceReadiness?.reason || (this.invoiceReadiness?.pendingBuyerApproval ? 'Buyer approval is pending.' : 'Checking final Buyer Invoice readiness.'); }
  get readinessUrl() { return this.invoiceReadiness?.fcosUrl; }
  get showReadiness() { return this.readinessApplies && this.finalReadinessBlocked; }
  get showReminder() { return this.showReadiness && this.invoiceReadiness?.pendingBuyerApproval === true; }

  async refreshInvoiceReadiness() {
    const sequence = ++this.readinessSequence;
    this.invoiceReadiness = null;
    try {
      const result = await getBuyerInvoiceTabReadiness({ stemId: this.recordId });
      if (sequence !== this.readinessSequence) return null;
      this.invoiceReadiness = result;
      return result;
    } catch (error) {
      const result = { ready: false, reason: 'Final Buyer Invoice readiness could not be checked. Refresh and try again.' };
      if (sequence !== this.readinessSequence) return null;
      this.invoiceReadiness = result;
      return result;
    }
  }
  handleInvoiceTabActive() { this.refreshInvoiceReadiness(); }
  handleReadinessChanged() { this.refreshInvoiceReadiness(); }
  async handleTraderReminder() {
    if (this.reminderInFlight) return;
    this.reminderInFlight = true;
    if (!this.reminderRequestId) this.reminderRequestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      this.reminderResult = await sendBuyerChargeReminder({ stemId: this.recordId, requestId: this.reminderRequestId });
      this.reminderRequestId = null;
      await this.refreshInvoiceReadiness();
    } catch (error) {
      this.reminderResult = getErrorMessage(error);
    } finally { this.reminderInFlight = false; }
  }

  createInvoiceDisabled = true;
  sendInvoiceDisabled = true;
  dueDateOverride = false;
  dueDateDisabled = true;
  dueDateOverrideDisabled = false;
  showEditStem = false;
  showDisputeAccounts = false;
  actionExecuted = true;

  @track invoiceColumns = INVOICE_COLS;
  @track productColumns = COLS;

  @track stemLineItems;
  @track wiredStemLineItems;
  @track extraCosts;
  @track productInfo = [];
  wiredProductInfo = [];
  @track invoices = [];
  invoiceRows = [];
  reviewedProformaIds;
  wiredReviewedProformaIds;
  @wire(getReviewedBuyerProformaIds, { stemId: "$recordId" })
  wiredReviewedProformas(value) {
    this.wiredReviewedProformaIds = value;
    this.reviewedProformaIds = value.data ? new Set(value.data) : undefined;
    this.applyInvoiceActions();
  }
  applyInvoiceActions() {
    this.invoices = this.invoiceRows.map(row => {
      const known = Boolean(this.reviewedProformaIds);
      const reviewed = known && this.reviewedProformaIds.has(row.Id);
      const actions = [{ label: 'View', name: 'viewRow' }];
      if (reviewed && !row.Sent__c && !row.Deprecated__c) actions.push({ label: 'Delete proforma', name: 'deleteProforma' });
      if (known && !reviewed) {
        actions.push({ label: row.Deprecated__c ? 'Mark active' : 'Mark deprecated', name: 'toggleDeprecated' });
        actions.push({ label: 'Remove', name: 'delete' });
      }
      return { ...row, documentStatus: !known ? 'Checking status' : row.Deprecated__c ? 'Deprecated' : reviewed ? 'Reviewed proforma' : (row.Proforma__c ? 'Proforma' : 'Invoice'), invoiceActions: actions };
    });
  }

  wiredInvoices = [];
  @track lastInvoiceForm;
  wiredLastInvoiceForm;
  disabledLastInvoiceForm = true;
  selectedProducts = [];
  selectedInvoices = [];

  @track stem;
  @track wiredStemInfo;
  paymentTermOptions;
  wiredPaymentTermOptions;
  buyerPaymentTermRecordType = 'Buyer';
  paymentTermValue = '';
  @track traderText;

  @track dateRange;
  @track deliveryDateValue;
  deliveryDateSource = null;
  selectedBdnDeliveryDateStatus = 'none';
  @track invoiceDueDateValue;
  @track pumpingCompletionDateValue;
  expectedDeliveryDateValue;
  invoiceButtonLabel;
  createInvoiceDisabledMessage = "Pick at least one product";
  @track tabBackground = '';
  @track invoiceBackground = '';
  disputeStatusValue;
  disputeStatusOptions;
  showDisputes;
  @track isAcknowledgeReceiptVisible = false;
  @track acknowledgeReceiptLabel = 'Acknowledge Receipt';
  @track isPumpingCompletionDate;
  @track deliveryDateLabel = 'Delivery Date';
  isProductLineItemExisting;
  @track deliveryDateRequired = false;
  @track deliveryDateDisabled = false;
  @track isDisabledPartialCIA = true;
  @track partialLumpsumSellAt;

  holdPaymentValue = 'No';

  get holdPaymentOptions() {
      return [
          { label: 'Yes', value: 'Yes' },
          { label: 'No', value: 'No' }
      ];
  }

  get cancellationChargeDueDateHint() {
    const hasCancellationCharge = Array.isArray(this.selectedProducts) && this.selectedProducts.some((product) =>
      product?.objectName === 'STEM_Extra_Cost__c'
      && product?.issued !== true
      && String(product?.productName || '').trim().toUpperCase() === 'CANCELLATION CHARGE'
    );
    if (!hasCancellationCharge || this.isProductLineItemExisting) return '';
    const suggested = new Date();
    suggested.setDate(suggested.getDate() + 7);
    return `Cancellation charge guidance: consider ${suggested.toLocaleDateString('en-GB')} (Invoice Date + 7 calendar days). Review and enter the appropriate Invoice Due Date manually.`;
  }

  get showCancellationChargeDueDateHint() {
    return Boolean(this.cancellationChargeDueDateHint);
  }

  get invoiceDueDateRequirement() {
    if (this.invoiceDueDateValue) return '';
    if (this.dueDateOverride) return 'Enter the Invoice Due Date.';
    if (this.isProductLineItemExisting === false) return 'Check Due Date Override and enter the Invoice Due Date.';
    if (!this.paymentTermValue) return 'Set the Buyer Payment Term before creating the invoice.';
    if (this.paymentTermValue === 'CIA' && !this.expectedDeliveryDateValue) return 'Set the Expected Delivery Date to calculate the CIA due date.';
    if (!this.deliveryDateValue) return `Set the ${this.deliveryDateLabel} to calculate the Invoice Due Date.`;
    return 'The Invoice Due Date could not be calculated. Review the payment term and delivery dates.';
  }

  get showInvoiceDueDateRequirement() {
    return Boolean(this.invoiceDueDateRequirement);
  }

  @track fcbsReferenceVisible = false;
  @track fcbsReference;

  originatedClass

  @track stemBuyerBrokers;
  wiredStemBuyerBrokers;
  @track newStemBuyerBrokers;
  @track isBuyerBrokerChanged = false;
  stemBuyerBrokersToDelete = [];

  @track showMessage = false;

  @wire(buyerReviewedProformaAvailable) buyerProformaAccess;

  @wire(CurrentPageReference) pageRef;

  @wire(getObjectInfo, { objectApiName: STEM_OBJECT })
  wiredObjectInfo({error, data}) {
    if (data) {
      this.koreaDeskField = data.fields?.Korea_Desk__c;
      const rtis = data.recordTypeInfos;
      this.recordTypeId = Object.keys(rtis).find(rti => rtis[rti].name === 'Originated');
    } else if (error) {
      console.error(error);
    }
  }

  koreaDeskField;

  get isKoreaDeskFixed() {
    const country = this.stem?.Port__r?.value?.fields?.Country__c?.value;
    return country === KOREA_PORT || country === 'KOREA, REPUBLIC OF';
  }

  get isKoreaDeskChoiceVisible() {
    const buyer = this.stem?.Account__r?.value?.fields?.Name?.value;
    return !this.isKoreaDeskFixed && Boolean(this.koreaDeskField)
      && buyer?.trim().toUpperCase() === FCBS_NAME;
  }

  get canEditKoreaDesk() {
    return this.koreaDeskField?.updateable === true;
  }

  @wire(getPicklistValues, { recordTypeId: "$recordTypeId", fieldApiName: DISPUTE_STATUS_FIELD })
  wireDisputeStatus(value){
    const {data, error} = value;
    if (data) {
      this.disputeStatusOptions = data.values;
    } else if (error) {
      this.error = error;
      console.error(error)
    }
  }

  @wire(getPaymentTermOptions, {recordTypeName: '$buyerPaymentTermRecordType'})
  wiredPaymentTerms(value) {
    this.wiredPaymentTermOptions = value;
    const {data, error} = value;
    if (data) {
      this.error = undefined;
      let paymentTermPicklist = [];
      data.forEach((paymentTerm) => {
        paymentTermPicklist.push({
          label: paymentTerm.Name,
          value: paymentTerm.Name,
        });
      });
      this.paymentTermOptions = paymentTermPicklist;
    } else if (error) {
      this.error = error;
      console.error(error)
    }
  }

  @wire(getTraderText, { stemId: "$recordId" })
  wiredTraderText(value) { 
    console.log(value);
    
    const { data, error } = value;  
    if (data !== undefined) {
      this.traderText = data ? data.replace(/\\n/g, '\n') : '';
    } else {
      console.error(error);
    }
  }

  @wire(getRecord, { recordId: "$recordId", fields: FIELDS })
  wiredStem(value) {
    this.wiredStemInfo = value;
    const {data,error} = value
    if (data) {
      this.setStemInfo(data);
      this.setDateRange(); 
    } else if (error) {
      console.error(error);
    }
  }

  setStemInfo(data){
    this.stem = data.fields;
    this.isAcknowledgeReceiptVisible = this.stem.Mailing_Requirement__c.value
      ? this.stem.Mailing_Requirement__c.value?.includes('-1')
      : false; 
    this.acknowledgeReceiptLabel = this.stem.Mailing_Requirement__c.value
      ? this.stem.Mailing_Requirement__c.value?.includes('-1a')
        ? 'Acknowledge Receipt by Email'
        : this.stem.Mailing_Requirement__c.value?.includes('-1b')
          ? 'Acknowledge Receipt by WeChat'
          : 'Acknowledge Receipt'
      : 'Acknowledge Receipt'; 
    this.isPumpingCompletionDate = this.stem.Mailing_Requirement__c.value
      ? this.stem.Mailing_Requirement__c.value?.includes('-6')
      : false;
    this.deliveryDateLabel = this.isPumpingCompletionDate ? 'Pumping Completion Date' : 'Delivery Date';
    this.paymentTermValue = this.stem.Payment_Term__c?.value || '';
    this.expectedDeliveryDateValue = this.stem.Expected_Delivery_Date__c.value;
    this.dueDateOverride = Boolean(this.stem.Due_Date_Override__c.value);
    this.dueDateDisabled = !this.dueDateOverride;
    this.dueDateOverrideDisabled = false;
    this.invoiceDueDateValue = this.dueDateOverride ? this.stem.Invoice_Due_Date__c.value : null;
    this.disputeStatusValue = this.stem.Dispute_Status__c.value;
    this.showDisputes = this.disputeStatusValue != 'No Dispute' ? true : false;
    this.tabBackground = this.stem.Dispute_Status__c.value === 'No Dispute' ? '' : 'redBackground';
    this.invoiceBackground = this.stem.Message__c.value != null 
      ? 'purpleBackground' 
      : this.tabBackground
    this.showMessage = Boolean(this.stem.Message__c.value);
    this.partialLumpsumSellAt = this.stem.Partial_Lumpsum_Sell_At__c.value;
    this.isDisabledPartialCIA = !this.stem.Partial_CIA__c.value
    this.invoiceButtonLabel =
      this.paymentTermValue === "CIA" &&
      !this.stem.Delivery_Date__c.value
        ? PROFORMA_INVOICE_LABEL
        : INVOICE_LABEL;
    this.holdPaymentValue = Boolean(this.stem.Hold_Payment__c.value) ? 'Yes' : 'No';
    this.originatedClass = this.stem.Account__r.value.fields.Inactive_Suspended__c.value === false ? '' : 'slds-theme_warning';
    if (this.stem.Delivery_Date__c.value) {
      this.deliveryDateValue = this.stem.Delivery_Date__c.value;
      this.deliveryDateSource = 'stem';
    } else if(this.stem.Mailing_Requirement__c.value?.includes('-6')){
      this.deliveryDateValue = null;
      this.deliveryDateSource = null;
    }
    this.fcbsReferenceVisible = this.stem.Account__r.value.fields.Name.value === FCBS_NAME && this.stem.Port__r.value.fields.Country__c.value === KOREA_PORT;
    this.fcbsReference = this.stem.FCBS_Reference__c.value;
    this.applyProductInfo();
  }

  calculatedInvoiceDueDate() {
    if (this.isProductLineItemExisting === undefined) return null;
    return calculatedStemInvoiceDueDate({
      paymentTerm: this.paymentTermValue,
      deliveryDate: this.deliveryDateValue,
      expectedDeliveryDate: this.expectedDeliveryDateValue,
      extraCostOnly: this.isProductLineItemExisting === false,
    });
  }

  restoreCalculatedInvoiceDueDate() {
    if (this.dueDateOverride) return;
    this.invoiceDueDateValue = this.calculatedInvoiceDueDate();
  }

  setDateRange() {
    let startDateRange, endDateRange;
    let dateFields = [
      this.stem.ETA_Start_Date__c.value,
      this.stem.ETB_Start_Date__c.value,
      this.stem.ETCD_Start_Date__c.value,
      this.stem.ETD_Start_Date__c.value,
      this.stem.ETA_End_Date__c.value,
      this.stem.ETB_End_Date__c.value,
      this.stem.ETCD_End_Date__c.value,
      this.stem.ETD_End_Date__c.value,
    ];
    if (this.stem.ETA_ETB__c.value !== "PROMPT") {
      startDateRange = this.getMinDate(dateFields);
      endDateRange = this.getMaxDate(dateFields);
      this.dateRange =
        endDateRange && startDateRange  && startDateRange !== endDateRange
          ? startDateRange + "-" + endDateRange
          : startDateRange
          ? startDateRange
          : "";
    } else if (this.stem.ETA_ETB__c.value === "PROMPT") {
      startDateRange = new Date(this.expectedDeliveryDateValue).toLocaleDateString('en-GB');
      endDateRange = this.getMaxDate(dateFields);
      this.dateRange =
        endDateRange && startDateRange  && startDateRange !== endDateRange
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

  @wire(getProductInfo, { stemId: "$recordId" })
  wiredProductInfo(value) { 
    this.wiredProductInfo = value;
    const { data, error } = value;  
    if (data) {
      this.productInfo = data;
      this.applyProductInfo();
      this.error = undefined;
    } else if (error) {
      console.error(error)
      this.error = error;
    }
  }

  applyProductInfo() {
    if (!this.stem || !Array.isArray(this.productInfo)) return;
    let selectedSTEMLineItems = this.productInfo.filter(product => product.objectName === 'STEM_Line_Item__c');
    if (Array.isArray(selectedSTEMLineItems) && selectedSTEMLineItems.length > 0) {
          this.isProductLineItemExisting = true;
          if(this.stem && this.stem.Delivery_Date__c && this.stem.Delivery_Date__c.value){
            this.deliveryDateValue = this.stem.Delivery_Date__c.value;
            this.deliveryDateSource = 'stem';
          } else{
            const invoiceableLineItems = selectedSTEMLineItems.filter((product) => product.issued !== true);
            const bdnResolution = resolveBdnDeliveryDate(invoiceableLineItems);
            this.selectedBdnDeliveryDateStatus = bdnResolution.status;
            if (bdnResolution.status === 'single') {
              this.deliveryDateValue = bdnResolution.date;
              this.deliveryDateSource = 'bdn';
            } else if (bdnResolution.status === 'multiple' || bdnResolution.status === 'missing') {
              this.deliveryDateValue = null;
              this.deliveryDateSource = null;
            } else {
              getEarliestSupplierDeliveryDate({stemId: this.recordId}).then((supplierInvoices) => {
                if(Array.isArray(supplierInvoices)
                  && !(this.stem && this.stem.Delivery_Date__c && this.stem.Delivery_Date__c.value)
                  && this.deliveryDateSource !== 'manual'){
                  this.deliveryDateValue = supplierInvoices.map(supplierInvoice => supplierInvoice.Supplier_Delivery_Date__c)[0];
                  this.deliveryDateSource = this.deliveryDateValue ? 'supplier_invoice' : null;
                  this.restoreCalculatedInvoiceDueDate();
                  this.handleInvoiceFormChange();
                }
              })
            }
          }
    } else{
          if (this.productInfo.every(product => product.issued) &&
            !(this.stem && this.stem.Delivery_Date__c && this.stem.Delivery_Date__c.value)) {
            this.deliveryDateValue = null;
          }
          this.isProductLineItemExisting = false;
          this.deliveryDateDisabled = true;
          this.deliveryDateRequired = false;
    }
    this.restoreCalculatedInvoiceDueDate();
  }

  @wire(getInvoices, { stemId: "$recordId" })
  wiredInvoice(value) {
    this.wiredInvoices = value;
    const { data, error } = value;
    if (data) {
      let invoicesList = []
      data.forEach(invoice => {
        invoicesList.push({
          ...invoice,
          Invoice_Date: invoice.Invoice_Date__c ? new Date(invoice.Invoice_Date__c).toLocaleDateString('en-GB') : '',
          Delivery_Date: invoice.Delivery_Date__c ? new Date(invoice.Delivery_Date__c).toLocaleDateString('en-GB') : '',
          Invoice_Due_Date: invoice.Invoice_Due_Date__c ? new Date(invoice.Invoice_Due_Date__c).toLocaleDateString('en-GB') : '',
        })
      })
      this.invoiceRows = invoicesList;
      this.applyInvoiceActions();
      this.error = undefined;
    } else if (error) {
      console.error(error)
      this.error = error;
    }
  }

  @wire(getLastInvoiceForm, { stemId: "$recordId" })
  wireLastInvoiceForm(value) {
    this.wiredLastInvoiceForm = value;
    const { data, error } = value;
    if (data) {
      this.lastInvoiceForm = data;
      this.disabledLastInvoiceForm = !data;
      this.error = undefined;
    } else if (error) {
      console.error(error)
      this.error = error;
    }
  }

  @wire(getStemBuyerBrokers, { stemId: "$recordId" })
  wireStemBuyerBrokers(value) {
    this.wiredStemBuyerBrokers = value;
    const { data, error } = value;
    if (data) {
      this.stemBuyerBrokers = data;
      this.newStemBuyerBrokers = data.length > 0 ? [] : [{id: this.makeId(7)}];
      this.isBuyerBrokerChanged = false;
      this.error = undefined;
    } else if (error) {
      console.error(error)
      this.error = error;
    }
  }

  connectedCallback() {
    refreshApex(this.wiredInvoices);
    registerListener("refreshStemLineItemList", this.handleRefreshStemItems, this);
    registerListener("refreshStemExtraCostsList", this.handleRefreshStemItems, this);
    registerListener("refreshSupplierInvoicesList",this.handleRefreshSupplierInvoices,this);
    registerListener("refreshInvoices",this.handleRefreshInvoices,this);
  }

  handleRefreshStemItems(ref) {
    if (ref) {
      this.refreshInvoiceReadiness();
      refreshApex(this.wiredStemLineItems).then(() => {
        refreshApex(this.wiredStemInfo);
        refreshApex(this.wiredProductInfo).then(() => {
          if(this.template.querySelector('.product-info')){
            this.selectedProducts = [];
            this.handleInvoiceFormChange();
          }
          refreshApex(this.wiredInvoices);
          if(this.template.querySelector("c-fcb-stem-payment")){
            this.template.querySelector("c-fcb-stem-payment").refreshGridData();
          }
          let components = [
            ...this.template.querySelectorAll("c-fcb-supplier-invoice-payment"),
          ].map((component) => {
            component.refreshGridData();
          });
          if(this.template.querySelector("c-fcb-stem-extra-cost-tab")){
            this.template.querySelector("c-fcb-stem-extra-cost-tab").refreshData()
          }
          if(this.template.querySelector("c-fcb-supplier-invoices")){
            this.template.querySelector("c-fcb-supplier-invoices").refreshData()
          }
          if(this.template.querySelector("c-fcb-commission-invoice-form")){
            this.template.querySelector("c-fcb-commission-invoice-form").refreshData()
          }
          if(this.template.querySelector("c-fcb-stem-line-item-table")){
            this.template.querySelector("c-fcb-stem-line-item-table").handleRefreshStemLineItems(true)
          }
          if(this.template.querySelector("c-fcb-stem-unofficial-compensations")){
            this.template.querySelector("c-fcb-stem-unofficial-compensations").getUnofficialCompensation(true)
          }
          components = [
            ...this.template.querySelectorAll("c-fcb-commision-invoices"),
          ].map((component) => component.resetFields());
          components = [
            ...this.template.querySelectorAll("c-fcb-stem-line-item"),
          ].map((component) => {
            component.refreshTable();
          });
        });
      }); 
    }  
  }

  handleRefreshProductInfo(){
    this.handleRefreshStemItems(true);
  }

  handleRefreshInvoices(ref) {
    if (ref) {
      this.dispatchEvent(
        new ShowToastEvent({
          title: "Success",
          message: "Product Info is updated",
          variant: "success",
        })
      );
      if(this.template.querySelector("c-fcb-stem-payment")){
        this.template.querySelector("c-fcb-stem-payment").refreshGridData();
      }
      this.handleRefreshStemItems(true);
      this.template.querySelector(".product-info").selectedRows = [];
      this.selectedProducts = [];
      this.createInvoiceDisabled = true;
      this.createInvoiceDisabledMessage = "Pick at least one product";
      this.reviewedProformaIds = undefined;
      this.applyInvoiceActions();
      refreshApex(this.wiredReviewedProformaIds);
      refreshApex(this.wiredInvoices);
      refreshApex(this.wiredLastInvoiceForm);
      this.actionExecuted = true;
    }
  }

  handleRefreshSupplierInvoices(ref) {
    if (ref) {
      this.refreshInvoiceReadiness();
      this.template.querySelector("c-fcb-supplier-invoices")?.refreshData();
      refreshApex(this.wiredStemInfo).then(() => {
        let components = [
          ...this.template.querySelectorAll("c-fcb-supplier-invoice-payment"),
        ].map((component) => {
          component.refreshGridData();
        });
      });
    }
  }

  isSavingStem = false;

  handleSubmit(event) {
    event.preventDefault();
    if (this.isSavingStem) return;

    this.isSavingStem = true;
    try {
      const fields = {
        ...event.detail.fields,
        Expected_Delivery_Date__c: this.expectedDeliveryDateValue,
        Payment_Term__c: this.paymentTermValue,
        Dispute_Status__c: this.disputeStatusValue,
        Hold_Payment__c: this.holdPaymentValue === 'Yes',
      };
      this.template.querySelector(".main-form").submit(fields);
    } catch (error) {
      this.handleError(error);
    }
  }

  async handleSuccess() {
    this.isSavingStem = false;
    this.showSaveButton = false;
    this.dispatchEvent(new ShowToastEvent({
      title: "STEM saved",
      variant: "success",
    }));

    this.refreshInvoiceReadiness();
    const refreshes = [
      () => this.template.querySelector("c-fcb-stem-payment")?.refreshGridData(),
      () => this.template.querySelector("c-fcb-commission-invoice-form")?.refreshData(),
      async () => {
        await refreshApex(this.wiredStemLineItems);
        for (const component of this.template.querySelectorAll("c-fcb-commision-invoices")) {
          component.resetFields();
        }
      },
      async () => {
        await refreshApex(this.wiredStemInfo);
        this.handleInvoiceFormChange();
      },
    ];
    const results = await Promise.allSettled(refreshes.map(refresh => Promise.resolve().then(refresh)));
    if (results.some(result => result.status === "rejected")) {
      this.dispatchEvent(new ShowToastEvent({
        title: "STEM saved, but some details did not refresh",
        message: "Reload the STEM page to see the saved values.",
        variant: "warning",
      }));
    }
  }

  handleError(error) {
    this.isSavingStem = false;
    const detail = error?.detail ?? error?.body ?? error;
    const output = detail?.output;
    const issues = [
      ...(output?.errors ?? []),
      ...Object.values(output?.fieldErrors ?? {}).flat(),
    ];
    const messages = [...new Set(issues.map(issue => issue.message).filter(Boolean))];
    this.dispatchEvent(new ShowToastEvent({
      title: "STEM was not saved",
      message: messages.join(" ") || detail?.detail || detail?.message || "Review the STEM fields and try again.",
      variant: "error",
      mode: "sticky",
    }));
  }

  handleReset(event) {
    try {
      this.isCanceled = true;
      const inputFields = this.template.querySelectorAll(
        "lightning-input-field"
      );
      if (inputFields) {
        inputFields.forEach((field) => {
          if (field.name === "main-form-field") field.reset();
        });
      }
      this.setStemInfo(this.wiredStemInfo.data)
      this.handleChange(event);
    } catch (error) {
      console.error(error);
    }
  }

  handleChange(event) {
    if(event.target.fieldName === 'Partial_CIA__c'){
      this.isDisabledPartialCIA = !event.detail.value;
    } 
    if(!event.detail.value){
      this.partialLumpsumSellAt = null;
    }
    this.showSaveButton = this.isCanceled ? false : true;
    this.isCanceled = false;
  }

  addNewBuyerBroker(event){
    this.isBuyerBrokerChanged = true;
    this.newStemBuyerBrokers = [...this.newStemBuyerBrokers, {id: this.makeId(7)}]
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

  removeBuyerBroker(event){
    this.isBuyerBrokerChanged = true;
    this.stemBuyerBrokers = this.stemBuyerBrokers.filter(stemBuyerBroker => stemBuyerBroker.Id !== event.target.dataset.id);
    this.stemBuyerBrokersToDelete.push(event.target.dataset.id);
  }

  removeNewBuyerBroker(event){
    this.newStemBuyerBrokers = this.newStemBuyerBrokers.filter(stemBuyerBroker => stemBuyerBroker.id !== event.target.dataset.id);
  }

  handleBuyerBrokerChange(event){
    this.isBuyerBrokerChanged = true;
  }

  async saveBuyerBrokers(event) {
    try {
      let btns = this.template.querySelectorAll(".hidden-btn");
      if (btns) {
        btns.forEach(btn => {
          btn.click();
        });
      }
      Promise.all(this.stemBuyerBrokersToDelete.map(recordId => deleteRecord(recordId)));
      this.dispatchEvent(
        new ShowToastEvent({
          title: "Success",
          message: "Brokers have been edited",
          variant: "success",
        })
      );
      this.isBuyerBrokerChanged = false;
    } catch (error) {
      console.error(error)
    }
  }

  cancelSavebBuyerBrokers(){
    this.isBuyerBrokerChanged = false;
    this.newStemBuyerBrokers = [];
    refreshApex(this.wiredStemBuyerBrokers);
  }

  handleSubmitBuyerBroker(event) {
    event.preventDefault();
    const fields = event.detail.fields;
    fields.STEM__c = this.recordId;
    event.target.submit(fields);
  }

  handleSuccessBuyerBroker(){
    refreshApex(this.wiredStemBuyerBrokers);
  }

  handleHoldPaymentChange(event) {
    this.holdPaymentValue = event.detail.value;
  }
  
  handleDisputeStatusChange(event){
    this.disputeStatusValue = event.detail.value;
  }

  handlePaymentTermChange(event){
    this.paymentTermValue = event.detail.value;
    this.restoreCalculatedInvoiceDueDate();
    this.handleInvoiceFormChange();
  }

  handleChangeExpectedDeliveryDate(event){
    this.expectedDeliveryDateValue = event.detail.value;
    this.restoreCalculatedInvoiceDueDate();
    this.handleInvoiceFormChange();
  }

  handleChangeDeliveryDate(event){
    this.deliveryDateValue = event.detail.value;
    this.deliveryDateSource = 'manual';
    this.restoreCalculatedInvoiceDueDate();
    this.handleInvoiceFormChange();
  }

  handleChangeInvoiceDueDate(event){
    this.invoiceDueDateValue = event.detail.value;
    this.handleInvoiceFormChange();
  }

  handleChangeFcbsReference(event){
    this.fcbsReference = event.detail.value;
  }

  @wire(getStemLineItemsByStemId, { stemId: "$recordId" })
  wireStemLineItem(value) {    
    this.wiredStemLineItems = value;
    const { data, error } = value;
    if (data) {
      let stemLineItemList = [];
      data.forEach((row) => {
        stemLineItemList.push({...row});
      });
      console.log(stemLineItemList);
      
      this.stemLineItems = stemLineItemList;
      this.error = undefined;
    } else if (error) {
      this.error = error;
    }
  }

  @wire(getStemExtraCostsByStemId, { stemId: "$recordId" })
  wireStemExtraCost(value) {
    const { data, error } = value;
    if (data) {
      this.extraCosts = data;
      this.error = undefined;
    } else if (error) {
      this.error = error;
    }
  }

  /**
   *
   * @param {*} event
   */

  async handleSubmitAllProductLineItems() {
    this.isSavingBdnDetails = true;
    try {
      const recordForms = this.template.querySelectorAll("c-fcb-stem-line-item");
      for (const form of recordForms) {
        await form.submitForm();
      }

      this.showSaveAllButton = false;
      await refreshApex(this.wiredStemLineItems);
      await this.refreshInvoiceReadiness();
      this.dispatchEvent(
        new ShowToastEvent({
          title: "BDN details saved",
          message: "All changed BDN lines were saved successfully.",
          variant: "success",
        })
      );
    } catch (error) {
      this.showSaveAllButton = true;
      this.dispatchEvent(
        new ShowToastEvent({
          title: "BDN details were not fully saved",
          message: getErrorMessage(error),
          variant: "error",
          mode: "sticky",
        })
      );
    } finally {
      this.isSavingBdnDetails = false;
    }
  }

  handleSubmitAllCommisions(event) {
    try {
      let recordForms = this.template.querySelectorAll("c-fcb-commision-invoices");
      recordForms.forEach((form) => {
        form.submitForm();
      });
      this.showSaveAllCommissionButton = false;
      refreshApex(this.wiredStemLineItems);
    } catch (error) {
      console.error(error);
    }
  }

  handleStemLineItemChange(event) {
    this.showSaveAllButton = this.isSaveAllCancelled ? false : true;
    this.isSaveAllCancelled = false;
  }

  handleStemLineItemReset(event) {
    this.isSaveAllCancelled = true;
    let components = [
      ...this.template.querySelectorAll("c-fcb-stem-line-item"),
    ].map((component) => {
      component.resetFields();
    });
    this.handleStemLineItemChange(event);
  }

  handleCommissionChange(event){
      this.showSaveAllCommissionButton = this.isSaveAllCommissionsCancelled ? false : true;
      this.isSaveAllCommissionsCancelled = false; 
  }

  handleCommissionReset(event){
      this.isSaveAllCommissionsCancelled = true;
    let components = [
      ...this.template.querySelectorAll("c-fcb-commision-invoices"),
    ].map((component) => component.resetFields());
    this.handleCommissionChange(event);
  }

  /**
   *
   * @param {*} event
   */
  async persistInvoiceDetails() {
    const fields = {
      Id: this.recordId,
      Delivery_Date__c: this.productInfo.every(product => product.issued && product.objectName === 'STEM_Extra_Cost__c') ? null : this.deliveryDateValue,
      Invoice_Due_Date__c: this.invoiceDueDateValue,
      Due_Date_Override__c: !this.dueDateDisabled,
      FCBS_Reference__c: this.fcbsReferenceVisible ? this.fcbsReference : null,
    };
    await updateRecord({ fields });
    await updateAllStemExtraCosts({ stemExtraCosts: this.extraCosts });
  }

  async handleSaveInvoiceDetails() {
    if (this.savingInvoiceDetails || !this.validateFields(false)) return;
    this.savingInvoiceDetails = true;
    try {
      await this.persistInvoiceDetails();
      this.dispatchEvent(new ShowToastEvent({ title: 'Invoice details saved', variant: 'success' }));
    } catch (error) {
      this.dispatchEvent(new ShowToastEvent({ title: 'Invoice details could not be saved', message: getErrorMessage(error), variant: 'error', mode: 'sticky' }));
    } finally {
      await this.refreshInvoiceReadiness();
      this.savingInvoiceDetails = false;
    }
  }

  async generateInvoice(event) {
    const buttonName = event.target.dataset.name;
    if (this.savingInvoiceDetails || !this.validateFields()) return;
    this.savingInvoiceDetails = true;
    try {
      await this.persistInvoiceDetails();
      const readiness = await this.refreshInvoiceReadiness();
      const lastSaved = buttonName === 'lastInvoiceForm';
      const finalBlocked = this.readinessApplies && (!readiness || readiness.ready !== true || readiness.pendingBuyerApproval === true);
      if (finalBlocked && (!this.canReviewProforma || lastSaved)) return;
      const products = lastSaved ? this.selectedProducts : this.template.querySelector('.product-info').getSelectedRows();
      this.selectedProducts = products;
      this.template.querySelector('c-fcb-invoice-form').openModal(this.recordId, products,
        this.invoiceButtonLabel === PROFORMA_INVOICE_LABEL, this.isProductLineItemExisting,
        lastSaved ? this.lastInvoiceForm : null, true, {
          available: this.canReviewProforma,
          defaultToProforma: finalBlocked
        });
    } catch (error) {
      this.dispatchEvent(new ShowToastEvent({ title: 'Invoice details could not be saved', message: getErrorMessage(error), variant: 'error', mode: 'sticky' }));
      await this.refreshInvoiceReadiness();
    } finally { this.savingInvoiceDetails = false; }
  }

  sendInvoice(event) {
    this.openEmail = true;
    this.selectedInvoices = this.template.querySelector(".invoice-info").getSelectedRows();
    setTimeout(() => {
      let sendEmailModal = this.template.querySelector(
        "c-fcb-email-invoice-modal"
      );
      sendEmailModal.openModal(this.recordId, this.selectedInvoices);
    }, 10);
  }

  validateFields(checkProducts = true) {
    if (!this.deliveryDateValue && this.deliveryDateRequired) {
      this.dispatchEvent(
        new ShowToastEvent({
          title: "Error Creating Invoice",
          message: `Set the ${this.deliveryDateLabel} before creating the invoice.`,
          variant: "error",
        })
      );
      return false;
    }
    if (!this.invoiceDueDateValue && this.template.querySelector(".due-date-input").required) {
      this.dispatchEvent(
        new ShowToastEvent({
          title: "Error Creating Invoice",
          message: this.invoiceDueDateRequirement,
          variant: "error",
        })
      );
      return false;
    }
    if (this.fcbsReferenceVisible && Boolean(this.fcbsReference) === false) {
      this.dispatchEvent(
        new ShowToastEvent({
          title: "Error Creating Invoice",
          message: "Enter the FCBS Reference before creating the invoice.",
          variant: "error",
        })
      );
      return false;
    }
    if(checkProducts && Array.isArray(this.selectedProducts)){
      if(this.selectedProducts.filter(product => product.issued).length > 0){
        this.dispatchEvent(
          new ShowToastEvent({
            title: "Error Creating Invoice",
            message: "One of products was already invoiced",
            variant: "error",
          })
        );
        return false;
      }
    }
    if(checkProducts && Array.isArray(this.selectedProducts)){
      let selectedSTEMLineItems = this.selectedProducts.filter(product => product.objectName === 'STEM_Line_Item__c');
      if(Array.isArray(selectedSTEMLineItems) && selectedSTEMLineItems.length > 0){
        let bdnDeliveryDate = selectedSTEMLineItems[0].bdnDeliveryDate;
        if(this.stem.Mailing_Requirement__c.value?.includes("-5") && !selectedSTEMLineItems.every(product => product.bdnDeliveryDate === bdnDeliveryDate)){
          this.dispatchEvent(
            new ShowToastEvent({
              title: "Error Creating Invoice",
              message: "Please select product with the same BDN Delivery Date",
              variant: "error",
            })
          );
          return false;
        }
      }
    }
    return true;
  }

  handleProductChange(event) {
    try {
      this.selectedProducts = event.detail.selectedRows;
      const storedDeliveryDate = this.stem?.Delivery_Date__c?.value;
      const selectedBdn = resolveBdnDeliveryDate(this.selectedProducts);
      this.selectedBdnDeliveryDateStatus = selectedBdn.status;
      if (storedDeliveryDate) {
        this.deliveryDateValue = storedDeliveryDate;
        this.deliveryDateSource = 'stem';
      } else if (this.deliveryDateSource !== 'manual') {
        this.deliveryDateValue = selectedBdn.status === 'single' ? selectedBdn.date : null;
        this.deliveryDateSource = selectedBdn.status === 'single' ? 'bdn' : null;
      }
      this.restoreCalculatedInvoiceDueDate();
      this.handleInvoiceFormChange();
    } catch (error) {
      console.error(error)
    }

  }

  handleInvoiceFormChange() {
    if(this.template.querySelector(".delivery-date-input")){ 
      this.deliveryDateRequired = this.isProductLineItemExisting ? true : false;
      const selectedLineItemIds = new Set(this.selectedProducts
        .filter((product) => product.objectName === 'STEM_Line_Item__c')
        .map((product) => product.id || product.Id));
      const selectedStemLineItems = (this.stemLineItems || [])
        .filter((stemLineItem) => selectedLineItemIds.has(stemLineItem.Id));
      let isQuantityRange = false;
      let quantityDeliveredMissing = false;
      for (const stemLineItem of selectedStemLineItems) {
        if (stemLineItem.Is_Quantity_Range__c) isQuantityRange = true;
        if (!stemLineItem.Quantity_Delivered_Per_BDN__c) quantityDeliveredMissing = true;
      }
      console.log(this.stem?.Partial_CIA__c?.value);
      
      if ((this.paymentTermValue === "CIA" || this.stem?.Partial_CIA__c?.value) && !this.template.querySelector(".delivery-date-input").value) {
        this.deliveryDateRequired = false;
        this.invoiceButtonLabel = PROFORMA_INVOICE_LABEL;
      } else {
        this.invoiceButtonLabel = INVOICE_LABEL;
      }
      this.dueDateOverrideDisabled = false;
      if (this.selectedProducts.length == 0) {
        this.createInvoiceDisabled = true;
        this.createInvoiceDisabledMessage = "Pick at least one product";
      } else if (!this.deliveryDateValue && this.selectedBdnDeliveryDateStatus === 'multiple') {
        this.createInvoiceDisabled = true;
        this.createInvoiceDisabledMessage = "Selected products have different BDN Delivery Dates. Select products with one BDN date or enter the Delivery Date.";
      } else if (Boolean(this.template.querySelector(".delivery-date-input").value) && quantityDeliveredMissing) {
        this.createInvoiceDisabled = true;
        this.createInvoiceDisabledMessage =
          "At least one BDN Quantity Delivered is missing.";
      } else if (isQuantityRange && quantityDeliveredMissing) {
        this.createInvoiceDisabled = true;
        this.createInvoiceDisabledMessage =
          "Proforma Invoice cannot be created because product quantities are still in range.";
      } else if (!this.invoiceDueDateValue) {
        this.createInvoiceDisabled = true;
        this.createInvoiceDisabledMessage = this.invoiceDueDateRequirement;
      }  else {
        this.createInvoiceDisabled = false;
      }
    }
  }

  handleInvoiceChange(event) {
    this.sendInvoiceDisabled =
      event.detail.selectedRows.length > 0 ? false : true;
  }

  handleInvoiceTableRefresh() {
    this.refreshInvoiceReadiness();
    this.isLoading = true;
    this.sendInvoiceDisabled = true;
    this.template.querySelector('.invoice-info').selectedRows = [];
    refreshApex(this.wiredInvoices);
  }

  provideDueDate(event) {
    const checked = event.target.checked;
    const calculatedDate = this.calculatedInvoiceDueDate();
    this.dueDateOverride = checked;
    this.dueDateDisabled = !checked;
    this.invoiceDueDateValue = checked ? calculatedDate : null;
    this.restoreCalculatedInvoiceDueDate();
    this.handleInvoiceFormChange();
  }

  handleRowAction(event) {
    const action = event.detail.action;
    const row = event.detail.row;
    switch (action.name) {
      case "viewRow":
        this.openInvoice(row);
        break;
      case "deleteProforma":
        this.deleteReviewedProforma(row);
        break;
      case "toggleDeprecated":
        if (this.reviewedProformaIds && !this.reviewedProformaIds.has(row.Id)) {
          updateRecord({ fields: { Id: row.Id, Deprecated__c: !row.Deprecated__c } })
            .then(() => refreshApex(this.wiredInvoices))
            .catch(error => this.dispatchEvent(new ShowToastEvent({ title: 'Error updating invoice', message: getErrorMessage(error), variant: 'error' })));
        }
        break;
      case "delete":
        if (this.reviewedProformaIds && !this.reviewedProformaIds.has(row.Id)) this.removeInvoice(row.Id);
        break;
      default:
        break;
    }
  }

  async deleteReviewedProforma(row) {
    if (!this.reviewedProformaIds?.has(row.Id) || this.deletingReviewedProforma || row.Sent__c || row.Deprecated__c) return;
    this.deletingReviewedProforma = true;
    try {
      const confirmed = await LightningConfirm.open({
        label: 'Delete proforma',
        message: `Delete reviewed proforma ${row.Name}? Its saved PDF will stay in Salesforce.`,
        theme: 'warning'
      });
      if (!confirmed || !this.reviewedProformaIds?.has(row.Id)) return;
      await deleteReviewedBuyerProforma({ invoiceId: row.Id });
      this.invoiceRows = this.invoiceRows.filter(invoice => invoice.Id !== row.Id);
      this.reviewedProformaIds = undefined;
      this.applyInvoiceActions();
      this.dispatchEvent(new ShowToastEvent({ title: 'Proforma deleted', variant: 'success' }));
      await Promise.all([refreshApex(this.wiredInvoices), refreshApex(this.wiredReviewedProformaIds)])
        .catch(() => this.dispatchEvent(new ShowToastEvent({
          title: 'Refresh the invoice list',
          message: 'The proforma was deleted, but the invoice list did not refresh.',
          variant: 'warning'
        })));
    } catch (error) {
      this.dispatchEvent(new ShowToastEvent({ title: 'Proforma could not be deleted', message: getErrorMessage(error), variant: 'error', mode: 'sticky' }));
    } finally {
      this.deletingReviewedProforma = false;
    }
  }

  openInvoice(Invoice__c) {
    this[NavigationMixin.Navigate]({
      type: "standard__recordPage",
      attributes: {
        recordId: Invoice__c.Id,
        objectApiName: "Invoice__c",
        actionName: "view",
      },
    });
  }

  removeInvoice(InvoiceId) {
    deleteRecord(InvoiceId)
      .then(() => { 
        //putDeletedInvoiceToChangesCSV({ recordId: InvoiceId });
        if (this.invoices.length == 1) {
          let fields = {
            Id: this.recordId,
            Delivery_Date__c: null
          };
          let recordInput = { fields };
          return updateRecord(recordInput);
        }
      })
      .then(() => {
        this.dispatchEvent(
          new ShowToastEvent({
            title: "Success",
            message: "Record deleted",
            variant: "success",
          })
        );
        this.handleInvoiceTableRefresh();
        const paymentComponent = this.template.querySelector("c-fcb-stem-payment");
        if (paymentComponent) {
          paymentComponent.refreshGridData();
        }
        refreshApex(this.wiredStemInfo);
        refreshApex(this.wiredProductInfo);
      })
      .catch((error) => {
        this.dispatchEvent(
          new ShowToastEvent({
            title: "Error deleting record",
            message: error.body?.message || error.body || error.message || "Unknown error",
            variant: "error",
          })
        );
      });
  }

  openStemModal(event) {
    this.showEditStem = true;
  }

  openDisputeAccounts(event){
    this.showDisputeAccounts = true;
  }

  handleModalCloseEvent(event) {
    if (event.detail.modal === "showstemmodal") {
      this.showEditStem = false;
    } else if(event.detail.modal === "showdisputeaccounts"){
      this.showDisputeAccounts = false;
      if(this.template.querySelector("c-fcb-disputes")){
        this.template.querySelector("c-fcb-disputes").refreshData()
      }

    }
  }

  _convertDate(date) {
    let day = date.getDate();
    day = day < 10 ? "0" + day : day;
    let month = date.getMonth() + 1;
    month = month < 10 ? "0" + month : month;
    let year = date.getFullYear();
    return year + "-" + month + "-" + day;
  }
}
