import { api, LightningElement, track } from 'lwc';
import loadExtraCostProducts from '@salesforce/apex/OfferLineItemExtraCostController.loadExtraCostProducts';
import getUnitOfMeasurePickListValues
  from '@salesforce/apex/OfferLineItemExtraCostController.getUnitOfMeasurePickListValues';
import upsertProductExtraCosts from '@salesforce/apex/OfferLineItemExtraCostController.upsertProductExtraCosts';
import loadQuoteChargePricing from '@salesforce/apex/FcosUpstreamChargeCurrencyController.loadQuoteChargePricing';
import saveQuoteChargePricing from '@salesforce/apex/FcosUpstreamChargeCurrencyController.saveQuoteChargePricing';
import QUOTE_LINE_ITEM from '@salesforce/schema/QuoteLineItem';
import { deleteRecord } from 'lightning/uiRecordApi';

export default class FcbOfferLineItemExtraCosts extends LightningElement {
  @api quoteId;
  @track extraCostProducts;
  @track extraCosts = [];
  @track extraCostsToDelete = [];
  @track total = { min: 0.00, max: 0.00, outputValue: '' };
  @track unitOfMeasureOptions;
  _quoteLineItem;
  @track transportationExtraCostBuy;
  @track transportationExtraCostSell;
  transportationProducts = [];
  isTransportationExtraCostInitialized = false;
  pricingReady = false;
  pricingError;
  pricingAllowed = false;
  pricingById = new Map();

  get desktopChargePricing() {
    return typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches;
  }

  get showChargePickers() { return this.desktopChargePricing && this.pricingReady; }

  get chargeRows() {
    return [...this.extraCosts, this.transportationExtraCostBuy, this.transportationExtraCostSell].filter(Boolean);
  }

  async loadPricing() {
    if (!this.desktopChargePricing) return;
    try {
      const context = await loadQuoteChargePricing({ quoteId: this.quoteId });
      this.pricingById = new Map((context?.charges || []).map(item => [item.Id, item]));
      if (this.chargeRows.some(row => row.id && !this.pricingById.has(row.id))) throw new Error('Incomplete charge context');
      this.pricingAllowed = context?.entryAllowed === true;
      this.pricingReady = true;
      this.chargeRows.forEach(row => this.initializePricing(row));
      this.extraCosts = [...this.extraCosts];
    } catch (error) {
      this.pricingReady = false;
      this.pricingError = 'Charge currency information could not be loaded. Reopen this form to retry.';
    }
  }

  initializePricing(row) {
    if (!this.pricingReady || !row || row.pricingInitialized) return;
    row.pricingInitialized = true;
    const saved = this.pricingById.get(row.id);
    const port = saved?.Port__r || this.quoteLineItem?.Port__r;
    row.allowHkd = ['HONG KONG', 'HONGKONG'].includes(String(port?.Name || '').trim().toUpperCase()) || String(port?.Country__c || '').trim().toUpperCase() === 'HONG KONG';
    for (const side of ['Buy', 'Sell']) {
      const key = side.toLowerCase();
      const raw = saved?.[`${side}_Charge_Pricing__c`];
      const guarded = !!saved?.[`${side}_FX_Side__c`] || saved?.[`${side}_Currency__c`] === 'HKD';
      row[`${key}Currency`] = guarded && saved?.[`${side}_Currency__c`] === 'HKD' ? 'HKD' : 'USD';
      row[`${key}Disabled`] = !this.pricingAllowed || guarded || !!row.isTransportationTypeIncluded;
      if (!raw) continue;
      try {
        const pricing = JSON.parse(raw);
        if (!pricing.original || !['USD','EUR','HKD'].includes(pricing.currencyCode) || guarded) throw new Error('Invalid evidence');
        row[`${key}Currency`] = pricing.currencyCode;
        row[`${key}Managed`] = true;
        if (side === 'Buy') row.unitCost = pricing.original.unitPrice;
        else row.unitPrice.value = pricing.original.unitPrice;
        row[side === 'Buy' ? 'minimumBuyAt' : 'minimumSellAt'].value = pricing.original.minimum;
        row[side === 'Buy' ? 'lumpsumCostBuyAt' : 'lumpsumCostSellAt'].value = pricing.original.lumpSum;
      } catch (error) {
        row.pricingInvalid = true;
        this.pricingError = 'A saved charge currency needs review before saving.';
      }
    }
    row.recalculate();
  }

  clearSide(row, side) {
    if (side === 'Buy') row.unitCost = null;
    else row.unitPrice.value = null;
    row[side === 'Buy' ? 'minimumBuyAt' : 'minimumSellAt'].value = null;
    row[side === 'Buy' ? 'lumpsumCostBuyAt' : 'lumpsumCostSellAt'].value = null;
  }

  handlePricingChange(event) {
    event.stopPropagation();
    const { id, transport } = event.currentTarget.dataset;
    const row = transport === 'buy' ? this.transportationExtraCostBuy : transport === 'sell' ? this.transportationExtraCostSell : this.extraCosts.find(item => item.uniqueIndex === id);
    const key = event.detail.direction;
    const side = key === 'buy' ? 'Buy' : 'Sell';
    const currency = event.detail.currency;
    if (!this.pricingReady || !row || row[`${key}Disabled`] || !['USD','EUR','HKD'].includes(currency) || (currency === 'HKD' && !row.allowHkd) || row[`${key}Currency`] === currency) return;
    this.clearSide(row, side);
    row[`${key}Currency`] = currency;
    row[`${key}Managed`] = true;
    row.recalculate();
    this.calculateTotal();
    this.extraCosts = [...this.extraCosts];
    this.dispatchEvent(new CustomEvent('change', { bubbles: true, composed: true }));
  }

  pricingForRow(row, side) {
    const result = {};
    if (!this.desktopChargePricing || row.isTransportationTypeIncluded) return result;
    for (const direction of side ? [side] : ['Buy', 'Sell']) {
      const key = direction.toLowerCase();
      if (row[`${key}Managed`]) result[direction] = row[`${key}Currency`];
    }
    return result;
  }

  get hasNonUsdCharges() {
    return this.desktopChargePricing && this.chargeRows.some(row => row.buyCurrency === 'EUR' || row.buyCurrency === 'HKD' || row.sellCurrency === 'EUR' || row.sellCurrency === 'HKD');
  }


  get quoteLineItem() {
    return this._quoteLineItem;
  }

  @api
  set quoteLineItem(value) {
    this._quoteLineItem = this.redefineStringFieldsFromRecordWithNumberValues(value);
    this.transportationExtraCostBuy = this.repopulateTransportationExtraCostValue(this.transportationExtraCostBuy, this._quoteLineItem.Transportation_Type_Buy__c, 'Buy');
    this.transportationExtraCostSell = this.repopulateTransportationExtraCostValue(this.transportationExtraCostSell, this._quoteLineItem.Transportation_Type_Sell__c, 'Sell');
    if(this.transportationExtraCostBuy && this.transportationExtraCostSell && this.quoteLineItem.transportationChanged == 'Sell'){
      this.copyTransportationExtraCostBuy();
    }
    this.updateAndRepopulateExtraCostValues();
    this.calculateTotal();
  }

  repopulateTransportationExtraCostValue(transportationExtraCost, transportationType, nundinationType) {
    if (transportationType) {
      if (transportationExtraCost) {
        let product = this._getTransportationProductByTransportationType(transportationType);
        transportationExtraCost.quantity.value = transportationExtraCost.quantity.value !== 1 ? transportationExtraCost.quantity.value : this._quoteLineItem.Quantity;
        transportationExtraCost.quantityMaximum.value = transportationExtraCost.quantityMaximum.value ? transportationExtraCost.quantityMaximum.value : this._quoteLineItem.IsQuantityRange__c ? this._quoteLineItem.Quantity_Range_Maximum__c : null;
        transportationExtraCost.isQuantityRange = this._quoteLineItem.IsQuantityRange__c;
        transportationExtraCost.isTransportationTypeIncluded = transportationType.includes('Included');
        transportationExtraCost.isQuantityRangeDisabled = !this._quoteLineItem.IsQuantityRange__c || transportationExtraCost.fixedCost;
        transportationExtraCost.unitOfMeasure = this._quoteLineItem.Unit_of_Measure__c;
        //transportationExtraCost.unitCost = !transportationExtraCost.isTransportationTypeIncluded ? this._quoteLineItem.Supplier_Unit_Price__c : null;
        transportationExtraCost.product2Id = product.Id;
        transportationExtraCost.productName = product.Name;
        transportationExtraCost.resetQuantityMaximumValidation();
        transportationExtraCost.disableFieldsIfTransportationIncluded(this.quoteLineItem);
        transportationExtraCost.updateAndRepopulateValues();
        transportationExtraCost.recalculate();
      } else {
        if ((this.isTransportationExtraCostInitialized || !this.quoteLineItem.Id) && transportationType) {
          transportationExtraCost = this._addTransportationExtraCost(this._quoteLineItem, transportationExtraCost, transportationType, nundinationType);
          transportationExtraCost.disableFieldsIfTransportationIncluded(this.quoteLineItem);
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
    if(!this.transportationExtraCostSell.isTransportationTypeIncluded && !this.transportationExtraCostBuy.isTransportationTypeIncluded){
      this.transportationExtraCostSell.quantity.value = this.transportationExtraCostBuy.quantity.value;
      this.transportationExtraCostSell.quantityMaximum.value = this.transportationExtraCostBuy.quantityMaximum.value;
      this.transportationExtraCostSell.unitOfMeasure = this.transportationExtraCostBuy.unitOfMeasure;
      this.transportationExtraCostSell.fixedCost = this.transportationExtraCostBuy.fixedCost;
      this.transportationExtraCostSell.isFixedCostDisabled = this.transportationExtraCostBuy.isFixedCostDisabled;
      this.transportationExtraCostSell.isQuantityRange = this.transportationExtraCostBuy.isQuantityRange;
      this.transportationExtraCostSell.isQuantityRangeDisabled = this.transportationExtraCostBuy.isQuantityRangeDisabled;
      if (!this.desktopChargePricing || (this.pricingReady && !this.transportationExtraCostBuy.buyDisabled && !this.transportationExtraCostSell.sellDisabled && this.transportationExtraCostBuy.buyCurrency === this.transportationExtraCostSell.sellCurrency)) {
        this.transportationExtraCostSell.unitPrice.value = this.transportationExtraCostBuy.unitCost;
        this.transportationExtraCostSell.minimumSellAt.value = this.transportationExtraCostBuy.minimumBuyAt.value;
        this.transportationExtraCostSell.lumpsumCostSellAt.value = this.transportationExtraCostBuy.lumpsumCostBuyAt.value;
      } else if (this.pricingReady) this.clearSide(this.transportationExtraCostSell, 'Sell');
      this.transportationExtraCostSell.recalculate();
    }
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
          value: record ? record.Quantity : null,
          className: 'slds-input'
        },
        isQuantityRange: this._quoteLineItem.IsQuantityRange__c,
        isQuantityRangeDisabled: !this._quoteLineItem.IsQuantityRange__c || (record ? record.Fixed__c : false),
        quantityMaximum: {
          value: record ? record.Quantity_Range_Maximum__c : null,
          className: 'slds-input'
        },
        unitCost: record && record.Id ? record.Supplier_Unit_Price__c : null,
        unitPrice: {
          value: record && record.Id ? transportationType.includes('Included') || record.Fixed__c ? null : record.UnitPrice : null,
          disabled: transportationType.includes('Included') || (record ? record.Fixed__c : false),
          className: 'slds-input'
        },
        unitOfMeasure: this._quoteLineItem.Unit_of_Measure__c,
        fixedCost: record ? record.Fixed__c : true,
        isFixedCostDisabled: record ? !record.Fixed__c : true,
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
          value: record && record.Lumpsum_Buy_At__c ? record.Lumpsum_Buy_At__c : null,
          className: 'slds-input'
        },
        lumpsumCostSellAt: {
          value: record && record.Lumpsum_Sell_At__c ? record.Lumpsum_Sell_At__c : null,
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
          let unitCost = this.unitCost != null && !isNaN(this.unitCost) ? this.unitCost : 0.00;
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
            this.unitPrice.disabled = true;
            this.unitCost = null;
            this.unitPrice.value = null;
            this.minimumBuyAt.value = null;
            this.minimumSellAt.value = null;
            this.quantity.value = 1.00;
            this.quantityMaximum.value = null;
            this.isQuantityRangeDisabled = true;
            this.unitOfMeasure = '1.';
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
        disableFieldsIfTransportationIncluded(quoteLineItem) {
          this.unitPrice.disabled = this.isTransportationTypeIncluded;
          if(this.isTransportationTypeIncluded){
            this.fixedCost = true;
          } else if(this.type === quoteLineItem.transportationChanged){
            this.fixedCost = true;
          }
          this.isFixedCostDisabled = this.isTransportationTypeIncluded || !this.fixedCost;
          this.disableFixed = this.isTransportationTypeIncluded;
          this.lumpsumCostSellAt.disabled = this.isTransportationTypeIncluded;
        },

        revalidateFields() {
          this.resetValidation();
          this.validateFields();
        },

        resetValidation() {
          this.quantity.className = 'slds-input';
          this.resetQuantityMaximumValidation();
          this.unitPrice.className = 'slds-input';
          this.minimumBuyAt.className = 'slds-input';
          this.minimumSellAt.className = 'slds-input';
          this.lumpsumCostSellAt.className = 'slds-input';
        },

        resetQuantityMaximumValidation() {
          this.quantityMaximum.className = 'slds-input';
        },

        validateFields() {
          this.validateQuantity();
          this.validateQuantityMaximum();
          this.validateUnitPrice();
          this.validateLumpsumCostSellAt();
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

        validateLumpsumCostSellAt() {
          this.lumpsumCostSellAt.className = (this.fixedCost && !this.lumpsumCostSellAt.disabled) && this.lumpsumCostSellAt.value == null
              ? 'slds-input slds-has-error' : 'slds-input';
        }
      };
      transportationExtraCost = result;
    } else {
      transportationExtraCost.id = record.Id;
      transportationExtraCost.type = nundinationType;
      transportationExtraCost.quantity.value = !record.Fixed__c ? record.Quantity : 1;
      transportationExtraCost.quantityMaximum.value = !record.Fixed__c && this._quoteLineItem.IsQuantityRange__c ? record.Quantity_Range_Maximum__c : null;
      transportationExtraCost.unitOfMeasure = this._quoteLineItem.Unit_of_Measure__c;
      transportationExtraCost.isTransportationTypeIncluded = transportationType.includes('Included');
      transportationExtraCost.fixedCost = record.Fixed__c;
      transportationExtraCost.isFixedCostDisabled = !record.Fixed__c || transportationExtraCost.isTransportationTypeIncluded;
      transportationExtraCost.product2Id = product.Id;
      transportationExtraCost.productName = product.Name;
      transportationExtraCost.isQuantityRange = this._quoteLineItem.IsQuantityRange__c;
      transportationExtraCost.isQuantityRangeDisabled = !this._quoteLineItem.IsQuantityRange__c || transportationExtraCost.fixedCost;
      transportationExtraCost.unitCost = record.Supplier_Unit_Price__c;
      transportationExtraCost.unitPrice.value = record.UnitPrice;
      transportationExtraCost.minimumSellAt.value = record.Minimum_Sell_At__c ? record.Minimum_Sell_At__c : null;
      transportationExtraCost.minimumBuyAt.value = record.Minimum_Buy_At__c ? record.Minimum_Buy_At__c : null;
      transportationExtraCost.lumpsumCostSellAt.value = record.Lumpsum_Sell_At__c ? record.Lumpsum_Sell_At__c : null;
      transportationExtraCost.lumpsumCostBuyAt.value = record.Lumpsum_Buy_At__c ? record.Lumpsum_Buy_At__c : null;
      transportationExtraCost.resetQuantityMaximumValidation();
      transportationExtraCost.updateAndRepopulateValues();
    }
    this.initializePricing(transportationExtraCost);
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
        this.transportationExtraCostSell[attribute] = parseFloat(value);
        break;
      case 'unitPrice':
        this.transportationExtraCostSell[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
        this.transportationExtraCostSell.validateUnitPrice();
        break;
      case 'fixedCost':
        this.transportationExtraCostSell[attribute] = event.target.checked;
        this.transportationExtraCostSell.isFixedCostDisabled = !event.target.checked;
        this.transportationExtraCostSell.quantity.value = this._quoteLineItem.Quantity;
        this.transportationExtraCostSell.quantityMaximum.value = this._quoteLineItem.Quantity_Range_Maximum__c;
        this.transportationExtraCostSell.unitOfMeasure = event.target.checked ? '1.' : this._quoteLineItem.Unit_of_Measure__c;
        this.transportationExtraCostSell.resetValidation();
        this.transportationExtraCostSell.repopulateValuesIfFixedCost();
        if(this.transportationExtraCostSell.fixedCost === this.transportationExtraCostBuy.fixedCost){
          this.copyTransportationExtraCostBuy();
        }
        break;
      case 'minimumBuyAt':
        this.transportationExtraCostSell[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
        break;
      case 'minimumSellAt':
        this.transportationExtraCostSell[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
        break;
      case 'lumpsumCostBuyAt':
        this.transportationExtraCostSell[attribute].value = parseFloat(value);
        if ((!this.desktopChargePricing || (this.pricingReady && !this.transportationExtraCostSell.buyDisabled && !this.transportationExtraCostSell.sellDisabled && this.transportationExtraCostSell.buyCurrency === this.transportationExtraCostSell.sellCurrency)) && !this.transportationExtraCostSell.lumpsumCostSellAt.disabled && !this.transportationExtraCostSell.lumpsumCostSellAt.value) {
          this.transportationExtraCostSell.lumpsumCostSellAt.value = parseFloat(value);
        }
        break;
      case 'lumpsumCostSellAt':
        this.transportationExtraCostSell[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
        this.transportationExtraCostSell.validateLumpsumCostSellAt();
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
        this.transportationExtraCostBuy[attribute] = parseFloat(value);
        break;
      case 'unitPrice':
        this.transportationExtraCostBuy[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
        this.transportationExtraCostBuy.validateUnitPrice();
        break;
      case 'fixedCost':
        this.transportationExtraCostBuy[attribute] = event.target.checked;
        this.transportationExtraCostBuy.isFixedCostDisabled = !event.target.checked;
        this.transportationExtraCostBuy.quantity.value = this._quoteLineItem.Quantity;
        this.transportationExtraCostBuy.quantityMaximum.value = this._quoteLineItem.Quantity_Range_Maximum__c;
        this.transportationExtraCostBuy.unitOfMeasure = event.target.checked ? '1.' : this._quoteLineItem.Unit_of_Measure__c;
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
        this.transportationExtraCostBuy.validateLumpsumCostSellAt();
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
    updatedRecord.UnitPrice = isNaN(parseFloat(updatedRecord.UnitPrice))
                              ? 0.00 : parseFloat(updatedRecord.UnitPrice);
    updatedRecord.Supplier_Unit_Price__c = isNaN(parseFloat(updatedRecord.Supplier_Unit_Price__c))
                                           ? 0.00 : parseFloat(updatedRecord.Supplier_Unit_Price__c);
    updatedRecord.Quantity = isNaN(parseFloat(updatedRecord.Quantity))
                             ? 0.00 : parseFloat(updatedRecord.Quantity);
    updatedRecord.Quantity_Range_Maximum__c = isNaN(parseFloat(updatedRecord.Quantity_Range_Maximum__c))
                                              ? null : parseFloat(updatedRecord.Quantity_Range_Maximum__c);
    updatedRecord.Buyer_Broker_Commission__c = isNaN(parseFloat(updatedRecord.Buyer_Broker_Commission__c))
                                               ? 0.00 : parseFloat(updatedRecord.Buyer_Broker_Commission__c);
    updatedRecord.Supplier_Broker_Commission__c = isNaN(parseFloat(updatedRecord.Supplier_Broker_Commission__c))
                                                  ? 0.00 : parseFloat(updatedRecord.Supplier_Broker_Commission__c);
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
        this.quoteLineItem = this._quoteLineItem;
        this.extraCostProducts = result;
      }).then(() => {
        if (this.quoteLineItem.Id && this.quoteLineItem.Product_Extra_Charges__r) {
          this.quoteLineItem.Product_Extra_Charges__r.forEach(extraCharge => {
            let transportationProductBuy = this._getTransportationProductByTransportationType(this.quoteLineItem.Transportation_Type_Buy__c);
            let transportationProductSell = this._getTransportationProductByTransportationType(this.quoteLineItem.Transportation_Type_Sell__c);
            if (extraCharge.Product2Id === transportationProductSell.Id && this.quoteLineItem.Transportation_Type_Sell__c && extraCharge.Nundination_Type__c === 'Sell'){
              this.transportationExtraCostSell = this._addTransportationExtraCost(extraCharge, this.transportationExtraCostSell, this.quoteLineItem.Transportation_Type_Sell__c, 'Sell');
              this.transportationExtraCostSell.recalculate();
            }
            else if(extraCharge.Product2Id === transportationProductBuy.Id && this.quoteLineItem.Transportation_Type_Buy__c && extraCharge.Nundination_Type__c === 'Buy'){
              this.transportationExtraCostBuy = this._addTransportationExtraCost(extraCharge, this.transportationExtraCostBuy, this.quoteLineItem.Transportation_Type_Buy__c, 'Buy');
              this.transportationExtraCostBuy.recalculate();
            }
             else {
              let extraCostLine = this.addExtraCostLine(extraCharge);
              extraCostLine.recalculate();
            }
          });
          this.calculateTotal();
        }
        this.loadPricing();
      });
    });
  }

  updateAndRepopulateExtraCostValues() {
    this.extraCosts.forEach(record => {
      record.quantity.value = this.quoteLineItem.Quantity;
      record.quantityMaximum.value = this.quoteLineItem.IsQuantityRange__c ? this.quoteLineItem.Quantity_Range_Maximum__c : null;
      record.isQuantityRange = this.quoteLineItem.IsQuantityRange__c;
      record.isQuantityRangeDisabled = !this.quoteLineItem.IsQuantityRange__c || record.fixedCost;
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
    if (this.quoteLineItem.IsQuantityRange__c) {
        calculatedTotal.min = calculatedTotal.min + this.productTotalCost.min;
        calculatedTotal.max = calculatedTotal.max + this.productTotalCost.max;
        calculatedTotal.outputValue = calculatedTotal.min.toFixed(2) + ' - ' + calculatedTotal.max.toFixed(2);
    } else {
        calculatedTotal.min = calculatedTotal.min + this.productTotalCost.min;
        calculatedTotal.max = 0.00;
        calculatedTotal.outputValue = calculatedTotal.min.toFixed(2);
    }
    if (this.transportationExtraCostBuy) {
        if (this.quoteLineItem.IsQuantityRange__c) {
            calculatedTotal.min = calculatedTotal.min + (isNaN(Number(this.transportationExtraCostBuy.totalCost._min)) ? 0.00 : Number(this.transportationExtraCostBuy.totalCost._min));
            calculatedTotal.max = calculatedTotal.max + (isNaN(Number(this.transportationExtraCostBuy.totalCost._max)) ? 0.00 : Number(this.transportationExtraCostBuy.totalCost._max));
            calculatedTotal.outputValue = calculatedTotal.min.toFixed(2) + ' - ' + calculatedTotal.max.toFixed(2);
        } else {
            calculatedTotal.min = calculatedTotal.min + (isNaN(Number(this.transportationExtraCostBuy.totalCost._min)) ? 0.00 : Number(this.transportationExtraCostBuy.totalCost._min));
            calculatedTotal.outputValue = calculatedTotal.min.toFixed(2);
        }
    }
    if (this.transportationExtraCostSell) {
        if (this.quoteLineItem.IsQuantityRange__c) {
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
    let value = this.quoteLineItem.UnitPrice - this.quoteLineItem.Supplier_Unit_Price__c - this.quoteLineItem.Buyer_Broker_Commission__c - this.quoteLineItem.Supplier_Broker_Commission__c;
    return {
      value: value,
      outputValue: value.toFixed(2)
    };
  }

  get productTotalMargin() {
    let totalMargin = { min: 0.00, max: 0.00, outputValue: '' };
    if (this.quoteLineItem.IsQuantityRange__c) {
      totalMargin.min = this.quoteLineItem.Quantity * this.productUnitMargin.value;
      totalMargin.max = this.quoteLineItem.Quantity_Range_Maximum__c * this.productUnitMargin.value;
      totalMargin.outputValue = totalMargin.min.toFixed(2) + ' - ' + totalMargin.max.toFixed(2);
    } else {
      totalMargin.min = this.quoteLineItem.Quantity * this.productUnitMargin.value;
      totalMargin.max = null;
      totalMargin.outputValue = totalMargin.min.toFixed(2);
    }
    return totalMargin;
  }

  get productTotalCost() {
    let totalCost = { min: 0.00, max: 0.00, outputValue: '' };
    if (this.quoteLineItem.IsQuantityRange__c) {
      totalCost.min = Number(this.quoteLineItem.UnitPrice) * Number(this.quoteLineItem.Quantity);
      totalCost.max = Number(this.quoteLineItem.UnitPrice) * Number(this.quoteLineItem.Quantity_Range_Maximum__c);
      totalCost.outputValue = totalCost.min.toFixed(2) + ' - ' + totalCost.max.toFixed(2);
    } else {
      totalCost.min = Number(this.quoteLineItem.UnitPrice) * Number(this.quoteLineItem.Quantity);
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
            cost[attribute] = parseFloat(value);
            if ((!this.desktopChargePricing || (this.pricingReady && !cost.buyDisabled && !cost.sellDisabled && cost.buyCurrency === cost.sellCurrency)) && !cost.fixedCost && !cost.unitPrice.value) {
              cost.unitPrice.value = parseFloat(value);
            }
            break;
          case 'unitPrice':
            cost[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
            cost.validateUnitPrice();
            break;
          case 'fixedCost':
            cost[attribute] = event.target.checked;
            cost.isFixedCostDisabled = !event.target.checked;
            cost.quantity.value = this.quoteLineItem.Quantity;
            cost.quantityMaximum.value = this.quoteLineItem.Quantity_Range_Maximum__c;
            cost.unitOfMeasure = event.target.checked ? '1.' : this.quoteLineItem.Unit_of_Measure__c;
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
            if ((!this.desktopChargePricing || (this.pricingReady && !cost.buyDisabled && !cost.sellDisabled && cost.buyCurrency === cost.sellCurrency)) && !cost.lumpsumCostSellAt.value) {
              cost.lumpsumCostSellAt.value = parseFloat(value);
            }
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
      product2Id: record ? record.Product2Id : this.extraCostProducts[0].value,
      product2Name: record ? record.Product2.Name : '',
      quantity: {
        value: record?.Quantity ? record.Quantity : 1.00,
        className: 'slds-input'
      },
      isQuantityRange: this.quoteLineItem.IsQuantityRange__c,
      isQuantityRangeDisabled: !this.quoteLineItem.IsQuantityRange__c || (record ? record.Fixed__c : false),
      quantityMaximum: {
        value: record?.Quantity_Range_Maximum__c ? record.Quantity_Range_Maximum__c : this.quoteLineItem.IsQuantityRange__c && !record?.Fixed__c ? this.quoteLineItem.Quantity_Range_Maximum__c : null,
        className: 'slds-input'
      },
      unitCost: record ? record.Supplier_Unit_Price__c : null,
      unitPrice: {
        value: record ? record.UnitPrice ? record.UnitPrice : record.Supplier_Unit_Price__c : null,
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
        value: record && record.Lumpsum_Buy_At__c ? record.Lumpsum_Buy_At__c : null,
        className: 'slds-input'
      },
      lumpsumCostSellAt: {
        value: record && record.Lumpsum_Sell_At__c ? record.Lumpsum_Sell_At__c : null,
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
        let unitCost = this.unitCost != null && !isNaN(this.unitCost) ? this.unitCost : 0.00;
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
          this.unitCost = null;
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
        this.minimumBuyAt.className = 'slds-input';
        this.minimumSellAt.className = 'slds-input';
        this.lumpsumCostSellAt.className = 'slds-input';
      },

      resetQuantityMaximumValidation() {
        this.quantityMaximum.className = 'slds-input';
      },

      validateFields() {
        this.validateQuantity();
        this.validateQuantityMaximum();
        this.validateUnitPrice();
        this.validateLumpsumCostSellAt();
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

      validateLumpsumCostSellAt() {
        this.lumpsumCostSellAt.className = this.fixedCost && this.lumpsumCostSellAt.value == null
                                               ? 'slds-input slds-has-error' : 'slds-input';
      }

    };
    this.initializePricing(row);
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
    if (this.desktopChargePricing && (!this.pricingReady || this.pricingError || this.chargeRows.some(row => row.pricingInvalid || ((row.buyManaged || row.sellManaged) && (!this.pricingAllowed || row.isTransportationTypeIncluded))))) return false;
    if (this.desktopChargePricing && this.chargeRows.some(row => (row.buyManaged && (row.fixedCost ? row.lumpsumCostBuyAt.value == null : row.unitCost == null)) || (row.sellManaged && (row.fixedCost ? row.lumpsumCostSellAt.value == null : row.unitPrice.value == null)))) return false;
    this.extraCosts.forEach(record => {
      record.revalidateFields();
    });
    let isValid = this.extraCosts.every(record => {
      return !(record.quantity.className.includes('slds-has-error') ||
          record.quantityMaximum.className.includes('slds-has-error') ||
          record.unitPrice.className.includes('slds-has-error') ||
          record.minimumBuyAt.className.includes('slds-has-error') ||
          record.minimumSellAt.className.includes('slds-has-error') ||
          record.lumpsumCostSellAt.className.includes('slds-has-error'));
    });
    if (this.transportationExtraCostSell) {
        this.transportationExtraCostSell.revalidateFields();
        isValid = isValid && !(this.transportationExtraCostSell.quantity.className.includes('slds-has-error') ||
                              this.transportationExtraCostSell.quantityMaximum.className.includes('slds-has-error') ||
                              this.transportationExtraCostSell.lumpsumCostSellAt.className.includes('slds-has-error') ||
                              this.transportationExtraCostSell.unitPrice.className.includes('slds-has-error') ||
                              this.transportationExtraCostSell.minimumSellAt.className.includes('slds-has-error'));
    }
    if (this.transportationExtraCostBuy) {
        this.transportationExtraCostBuy.revalidateFields();
        isValid = isValid && !(this.transportationExtraCostBuy.quantity.className.includes('slds-has-error') ||
                              this.transportationExtraCostBuy.quantityMaximum.className.includes('slds-has-error') ||
                              this.transportationExtraCostBuy.minimumBuyAt.className.includes('slds-has-error'));

    }
    return isValid;
  }

  @api
  async upsertExtraCosts(productLineItemId, quoteId) {
    let extraCostsToInsert = [];
    const pricing = [];
    if (this.extraCosts.length !== 0) {
      this.extraCosts.forEach(value => {
        let fields = {};
        fields['Id'] = value.id;
        fields['Product2Id'] = value.product2Id;
        fields['Quantity'] = value.quantity.value;
        fields['IsQuantityRange__c'] = this.quoteLineItem.IsQuantityRange__c;
        fields['Quantity_Range_Maximum__c'] = value.quantityMaximum.value;
        fields['Supplier_Unit_Price__c'] = value.unitCost;
        fields['UnitPrice'] = value.fixedCost ? 0.00 : value.unitPrice.value;
        fields['Lumpsum_Buy_At__c'] = value.lumpsumCostBuyAt.value;
        fields['Lumpsum_Sell_At__c'] = value.lumpsumCostSellAt.value;
        fields['Minimum_Buy_At__c'] = value.minimumBuyAt.value;
        fields['Minimum_Sell_At__c'] = value.minimumSellAt.value;
        fields['Fixed__c'] = value.fixedCost;
        fields['Unit_of_Measure__c'] = value.unitOfMeasure;
        fields['Product_Line_Item__c'] = productLineItemId;
        fields['QuoteId'] = quoteId;
        fields['Opportunity_Line_Item__c'] = this.quoteLineItem.lineItemId;
        fields['ETA_ETB__c'] = this.quoteLineItem.ETA_ETB__c;
        fields['Expected_Delivery_Date__c'] = this.quoteLineItem.Expected_Delivery_Date__c;
        fields['Supplier__c'] = this.quoteLineItem.Supplier__c;
        fields['Port__c'] = this.quoteLineItem.Port__c;
        fields['Buyer_Payment_Term__c'] = this.quoteLineItem.Buyer_Payment_Term__c;
        fields['Supplier_Payment_Term__c'] = this.quoteLineItem.Supplier_Payment_Term__c;
        fields['Winning__c'] = this.quoteLineItem.Winning__c;
        fields['sobjectType'] = QUOTE_LINE_ITEM.objectApiName;
        extraCostsToInsert.push(fields);
        pricing.push(this.pricingForRow(value));
      });
    }
    this.transportationExtraCostBuy.type = 'Buy';
    this.transportationExtraCostSell.type = 'Sell'
    let transportationExtraCosts = [this.transportationExtraCostSell, this.transportationExtraCostBuy];
        transportationExtraCosts.forEach((transportationExtraCost) => {
            if (transportationExtraCost) {
              let fields = {};
              fields['Id'] = transportationExtraCost.id;
              fields['Product2Id'] = transportationExtraCost.product2Id;
              fields['Quantity'] = transportationExtraCost.quantity.value;
              fields['IsQuantityRange__c'] = this.quoteLineItem.IsQuantityRange__c;
              fields['Quantity_Range_Maximum__c'] = transportationExtraCost.quantityMaximum.value;
              fields['Supplier_Unit_Price__c'] = transportationExtraCost.unitCost;
              fields['UnitPrice'] = !transportationExtraCost.unitPrice.value ? 0.00 : transportationExtraCost.unitPrice.value;
              fields['Lumpsum_Buy_At__c'] = transportationExtraCost.lumpsumCostBuyAt.value;
              fields['Lumpsum_Sell_At__c'] = transportationExtraCost.lumpsumCostSellAt.value;
              fields['Minimum_Buy_At__c'] = transportationExtraCost.minimumBuyAt.value;
              fields['Minimum_Sell_At__c'] = transportationExtraCost.minimumSellAt.value;
              fields['Fixed__c'] = transportationExtraCost.fixedCost;
              fields['Unit_of_Measure__c'] = transportationExtraCost.unitOfMeasure;
              fields['Product_Line_Item__c'] = productLineItemId;
              fields['QuoteId'] = quoteId;
              fields['Opportunity_Line_Item__c'] = this.quoteLineItem.lineItemId;
              fields['ETA_ETB__c'] = this.quoteLineItem.ETA_ETB__c;
              fields['Expected_Delivery_Date__c'] = this.quoteLineItem.Expected_Delivery_Date__c;
              fields['Supplier__c'] = this.quoteLineItem.Supplier__c;
              fields['Port__c'] = this.quoteLineItem.Port__c;
              fields['Buyer_Payment_Term__c'] = this.quoteLineItem.Buyer_Payment_Term__c;
              fields['Supplier_Payment_Term__c'] = this.quoteLineItem.Supplier_Payment_Term__c;
              fields['Nundination_Type__c'] = transportationExtraCost.type;
              fields['Winning__c'] = this.quoteLineItem.Winning__c;
              fields['sobjectType'] = QUOTE_LINE_ITEM.objectApiName;
              extraCostsToInsert.push(fields);
              pricing.push(this.pricingForRow(transportationExtraCost, transportationExtraCost.type));
            }
        })
    if (this.desktopChargePricing && pricing.some(row => Object.keys(row).length)) {
      return saveQuoteChargePricing({ charges: extraCostsToInsert, pricingJson: JSON.stringify(pricing), deleteIds: this.extraCostsToDelete });
    }
    await this.removeExtraCosts();
    return upsertProductExtraCosts({ quoteLineItemExtraCosts: extraCostsToInsert , quoteId: quoteId});

  }

  @api
  async removeExtraCosts() {
    return Promise.all(this.extraCostsToDelete.map(recordId => deleteRecord(recordId)));
  }
}