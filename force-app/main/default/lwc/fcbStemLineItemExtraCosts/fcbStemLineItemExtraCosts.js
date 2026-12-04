import { api, LightningElement, track } from 'lwc';
import loadExtraCostProducts from '@salesforce/apex/OfferLineItemExtraCostController.loadExtraCostProducts';
import getUnitOfMeasurePickListValues
  from '@salesforce/apex/OfferLineItemExtraCostController.getUnitOfMeasurePickListValues';
import upsertStemExtraCosts from '@salesforce/apex/StemProcessingController.upsertStemExtraCosts';
import { deleteRecord } from 'lightning/uiRecordApi';
 
const TRANSPORTATION_FIELDS = {
    Buy: ['quantity', 'quantityMaximum', 'unitCost', 'minimumBuyAt', 'lumpsumCostBuyAt'],
    Sell: ['quantity', 'quantityMaximum', 'unitPrice', 'minimumSellAt', 'lumpsumCostSellAt'],
};

export default class FcbStemLineItemExtraCosts extends LightningElement {
    @api stemId;
    @api inlineTransportation = false;
    transportationProductsLoaded = false;
    extraCostsReady = false;
    lastTransportationSnapshot;
    @track extraCostProducts;
    @track extraCosts = [];
    @track extraCostsToDelete = [];
    @track total = { min: 0.00, max: 0.00, outputValue: '' };
    @track unitOfMeasureOptions;
    _stemLineItem;
    @track transportationExtraCostBuy;
    @track transportationExtraCostSell;
    transportationProducts = [];
    isTransportationExtraCostInitialized = false;
    @api newTransportationExtraCost;


    addTransportationExtraCost
  
    get stemLineItem() {
      return this._stemLineItem;
    }
  
    @api
    set stemLineItem(value) {
      const prior = this._stemLineItem;
      this._stemLineItem = this.redefineStringFieldsFromRecordWithNumberValues(value);
      if (this.inlineTransportation && !this.transportationProductsLoaded) return;
      if (this.inlineTransportation && prior?.Id === this._stemLineItem.Id) {
        const side = this._stemLineItem.transportationChanged;
        if ((side === 'Buy' || side === 'Sell') &&
            prior?.[`Transportation_Type_${side}__c`] === this._stemLineItem[`Transportation_Type_${side}__c`]) {
          this._stemLineItem.transportationChanged = false;
        }
      }
      this.transportationExtraCostBuy = this.repopulateTransportationExtraCostValue(this.transportationExtraCostBuy, this._stemLineItem.Transportation_Type_Buy__c, 'Buy');
      this.transportationExtraCostSell = this.repopulateTransportationExtraCostValue(this.transportationExtraCostSell, this._stemLineItem.Transportation_Type_Sell__c, 'Sell');
      if(this.transportationExtraCostBuy && this.transportationExtraCostSell && this.stemLineItem.transportationChanged == 'Sell'){
        this.copyTransportationExtraCostBuy();
      }
      this.updateAndRepopulateExtraCostValues();
      this.calculateTotal();
      if (this.extraCostsReady) this.publishTransportationSnapshot();
    }
  
    repopulateTransportationExtraCostValue(transportationExtraCost, transportationType, nundinationType) {
      if (transportationType) {
        if (transportationExtraCost) {
          
          let product = this._getTransportationProductByTransportationType(transportationType);
          transportationExtraCost.quantity.value = transportationExtraCost.quantity.value !== 1 ? transportationExtraCost.quantity.value : this._stemLineItem.Quantity__c;
          transportationExtraCost.quantityMaximum.value = transportationExtraCost.quantityMaximum.value ? transportationExtraCost.quantityMaximum.value : this._stemLineItem.Is_Quantity_Range__c ? this._stemLineItem.Quantity_Max__c : null;
          transportationExtraCost.isQuantityRange = this._stemLineItem.Is_Quantity_Range__c;
          transportationExtraCost.isTransportationTypeIncluded = transportationType.includes('Included');
          transportationExtraCost.isQuantityRangeDisabled = !this._stemLineItem.Is_Quantity_Range__c || transportationExtraCost.fixedCost;
          transportationExtraCost.unitOfMeasure = this._stemLineItem.Unit_of_Measure__c;
          transportationExtraCost.product2Id = product?.Id;
          transportationExtraCost.productName = product?.Name;
          transportationExtraCost.resetQuantityMaximumValidation();
          transportationExtraCost.disableFieldsIfTransportationIncluded(this.stemLineItem);
          transportationExtraCost.updateAndRepopulateValues();
          transportationExtraCost.recalculate();
        } else {
          if ((this.isTransportationExtraCostInitialized || !this.stemLineItem.Id) && transportationType) {
            const record = this.inlineTransportation ? null : this._stemLineItem;
            transportationExtraCost = this._addTransportationExtraCost(record, transportationExtraCost, transportationType, nundinationType);
            transportationExtraCost.quantity.value = this._stemLineItem.Quantity__c;
            transportationExtraCost.quantityMaximum.value = this._stemLineItem.Quantity_Max__c;
            transportationExtraCost.disableFieldsIfTransportationIncluded(this.stemLineItem);
            transportationExtraCost.recalculate();
          }
          this.isTransportationExtraCostInitialized = true;
        }
      } else {
        transportationExtraCost = null;
      }
      return transportationExtraCost
    }
  
    copyTransportationExtraCostBuy(){
      if(!this.transportationExtraCostSell.isTransportationTypeIncluded && !this.transportationExtraCostBuy.isTransportationTypeIncluded && this.stemLineItem.transportationChanged == 'Sell'){
        this.transportationExtraCostSell.quantity.value = this.transportationExtraCostBuy.quantity.value;
        this.transportationExtraCostSell.quantityMaximum.value = this.transportationExtraCostBuy.quantityMaximum.value;
        this.transportationExtraCostSell.unitOfMeasure = this.transportationExtraCostBuy.unitOfMeasure;
        this.transportationExtraCostSell.fixedCost = this.transportationExtraCostBuy.fixedCost;
        this.transportationExtraCostSell.isFixedCostDisabled = this.transportationExtraCostBuy.isFixedCostDisabled;
        this.transportationExtraCostSell.isQuantityRange = this.transportationExtraCostBuy.isQuantityRange;
        this.transportationExtraCostSell.isQuantityRangeDisabled = this.transportationExtraCostBuy.isQuantityRangeDisabled;
        this.transportationExtraCostSell.unitPrice.value = this.transportationExtraCostBuy.unitCost.value;
        this.transportationExtraCostSell.minimumSellAt.value = this.transportationExtraCostBuy.minimumBuyAt.value;
        this.transportationExtraCostSell.lumpsumCostSellAt.value = this.transportationExtraCostBuy.lumpsumCostBuyAt.value;
        this.transportationExtraCostSell.recalculate();
      }
    }
  
    get showBuyTransportationInTable() {
      return !this.inlineTransportation && this.transportationExtraCostBuy;
    }

    get showSellTransportationInTable() {
      return !this.inlineTransportation && this.transportationExtraCostSell;
    }

    renderedCallback() {
      this.publishTransportationSnapshot();
    }

    publishTransportationSnapshot() {
      if (!this.inlineTransportation) return;
      const detail = {
        recordId: this.stemLineItem?.Id,
        ready: this.extraCostsReady,
        buy: this.transportationSnapshot('Buy', this.transportationExtraCostBuy),
        sell: this.transportationSnapshot('Sell', this.transportationExtraCostSell),
      };
      const signature = JSON.stringify(detail);
      if (signature === this.lastTransportationSnapshot) return;
      this.lastTransportationSnapshot = signature;
      this.dispatchEvent(new CustomEvent('transportationsnapshot', { detail }));
    }

    transportationSnapshot(direction, row) {
      if (!row?.product2Id || row.isTransportationTypeIncluded) return null;
      return {
        productName: row.productName,
        unitOfMeasure: row.unitOfMeasure,
        fixedCost: row.fixedCost,
        isQuantityRange: row.isQuantityRange,
        fields: Object.fromEntries(TRANSPORTATION_FIELDS[direction].map(name => [
          name, { value: row[name].value, invalid: row[name].className.includes('slds-has-error') },
        ])),
      };
    }

    @api
    editTransportation({ direction, name, value, checked }) {
      if (!this.inlineTransportation || !this.extraCostsReady ||
          !Object.hasOwn(TRANSPORTATION_FIELDS, direction)) return;
      const buy = direction === 'Buy';
      const row = buy ? this.transportationExtraCostBuy : this.transportationExtraCostSell;
      if (!row?.product2Id || row.isTransportationTypeIncluded ||
          (name !== 'fixedCost' && !TRANSPORTATION_FIELDS[direction].includes(name))) return;
      const event = { target: { name, value, checked } };
      if (buy) this.handleTransportationExtraCostBuyChange(event);
      else this.handleTransportationExtraCostSellChange(event);
      this.publishTransportationSnapshot();
    }

    _addTransportationExtraCost(record, transportationExtraCost, transportationType, nundinationType) {
      let product = this._getTransportationProductByTransportationType(transportationType);
      if (!transportationExtraCost) {
        let result = {
          id: record ? record.Id : null,
          type: nundinationType,
          product2Id: product ? product.Id : null,
          productName: product ? product.Name : null,
          isTransportationTypeIncluded: transportationType.includes('Included'),
          quantity: {
            value: record ? record.Quantity__c : null,
            className: 'slds-input'
          },
          isQuantityRange: this._stemLineItem.Is_Quantity_Range__c,
          isQuantityRangeDisabled: !this._stemLineItem.Is_Quantity_Range__c || (record ? record.Fixed__c : false),
          quantityMaximum: {
            value: record ? record.Quantity_Range_Max__c : null,
            className: 'slds-input'
          },
          unitCost: {
            value: record && record.Id ? record.Unit_Cost__c : null,
            disabled: transportationType.includes('Included') || (record ? record.Fixed__c : true),
            className: 'slds-input'
          }, 
          unitPrice: {
            value: record && record.Id ? transportationType.includes('Included') || record.Fixed__c ? null : record.Unit_Price__c : null,
            disabled: transportationType.includes('Included') || (record ? record.Fixed__c : true),
            className: 'slds-input'
          },
          unitOfMeasure: this._stemLineItem.Unit_of_Measure__c,
          fixedCost: record ? record.Fixed__c : true,
          isFixedCostDisabled: record ? !record.Fixed__c : false,
          disableFixed: false,
          minimumBuyAt: {
            value: record && record.Minimum_Buy_At__c ? record.Minimum_Buy_At__c : null,
            className: 'slds-input'
          },
          minimumSellAt: {
            value: record && record.Minimum_Sell_At__c ? record.Minimum_Sell_At__c : null,
            className: 'slds-input'
          },
          lumpsumCostBuyAt: {
            value: record && record.Lumpsum_Cost__c ? record.Lumpsum_Cost__c : null,
            disabled: transportationType.includes('Included'),
            className: 'slds-input'
          },
          lumpsumCostSellAt: {
            value: record && record.Lumpsum_Price__c ? record.Lumpsum_Price__c : null,
            disabled: transportationType.includes('Included'),
            className: 'slds-input'
          },
          unitMargin: {
            _min: 0.00,
            _max: 0.00,
            outputValue: ''
          },
          totalMargin: {
            _min: 0.00,
            _max: 0.00,
            outputValue: ''
          },
          hasMinimum: false,
          totalCost: {
            _min: 0.00,
            _max: 0.00,
            outputValue: ''
          },
  
          recalculate() {
            this.recalculateUnitMargin();
            this.recalculateTotalMargin();
            this.recalculateTotalCost();
          },
  
          recalculateUnitMargin() {
            if (this.fixedCost) {
              this.unitMargin = {
                _min: isNaN(this.lumpsumCostSellAt.value - this.lumpsumCostBuyAt.value) ? 0.00 : this.lumpsumCostSellAt.value - this.lumpsumCostBuyAt.value,
                _max: 0.00,
                outputValue: isNaN(this.lumpsumCostSellAt.value - this.lumpsumCostBuyAt.value) ? 0.00 : Number(this.lumpsumCostSellAt.value - this.lumpsumCostBuyAt.value).toFixed(2)
              };
            }
          },
  
          recalculateTotalMargin() {
            let unitCost = this.unitCost.value != null && !isNaN(this.unitCost.value) ? this.unitCost.value : 0.00;
            let unitPrice = this.unitPrice.value != null && !isNaN(this.unitPrice.value) ? this.unitPrice.value : 0.00;
            if (this.fixedCost) {
              this.totalMargin = {
                _min: this.quantity.value * this.unitMargin._min,
                _max: null,
                outputValue: (this.quantity.value * this.unitMargin._min).toFixed(2)
              };
            } else {
              if (this.isQuantityRange) {
                let maxBuyAt, maxSellAt = 0.0;
                maxBuyAt = isNaN(Math.max(this.minimumBuyAt.value, this.quantity.value * unitCost)) ? 0.00 : Math.max(this.minimumBuyAt.value, this.quantity.value * unitCost);
                maxSellAt = isNaN(Math.max(this.minimumSellAt.value, this.quantity.value * unitPrice)) ? 0.00 : Math.max(this.minimumSellAt.value, this.quantity.value * unitPrice);
                let minTotalMargin = maxSellAt - maxBuyAt;
                let minUnitMargin = this.quantityMaximum.value == null
                || isNaN(minTotalMargin / this.quantityMaximum.value)
                || !isFinite(minTotalMargin / this.quantityMaximum.value)
                    ? 0 : (minTotalMargin / this.quantityMaximum.value).toFixed(2);
  
                let secMaxBuyAt, secMaxSellAt = 0.00;
                secMaxBuyAt = isNaN(Math.max(this.minimumBuyAt.value, this.quantityMaximum.value * unitCost)) ? 0.00 : Math.max(this.minimumBuyAt.value, this.quantityMaximum.value * unitCost);
                secMaxSellAt = isNaN(Math.max(this.minimumSellAt.value, this.quantityMaximum.value * unitPrice)) ? 0.00 : Math.max(this.minimumSellAt.value, this.quantityMaximum.value * unitPrice);
                let secMinTotalMargin = secMaxSellAt - secMaxBuyAt;
                let secMinUnitMargin = !this.quantityMaximum.value
                || isNaN(secMinTotalMargin / this.quantityMaximum.value)
                || !isFinite(secMinTotalMargin / this.quantityMaximum.value)
                    ? 0 : (secMinTotalMargin / this.quantityMaximum.value).toFixed(2);
                this.unitMargin = {
                  _min: minUnitMargin,
                  _max: secMinUnitMargin,
                  outputValue: minUnitMargin + ' - ' + secMinUnitMargin
                };
  
                this.totalMargin = {
                  _min: minTotalMargin,
                  _max: secMinTotalMargin,
                  outputValue: minTotalMargin.toFixed(2) + ' - ' + secMinTotalMargin.toFixed(2)
                };
              } else {
                let maxBuyAt, maxSellAt = 0.00;
                maxBuyAt = isNaN(Math.max(this.minimumBuyAt.value, this.quantity.value * unitCost)) ? 0.00 : Math.max(this.minimumBuyAt.value, this.quantity.value * unitCost);
                maxSellAt = isNaN(Math.max(this.minimumSellAt.value, this.quantity.value * unitPrice)) ? 0.00 : Math.max(this.minimumSellAt.value, this.quantity.value * unitPrice);
                let minTotalMargin = maxSellAt - maxBuyAt;
                let minUnitMargin = !this.quantity.value
                || isNaN(minTotalMargin / this.quantity.value)
                || !isFinite(minTotalMargin / this.quantity.value)
                    ? 0.00 : (minTotalMargin / this.quantity.value).toFixed(2);
                this.unitMargin = { _min: minUnitMargin, _max: 0.00, outputValue: minUnitMargin };
                this.totalMargin = {
                  _min: minTotalMargin,
                  _max: null,
                  outputValue: minTotalMargin.toFixed(2)
                };
              }
            }
          },
  
          recalculateTotalCost() {
            if (this.fixedCost) {
              let price = this.lumpsumCostSellAt.value;
              this.totalCost = {
                _min: price * this.quantity.value,
                _max: price * this.quantity.value,
                outputValue: (price * this.quantity.value).toFixed(2)
              };
            } else {
              let price = this.unitPrice.value;
              if (this.isQuantityRange) {
                if (this.minimumSellAt.value != null) {
                  this.totalCost = {
                    _min: Math.max(price * this.quantity.value, this.minimumSellAt.value),
                    _max: Math.max(price * this.quantityMaximum.value, this.minimumSellAt.value),
                    outputValue: Math.max(price * this.quantity.value, this.minimumSellAt.value)
                            .toFixed(2)
                        + ' - '
                        + Math.max(price * this.quantityMaximum.value, this.minimumSellAt.value)
                            .toFixed(2)
                  };
                } else {
                  this.totalCost = {
                    _min: isNaN(price * this.quantity.value) ? 0.00 : price * this.quantity.value,
                    _max: isNaN(price * this.quantityMaximum.value) ? 0.00 : price * this.quantityMaximum.value,
                    outputValue: (isNaN(price * this.quantity.value) ? 0.00 : (price * this.quantity.value).toFixed(2))
                        + ' - '
                        + (isNaN(price * this.quantityMaximum.value) ? 0.00: (price * this.quantityMaximum.value).toFixed(2))
                  };
                }
              } else {
                if (this.minimumSellAt.value != null) {
                  this.totalCost = {
                    _min: Math.max(price * this.quantity.value, this.minimumSellAt.value),
                    _max: 0.00,
                    outputValue: Math.max(price * this.quantity.value, this.minimumSellAt.value).toFixed(2)
                  };
                } else {
                  this.totalCost = {
                    _min: price * this.quantity.value,
                    _max: 0.00,
                    outputValue: (price * this.quantity.value).toFixed(2)
                  };
                }
              }
            }
          },
  
          updateAndRepopulateValues() {
            this.repopulateValuesIfQuantityRange();
            this.repopulateValuesIfFixedCost();
          },
  
          repopulateValuesIfQuantityRange() {
            if (!this.isQuantityRange) {
              this.quantityMaximum.value = null;
            }
          },
  
          repopulateValuesIfFixedCost() {
            if (this.fixedCost) {
              this.lumpsumCostSellAt.disabled = this.isTransportationTypeIncluded;
              this.lumpsumCostBuyAt.disabled = this.isTransportationTypeIncluded;
              this.unitPrice.disabled = true;
              this.unitCost.disabled = true;
              this.unitCost.value = null;
              this.unitPrice.value = null;
              this.minimumBuyAt.value = null;
              this.minimumSellAt.value = null;
              this.quantity.value = 1.00;
              this.quantityMaximum.value = null;
              this.isQuantityRangeDisabled = true;
              this.unitOfMeasure = '1.'
              if(this.isTransportationTypeIncluded){
                this.lumpsumCostBuyAt.value = null;
                this.lumpsumCostSellAt.value = null;
              }
            } else {
              this.lumpsumCostBuyAt.value = null;
              this.lumpsumCostSellAt.value = null;
              this.isQuantityRangeDisabled = !this.isQuantityRange;
            }
          },
  
          /**
           * FCBSF-410
           */
          disableFieldsIfTransportationIncluded(stemLineItem) {
            this.unitPrice.disabled = this.isTransportationTypeIncluded;
            this.unitCost.disabled = this.isTransportationTypeIncluded;
            if(this.isTransportationTypeIncluded){
              this.fixedCost = true; 
            } else if(this.type === stemLineItem.transportationChanged){
              this.fixedCost = true;
            }
            this.isFixedCostDisabled = this.isTransportationTypeIncluded || !this.fixedCost;
            this.disableFixed = this.isTransportationTypeIncluded;
            this.lumpsumCostSellAt.disabled = this.isTransportationTypeIncluded;
            this.lumpsumCostBuyAt.disabled = this.isTransportationTypeIncluded;
          },
  
          revalidateFields() {
            this.resetValidation();
            this.validateFields();
          },
  
          resetValidation() {
            this.quantity.className = 'slds-input';
            this.resetQuantityMaximumValidation();
            this.unitPrice.className = 'slds-input';
            this.unitCost.className = 'slds-input';
            this.minimumBuyAt.className = 'slds-input';
            this.minimumSellAt.className = 'slds-input';
            this.lumpsumCostSellAt.className = 'slds-input';
            this.lumpsumCostBuyAt.className = 'slds-input';
          },
  
          resetQuantityMaximumValidation() {
            this.quantityMaximum.className = 'slds-input';
          },
  
          validateFields() {
            this.validateQuantity();
            this.validateQuantityMaximum();
            this.validateUnitPrice();
            this.validateUnitCost();
          },
  
          validateQuantity() {
            this.quantity.className = !this.fixedCost && this.quantity.value == null
                ? 'slds-input slds-has-error' : 'slds-input';
          },
  
          validateQuantityMaximum() {
            this.quantityMaximum.className = !this.fixedCost && this.isQuantityRange && this.quantityMaximum.value == null
                ? 'slds-input slds-has-error' : 'slds-input ';
          },
  
          validateUnitPrice() {
            this.unitPrice.className = (!this.fixedCost && !this.unitPrice.disabled) && this.unitPrice.value == null
                ? 'slds-input slds-has-error' : 'slds-input';
          },

          validateUnitCost() {
            this.unitCost.className = (!this.fixedCost && !this.unitCost.disabled) && this.unitCost.value == null
                ? 'slds-input slds-has-error' : 'slds-input';
          },
        };
        transportationExtraCost = result;
      } else if(record){
        transportationExtraCost.id = record.Id;
        transportationExtraCost.type = nundinationType;
        transportationExtraCost.unitOfMeasure = this._stemLineItem.Unit_of_Measure__c;
        transportationExtraCost.isTransportationTypeIncluded = transportationType.includes('Included');
        transportationExtraCost.fixedCost = record.Fixed__c;
        transportationExtraCost.isFixedCostDisabled = !record.Fixed__c || transportationExtraCost.isTransportationTypeIncluded;
        transportationExtraCost.product2Id = product.Id;
        transportationExtraCost.productName = product.Name;
        transportationExtraCost.quantity.value = record.Quantity__c;
        transportationExtraCost.quantityMaximum.value = record.Quantity_Range_Max__c;
        transportationExtraCost.isQuantityRange = this._stemLineItem.Is_Quantity_Range__c;
        transportationExtraCost.isQuantityRangeDisabled = !this._stemLineItem.Is_Quantity_Range__c || transportationExtraCost.fixedCost;
        transportationExtraCost.unitCost.value = record.Unit_Cost__c;
        transportationExtraCost.unitPrice.value = record.Unit_Price__c;
        transportationExtraCost.minimumSellAt.value = record.Minimum_Sell_At__c ? record.Minimum_Sell_At__c : null;
        transportationExtraCost.minimumBuyAt.value = record.Minimum_Buy_At__c ? record.Minimum_Buy_At__c : null;
        transportationExtraCost.lumpsumCostSellAt.value = record.Lumpsum_Price__c ? record.Lumpsum_Price__c : null;
        transportationExtraCost.lumpsumCostBuyAt.value = record.Lumpsum_Cost__c ? record.Lumpsum_Cost__c : null;
        transportationExtraCost.resetQuantityMaximumValidation();
        transportationExtraCost.updateAndRepopulateValues();
      } else {

      }
      return transportationExtraCost
    }
  
    _getTransportationProductByTransportationType(transportationType) {
      let transportationProduct;
      if (transportationType === 'Barge (Excluded)') {
          transportationProduct = this.transportationProducts.find(product => product.Name === 'Transport (Barge)');
      } else if (transportationType === 'Barge (Included)') {
          transportationProduct = this.transportationProducts.find(product => product.Name === 'Transport (Barge Included)');
      } else if (transportationType === 'Truck (Excluded)') {
          transportationProduct = this.transportationProducts.find(product => product.Name === 'Transport (Truck)');
      } else if (transportationType === 'Truck (Included)') {
          transportationProduct = this.transportationProducts.find(product => product.Name === 'Transport (Truck Included)');
      } else if (transportationType === 'Barge or Truck (Included)') {
          transportationProduct = this.transportationProducts.find(product => product.Name === 'Transport (Barge or Truck Included)');
      } else if (transportationType === 'Pipeline (Included)') {
          transportationProduct = this.transportationProducts.find(product => product.Name === 'Transport (Pipeline Included)');
      } else {
          transportationProduct = this.transportationProducts.find(product => product.Name === 'Transport (Unknown)');
      }
      return transportationProduct;
  }
  
    
    handleTransportationExtraCostSellChange(event) {
      let attribute = event.target.name;
      let value = event.target.value;
      switch (attribute) {
        case 'product2Id':
          this.transportationExtraCostSell[attribute] = value;
          break;
        case 'quantity':
          this.transportationExtraCostSell[attribute].value = isNaN(parseInt(value, 10)) ? null : parseInt(value, 10);
          this.transportationExtraCostSell.validateQuantity();
          break;
        case 'quantityMaximum':
          this.transportationExtraCostSell[attribute].value = isNaN(parseInt(value, 10)) ? null : parseInt(value, 10);
          this.transportationExtraCostSell.validateQuantityMaximum();
          break;
        case 'unitOfMeasure':
          this.transportationExtraCostSell[attribute] = value;
          break;
        case 'unitCost':
          this.transportationExtraCostSell[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
          this.transportationExtraCostSell.validateUnitCost();
          break;
        case 'unitPrice':
          this.transportationExtraCostSell[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
          this.transportationExtraCostSell.validateUnitPrice();
          break;
        case 'fixedCost':
          this.transportationExtraCostSell[attribute] = event.target.checked;
          this.transportationExtraCostSell.isFixedCostDisabled = !event.target.checked;
          this.transportationExtraCostSell.quantity.value = this._stemLineItem.Quantity__c;
          this.transportationExtraCostSell.quantityMaximum.value = this._stemLineItem.Quantity_Max__c;
          this.transportationExtraCostSell.unitOfMeasure = event.target.checked ? '1.' : this._stemLineItem.Unit_of_Measure__c;
          this.transportationExtraCostSell.resetValidation();
          this.transportationExtraCostSell.repopulateValuesIfFixedCost();
          break;
        case 'minimumBuyAt':
          this.transportationExtraCostSell[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
          break;
        case 'minimumSellAt':
          this.transportationExtraCostSell[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
          break;
        case 'lumpsumCostBuyAt':
          this.transportationExtraCostSell[attribute].value = parseFloat(value);
          if (!this.transportationExtraCostSell.lumpsumCostSellAt.disabled && !this.transportationExtraCostSell.lumpsumCostSellAt.value) {
            this.transportationExtraCostSell.lumpsumCostSellAt.value = parseFloat(value);
          }
          break;
        case 'lumpsumCostSellAt':
          this.transportationExtraCostSell[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
          break;
        default:
          this.transportationExtraCostSell[attribute] = value;
          break;
      }
      this.transportationExtraCostSell.recalculate();
      this.calculateTotal();
    }
  
    handleTransportationExtraCostBuyChange(event) {
      let attribute = event.target.name;
      let value = event.target.value;
      switch (attribute) {
        case 'product2Id':
          this.transportationExtraCostBuy[attribute] = value;
          break;
        case 'quantity':
          this.transportationExtraCostBuy[attribute].value = isNaN(parseInt(value, 10)) ? null : parseInt(value, 10);
          this.transportationExtraCostBuy.validateQuantity();
          break;
        case 'quantityMaximum':
          this.transportationExtraCostBuy[attribute].value = isNaN(parseInt(value, 10)) ? null : parseInt(value, 10);
          this.transportationExtraCostBuy.validateQuantityMaximum();
          break;
        case 'unitOfMeasure':
          this.transportationExtraCostBuy[attribute] = value;
          break;
        case 'unitCost':
          this.transportationExtraCostBuy[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
          this.transportationExtraCostBuy.validateUnitCost();
          break;
        case 'unitPrice':
          this.transportationExtraCostBuy[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
          this.transportationExtraCostBuy.validateUnitPrice();
          break;
        case 'fixedCost':
          this.transportationExtraCostBuy[attribute] = event.target.checked;
          this.transportationExtraCostBuy.isFixedCostDisabled = !event.target.checked;
          this.transportationExtraCostBuy.quantity.value = this._stemLineItem.Quantity__c;
          this.transportationExtraCostBuy.quantityMaximum.value = this._stemLineItem.Quantity_Max__c;
          this.transportationExtraCostBuy.unitOfMeasure = event.target.checked ? '1.' : this._stemLineItem.Unit_of_Measure__c;
          this.transportationExtraCostBuy.resetValidation();
          this.transportationExtraCostBuy.repopulateValuesIfFixedCost();
          break;
        case 'minimumBuyAt':
          this.transportationExtraCostBuy[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
          break;
        case 'minimumSellAt':
          this.transportationExtraCostBuy[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
          break;
        case 'lumpsumCostBuyAt':
          this.transportationExtraCostBuy[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
          break;
        case 'lumpsumCostSellAt':
          this.transportationExtraCostBuy[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
          break;
        default:
          this.transportationExtraCostBuy[attribute] = value;
          break;
      }
      this.transportationExtraCostBuy.recalculate();
      this.calculateTotal();
    }
  
    redefineStringFieldsFromRecordWithNumberValues(record) {
        let updatedRecord = { ...record };
        updatedRecord.Unit_Sell_At__c = isNaN(parseFloat(updatedRecord.Unit_Sell_At__c))
            ? 0.00 : parseFloat(updatedRecord.Unit_Sell_At__c);
        updatedRecord.Unit_Buy_At__c = isNaN(parseFloat(updatedRecord.Unit_Buy_At__c))
            ? 0.00 : parseFloat(updatedRecord.Unit_Buy_At__c);
        updatedRecord.Quantity__c = isNaN(parseFloat(updatedRecord.Quantity__c))
            ? 0.00 : parseFloat(updatedRecord.Quantity__c);
        updatedRecord.Quantity_Max__c = isNaN(parseFloat(updatedRecord.Quantity_Max__c))
            ? 0.00 : parseFloat(updatedRecord.Quantity_Max__c);
        updatedRecord.Buyers_Brokers_Commission_Per_Unit__c = isNaN(parseFloat(updatedRecord.Buyers_Brokers_Commission_Per_Unit__c))
            ? 0.00 : parseFloat(updatedRecord.Buyers_Brokers_Commission_Per_Unit__c);
        updatedRecord.Suppliers_Brokers_Commission_Per_Unit__c = isNaN(parseFloat(updatedRecord.Suppliers_Brokers_Commission_Per_Unit__c))
            ? 0.00 : parseFloat(updatedRecord.Suppliers_Brokers_Commission_Per_Unit__c);
        return updatedRecord;
    }
  
    connectedCallback() {
      getUnitOfMeasurePickListValues().then(data => {
        let result = [];
        Object.keys(data).forEach(key => {
          result.push({ label: key, value: data[key] });
        });
        this.unitOfMeasureOptions = result;
      }).then(() => {
        loadExtraCostProducts().then(data => {
          let result = [];
          data.forEach(product => {
            if (product.Family === 'Transportation') {
              this.transportationProducts.push(product);
            } else {
              result.push({
                label: product.Name,
                value: product.Id
              });
            }
          });
          this.transportationProductsLoaded = true;
          this.stemLineItem = this._stemLineItem;
          this.extraCostProducts = result;
        }).then(() => {
          if (this.stemLineItem.Id && this.stemLineItem.STEM_Extra_Costs__r) {
            this.stemLineItem.STEM_Extra_Costs__r.forEach(extraCharge => {
              let transportationProductBuy = this._getTransportationProductByTransportationType(this.stemLineItem.Transportation_Type_Buy__c);
              let transportationProductSell = this._getTransportationProductByTransportationType(this.stemLineItem.Transportation_Type_Sell__c);
              if (extraCharge.Product2Id__c === transportationProductSell?.Id && this.stemLineItem.Transportation_Type_Sell__c && extraCharge.Nundination_Type__c === 'Sell'){
                this.transportationExtraCostSell = this._addTransportationExtraCost(extraCharge, this.transportationExtraCostSell, this.stemLineItem.Transportation_Type_Sell__c, 'Sell');
                this.transportationExtraCostSell.recalculate();
              }
              else if(extraCharge.Product2Id__c === transportationProductBuy?.Id && this.stemLineItem.Transportation_Type_Buy__c && extraCharge.Nundination_Type__c === 'Buy'){
                this.transportationExtraCostBuy = this._addTransportationExtraCost(extraCharge, this.transportationExtraCostBuy, this.stemLineItem.Transportation_Type_Buy__c, 'Buy');
                this.transportationExtraCostBuy.recalculate();
              }
               else {
                let extraCostLine = this.addExtraCostLine(extraCharge);
                extraCostLine.recalculate();
              }
            });
            this.calculateTotal();
          } else if (this.newTransportationExtraCost) {
            this.transportationExtraCostSell = this._addTransportationExtraCost(null, this.transportationExtraCostSell, this.stemLineItem.Transportation_Type_Sell__c, 'Sell');
            this.transportationExtraCostSell.recalculate();
            this.transportationExtraCostBuy = this._addTransportationExtraCost(null, this.transportationExtraCostBuy, this.stemLineItem.Transportation_Type_Buy__c, 'Buy');
            this.transportationExtraCostBuy.recalculate();
          }
          if (this.inlineTransportation) {
            // Create drafts only after the saved rows have been matched by product and side.
            this.isTransportationExtraCostInitialized = true;
            if (!this.transportationExtraCostBuy) {
              this.transportationExtraCostBuy = this.repopulateTransportationExtraCostValue(
                null, this.stemLineItem.Transportation_Type_Buy__c, 'Buy');
            }
            if (!this.transportationExtraCostSell) {
              this.transportationExtraCostSell = this.repopulateTransportationExtraCostValue(
                null, this.stemLineItem.Transportation_Type_Sell__c, 'Sell');
            }
            this.calculateTotal();
          }
          this.extraCostsReady = true;
          this.publishTransportationSnapshot();
        });
      });
    }
  
    updateAndRepopulateExtraCostValues() {
      this.extraCosts.forEach(record => {
        record.isQuantityRange = this.stemLineItem.Is_Quantity_Range__c;
        record.isQuantityRangeDisabled = !this.stemLineItem.Is_Quantity_Range__c || record.fixedCost;
        record.resetQuantityMaximumValidation();
        record.updateAndRepopulateValues();
        record.recalculate();
      });
    }
    
    calculateTotal() {
      let calculatedTotal = this.extraCosts.reduce((result, item) => {
          result.min = Number(result.min) + Number(item.totalCost._min);
          result.max = Number(result.max) + Number(item.totalCost._max);
          return result;
      }, { min: 0.00, max: 0.00 });
      if (this.stemLineItem.Is_Quantity_Range__c) {
          calculatedTotal.min = calculatedTotal.min + this.productTotalCost.min;
          calculatedTotal.max = calculatedTotal.max + this.productTotalCost.max;
          calculatedTotal.outputValue = calculatedTotal.min.toFixed(2) + ' - ' + calculatedTotal.max.toFixed(2);
      } else {
          calculatedTotal.min = calculatedTotal.min + this.productTotalCost.min;
          calculatedTotal.max = 0.00;
          calculatedTotal.outputValue = calculatedTotal.min.toFixed(2);
      }
      if (this.transportationExtraCostBuy) {
          if (this.stemLineItem.Is_Quantity_Range__c) {
              calculatedTotal.min = calculatedTotal.min + (isNaN(Number(this.transportationExtraCostBuy.totalCost._min)) ? 0.00 : Number(this.transportationExtraCostBuy.totalCost._min));
              calculatedTotal.max = calculatedTotal.max + (isNaN(Number(this.transportationExtraCostBuy.totalCost._max)) ? 0.00 : Number(this.transportationExtraCostBuy.totalCost._max));
              calculatedTotal.outputValue = calculatedTotal.min.toFixed(2) + ' - ' + calculatedTotal.max.toFixed(2);
          } else {
              calculatedTotal.min = calculatedTotal.min + (isNaN(Number(this.transportationExtraCostBuy.totalCost._min)) ? 0.00 : Number(this.transportationExtraCostBuy.totalCost._min));
              calculatedTotal.outputValue = calculatedTotal.min.toFixed(2);
          }
      }
      if (this.transportationExtraCostSell) {
          if (this.stemLineItem.Is_Quantity_Range__c) {
              calculatedTotal.min = calculatedTotal.min + (isNaN(Number(this.transportationExtraCostSell.totalCost._min)) ? 0.00 : Number(this.transportationExtraCostSell.totalCost._min));
              calculatedTotal.max = calculatedTotal.max + (isNaN(Number(this.transportationExtraCostSell.totalCost._max)) ? 0.00 : Number(this.transportationExtraCostSell.totalCost._max));
              calculatedTotal.outputValue = calculatedTotal.min.toFixed(2) + ' - ' + calculatedTotal.max.toFixed(2);
          } else {
              calculatedTotal.min = calculatedTotal.min + (isNaN(Number(this.transportationExtraCostSell.totalCost._min)) ? 0.00 : Number(this.transportationExtraCostSell.totalCost._min));
              calculatedTotal.outputValue = calculatedTotal.min.toFixed(2);
          }
      }
      this.total = calculatedTotal;
  }
  
    get productUnitMargin() {
      let value = this.stemLineItem.Unit_Sell_At__c - this.stemLineItem.Unit_Buy_At__c - this.stemLineItem.Buyers_Brokers_Commission_Per_Unit__c - this.stemLineItem.Suppliers_Brokers_Commission_Per_Unit__c;
      return {
        value: value,
        outputValue: value.toFixed(2)
      };
    }
  
    get productTotalMargin() {
      let totalMargin = { min: 0.00, max: 0.00, outputValue: '' };
      if (this.stemLineItem.Is_Quantity_Range__c) {
        totalMargin.min = this.stemLineItem.Quantity__c * this.productUnitMargin.value;
        totalMargin.max = this.stemLineItem.Quantity_Max__c * this.productUnitMargin.value;
        totalMargin.outputValue = totalMargin.min.toFixed(2) + ' - ' + totalMargin.max.toFixed(2);
      } else {
        totalMargin.min = this.stemLineItem.Quantity__c * this.productUnitMargin.value;
        totalMargin.max = null;
        totalMargin.outputValue = totalMargin.min.toFixed(2);
      }
      return totalMargin;
    }
  
    get productTotalCost() {
      let totalCost = { min: 0.00, max: 0.00, outputValue: '' };
      if (this.stemLineItem.Is_Quantity_Range__c) {
        totalCost.min = Number(this.stemLineItem.Unit_Sell_At__c) * Number(this.stemLineItem.Quantity__c);
        totalCost.max = Number(this.stemLineItem.Unit_Sell_At__c) * Number(this.stemLineItem.Quantity_Max__c);
        totalCost.outputValue = totalCost.min.toFixed(2) + ' - ' + totalCost.max.toFixed(2);
      } else {
        totalCost.min = Number(this.stemLineItem.Unit_Sell_At__c) * Number(this.stemLineItem.Quantity__c);
        totalCost.max = 0.00;
        totalCost.outputValue = totalCost.min.toFixed(2);
      }
      return totalCost;
    }
  
    handleChange(event) {
      let id = event.target.dataset.id;
      let attribute = event.target.name;
      this.extraCosts.map(cost => {
        if (id === cost.uniqueIndex) {
          let value = event.target.value;
          switch (attribute) {
            case 'product2Id':
              cost[attribute] = value;
              break;
            case 'quantity':
              cost[attribute].value = isNaN(parseInt(value, 10)) ? null : parseInt(value, 10);
              cost.validateQuantity();
              break;
            case 'quantityMaximum':
              cost[attribute].value = isNaN(parseInt(value, 10)) ? null : parseInt(value, 10);
              cost.validateQuantityMaximum();
              break;
            case 'unitOfMeasure':
              cost[attribute] = value;
              break;
            case 'unitCost':
              cost[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
              if (!cost.fixedCost && !cost.unitPrice.value) {
                cost.unitPrice.value = parseFloat(value);
              }
              cost.validateUnitCost();
              break;
            case 'unitPrice':
              cost[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
              cost.validateUnitPrice();
              break;
            case 'fixedCost':
              cost[attribute] = event.target.checked;
              cost.isFixedCostDisabled = !event.target.checked;
              cost.quantity.value = null;
              cost.unitOfMeasure = event.target.checked ? '1.' : this.stemLineItem.Unit_of_Measure__c;
              cost.resetValidation();
              cost.repopulateValuesIfFixedCost();
              break;
            case 'minimumBuyAt':
              cost[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
              break;
            case 'minimumSellAt':
              cost[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
              break;
            case 'lumpsumCostBuyAt':
              cost[attribute].value = parseFloat(value);
              if (!cost.lumpsumCostSellAt.value) {
                cost.lumpsumCostSellAt.value = parseFloat(value);
              }
              cost.validateLumpsumCostBuyAt();
              break;
            case 'lumpsumCostSellAt':
              cost[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
              cost.validateLumpsumCostSellAt();
              break;
            default:
              cost[attribute] = value;
              break;
          }
          cost.recalculate();
        }
      });
      this.calculateTotal();
    }
  
    removeExtraCostLine(event) {
      let uniqueId = event.target.dataset.id;
      let recordIndex = this.extraCosts.findIndex(record => record.uniqueIndex === uniqueId);
      let recordIdForDelete = this.extraCosts[recordIndex].id;
      this.extraCosts.splice(recordIndex, 1);
      if (recordIdForDelete) {
        this.extraCostsToDelete.push(recordIdForDelete);
      }
      this.calculateTotal();
    }
  
    addNewTableLine() {
      this.addExtraCostLine(null);
    }
  
    addExtraCostLine(record) {
      let row = {
        id: record ? record.Id : null,
        uniqueIndex: this.makeId(5),
        product2Id: record ? record.Product2Id__c : this.extraCostProducts[0].value,
        product2Name: record ? record.Product2Id__r.Name : '',
        quantity: {
          value: record ? record.Quantity__c : 1.00,
          className: 'slds-input'
        },
        isQuantityRange: this.stemLineItem.Is_Quantity_Range__c,
        isQuantityRangeDisabled: !this.stemLineItem.Is_Quantity_Range__c || (record ? record.Fixed__c : false),
        quantityMaximum: {
          value: record ? record.Quantity_Range_Max__c : null,
          className: 'slds-input'
        },
        unitCost: {
          value: record ? record.Unit_Cost__c : null,
          className: 'slds-input'
        },
        unitPrice: {
          value: record ? record.Unit_Price__c ? record.Unit_Price__c : record.Unit_Cost__c : null,
          className: 'slds-input'
        },
        unitOfMeasure: record ? record.Unit_of_Measure__c : '1.',
        fixedCost: record ? record.Fixed__c : true,
        isFixedCostDisabled: record ? !record.Fixed__c : false,
        minimumBuyAt: {
          value: record && record.Minimum_Buy_At__c? record.Minimum_Buy_At__c : null,
          className: 'slds-input'
        },
        minimumSellAt: {
          value: record && record.Minimum_Sell_At__c ? record.Minimum_Sell_At__c : null,
          className: 'slds-input'
        },
        lumpsumCostBuyAt: {
          value: record && record.Lumpsum_Cost__c ? record.Lumpsum_Cost__c : null,
          className: 'slds-input'
        },
        lumpsumCostSellAt: {
          value: record && record.Lumpsum_Price__c ? record.Lumpsum_Price__c : null,
          className: 'slds-input'
        },
        unitMargin: {
          _min: 0.00,
          _max: 0.00,
          outputValue: ''
        },
        totalMargin: {
          _min: 0.00,
          _max: 0.00,
          outputValue: ''
        },
        totalCost: {
          _min: 0.00,
          _max: 0.00,
          outputValue: ''
        },
  
        recalculate() {
          this.recalculateUnitMargin();
          this.recalculateTotalMargin();
          this.recalculateTotalCost();
        },
  
        recalculateUnitMargin() {
          if (this.fixedCost) {
            this.unitMargin = {
              _min: isNaN(this.lumpsumCostSellAt.value - this.lumpsumCostBuyAt.value) ? 0.00 : this.lumpsumCostSellAt.value - this.lumpsumCostBuyAt.value,
              _max: 0.00,
              outputValue: isNaN(this.lumpsumCostSellAt.value - this.lumpsumCostBuyAt.value) ? 0.00 : Number(this.lumpsumCostSellAt.value - this.lumpsumCostBuyAt.value).toFixed(2)
            };
          }
        },
  
        recalculateTotalMargin() {
          let unitCost = this.unitCost.value != null && !isNaN(this.unitCost.value) ? this.unitCost.value : 0.00;
          let unitPrice = this.unitPrice.value != null && !isNaN(this.unitPrice.value) ? this.unitPrice.value : 0.00;
          if (this.fixedCost) {
            this.totalMargin = {
              _min: this.quantity.value * this.unitMargin._min,
              _max: null,
              outputValue: (this.quantity.value * this.unitMargin._min).toFixed(2)
            };
          } else {
            if (this.isQuantityRange) {
              let maxBuyAt, maxSellAt = 0.0;
              maxBuyAt = isNaN(Math.max(this.minimumBuyAt.value, this.quantity.value * unitCost)) ? 0.00 : Math.max(this.minimumBuyAt.value, this.quantity.value * unitCost);
              maxSellAt = isNaN(Math.max(this.minimumSellAt.value, this.quantity.value * unitPrice)) ? 0.00 : Math.max(this.minimumSellAt.value, this.quantity.value * unitPrice);
              let minTotalMargin = maxSellAt - maxBuyAt;
              let minUnitMargin = !this.quantityMaximum.value
                                  || isNaN(minTotalMargin / this.quantityMaximum.value)
                                  || !isFinite(minTotalMargin / this.quantityMaximum.value)
                                     ? 0.00 : (minTotalMargin / this.quantityMaximum.value).toFixed(2);
  
              let secMaxBuyAt, secMaxSellAt = 0.00;
              secMaxBuyAt = isNaN(Math.max(this.minimumBuyAt.value, this.quantityMaximum.value * unitCost)) ? 0.00 : Math.max(this.minimumBuyAt.value, this.quantityMaximum.value * unitCost);
              secMaxSellAt = isNaN(Math.max(this.minimumSellAt.value, this.quantityMaximum.value * unitPrice)) ? 0.00 : Math.max(this.minimumSellAt.value, this.quantityMaximum.value * unitPrice);
              let secMinTotalMargin = secMaxSellAt - secMaxBuyAt;
              let secMinUnitMargin = !this.quantityMaximum.value
                                     || isNaN(secMinTotalMargin / this.quantityMaximum.value)
                                     || !isFinite(secMinTotalMargin / this.quantityMaximum.value)
                                        ? 0.00 : (secMinTotalMargin / this.quantityMaximum.value).toFixed(2);
  
              this.unitMargin = {
                _min: minUnitMargin,
                _max: secMinUnitMargin,
                outputValue: minUnitMargin + ' - ' + secMinUnitMargin
              };
  
              this.totalMargin = {
                _min: minTotalMargin,
                _max: secMinTotalMargin,
                outputValue: minTotalMargin.toFixed(2) + ' - ' + secMinTotalMargin.toFixed(2)
              };
            } else {
              let maxBuyAt, maxSellAt = 0.00;
              maxBuyAt = isNaN(Math.max(this.minimumBuyAt.value, this.quantity.value * unitCost)) ? 0.00 : Math.max(this.minimumBuyAt.value, this.quantity.value * unitCost);
              maxSellAt = isNaN(Math.max(this.minimumSellAt.value, this.quantity.value * unitPrice)) ? 0.00 : Math.max(this.minimumSellAt.value, this.quantity.value * unitPrice);
              let minTotalMargin = maxSellAt - maxBuyAt;
              let minUnitMargin = !this.quantity.value
                                  || isNaN(minTotalMargin / this.quantity.value)
                                  || !isFinite(minTotalMargin / this.quantity.value)
                                     ? 0.00 : (minTotalMargin / this.quantity.value).toFixed(2);
              this.unitMargin = { _min: minUnitMargin, _max: 0.00, outputValue: minUnitMargin };
              this.totalMargin = {
                _min: minTotalMargin,
                _max: null,
                outputValue: minTotalMargin.toFixed(2)
              };
            }
          }
        },
  
        recalculateTotalCost() {
          if (this.fixedCost) {
            let price = this.lumpsumCostSellAt.value;
            this.totalCost = {
              _min: price * this.quantity.value,
              _max: price * this.quantity.value,
              outputValue: (price * this.quantity.value).toFixed(2)
            };
          } else {
            let price = this.unitPrice.value;
            if (this.isQuantityRange) {
              if (this.minimumSellAt.value != null) {
                this.totalCost = {
                  _min: Math.max(price * this.quantity.value, this.minimumSellAt.value),
                  _max: Math.max(price * this.quantityMaximum.value, this.minimumSellAt.value),
                  outputValue: Math.max(price * this.quantity.value, this.minimumSellAt.value)
                                   .toFixed(2)
                               + ' - '
                               + Math.max(price * this.quantityMaximum.value, this.minimumSellAt.value)
                                     .toFixed(2)
                };
              } else {
                this.totalCost = {
                  _min: isNaN(price * this.quantity.value) ? 0.00 : price * this.quantity.value,
                  _max: isNaN(price * this.quantityMaximum.value) ? 0.00 : price * this.quantityMaximum.value,
                  outputValue: (isNaN(price * this.quantity.value) ? 0.00 : (price * this.quantity.value).toFixed(2))
                               + ' - '
                               + (isNaN(price * this.quantityMaximum.value) ? 0.00: (price * this.quantityMaximum.value).toFixed(2))
                };
              }
            } else {
              if (this.minimumSellAt.value != null) {
                this.totalCost = {
                  _min: Math.max(price * this.quantity.value, this.minimumSellAt.value),
                  _max: 0.00,
                  outputValue: Math.max(price * this.quantity.value, this.minimumSellAt.value).toFixed(2)
                };
              } else {
                this.totalCost = {
                  _min: price * this.quantity.value,
                  _max: 0.00,
                  outputValue: (price * this.quantity.value).toFixed(2)
                };
              }
            }
          }
        },
  
        updateAndRepopulateValues() {
          this.repopulateValuesIfQuantityRange();
          this.repopulateValuesIfFixedCost();
        },
  
        repopulateValuesIfQuantityRange() {
          if (!this.isQuantityRange) {
            this.quantityMaximum.value = null;
          }
        },
  
        repopulateValuesIfFixedCost() {
          if (this.fixedCost) {
            this.unitCost.value = null;
            this.unitPrice.value = null;
            this.minimumBuyAt.value = null;
            this.minimumSellAt.value = null;
            this.quantity.value = 1.00;
            this.quantityMaximum.value = null;
            this.isQuantityRangeDisabled = true;
            this.unitOfMeasure = '1.'
          } else {
            this.lumpsumCostBuyAt.value = null;
            this.lumpsumCostSellAt.value = null;
            this.isQuantityRangeDisabled = !this.isQuantityRange;
          }
        },
  
        revalidateFields() {
          this.resetValidation();
          this.validateFields();
        },
  
        resetValidation() {
          this.quantity.className = 'slds-input';
          this.resetQuantityMaximumValidation();
          this.unitPrice.className = 'slds-input';
          this.unitCost.className = 'slds-input';
          this.minimumBuyAt.className = 'slds-input';
          this.minimumSellAt.className = 'slds-input';
          this.lumpsumCostSellAt.className = 'slds-input';
          this.lumpsumCostBuyAt.className = 'slds-input'
        },
  
        resetQuantityMaximumValidation() {
          this.quantityMaximum.className = 'slds-input';
        },
  
        validateFields() {
          this.validateQuantity();
          this.validateQuantityMaximum();
          this.validateUnitPrice();
          this.validateUnitCost();
          this.validateLumpsumCostSellAt();
          this.validateLumpsumCostBuyAt();
        },
  
        validateQuantity() {
          this.quantity.className = !this.fixedCost && this.quantity.value == null
                                        ? 'slds-input slds-has-error' : 'slds-input';
        },
  
        validateQuantityMaximum() {
          this.quantityMaximum.className = !this.fixedCost && this.isQuantityRange && this.quantityMaximum.value == null
                                               ? 'slds-input slds-has-error' : 'slds-input ';
        },
  
        validateUnitPrice() {
          this.unitPrice.className = !this.fixedCost && this.unitPrice.value == null
                                         ? 'slds-input slds-has-error' : 'slds-input';
        },

        validateUnitCost() {
          this.unitCost.className = !this.fixedCost && this.unitCost.value == null
                                         ? 'slds-input slds-has-error' : 'slds-input';
        },
  
        validateLumpsumCostSellAt() {
          this.lumpsumCostSellAt.className = this.fixedCost && this.lumpsumCostSellAt.value == null
                                                 ? 'slds-input slds-has-error' : 'slds-input';
        },

        validateLumpsumCostBuyAt() {
          this.lumpsumCostBuyAt.className = this.fixedCost && this.lumpsumCostBuyAt.value == null
                                                 ? 'slds-input slds-has-error' : 'slds-input';
        }
  
      };
      this.extraCosts.push(row);
      return row;
    }
  
    makeId(length) {
      let result = '';
      let characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
      let charactersLength = characters.length;
      for (let i = 0; i < length; i++) {
        result += characters.charAt(Math.floor(Math.random() * charactersLength));
      }
      return result;
    }
  
    @api
    isExtraCostTableValid() {
        if (this.inlineTransportation && (!this.extraCostsReady ||
            (this.stemLineItem.Transportation_Type_Buy__c && !this.transportationExtraCostBuy?.product2Id) ||
            (this.stemLineItem.Transportation_Type_Sell__c && !this.transportationExtraCostSell?.product2Id))) return false;
        this.extraCosts.forEach(record => {
            record.revalidateFields();
        });
        let isValid = this.extraCosts.every(record => {
            return !(record.quantity.className.includes('slds-has-error') ||
                record.quantityMaximum.className.includes('slds-has-error') ||
                record.unitPrice.className.includes('slds-has-error') ||
                record.unitCost.className.includes('slds-has-error') ||
                record.minimumBuyAt.className.includes('slds-has-error') ||
                record.minimumSellAt.className.includes('slds-has-error') ||
                record.lumpsumCostSellAt.className.includes('slds-has-error') || 
                record.lumpsumCostBuyAt.className.includes('slds-has-error'));
        });
        if (this.transportationExtraCostSell) {
            this.transportationExtraCostSell.revalidateFields();
            isValid = isValid && !(this.transportationExtraCostSell.quantity.className.includes('slds-has-error') ||
                                   this.transportationExtraCostSell.quantityMaximum.className.includes('slds-has-error') ||
                                   this.transportationExtraCostSell.unitPrice.className.includes('slds-has-error') ||
                                   this.transportationExtraCostSell.minimumSellAt.className.includes('slds-has-error'));
        }
        if (this.transportationExtraCostBuy) {
            this.transportationExtraCostBuy.revalidateFields();
            isValid = isValid && !(this.transportationExtraCostBuy.quantity.className.includes('slds-has-error') ||
                                   this.transportationExtraCostBuy.quantityMaximum.className.includes('slds-has-error') ||
                                   this.transportationExtraCostBuy.unitCost.className.includes('slds-has-error') ||
                                   this.transportationExtraCostBuy.minimumBuyAt.className.includes('slds-has-error'));
        }
        this.publishTransportationSnapshot();
        return isValid;
    }
  
    @api
    async upsertExtraCosts(stemLineItemId, stemId) {
      let extraCostsToInsert = [];
      if (this.extraCosts.length !== 0) {
        this.extraCosts.forEach(value => {
          let fields = {};
          fields['Id'] = value.id;
          fields['Product2Id__c'] = value.product2Id;
          fields['Quantity__c'] = value.quantity.value;
          fields['Is_Quantity_Range__c'] = this.stemLineItem.Is_Quantity_Range__c;
          fields['Quantity_Range_Max__c'] = value.quantityMaximum.value;
          fields['Unit_Cost__c'] = value.unitCost.value;
          fields['Unit_Price__c'] = value.unitPrice.value;
          fields['Lumpsum_Cost__c'] = value.lumpsumCostBuyAt.value;
          fields['Lumpsum_Price__c'] = value.lumpsumCostSellAt.value;
          fields['Minimum_Buy_At__c'] = value.minimumBuyAt.value;
          fields['Minimum_Sell_At__c'] = value.minimumSellAt.value;
          fields['Fixed__c'] = value.fixedCost;
          fields['Unit_of_Measure__c'] = value.unitOfMeasure;
          fields['STEM_Line_Item__c'] = stemLineItemId;
          fields['STEM__c'] = stemId;
          fields['Supplier__c'] = this.stemLineItem.Original_Supplier__c;
          fields['Port__c'] = this.stemLineItem.Port__c;
          fields['Payment_Term__c'] = this.stemLineItem.Payment_Term__c;
          extraCostsToInsert.push(fields);
        });
      }
      const transportationExtraCosts = [this.transportationExtraCostSell, this.transportationExtraCostBuy];
          transportationExtraCosts.forEach((transportationExtraCost) => {
              if (transportationExtraCost) {
                let fields = {};
                fields['Id'] = transportationExtraCost.id;
                fields['Product2Id__c'] = transportationExtraCost.product2Id;
                fields['Quantity__c'] = transportationExtraCost.quantity.value;
                fields['Is_Quantity_Range__c'] = this.stemLineItem.Is_Quantity_Range__c;
                fields['Quantity_Range_Max__c'] = transportationExtraCost.quantityMaximum.value;
                fields['Unit_Cost__c'] = transportationExtraCost.unitCost.value;
                fields['Unit_Price__c'] = transportationExtraCost.fixedCost ? transportationExtraCost.lumpsumCostSellAt.value : transportationExtraCost.unitPrice.value;
                fields['Lumpsum_Cost__c'] = transportationExtraCost.lumpsumCostBuyAt.value;
                fields['Lumpsum_Price__c'] = transportationExtraCost.lumpsumCostSellAt.value;
                fields['Minimum_Buy_At__c'] = transportationExtraCost.minimumBuyAt.value;
                fields['Minimum_Sell_At__c'] = transportationExtraCost.minimumSellAt.value;
                fields['Fixed__c'] = transportationExtraCost.fixedCost;
                fields['Unit_of_Measure__c'] = transportationExtraCost.unitOfMeasure;
                fields['STEM_Line_Item__c'] = stemLineItemId;
                fields['STEM__c'] = stemId;
                fields['Supplier__c'] = this.stemLineItem.Original_Supplier__c;
                fields['Port__c'] = this.stemLineItem.Port__c;
                fields['Payment_Term__c'] = this.stemLineItem.Payment_Term__c;
                fields['Nundination_Type__c'] = transportationExtraCost.type;
                extraCostsToInsert.push(fields); 
              }
          })
      return upsertStemExtraCosts({ stemExtraCosts: extraCostsToInsert });
  
    }
  
    @api
    async removeExtraCosts() {
      return Promise.all(this.extraCostsToDelete.map(recordId => deleteRecord(recordId)));
    }
}