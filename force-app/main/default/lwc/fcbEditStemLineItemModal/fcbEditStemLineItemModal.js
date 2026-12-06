import { pricingSaveRequest, submitDisplayedPricing } from 'c/fcosDisplayedPrices';
import { LightningElement, api, wire , track} from 'lwc';
import { CurrentPageReference } from 'lightning/navigation';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import FORM_FACTOR from '@salesforce/client/formFactor';
import STEM_LINE_ITEM_OBJECT from '@salesforce/schema/STEM_Line_Item__c';
import { generateRecordInputForCreate, getRecordCreateDefaults } from 'lightning/uiRecordApi';
import { fireEvent } from 'c/pubsub';
import getPaymentTermOptions from '@salesforce/apex/SupplierBidManagerController.getPaymentTermOptions';
import LightningConfirm from 'lightning/confirm';
import getBDNCompany from '@salesforce/apex/SupplierBidManagerController.getBDNCompany';
import updateExistingPaymentTerms from '@salesforce/apex/StemProcessingController.updateExistingPaymentTerms';
import isSameBdnItems from '@salesforce/apex/StemProcessingController.isSameBdnItems';
import updateExistingPartialAmount from '@salesforce/apex/StemProcessingController.updateExistingPartialAmount';
import getStemBuyerBrokers from '@salesforce/apex/StemProcessingController.getStemBuyerBrokers';
import getStemLineItemBuyerBrokers from '@salesforce/apex/StemProcessingController.getStemLineItemBuyerBrokers';
import { updateRecord, createRecord } from 'lightning/uiRecordApi';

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
 
export default class FcbEditStemLineItemModal extends LightningElement {
    @api recordId;
    legacyDraftDirty = false;
    v2Confirmation;
    v2Persisted = false;
    v2BuyManaged = false;
    v2SellManaged = false;
    desktopBuyCurrency = 'USD';
    desktopSellCurrency = 'USD';
    transportationCosts = { ready: false };
    relatedCostsRequireReload = false;
    @api stem
    @wire(CurrentPageReference) pageRef;
  
    @wire(getRecordCreateDefaults, { objectApiName: STEM_LINE_ITEM_OBJECT })
    stemLineItemObjectDefaults;
  
    actionExecuting = true;
    modalTitle;
    @track _currentStemLineItem;
    _unitSellAt = 0.000;
    _unitBuyAt = 0.000;
    _defaultPaymentTerm;
    _today = this._convertDate(new Date());
    isProductExtraCharge = true;
    paymentTermOptions;
    wiredPaymentTermOptions;
    supplierPaymentTermRecordType = 'Supplier';
    supplierPaymentTermRequired = false;
    savedOriginalSupplier;
    @track disabledBuyerBrokerComm = false;
    @track disabledSupplierBrokerComm = false;
    @track buyerBrokerCommissionLabel;

    @track stemBuyerBrokers;

    @track isDisabledPartialCIA;
    buyCurrencyCode = 'USD';
    sellCurrencyCode = 'USD';

    @wire(getPaymentTermOptions, {recordTypeName: '$supplierPaymentTermRecordType'})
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

    renderedCallback(){
      const inputFields = this.template.querySelectorAll(
        "lightning-input-field"
      );
      if (inputFields) {
        inputFields.forEach((field) => {
          if (this.currentStemLineItem[field.fieldName.slice(0, -1) + 'r']?.Inactive_Suspended__c === true){       
            field.className = 'slds-theme_warning'
          }
        });
      }
    }
  
    connectedCallback() {    
      this.actionExecuting = false;
      this.savedOriginalSupplier = this.currentStemLineItem.Original_Supplier__c;
      if(this.currentStemLineItem.Original_Supplier__c){
        this.setBDNCompany();
      }
      if(!this.stem.Buyer_Broker__c.value){
        this.disabledBuyerBrokerComm = true;
      }
      if(!this.currentStemLineItem.Supplier_Broker__c){
        this.disabledSupplierBrokerComm = true;
      }
      console.log(this.currentStemLineItem);
      
      this.isDisabledPartialCIA = !this.currentStemLineItem.Partial_CIA__c;
      this.buyerBrokerCommissionLabel = this.disabledBuyerBrokerComm ? 'COMM: ' : 'COMM: ' + this.stem.Buyer_Broker__r.displayValue;

      getStemBuyerBrokers({ stemId: this.recordId }).then((brokers) => {
        getStemLineItemBuyerBrokers({stemLineItemId: this.currentStemLineItem.Id}).then(commissions => {
          let stemBuyerBrokerList = [];
          brokers.forEach(item => {
            const stemLineItemBuyerBroker = commissions.find(comm => comm.STEM_Buyer_Broker__c === item.Id);
            stemBuyerBrokerList.push({
              ...item,
              stemLineItemBuyerBrokerId: stemLineItemBuyerBroker?.Id,
              label: 'COMM: ' + item.Buyer_Broker__r.Name + " (Secondary)",
              commission: stemLineItemBuyerBroker?.Commission__c
            })
          })
          this.stemBuyerBrokers = stemBuyerBrokerList;
        })
      }) 
    }

    setBDNCompany(){
      getBDNCompany({supplierId: this.currentStemLineItem.Original_Supplier__c}).then((result) => {
        this.currentStemLineItem.BDN_Company__c = this.currentStemLineItem.BDN_Company__c ? this.currentStemLineItem.BDN_Company__c : result;
      })
    }
  
    get currentStemLineItem() {
      if (!this._currentStemLineItem) {
        if (!this.stemLineItemObjectDefaults.data) {
          return undefined;
        }
        const stemLineItemObjectInfo = this.stemLineItemObjectDefaults
                                            .data
                                            .objectInfos[STEM_LINE_ITEM_OBJECT.objectApiName];
        const recordDefaults = this.stemLineItemObjectDefaults.data.record;
        this._currentStemLineItem = { ...generateRecordInputForCreate(recordDefaults, stemLineItemObjectInfo).fields };
        return this._currentStemLineItem;
      } else {
        return this._currentStemLineItem;
      }
    }
  
    @api
    set currentStemLineItem(value) {
      if (this._currentStemLineItem?.Id !== value?.Id) {
      this.pendingPriceSides = {};
      this.pricesAfterDetails = undefined;
      this.legacyDraftDirty = false;
      this.v2Persisted = false;
      this.v2Confirmation = undefined;
      this.v2BuyManaged = false;
      this.v2SellManaged = false;
        this.desktopBuyCurrency = 'USD';
        this.desktopSellCurrency = 'USD';
        this.transportationCosts = { ready: false };
        this.relatedCostsRequireReload = false;
      }
      this._currentStemLineItem = { ...value };
      this._defaultPaymentTerm = this._currentStemLineItem.Payment_Term__c;
      this._unitSellAt = Number(this._currentStemLineItem.Unit_Sell_At__c);
      this._unitBuyAt = Number(this._currentStemLineItem.Unit_Buy_At__c);
    }
  
    get unitSellAt() {
      let retVal;
      if (this._unitSellAt === undefined) {
        retVal = (this._unitBuyAt !== undefined ? Number(this._unitBuyAt) : 0.0);
      } else {
        retVal = Number(this._unitSellAt);
      }
      return retVal.toFixed(3);
    }
  
    set unitSellAt(value) {
      this._unitSellAt = value;
      this._currentStemLineItem.Unit_Sell_At__c = this._unitSellAt;
      this._reassignObject();
    }
  
    get unitBuyAt() {
      return Number(this._unitBuyAt).toFixed(3);
    }
  
    set unitBuyAt(value) {
      this._unitBuyAt = Number(value);
      this._currentStemLineItem.Unit_Buy_At__c = this._unitBuyAt;
      this._reassignObject();
    }
  
    _reassignObject() {
      this._currentStemLineItem['transportationChanged'] = false
      this._currentStemLineItem = { ...this._currentStemLineItem };
    }

    get showBuyUsdPrice() {
      return (!this.v2BuyManaged || this.legacyDraftDirty) && this.buyCurrencyCode !== 'HKD';
    }

    get showSellUsdPrice() {
      return (!this.v2SellManaged || this.legacyDraftDirty) && this.sellCurrencyCode !== 'HKD';
    }

    get normalSaveDisabled() {
      const hasPriceDraft = this.pendingPriceSides.Buy || this.pendingPriceSides.Sell;
      return Boolean(this.actionExecuting || this.v2Confirmation || this.relatedCostsRequireReload ||
        (this.v2Persisted && (!hasPriceDraft || this.legacyDraftDirty)));
    }

    get v2LegacySaveBlocked() {
      return Boolean(this.v2Confirmation || this.v2Persisted || (this.hasPendingDesktopFx && !this.pricesAfterDetails) || this.relatedCostsRequireReload);
    }

    get isDesktop() {
      return FORM_FACTOR === 'Large';
    }

    get modalContainerClass() {
      return this.isDesktop ? 'slds-modal__container stem-desktop' : 'slds-modal__container';
    }

    get hasPendingDesktopFx() {
      return this.isDesktop && !this.v2Persisted &&
        (this.desktopBuyCurrency !== 'USD' || this.desktopSellCurrency !== 'USD');
    }

    handleDesktopCurrencySelection(event) {
      const { recordId, direction, currency } = event.detail || {};
      if (!recordId || recordId !== this.currentStemLineItem?.Id || !['USD', 'EUR', 'HKD'].includes(currency)) return;
      if (direction === 'Buy') this.desktopBuyCurrency = currency;
      if (direction === 'Sell') this.desktopSellCurrency = currency;
    }

    get transportationEditingDisabled() {
      return !this.transportationCosts.ready || this.v2LegacySaveBlocked || this.actionExecuting;
    }

    get buyTransportationAllowsHkd() {
      return this.transportationCosts.buy?.allowHkd === true;
    }

    get sellTransportationAllowsHkd() {
      return this.transportationCosts.sell?.allowHkd === true;
    }

    get showBuyTransportationCost() {
      return ['Barge (Excluded)', 'Truck (Excluded)'].includes(this.currentStemLineItem?.Transportation_Type_Buy__c);
    }

    get showSellTransportationCost() {
      return ['Barge (Excluded)', 'Truck (Excluded)'].includes(this.currentStemLineItem?.Transportation_Type_Sell__c);
    }



    handleTransportationSnapshot(event) {
      if (event.detail?.recordId === this.currentStemLineItem?.Id) this.transportationCosts = event.detail;
    }

    handleTransportationCostEdit(event) {
      if (this.transportationEditingDisabled) return;
      this.markLegacyDraftDirty();
      this.template.querySelector('c-fcb-stem-line-item-extra-costs').editTransportation(event.detail);
    }

    markLegacyDraftDirty() {
      this.legacyDraftDirty = true;
    }

    captureLegacyInput(event) {
      if (event.target?.localName !== 'c-fcos-trade-currency-editor') this.markLegacyDraftDirty();
    }

    handleV2PriceConfirmation(event) {
      const { recordId, direction, phase } = event.detail || {};
      if (!recordId || recordId !== this._currentStemLineItem?.Id || (direction !== 'Buy' && direction !== 'Sell')) {
        if (phase === 'before') event.preventDefault();
        return;
      }
      if (phase === 'before') {
        if (this.legacyDraftDirty || this.actionExecuting || this.v2Confirmation) event.preventDefault();
        else this.v2Confirmation = { recordId, direction };
        return;
      }
      if (phase !== 'existing' && (this.v2Confirmation?.recordId !== recordId || this.v2Confirmation.direction !== direction)) return;
      if (phase === 'finished') {
        this.v2Confirmation = undefined;
        return;
      }
      if (phase !== 'existing' && phase !== 'committed') return;
      this.v2Persisted = true;
      if (direction === 'Buy') this.v2BuyManaged = true;
      else this.v2SellManaged = true;
      if (phase === 'committed') {
        this.v2Confirmation = undefined;
        if (this.legacyDraftDirty) {
          this.dispatchEvent(new ShowToastEvent({ title: 'Prices confirmed', variant: 'warning',
            message: 'The STEM line still contains unsaved edits. Review them before closing.' }));
        } else {
          this.closeModal();
          fireEvent(this.pageRef, 'refreshStemLineItemList', true);
        }
      }
    }

    handleCurrencyReview(event) {
      this.applyCurrencyReview(event.detail);
    }

    handleCurrencyChange(event) {
      this.applyCurrencyReview(event.detail);
    }

    applyCurrencyReview(detail) {
      if (detail?.recordId !== this.currentStemLineItem?.Id || !detail?.review) return;
      const { direction, review } = detail;
      if (direction !== 'Buy' && direction !== 'Sell') return;
      if (review.currencyCode !== 'USD' && review.currencyCode !== 'HKD') return;
      if (direction === 'Buy' ? this.v2BuyManaged : this.v2SellManaged) return;
      const priceField = direction === 'Buy' ? 'Unit_Buy_At__c' : 'Unit_Sell_At__c';
      const currencyField = `${direction}_Currency__c`;
      const nativeField = `${direction}_HKD_Unit_Price__c`;
      this._currentStemLineItem[priceField] = review.usdUnitPrice;
      this._currentStemLineItem[currencyField] = review.currencyCode;
      this._currentStemLineItem[nativeField] = review.currencyCode === 'HKD' ? review.nativeUnitPrice : null;
      if (direction === 'Buy') {
        this._unitBuyAt = Number(review.usdUnitPrice);
        this.buyCurrencyCode = review.currencyCode;
      } else {
        this._unitSellAt = Number(review.usdUnitPrice);
        this.sellCurrencyCode = review.currencyCode;
      }
      this._reassignObject();
    }

    stripManagedFxFields(fields) {
      ['Buy', 'Sell'].forEach(direction => {
        ['Currency__c', 'HKD_Unit_Price__c', 'HKD_Minimum__c', 'HKD_Lumpsum__c', 'FX_Rate__c', 'FX_Revision__c', 'FX_Effective_At__c', 'FX_Confirmed_At__c', 'FX_Side__c'].forEach(suffix => {
          delete fields[`${direction}_${suffix}`];
        });
      });
      if (this.buyCurrencyCode === 'HKD') delete fields.Unit_Buy_At__c;
      if (this.sellCurrencyCode === 'HKD') delete fields.Unit_Sell_At__c;
    }
  
    _convertDate(date) {
      let day = date.getDate();
      day = day < 10 ? '0' + day : day;
      let month = date.getMonth() + 1;
      month = month < 10 ? '0' + month : month;
      let year = date.getFullYear();
      return year + '-' + month + '-' + day;
    }
  
    /**
     * 
     * @returns 
     */
    validateInputsAndGetValidationResult() {
      try {
      let fields = this.template.querySelectorAll('lightning-input-field');
      let isValid = true;
      fields.forEach(field => {
        // FCBSF-402 skipping checkboxes for Required fields
        if (field.fieldName !== 'Is_Quantity_Range__c' && field.fieldName !== 'Partial_CIA__c') {
          if (field.required && !field.value) {
            field.reportValidity();
            isValid = false;
          } else {
            field.reportValidity();
          }
        }
      });
      let customCurrencyFields = this.template.querySelectorAll('c-fcb-offer-broker-pricing-input');
      customCurrencyFields.forEach(currencyField => {
        let isCustomCurrencyFieldValid = currencyField.checkValidity();
        isValid = isValid && isCustomCurrencyFieldValid;
      });
      let offerLineItemExtraCostsComponent = this.template.querySelector('c-fcb-stem-line-item-extra-costs');
      const costsValid = offerLineItemExtraCostsComponent.isExtraCostTableValid();
      const unofficialCompensationComponent = this.template.querySelector('c-fcb-stem-unofficial-compensations');
      const compensationValid = unofficialCompensationComponent.isExtraCostTableValid();
      return isValid && costsValid && compensationValid;
      } catch (error) {
        console.error(error)
      }

    }
  
    closeModal() {
      if (this.v2Confirmation) return;
      let closeEvent = new CustomEvent('close', {
        detail: {
          modal: 'editstemlineitem'
        }
      });
      this.actionExecuting = false;
      this.dispatchEvent(closeEvent);
    }
  
    handleQuantityRangeChange(event) {
      this.markLegacyDraftDirty();
      this._resetQuantityRangeMaximum(event.target.value);
      this._reassignObject();
    }

    handlePaymentTermChange(event){
      this.markLegacyDraftDirty();
      this._currentStemLineItem.Payment_Term__c = event.detail.value;
    }

    handleTransportationSellChange(event){
      this.markLegacyDraftDirty();
      this._currentStemLineItem[event.target.fieldName] = event.target.value;
      this._currentStemLineItem['transportationChanged'] = 'Sell';
      this._currentStemLineItem = {...this._currentStemLineItem};
    }
  
    handleTransportationBuyChange(event){
      this.markLegacyDraftDirty();
      this._currentStemLineItem[event.target.fieldName] = event.target.value;
      this._currentStemLineItem['transportationChanged'] = 'Buy';
      this._currentStemLineItem = {...this._currentStemLineItem};
    }
  
    _resetQuantityRangeMaximum(isQuantityRange) {
      if (!isQuantityRange) {
        this._currentStemLineItem.Quantity_Max__c = null;
      }
    }

    handleChangeBuyerBrokerCommission(event){
      this.markLegacyDraftDirty();
      this.stemBuyerBrokers.find(stemBuyerBroker => stemBuyerBroker.Id === event.target.dataset.id).commission = event.detail.value;
      console.log(this.stemBuyerBrokers);
      
    }
  
    /**
     * 
     */
    pendingPriceSides = {};

  trackPriceDraft(event) {
    const { recordId, direction, pending } = event.detail;
    if (recordId === this.currentStemLineItem?.Id && ['Buy', 'Sell'].includes(direction)) {
      this.pendingPriceSides = { ...this.pendingPriceSides, [direction]: pending };
    }
  }

  async finishReviewedPricing() {
    const request = this.pricesAfterDetails;
    this.pricesAfterDetails = undefined;
    if (!request) return true;
    this.legacyDraftDirty = false;
    const editors = [...this.template.querySelectorAll('c-fcos-trade-currency-editor')];
    try {
      await submitDisplayedPricing(request, editors);
      return true;
    } catch (error) {
      this.actionExecuting = false;
      this.dispatchEvent(new ShowToastEvent({ title: 'Line details saved. Review the FX prices before saving again.',
        variant: 'warning', message: error?.body?.message || error.message }));
      return false;
    }
  }

  async handleAddAction() {
      if (this.normalSaveDisabled) return;
      const editors = [...this.template.querySelectorAll('c-fcos-trade-currency-editor')];
      try {
        const request = pricingSaveRequest(editors, this.currentStemLineItem?.Id);
        this.pricesAfterDetails = request && this.legacyDraftDirty ? request : undefined;
        if (request && !this.pricesAfterDetails) {
          this.actionExecuting = true;
          await submitDisplayedPricing(request, editors);
          this.closeModal();
          fireEvent(this.pageRef, 'refreshStemLineItemList', true);
          return;
        }
      } catch (error) {
        this.pricesAfterDetails = undefined;
        this.actionExecuting = false;
        this.dispatchEvent(new ShowToastEvent({ title: 'Review pricing before saving', variant: 'error',
          message: error?.body?.message || error.message }));
        return;
      }
      if (this.v2LegacySaveBlocked) return;
      try {
      this.actionExecuting = true;
      let isValid = this.validateInputsAndGetValidationResult();
      if (isValid) {
        const btn = this.template.querySelector('.slds-hidden');
        if (btn) {
          btn.click();
        } else {
          this.pricesAfterDetails = undefined;
        this.actionExecuting = false;
        }
      } else {
        this.pricesAfterDetails = undefined;
        this.actionExecuting = false;
      }  
      } catch (error) {
        this.pricesAfterDetails = undefined;
        this.actionExecuting = false;
        this.showOperationError('Unable to save line item', error);
      }

    }
  
    calculateFormulas(event) {
      this.markLegacyDraftDirty();
      if (event.detail.fieldName === 'Unit_Buy_At__c') {
        this.unitBuyAt = event.detail.value;
      } else if (event.detail.fieldName === 'Unit_Sell_At__c') {
        this.unitSellAt = event.detail.value;
      } else if (event.detail.fieldName === 'Buyers_Brokers_Commission_Per_Unit__c') {
        this._currentStemLineItem.Buyers_Brokers_Commission_Per_Unit__c = event.detail.value;
        this._reassignObject();
      } else if (event.detail.fieldName === 'Suppliers_Brokers_Commission_Per_Unit__c') {
        this._currentStemLineItem.Suppliers_Brokers_Commission_Per_Unit__c = event.detail.value;
        this._reassignObject();
      }
    }
  
    async handleSubmitForm(event) {
      try {
      event.preventDefault();
    if (!this.pricesAfterDetails && [...this.template.querySelectorAll('c-fcos-trade-currency-editor')].some(editor => editor.hasFormPriceDraft)) {
      await this.handleAddAction();
      return;
    }
      if (this.v2LegacySaveBlocked) return;
      this.actionExecuting = true;
      let fields = event.detail.fields;
      let result = true;
      if(!fields.Original_Supplier__c){
        result = await LightningConfirm.open({
          message: "Are you sure you do not wish to associate this item with any supplier?",
          label: "Please Confirm",
          theme: "warning",
        });
      }
      if (this.v2LegacySaveBlocked) {
        this.pricesAfterDetails = undefined;
        this.actionExecuting = false;
        return;
      }
      if(result){
        if(this.currentStemLineItem.Original_Supplier__r?.Name?.includes('**NEW SUPPLIER')
           && this.savedOriginalSupplier !== fields.Original_Supplier__c){
          this.dispatchEvent(
            new ShowToastEvent({
              title: "Error Updating Supplier",
              message: 'Please update it in Edit Offer Line Item modal window',
              variant: "error",
            })
          );
          this.pricesAfterDetails = undefined;
        this.actionExecuting = false;
        } else{
          fields.Unit_Buy_At__c = this.unitBuyAt;
          fields.Unit_Sell_At__c = this.unitSellAt;
          fields = { ...fields, ...this._currentStemLineItem };
          this.stripManagedFxFields(fields);
          this.template.querySelector('lightning-record-edit-form').submit(fields); 
        }
      } else{
        this.pricesAfterDetails = undefined;
        this.actionExecuting = false;
      }
      } catch (error) {
        this.pricesAfterDetails = undefined;
        this.actionExecuting = false;
        this.showOperationError('Unable to submit line item', error);
      }

    }

    handleStemLineItemChange(event) {
      if (event.target?.localName === 'c-fcos-trade-currency-editor') return;
      this.markLegacyDraftDirty();
      try {
        let attribute = event.target.fieldName;
        let stemLineItem = { ...this._currentStemLineItem };
        stemLineItem[attribute] = event.target.value;
        this._currentStemLineItem = stemLineItem;
        console.log(attribute);
        if(attribute === "Original_Supplier__c" && event.target.value){
          this.supplierPaymentTermRequired = Boolean(event.target.value);
          this.setBDNCompany();
        } else if(attribute === "Supplier_Broker__c"){
          this.disabledSupplierBrokerComm = !Boolean(event.target.value);
        } else if(attribute === 'Partial_CIA__c'){
          this.isDisabledPartialCIA = !event.target.value;
          if(!event.target.value){
            this.currentStemLineItem.Partial_Lumpsum_Buy_At__c = null;
          }
        } 
        if(event.target.fieldName !== 'Transportation_Type_Sell__c' && event.target.fieldName !== 'Transportation_Type_Buy__c'){
          this._reassignObject();
        } 
      } catch (error) {
        console.error(error)
      }

    }
  
    handleErrorForm(event) {
    this.pricesAfterDetails = undefined;
      this.actionExecuting = false;
      this.showOperationError('Stem Line Item was not saved', event);
    }
  
    async handleStemLineItemAdded(event) {
      try {
        const offerLineItemExtraCostsComponent = this.template.querySelector('c-fcb-stem-line-item-extra-costs');
        await offerLineItemExtraCostsComponent.upsertExtraCosts(event.detail.id, this.recordId);
        await this.createStemLineItemBuyerBrokers(event.detail.id);

        let unofficialCompensationComponent = this.template.querySelector('c-fcb-stem-unofficial-compensations');
        unofficialCompensationComponent.saveStemUnofficialCompensations();

        await updateExistingPartialAmount({stemId: this.recordId,
          supplierId: this.currentStemLineItem.Original_Supplier__c,
          partialCia: this.currentStemLineItem.Partial_CIA__c,
          partialAmount: this.currentStemLineItem.Partial_Lumpsum_Buy_At__c
        });

        if (this.currentStemLineItem.Payment_Term__c !== this._defaultPaymentTerm) {
          const flag = await isSameBdnItems({
            recordId: this.currentStemLineItem.Id,
            stemId: this.recordId,
            supplierId: this.currentStemLineItem.Original_Supplier__c,
            bdnCompany: this.currentStemLineItem.BDN_Company__c
          });

          if (flag) {
            const result = await LightningConfirm.open({
              message: "Do you want to update payment terms of the same BDN?",
              label: "Please Confirm",
              theme: "warning",
            });

            if (result) {
              await updateExistingPaymentTerms({
                stemId: this.recordId,
                supplierId: this.currentStemLineItem.Original_Supplier__c,
                bdnCompany: this.currentStemLineItem.BDN_Company__c,
                paymentTerm: this.currentStemLineItem.Payment_Term__c
              });
            }
          }
        }

        if (!(await this.finishReviewedPricing())) return;
        this.dispatchEvent(
          new ShowToastEvent({
            title: 'Success',
            message: 'Stem Line Item is edited',
            variant: 'success'
          })
        );
        this.closeModal();
        fireEvent(this.pageRef, 'refreshStemLineItemList', true);
      } catch (error) {
        this.actionExecuting = false;
        // A successful child upsert may have assigned new IDs before a later step failed.
        // Reopening hydrates those IDs, so retrying from stale drafts cannot insert them again.
        if (this.isDesktop) this.relatedCostsRequireReload = true;
        this.showOperationError(
          'Related cost update failed',
          error,
          'The line item was saved, but transport or related cost records were not fully updated. Refresh before retrying.'
        );
      }
    }

    async createStemLineItemBuyerBrokers(stemLineItemId) {
      return Promise.all((this.stemBuyerBrokers || []).map(stemBuyerBroker => {
        const fields = {};
        fields["Id"] = stemBuyerBroker.stemLineItemBuyerBrokerId;
        fields["Commission__c"] = stemBuyerBroker.commission;

        if (stemBuyerBroker.stemLineItemBuyerBrokerId) {
          const recordInput = { fields };
          return updateRecord(recordInput);
        }

        delete fields.Id;
        fields["STEM_Line_Item__c"] = stemLineItemId;
        fields["STEM_Buyer_Broker__c"] = stemBuyerBroker.Id;
        const recordInput = { apiName: 'STEM_Line_Item_Buyer_Broker__c', fields: fields };
        return createRecord(recordInput);
      }));
    }

    showOperationError(title, error, prefix) {
      const detail = getErrorMessage(error);
      this.dispatchEvent(
        new ShowToastEvent({
          title,
          message: prefix ? `${prefix} ${detail}` : detail,
          variant: 'error',
          mode: 'sticky'
        })
      );
    }
}
