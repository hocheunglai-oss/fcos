import { LightningElement, wire, track } from 'lwc';
import getStems from '@salesforce/apex/InvoiceOverviewController.getStems';

const PAGE_SIZE = 50;
 
export default class FcbInvoiceOverview extends LightningElement {
    @track data = [];
    @track offset = 0;
    @track isLoading = false;
    @track hasMoreData = true;

    @track data = [];
    @track keywordFilter = '';
    @track keywordAccountFilter = '';
    @track expectedDeliveryDateFilter = '';
    @track deliveryDateFilter = '';
    @track invoiceDueDateFilter = '';

    @track sortedBy;
    @track sortedDirection = 'asc';

    currentRequestId = 0;

    columns = [
        {
            label: "Stem Name",
            fieldName: "stemUrl",
            type: "url",
            initialWidth : 450,
            typeAttributes: {
              label: {fieldName: "stemName"},
              tooltip: {fieldName: "stemName"},
              target: "_blank"
            },
            sortable: true,
            cellAttributes: { 
                class: { 
                    fieldName: 'backgroundStyle' 
                } 
            }
        },
        { 
            label: 'Account Name',
            fieldName: 'AccountName',
            type: 'text',
            sortable: true,
            cellAttributes: { 
                class: { 
                    fieldName: 'backgroundStyle' 
                } 
            }
        },
        { 
            label: 'Expected Delivery Date', 
            fieldName: 'Expected_Delivery_Date__c', 
            type: 'text',
            sortable: true,
            cellAttributes: { 
                class: { 
                    fieldName: 'backgroundStyle' 
                } 
            }
        },
        { 
            label: 'Delivery Date', 
            fieldName: 'Delivery_Date__c', 
            type: 'text',
            sortable: true,
            cellAttributes: { 
                class: { 
                    fieldName: 'backgroundStyle' 
                } 
            }
        },
        { 
            label: 'Payment Term', 
            fieldName: 'Payment_Term__c', 
            type: 'text',
            sortable: true,
            cellAttributes: { 
                class: { 
                    fieldName: 'backgroundStyle' 
                } 
            }
        },
        { 
            label: 'Invoice Due Date', 
            fieldName: 'Invoice_Due_Date__c', 
            type: 'text',
            sortable: true,
            cellAttributes: { 
                class: { 
                    fieldName: 'backgroundStyle' 
                } 
            }
        },
        {
            type: 'action',
            typeAttributes: { rowActions: this.getRowActions },
            cellAttributes: { 
                class: { 
                    fieldName: 'backgroundStyle' 
                } 
            }
        }
    ];

    getRowActions(row, doneCallback) {
        let actions = [];

        if (!row.parentRow) {
            actions = [
                { label: 'Send Chaser', name: 'send_email' },
            ];
        }

        doneCallback(actions);
    }

    connectedCallback() {
        this.keywordFilter = '';
        this.currentRequestId++;
        this.loadRecords(this.currentRequestId);
    }

    async loadRecords(requestId) {
        if (!this.hasMoreData) return;
        this.isLoading = true;
    
        try {
            const data = await getStems({ 
                keyWord: this.keywordFilter, 
                keywordAccount: this.keywordAccountFilter, 
                expectedDeliveryDateFilter: new Date(this.expectedDeliveryDateFilter),
                deliveryDateFilter: new Date(this.deliveryDateFilter), 
                invoiceDueDateFilter: new Date(this.invoiceDueDateFilter), 
                limitSize: PAGE_SIZE, 
                offsetValue: this.offset || 0
            });
    
            if (requestId !== this.currentRequestId) {
                console.log("Ignoring outdated response");
                return;
            }
    
            if (data.length < PAGE_SIZE) {
                this.hasMoreData = false;
            }
            this.offset += PAGE_SIZE;
    
            const processedData = this.processData(data);
            this.data = this.offset === PAGE_SIZE ? processedData : [...this.data, ...processedData];
            this.sortParentRows(this.sortedBy, this.sortedDirection);
        } catch (error) {
                console.error("Error fetching data:", error);
        } finally {
            this.isLoading = false;
        }
    }

    processData(stems) {
        let processedData = [];

        const today = new Date();
        const sevenDaysAfter = new Date(today);
        sevenDaysAfter.setDate(today.getDate() + 7);
        const oneDayAfter = new Date(today);
        oneDayAfter.setDate(today.getDate() + 1);

        stems.forEach(stem => {
            let rowClass;

            const expectedDeliveryPlusTerm = stem.Expected_Delivery_Date_Payment_Term__c ? new Date(stem.Expected_Delivery_Date_Payment_Term__c) : null;
    
            if (!stem.Invoice_Due_Date__c && expectedDeliveryPlusTerm && expectedDeliveryPlusTerm <= sevenDaysAfter) {
                rowClass = 'slds-icon-custom-30 slds-text-color_default';
            }
            
            if (!stem.Invoice_Due_Date__c && expectedDeliveryPlusTerm && expectedDeliveryPlusTerm <= oneDayAfter) {
                rowClass = 'slds-icon-custom-31 slds-text-color_default';
            }
    
            processedData.push({
                Id: stem.Id,
                stemUrl: !stem.Id ? "" : `/${stem.Id}`,
                stemName: !stem.Name ? "" : stem.Name,
                AccountName: stem.Account__r ? stem.Account__r.Name : '',
                Expected_Delivery_Date__c: !stem.Expected_Delivery_Date__c ? "" : new Date(stem.Expected_Delivery_Date__c).toLocaleDateString('en-GB'),
                Delivery_Date__c: !stem.Delivery_Date__c ? "" : new Date(stem.Delivery_Date__c).toLocaleDateString('en-GB'),
                Payment_Term__c: stem.Payment_Term__c,
                Invoice_Due_Date__c: !stem.Invoice_Due_Date__c ? "" : new Date(stem.Invoice_Due_Date__c).toLocaleDateString('en-GB'),
                backgroundStyle: rowClass,
                parentRow: true
            });
            stem.STEM_Line_Items__r?.forEach(item => {
                const invoiceDueDate = this.calculateInvoiceDueDate(stem.Expected_Delivery_Date__c, item.Payment_Term__c);
                this.addChildRecord(processedData, item.STEM__c, item.Original_Supplier__c, item.Original_Supplier__r?.Name ?? '', item.Payment_Term__c, invoiceDueDate, rowClass);
            });
    
            stem.STEM_Extra_Costs__r?.forEach(extraCost => {
                const invoiceDueDate = this.calculateInvoiceDueDate(stem.Expected_Delivery_Date__c, extraCost.Payment_Term__c);
                this.addChildRecord(processedData, extraCost.STEM__c, extraCost.Supplier__c, extraCost.Supplier__r?.Name ?? '', extraCost.Payment_Term__c, invoiceDueDate, rowClass);
            });
    
            stem.Supplier_Invoices__r?.forEach(invoice => {
                this.addChildRecord(processedData, invoice.STEM__c, invoice.Supplier__c, invoice.Supplier__r?.Name ?? '', invoice.Payment_Term__c, invoice.Invoice_Due_Date__c, rowClass);
            });
    
        });
    
        return processedData;
    }
    
    addChildRecord(processedData, stemId, supplierId, supplierName, paymentTerm, invoiceDueDate, rowClass) {
        if (!supplierName) return;
    
        const key = `${stemId}-${supplierId}-${paymentTerm}`;
        const existingRecord = processedData.find(record => record.key === key);
    
        if (existingRecord) {
            return;
        }
    
        processedData.push({
            key: key,
            StemId: stemId,
            AccountId: supplierId,
            AccountName: supplierName,
            Payment_Term__c: paymentTerm,
            parentRow: false,
            Invoice_Due_Date__c: !invoiceDueDate ? "" : new Date(invoiceDueDate).toLocaleDateString('en-GB'),
            backgroundStyle: rowClass,
            parentRow: false
        });
    }
    

    calculateInvoiceDueDate(expectedDeliveryDate, paymentTerm) {
        if (!expectedDeliveryDate || !paymentTerm) return null;
    
        let numericTerm = 0;
    
        if (!["Deposit", "CIA"].includes(paymentTerm)) {
            numericTerm = parseInt(paymentTerm.match(/\d+/)?.[0], 10) || 0;
        }
    
        let date = new Date(expectedDeliveryDate);
        date.setDate(date.getDate() + numericTerm - 1);
        return date.toISOString().split('T')[0];
    }

    handleLoadMore() {
        this.currentRequestId++;
        this.loadRecords(this.currentRequestId);
    }

    handleChangeKeywordFilter(event){
        try {
            this.keywordFilter = event.detail.value;
            this.resetData();
            this.currentRequestId++;
            this.loadRecords(this.currentRequestId);   
        } catch (error) {
            console.error(error)
        }
       
    }

    handleChangeKeywordAccountFilter(event){
        this.keywordAccountFilter = event.detail.value;

        this.resetData();
        this.currentRequestId++;
        this.loadRecords(this.currentRequestId);
        }

    handleChangeExpectedDeliveryDateFilter(event){
        this.expectedDeliveryDateFilter = event.detail.value;
        this.resetData();
        this.currentRequestId++;
        this.loadRecords(this.currentRequestId);
   }

    handleChangeDeliveryDateFilter(event){
        this.deliveryDateFilter = event.detail.value;
        this.resetData();
        this.currentRequestId++;
        this.loadRecords(this.currentRequestId);
        }

    handleChangeInvoiceDueDateFilter(event){
        this.invoiceDueDateFilter = event.detail.value;
        this.resetData();
        this.currentRequestId++;
        this.loadRecords(this.currentRequestId);
    }

    resetData() {
        this.data = [];
        this.offset = 0;
        this.hasMoreData = true;
    }

    handleRowAction(event) {
        const actionName = event.detail.action.name;
        const row = event.detail.row;

        switch (actionName) {
            case 'send_email':
                let sendEmailModal = this.template.querySelector("c-fcb-email-invoice-chasing-modal");
                sendEmailModal.openModal(row.StemId, row.AccountId); 
                break;
        }
    }

    handleSort(event) {
        const { fieldName, sortDirection } = event.detail;
        this.sortedBy = fieldName;
        this.sortedDirection = sortDirection;
        this.sortParentRows(fieldName, sortDirection);
    }
    
    sortParentRows(fieldName, sortDirection) {
        let sortedData = [];
        
        let parentRows = this.data.filter(row => row.parentRow);
    
        parentRows.sort((a, b) => {
            let valueA = a[fieldName] ? a[fieldName] : '';
            let valueB = b[fieldName] ? b[fieldName] : '';
    
            if (valueA.match(/^\d{2}\/\d{2}\/\d{4}$/) && valueB.match(/^\d{2}\/\d{2}\/\d{4}$/)) {
                let dateA = new Date(valueA.split('/').reverse().join('-'));
                let dateB = new Date(valueB.split('/').reverse().join('-'));
                return sortDirection === 'asc' ? dateA - dateB : dateB - dateA;
            }
    
            if (typeof valueA === 'string') {
                valueA = valueA.toLowerCase();
                valueB = valueB.toLowerCase();
            }
    
            return sortDirection === 'asc'
                ? valueA > valueB ? 1 : -1
                : valueA < valueB ? 1 : -1;
        });
    
        parentRows.forEach(parentRow => {
            sortedData.push(parentRow);
            
            let childRows = this.data.filter(row => !row.parentRow && row.StemId === parentRow.Id);
            sortedData = sortedData.concat(childRows);
        });
    
        this.data = sortedData;
    }

    _convertDate(date) {
        try {
            if(date){
                let day = date.getDate();
                day = day < 10 ? '0' + day : day;
                let month = date.getMonth() + 1;
                month = month < 10 ? '0' + month : month;
                let year = date.getFullYear();
                return year + '-' + month + '-' + day;
            }
            return null;   
        } catch (error) {
            console.error(error)
        }      
      }
}