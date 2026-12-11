import { api, LightningElement, track ,wire} from 'lwc';
import loadExtraCostProducts from '@salesforce/apex/OfferLineItemExtraCostController.loadExtraCostProducts';
import getPaymentTermOptions from '@salesforce/apex/SupplierBidManagerController.getPaymentTermOptions';
import getUnitOfMeasurePickListValues from '@salesforce/apex/OfferLineItemExtraCostController.getUnitOfMeasurePickListValues';
import insertStemExtraCosts from '@salesforce/apex/StemProcessingController.insertStemExtraCosts';
import upsertStemExtraCostsWithCurrency from '@salesforce/apex/StemProcessingController.upsertStemExtraCostsWithCurrency';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import { getObjectInfo } from "lightning/uiObjectInfoApi";
import STEM_Extra_Cost__c from "@salesforce/schema/STEM_Extra_Cost__c";
import getChargeCurrencyContext from '@salesforce/apex/StemProcessingController.getChargeCurrencyContext';
import getExtraCost from "@salesforce/apex/StemProcessingController.getExtraCost";
import getVolumeDiscountInfo from "@salesforce/apex/StemProcessingController.getVolumeDiscountInfo";
import getSupplierInvoicesOptions from "@salesforce/apex/StemProcessingController.getSupplierInvoicesOptions";
import getDefaultSupplierPaymentTerm from "@salesforce/apex/StemProcessingController.getDefaultSupplierPaymentTerm";
import updateExtraCostExportedField from "@salesforce/apex/StemProcessingController.updateExtraCostExportedField";
import updateCanceledExtraCosts from "@salesforce/apex/StemProcessingController.updateCanceledExtraCosts";
import putDeletedStemExtraCostToChangesCSV from "@salesforce/apex/MyobDataExportController.putDeletedStemExtraCostToChangesCSV";
import checkInvoicedItems from '@salesforce/apex/StemDetailController.checkInvoicedItems'
import { NavigationMixin } from "lightning/navigation";
import { updateRecord, deleteRecord } from "lightning/uiRecordApi";
import { CurrentPageReference } from 'lightning/navigation';
import { fireEvent } from 'c/pubsub';
import LightningConfirm from 'lightning/confirm';
import updateExistingPaymentTerms from '@salesforce/apex/StemProcessingController.updateExistingPaymentTerms';
import messageChannel from "@salesforce/messageChannel/MyChannel__c";
import {publish, MessageContext} from "lightning/messageService";

const COLS = [
    {
        label: "Supplier",
        fieldName: "supplierUrl",
        type: "url",
        typeAttributes: {
            label: {fieldName: "supplierName"},
            tooltip: {fieldName: "supplierName"},
            target: "_blank"
        },
        cellAttributes: {
            class: {
              fieldName: 'originatedClass'
            }
        }
    },
    {
        label: "Product",
        fieldName: "productUrl",
        type: "url",
        typeAttributes: {
            label: {fieldName: "productName"},
            tooltip: {fieldName: "productName"},
            target: "_blank"
        },
        sortable: true,
        cellAttributes: {
            class: {
              fieldName: 'cancelledBackground'
            }
        }
    },
    {
        label: "Payment Term",
        fieldName: "Payment_Term__c",
        type: "paymentTerm",
        cellAttributes: {
            class: {
              fieldName: 'cancelledBackground'
            }
        },
        typeAttributes: {
            paymentTermValue: {fieldName: "Payment_Term__c"},
            parentId: {fieldName: "Id"}
        },
    },
    {
        label: "Quantity Delivered Per BDN",
        fieldName: "quantityDeliveredPerBDN",
        type: "text",
        cellAttributes: {
            class: {
              fieldName: 'cancelledBackground'
            }
        }
    },
    {
        label: "Unit Buy At",
        fieldName: "Unit_Cost__c",
        type: "currency",
        typeAttributes: { currencyCode: { fieldName: "buyDisplayCurrency" } },
        cellAttributes: {
            class: {
              fieldName: 'cancelledBackground'
            }
        }
    },
    {
        label: "Unit Sell At",
        fieldName: "Unit_Price__c",
        type: "currency",
        typeAttributes: { currencyCode: { fieldName: "sellDisplayCurrency" } },
        cellAttributes: {
            class: {
              fieldName: 'cancelledBackground'
            }
        }
    },
    {
        label: "Fixed",
        fieldName: "Fixed__c",
        type: "boolean",
        cellAttributes: {
            class: {
              fieldName: 'cancelledBackground'
            }
        }
    },
    {
        label: "Min" +"(Sell At)",
        fieldName: "Minimum_Sell_At__c",
        type: "currency",
        typeAttributes: { currencyCode: { fieldName: "sellDisplayCurrency" } },
        cellAttributes: {
            class: {
              fieldName: 'cancelledBackground'
            }
        }
    },
    {
        label: "Min" +"(Buy At)",
        fieldName: "Minimum_Buy_At__c",
        type: "currency",
        typeAttributes: { currencyCode: { fieldName: "buyDisplayCurrency" } },
        cellAttributes: {
            class: {
              fieldName: 'cancelledBackground'
            }
        }
    },
    {
        label: "Lumpsum (Buy At)",
        fieldName: "Lumpsum_Cost__c",
        type: "currency",
        typeAttributes: { currencyCode: { fieldName: "buyDisplayCurrency" } },
        cellAttributes: {
            class: {
              fieldName: 'cancelledBackground'
            }
        }
    },
    {
        label: "Lumpsum (Sell At)",
        fieldName: "Lumpsum_Price__c",
        type: "currency",
        typeAttributes: { currencyCode: { fieldName: "sellDisplayCurrency" } },
        cellAttributes: {
            class: {
              fieldName: 'cancelledBackground'
            }
        }
    },
    {
        type: "action",
        typeAttributes: {
            rowActions: [
                {
                    label: "View",
                    iconName: "utility:chevronup",
                    name: "viewRow"
                },
                {
                    label: "Remove",
                    iconName: "utility:delete",
                    name: "delete"
                }
            ]
        },
        cellAttributes: {
            class: {
              fieldName: 'cancelledBackground'
            }
        }
    }
];

const DEPENDENT_COLUMNS = {
    Unit_Cost__c: false,
    Unit_Price__c: false,
    Minimum_Sell_At__c: false,
    Minimum_Buy_At__c: false,
    Lumpsum_Cost__c: false,
    Lumpsum_Price__c: false,
    bdnCompany: false
  };

const CHANNEL_NAME = '/data/Supplier_Invoice__ChangeEvent';

export default class FcbStemExtraCosts extends  NavigationMixin(LightningElement)  {
    allowChargeHkd = false;
    chargeCurrencyEntryAllowed = false;

    get chargeSaveLabel() {
        return this.extraCosts.some(row => row.Id) ? 'Save Extra Charge Pricing' : this.addButtonTitle;
    }

    get chargeCurrencyEntryDisabled() {
        return !this.chargeCurrencyEntryAllowed;
    }

    async loadChargeCurrencyContext() {
        try {
            const context = await getChargeCurrencyContext({ stemId: this.recordId });
            this.allowChargeHkd = context.allowHkd;
            this.chargeCurrencyEntryAllowed = context.entryAllowed;
            this.refreshChargeColumns();
        } catch {
            this.allowChargeHkd = false;
        }
    }

    @api recordId;
    @api showQuantityBDN;
    @api quantityDeliveredPerBdn;
    @api isProductExtraCharge;
    @api stemLineItemId;
    @api supplierId;
    @api addButtonTitle;
    @track extraCostProducts;
    @track paymentTermOptions;
    @track unitOfMeasureOptions;
    @track extraCosts = [];
    @track extraCostsToDelete = [];
    @track selectedStemExtraCosts = [];
    @track columns = COLS;
    @track dependentColumns = DEPENDENT_COLUMNS;
    @track stemExtraCosts;
    supplierInvoices = [];
    isSupplierInvoicePicklistDisabled = true;
    supplierPaymentTermRecordType = 'Supplier';

    wiredExtraCost;
    wiredSupplierInvoices;

    subscription = {};
    @track actionExecuting = false;

    @wire(CurrentPageReference) pageRef;

    @wire(MessageContext)
    messageContext;

    get hasQuantityDeliveredPerBdn(){
        return this.quantityDeliveredPerBdn != undefined && !this.showQuantityBDN;
    }

    @wire(getPaymentTermOptions, {recordTypeName: '$supplierPaymentTermRecordType'})
    wiredSupplierPaymentTerms(value) {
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

    refreshChargeColumns() {
        this.columns = COLS.filter(column => column.fieldName in this.dependentColumns
            ? this.dependentColumns[column.fieldName] : true).map(column => {
            if (column.type !== 'action' || !this.chargeCurrencyEntryAllowed) return column;
            return {
                ...column, typeAttributes: {
                    rowActions: [
                        ...column.typeAttributes.rowActions,
                        { label: 'Edit charge pricing', name: 'editPricing' }
                    ]
                }
            };
        });
    }

    async getExtraCost(){
        if (!this.chargeCurrencyContextRequested && this.recordId) {
            this.chargeCurrencyContextRequested = true;
            void this.loadChargeCurrencyContext();
        }
        await getExtraCost({ stemId: this.recordId , stemLineItemId : this.stemLineItemId }).then((result => {
            getVolumeDiscountInfo({stemId: this.recordId}).then(volumeDiscounts => {
                let mapValues = [];
                this.dependentColumns.Unit_Cost__c = false;
                this.dependentColumns.Unit_Price__c = false;
                this.dependentColumns.Minimum_Sell_At__c = false;
                this.dependentColumns.Minimum_Buy_At__c = false;
                this.dependentColumns.Lumpsum_Cost__c = false;
                this.dependentColumns.Lumpsum_Price__c = false;
                this.dependentColumns.bdnCompany = false;
                result.forEach(stemExtraCost => {
                    // Original values are for display only; do not alter the server row.
                    const display = { ...stemExtraCost, buyDisplayCurrency: 'USD', sellDisplayCurrency: 'USD' };
                    for (const [direction, field, names] of [
                        ['buy', 'Buy_Charge_Pricing__c', ['Unit_Cost__c', 'Minimum_Buy_At__c', 'Lumpsum_Cost__c']],
                        ['sell', 'Sell_Charge_Pricing__c', ['Unit_Price__c', 'Minimum_Sell_At__c', 'Lumpsum_Price__c']]
                    ]) {
                        if (!stemExtraCost[field]) continue;
                        try {
                            const saved = JSON.parse(stemExtraCost[field]);
                            if (!saved.original || !['USD', 'EUR', 'HKD'].includes(saved.currencyCode)) throw new Error('Invalid pricing');
                            display[direction + 'DisplayCurrency'] = saved.currencyCode;
                            [display[names[0]], display[names[1]], display[names[2]]] =
                                [saved.original.unitPrice, saved.original.minimum, saved.original.lumpSum];
                        } catch (error) {
                            // Invalid evidence must not be presented as USD native pricing.
                            names.forEach(name => { display[name] = null; });
                        }
                    }
                    if (display.Unit_Cost__c != null) {
                        this.dependentColumns.Unit_Cost__c = true;
                    }
                    if (display.Unit_Price__c != null) {
                        this.dependentColumns.Unit_Price__c = true;
                    }
                    if (display.Minimum_Sell_At__c != null) {
                        this.dependentColumns.Minimum_Sell_At__c = true;
                    }
                    if (display.Minimum_Buy_At__c != null) {
                        this.dependentColumns.Minimum_Buy_At__c = true;
                    }
                    if (display.Lumpsum_Cost__c != null) {
                        this.dependentColumns.Lumpsum_Cost__c = true;
                    }
                    if (display.Lumpsum_Price__c != null) {
                        this.dependentColumns.Lumpsum_Price__c = true;
                    }
                    if(stemExtraCost.Supplier__r?.BDN_Company__c){
                        this.dependentColumns.bdnCompany = true
                    }
                    mapValues.push({
                    ...display,
                    quantityDeliveredPerBDN:
                            stemExtraCost.Fixed__c ? stemExtraCost.Unit_of_Measure__c
                                : stemExtraCost.Quantity_Delivered_Per_BDN__c
                                    ? stemExtraCost.Quantity_Delivered_Per_BDN__c + ' ' + stemExtraCost.Unit_of_Measure__c
                                    : stemExtraCost.Quantity__c + ' ' + stemExtraCost.Unit_of_Measure__c ,
                    productUrl: stemExtraCost.Product2Id__c
                        ? `/${stemExtraCost.Product2Id__c}`
                        : "",
                    productName: stemExtraCost.Product2Id__r
                        ? stemExtraCost.Product2Id__r.Name
                        : "",
                    supplierUrl: stemExtraCost.Supplier__c
                        ? `/${stemExtraCost.Supplier__c}`
                        : "",
                    supplierName: stemExtraCost.Supplier__c
                        ? stemExtraCost.Supplier__r.Name
                        : "",
                    bdnCompany: stemExtraCost.Supplier__c
                        ? stemExtraCost.Supplier__r.BDN_Company__c
                        : "",
                    originatedClass: !stemExtraCost.Supplier__c || stemExtraCost.Supplier__r.Inactive_Suspended__c === false ? stemExtraCost.Cancelled__c ? 'slds-color__background_gray-7' : '' : 'slds-theme_warning',
                    cancelledBackground: stemExtraCost.Cancelled__c ? 'slds-color__background_gray-7' : ''
                    });
                })
                volumeDiscounts.forEach(volumeDiscount => {
                    mapValues.push({
                        Id: volumeDiscount.Id,
                        productUrl: `/${volumeDiscount.Volume_Discount__c}`,
                        productName: 'VOLUME DISCOUNT',
                        Payment_Term__c: 'Deposit',
                        supplierUrl: volumeDiscount.Volume_Discount__r.Account__c
                            ? `/${volumeDiscount.Volume_Discount__r.Account__c}`
                            : "",
                        supplierName: volumeDiscount.Volume_Discount__r.Account__c
                            ? volumeDiscount.Volume_Discount__r.Account__r.Name
                            : "",
                        quantityDeliveredPerBDN: volumeDiscount.Quantity__c,
                        Lumpsum_Cost__c: volumeDiscount.Amount__c,
                        Fixed__c: true,
                        buyDisplayCurrency: 'USD', sellDisplayCurrency: 'USD'
                    })
                    if (volumeDiscount.Amount__c) {
                        this.dependentColumns.Lumpsum_Cost__c = true;
                    }
                })
                this.refreshChargeColumns();
                this.stemExtraCosts = mapValues;
            })

        }))
    }

    @wire(getSupplierInvoicesOptions, { stemId: "$recordId"})
    getSupplierInvoices(result) {
        this.wiredSupplierInvoices = result;
        if (result.data) {
            this.supplierInvoices = result.data.map(supplierInvoice => {
                return {label: supplierInvoice.Name, value: supplierInvoice.Id};
            });
        } else {
            this.supplierInvoices = [];
        }
        this.isSupplierInvoicePicklistDisabled = this.supplierInvoices.length === 0;
    };

    @wire(getObjectInfo, {objectApiName: STEM_Extra_Cost__c}) objectInfo;
    get productChargeRecordTypeId() {
        const rtis = this.objectInfo.data.recordTypeInfos;
        return Object.keys(rtis).find(rti => rtis[rti].name === 'Product Charge');
    }
    get stemChargeRecordTypeId() {
        const rtis = this.objectInfo.data.recordTypeInfos;
        return Object.keys(rtis).find(rti => rtis[rti].name === 'STEM Charge');
    }

    connectedCallback() {
        this.getExtraCost();
        getUnitOfMeasurePickListValues().then(data => {
            let result = [];
            Object.keys(data).forEach(key => {
                result.push({label: key, value: data[key]});
            });
            this.unitOfMeasureOptions = result;
            loadExtraCostProducts().then(data => {
                let result = [];
                data.forEach(product => {
                    result.push({
                        label: product.Name,
                        value: product.Id
                    });
                });
                this.extraCostProducts = result;
            }).then(() => {
                getSupplierInvoicesOptions({stemId: "$recordId"}).then(() => {
                    this.addExtraCostLine(null);
                });

            });
        })
    }

    updateAndRepopulateExtraCostValues() {
        this.extraCosts.forEach(record => {
            record.updateAndRepopulateValues();
        });
    }

    handleSelectExtraCosts(event){
        this.selectedStemExtraCosts = event.detail.selectedRows;
    }

    handleCancelSelected(event) {
        if (this.selectedStemExtraCosts.length === 0) {
            this.dispatchEvent(
                new ShowToastEvent({
                    title: "Error",
                    message: "No STEM Extra Costs have been selected",
                    variant: "error",
                })
            );
            return;
        }
        this.actionExecuting = true;
        let extraCostIds = this.selectedStemExtraCosts.filter(extraCost => !extraCost.Cancelled__c).map(extraCost => extraCost.Id);
        checkInvoicedItems({ stemId: this.recordId, entityIds: extraCostIds }).then((isEmpty) => {
            if (isEmpty) {
                updateCanceledExtraCosts({stemExtraCostIds: this.selectedStemExtraCosts.map(extraCost => extraCost.Id)})
                    .then((record) => {
                        this.dispatchEvent(
                            new ShowToastEvent({
                                title: "Success",
                                message: "Stem Extra Cost updated",
                                variant: "success",
                            })
                        );
                        this.template.querySelector('c-fcb-data-table').selectedRows = [];
                        this.getExtraCost();
                        this.dispatchEvent(new CustomEvent('refreshproductinfo'));
                        this.actionExecuting = false;
                    })
            } else {
                this.dispatchEvent(
                    new ShowToastEvent({
                        title: "Error",
                        message: "Extra cost is invoiced",
                        variant: "error",
                    })
                );
                this.actionExecuting = false;
            }
        })
    }

    handleChange(event) {
        try {
        let Id = event.target.dataset.id;
        let attribute = event.target.name;
        this.extraCosts.map(cost => {
            if (Id === cost.uniqueIndex) {
                let value = event.target.value;
                switch (attribute) {
                    case 'product2Id':
                        cost[attribute] = value;
                        break;
                    case 'supplierId':
                        cost[attribute] = value;
                        getDefaultSupplierPaymentTerm({stemId: this.recordId, supplierId: value}).then((paymentTerm) => {
                            cost.paymentTerm = paymentTerm;
                        })
                        break;
                    case 'quantity':
                        cost[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value).toFixed(3);
                        cost.validateQuantity();
                        break;
                    case 'unitCost':
                        cost[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
                        cost.validateUnitCost();
                        break;
                    case 'unitPrice':
                        cost[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
                        cost.validateUnitPrice();
                        break;
                    case 'unitOfMeasure':
                        if (!cost.fixedCost) cost.unitOfMeasure = value;
                        break;
                    case 'fixedCost':
                        cost[attribute] = event.target.checked;
                        cost.isFixedCostDisabled = !event.target.checked;
                        cost.quantity.value = null;
                        cost.unitOfMeasure = event.target.checked ? '1.' : 'MT';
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
                        cost[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
                        cost.validateLumpsumCostBuyAt();
                        break;
                    case 'lumpsumCostSellAt':
                        cost[attribute].value = isNaN(parseFloat(value)) ? null : parseFloat(value);
                        cost.validateLumpsumCostSellAt();
                        break;
                    case 'paymentTerm':
                        cost[attribute] = value;
                        break;
                    default:
                        cost[attribute] = value;
                        break;
                }
            }
        });
        } catch (error) {
            console.error(error)
        }

    }

    handleCurrencyChange(event) {
        const cost = this.extraCosts.find(row => row.uniqueIndex === event.currentTarget.dataset.id);
        const { direction, currency } = event.detail;
        if (!cost || !['buy', 'sell'].includes(direction) || !['USD', 'EUR', 'HKD'].includes(currency)) return;
        const property = direction === 'buy' ? 'buyCurrency' : 'sellCurrency';
        if (cost[property] === currency) return;
        cost[property] = currency;
        const fields = direction === 'buy'
            ? ['unitCost', 'minimumBuyAt', 'lumpsumCostBuyAt']
            : ['unitPrice', 'minimumSellAt', 'lumpsumCostSellAt'];
        fields.forEach(field => { cost[field].value = null; });
        cost.revalidateFields();
    }

    handleScroll(event){
        setTimeout(() => {
            window.scrollTo({
                top: 1300,
                behavior: 'smooth'
            });
        }, 200);

    }

    removeExtraCostLine(event) {
        let uniqueId = event.target.dataset.id;
        let recordIndex = this.extraCosts.findIndex(record => record.uniqueIndex === uniqueId);
        this.extraCosts.splice(recordIndex, 1);

    }

    addNewTableLine() {
        this.addExtraCostLine(null);
    }

    addExtraCostLine(record) {
        const parsePricing = field => {
            if (!record || !record[field]) return null;
            try {
                const value = JSON.parse(record[field]);
                if (!value || !['USD', 'EUR', 'HKD'].includes(value.currencyCode) || !value.original) throw new Error('Invalid pricing');
                return value;
            } catch (error) {
                throw new Error('Saved charge currency evidence is invalid.');
            }
        };
        const buy = parsePricing('Buy_Charge_Pricing__c');
        const sell = parsePricing('Sell_Charge_Pricing__c');
        let row = {
            Id: record ? record.Id : null,
            buyCurrency: buy ? buy.currencyCode : 'USD',
            sellCurrency: sell ? sell.currencyCode : 'USD',
            originalBuyCurrency: buy ? buy.currencyCode : 'USD',
            originalSellCurrency: sell ? sell.currencyCode : 'USD',
            uniqueIndex: this.makeId(5),
            product2Id: record ? record.Product2Id__c : this.extraCostProducts[0].value,
            supplierId: record ? record.Supplier__c : null,
            paymentTerm: record ? record.Payment_Term__c : null,
            quantity: {
                value: record ? (record.Quantity_Delivered_Per_BDN__c ?? record.Quantity__c) : 1.00,
                className: 'slds-input'
            },
            unitCost: {
                value: buy ? buy.original.unitPrice : (record ? record.Unit_Cost__c : null),
                className: 'slds-input'
            },
            unitPrice: {
                value: sell ? sell.original.unitPrice : (record ? record.Unit_Price__c : null),
                className: 'slds-input'
            },
            unitOfMeasure: !record || record.Fixed__c ? '1.' : record.Unit_of_Measure__c,
            fixedCost: record ? record.Fixed__c : true,
            isFixedCostDisabled: record ? !record.Fixed__c : false,
            minimumBuyAt: {
                value: buy ? buy.original.minimum : (record && record.Minimum_Buy_At__c != null ? record.Minimum_Buy_At__c : null),
                className: 'slds-input'
            },
            minimumSellAt: {
                value: sell ? sell.original.minimum : (record && record.Minimum_Sell_At__c != null ? record.Minimum_Sell_At__c : null),
                className: 'slds-input'
            },
            lumpsumCostBuyAt: {
                value: buy ? buy.original.lumpSum : (record && record.Lumpsum_Cost__c != null ? record.Lumpsum_Cost__c : null),
                className: 'slds-input'
            },
            lumpsumCostSellAt: {
                value: sell ? sell.original.lumpSum : (record && record.Lumpsum_Price__c != null ? record.Lumpsum_Price__c : null),
                className: 'slds-input'
            },

            updateAndRepopulateValues() {
                this.repopulateValuesIfFixedCost();
            },

            repopulateValuesIfFixedCost() {
                if (this.fixedCost) {
                    this.unitCost.value = null;
                    this.unitPrice.value = null;
                    this.minimumBuyAt.value = null;
                    this.minimumSellAt.value = null;
                    this.quantity.value = 1.00;
                    this.unitOfMeasure = '1.';
                }
            },

            revalidateFields() {
                this.resetValidation();
                this.validateFields();
            },

            resetValidation() {
                this.quantity.className = 'slds-input';
                this.unitPrice.className = 'slds-input';
                this.minimumBuyAt.className = 'slds-input';
                this.minimumSellAt.className = 'slds-input';
                this.lumpsumCostSellAt.className = 'slds-input';
            },

            validateFields() {
                this.validateQuantity();
                this.validateUnitPrice();
                this.validateUnitCost();
                this.validateLumpsumCostBuyAt();
                this.validateLumpsumCostSellAt();
            },

            validateQuantity() {
                this.quantity.className = !this.fixedCost && this.quantity.value == null
                    ? 'slds-input slds-has-error' : 'slds-input';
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

            validateLumpsumCostBuyAt(){
                this.lumpsumCostBuyAt.className = this.fixedCost && this.lumpsumCostBuyAt.value == null
                    ? 'slds-input slds-has-error' : 'slds-input';
            }

        };
        this.extraCosts.push(row);
        return row;
    }

    isExtraCostTableValid() {
        this.extraCosts.forEach(record => {
            record.revalidateFields();
        });
        let isValid = this.extraCosts.every(record => {
            return !(record.quantity.className.includes('slds-has-error') ||
                record.unitPrice.className.includes('slds-has-error') ||
                record.unitCost.className.includes('slds-has-error') ||
                record.minimumBuyAt.className.includes('slds-has-error') ||
                record.minimumSellAt.className.includes('slds-has-error') ||
                record.lumpsumCostSellAt.className.includes('slds-has-error') ||
                record.lumpsumCostBuyAt.className.includes('slds-has-error') ||
                !Boolean(record.paymentTerm));
        });
        if (this.extraCosts.length === 0) {
            isValid = isValid && this.extraCosts.length !== 0;
            this.dispatchEvent(
                new ShowToastEvent({
                    title: 'Warning',
                    message: 'Add at least one row.',
                    variant: 'warning'
                })
            );
        }

        return isValid;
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

    /**
     *
     * @param {*} event
     */
    saveStemExtraCosts(event) {
        let isValid = this.isExtraCostTableValid();
        if (this.extraCosts.length !== 0 && isValid) {
            let extraCostsToInsert = [];
            this.extraCosts.forEach(value => {
                let fields = {};
                fields['Id'] = value.Id;
                fields['Product2Id__c'] = value.product2Id;
                fields['Supplier__c'] = this.isProductExtraCharge ? this.supplierId : value.supplierId;
                fields['Payment_Term__c'] = value.paymentTerm;
                fields['Quantity_Delivered_Per_BDN__c'] = value.quantity.value;
                fields['Unit_Cost__c'] = value.unitCost.value;
                fields['Unit_Price__c'] =  value.unitPrice.value;
                fields['Unit_of_Measure__c'] = value.unitOfMeasure;
                fields['Lumpsum_Cost__c'] = value.lumpsumCostBuyAt.value;
                fields['Lumpsum_Price__c'] = value.lumpsumCostSellAt.value;
                fields['STEM__c'] = this.recordId;
                fields['STEM_Line_Item__c'] = this.stemLineItemId;
                fields['RecordTypeId'] = this.stemLineItemId != undefined && this.stemLineItemId != "" ? this.productChargeRecordTypeId : this.stemChargeRecordTypeId;
                fields['Minimum_Buy_At__c'] = value.minimumBuyAt.value;
                fields['Minimum_Sell_At__c'] = value.minimumSellAt.value;
                fields['Fixed__c'] = value.fixedCost;
                fields['sobjectType'] = STEM_Extra_Cost__c.objectApiName;
                extraCostsToInsert.push(fields);
            });
            const pricing = this.extraCosts.map(row => {
                const result = {};
                if (row.buyCurrency !== 'USD' || row.originalBuyCurrency !== 'USD') result.Buy = row.buyCurrency;
                if (row.sellCurrency !== 'USD' || row.originalSellCurrency !== 'USD') result.Sell = row.sellCurrency;
                return result;
            });
            const save = this.extraCosts.some(row => row.Id) || pricing.some(row => Object.keys(row).length)
                ? upsertStemExtraCostsWithCurrency({stemExtraCosts: extraCostsToInsert, pricingJson: JSON.stringify(pricing)})
                : insertStemExtraCosts({stemExtraCosts: extraCostsToInsert});
            save
                .then(() => {
                    updateExtraCostExportedField({recordIds: this.stemExtraCosts.map(stemExtraCost => stemExtraCost.Id), stemId: this.recordId})
                    this.dispatchEvent(
                        new ShowToastEvent({
                            title: 'Success',
                            message: 'Stem Extra Cost is created',
                            variant: 'success'
                        })
                    );
                    this.extraCosts = [];
                    this.addExtraCostLine(null);
                    this.getExtraCost();
                    fireEvent(this.pageRef, 'refreshStemExtraCostsList', true);
                }).catch((error) => {
                    this.dispatchEvent(
                        new ShowToastEvent({
                            title: "Error",
                            message: error?.body?.pageErrors?.[0]?.message || error?.body?.message || error?.message || 'Unable to save extra costs.',
                            variant: "error"
                        })
                    );
                })
        } else{
            this.dispatchEvent(
                new ShowToastEvent({
                    title: "Error",
                    message: "Please fill required fields",
                    variant: "error"
                })
            );
        }
    }

    handleRowAction(event) {
        const action = event.detail.action;
        const row = event.detail.row;
        switch (action.name) {
            case "viewRow":
                this.openExtraCost(row);
                break;
            case "editPricing":
                this.editExistingPricing(row);
                break;
            case "delete":
                this.removeExtraCost(row.Id);
                break;
            default:
                break;
        }
    }

    editExistingPricing(row) {
        if (!this.chargeCurrencyEntryAllowed || this.extraCosts.some(draft => draft.Id === row.Id)) return;
        try {
            if (row.Cancelled__c || row.Buyer_Invoice__c || row.Supplier_Invoice__c || row.Master_Contract_Source__c
                || row.Hong_Kong_Bundle_Managed__c || row.Buy_FX_Side__c || row.Sell_FX_Side__c
                || row.Buy_Currency__c === 'HKD' || row.Sell_Currency__c === 'HKD') {
                throw new Error('This charge is controlled by its existing pricing or invoice workflow.');
            }
            this.addExtraCostLine(row);
        } catch (error) {
            this.dispatchEvent(new ShowToastEvent({ title: 'Charge pricing unavailable', message: error.message, variant: 'error' }));
        }
    }

    openExtraCost(ExtraCost) {
        this[NavigationMixin.Navigate]({
            type: "standard__recordPage",
            attributes: {
                recordId: ExtraCost.Id,
                actionName: "view"
            }
        });
    }

    removeExtraCost(ExtraCostId) {
        try {
            deleteRecord(ExtraCostId)
            .then(() => {
                putDeletedStemExtraCostToChangesCSV({recordId: ExtraCostId})
                this.dispatchEvent(
                    new ShowToastEvent({
                        title: "Success",
                        message: "Record deleted",
                        variant: "success"
                    })
                );
                this.getExtraCost();
                fireEvent(this.pageRef, 'refreshStemExtraCostsList', true);
            })
            .catch(error => {
                this.dispatchEvent(
                    new ShowToastEvent({
                        title: "Error deleting record",
                        message: error.body.message,
                        variant: "error"
                    })
                );
            });
        } catch (error) {
            console.error(error);
        }

    }

    handleSelectedPaymentTerm(event) {
        let paymentTermValue = event.detail.paymentTermLabel;
        let rowId = event.detail.rowId;
        let draftValues = [
            ...this.template.querySelector("c-fcb-data-table").draftValues
        ];
        const foundIndex = draftValues.findIndex((x) => x.Id === Id);
        if (foundIndex !== -1) {
            let updated = {
                ...draftValues[foundIndex],
                Id: rowId,
                Payment_Term__c: paymentTermValue
            };
            draftValues[foundIndex] = updated;
        } else {
            draftValues.push({
                Id: rowId,
                Payment_Term__c: paymentTermValue
            });
        }
        this.template.querySelector("c-fcb-data-table").draftValues = draftValues;
    }

   async handleSave(event) {
    try {
        let itemsToUpdate = [];
        let draftValues = this.template.querySelector("c-fcb-data-table").draftValues;

        draftValues.forEach((changedRecord) => {
            const fields = {
                Id: changedRecord.Id,
                Payment_Term__c: changedRecord.Payment_Term__c
            };
            itemsToUpdate.push({ fields });
        });

        for (const item of itemsToUpdate) {
            await updateRecord(item);
            const matched = this.stemExtraCosts.find(extraCost => extraCost.Id === item.fields.Id);
            const result = await LightningConfirm.open({
                message: `Do you want to update payment term in other items for ${matched?.Supplier__r?.Name}?`,
                label: 'Please Confirm',
                theme: 'warning',
            });
            if (result) {
                await updateExistingPaymentTerms({
                    stemId: this.recordId,
                    supplierId: matched.Supplier__c,
                    bdnCompany: matched.bdnCompany,
                    paymentTerm: item.fields.Payment_Term__c
                });
            }
        }

        await this.refreshPage();
    } catch (error) {
        console.error('Save failed', error);
    }
    }

    async refreshPage(){
        await this.getExtraCost().then(() => {
            fireEvent(this.pageRef, 'refreshStemExtraCostsList', true);
            this.stemExtraCosts.forEach(() => {
                let message = {};
                publish(this.messageContext, messageChannel, message);
            });
            this.template.querySelector("c-fcb-data-table").draftValues = [];
        });

    }

    handleCancel(event) {
        this.stemExtraCosts.forEach((sup) => {
            let message = {};
            publish(this.messageContext, messageChannel, message);
        });
    }
}
