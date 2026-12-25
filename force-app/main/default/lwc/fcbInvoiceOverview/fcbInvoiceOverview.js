import FORM_FACTOR from '@salesforce/client/formFactor';
import getStems from '@salesforce/apex/InvoiceOverviewController.getStems';
import { LightningElement, track } from 'lwc';
import getQueuePage from '@salesforce/apex/InvoiceOverviewController.getQueuePage';
import getBdnPreview from '@salesforce/apex/InvoiceOverviewController.getBdnPreview';
import sendBdnReminder from '@salesforce/apex/InvoiceOverviewController.sendBdnReminder';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';

export default class FcbInvoiceOverview extends LightningElement {
    rows = []; loading = false; error; tab = 'all'; search = ''; account = ''; expected = ''; actual = ''; due = ''; expanded = '';
    recentOnly = false; recentFrom = ''; desktopSort = 'why'; desktopDirection = 'asc';
    methodology = false; previewOpen = false; previewLoading = false; sending = false; selectedStem = ''; selectedSupplier = ''; preview; supplierOptions = [];
    previewRequest = 0;
    legacy = FORM_FACTOR !== 'Large';
    connectedCallback() { if (this.legacy) this.loadLegacy(); else this.load(); }
    renderedCallback() {
        const dialog = this.template.querySelector('[role="dialog"]');
        if (dialog && dialog !== this.activeDialog) dialog.focus();
        if (!dialog && this.activeDialog) this.opener?.focus();
        this.activeDialog = dialog;
    }
    handleEscape(event) {
        if (event.key === 'Escape') {
            if (this.methodology) this.closeMethod();
            else this.closePreview();
        }
    }
    async load() {
        this.loading = true; this.error = undefined;
        try {
            let afterId = null;
            let recentFrom = '';
            const rows = [];
            const seen = new Set();
            do {
                const page = JSON.parse(await getQueuePage({ afterId }));
                if (!/^\d{4}-\d{2}-\d{2}$/.test(page.recentFrom) || (recentFrom && recentFrom !== page.recentFrom)) {
                    throw new Error('The recent delivery cutoff changed. Refresh the overview.');
                }
                recentFrom = page.recentFrom;
                rows.push(...page.rows);
                afterId = page.nextId;
                if (afterId && seen.has(afterId)) throw new Error('Repeated page cursor');
                if (afterId) seen.add(afterId);
            } while (afterId);
            this.rows = rows;
            this.recentFrom = recentFrom;
        } catch (e) { this.error = e?.body?.message || e.message || 'Unable to load the overview.'; }
        finally { this.loading = false; }
    }
    get filtered() {
        const tokens = this.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
        return this.rows.filter(r => {
            const delivery = r.actual || r.expected;
            if (delivery && delivery < '2026-01-01') return false;
            if (this.recentOnly && (!delivery || !this.recentFrom || delivery < this.recentFrom)) return false;
            if (this.due && (!r.due || r.due < this.due)) return false;
            if (!tokens.length) return true;
            const suppliers = r.suppliers || [];
            const dates = [r.actual, r.expected, r.recordedDue, r.due].filter(Boolean);
            const values = [r.name, r.vessel, r.port, r.buyer, r.term, r.buyerAction, r.supplierAction,
                r.bdn ? 'check BDN' : 'uploaded', r.cancelled ? 'cancelled' : '',
                r.buyerUrgent || r.bdnUrgent ? 'urgent' : '', r.age == null ? '' : `day ${r.age}`,
                r.estimated ? 'estimated est due' : 'due', ...(r.products || []),
                ...suppliers.flatMap(s => [s.name, ...(s.pending || []), ...(s.covered || [])]),
                ...dates, ...dates.map(d => this.date(d))];
            const haystack = values.filter(Boolean).join(' ').toLowerCase();
            return tokens.every(token => haystack.includes(token));
        });
    }
    get headers() {
        return [['urgency', 'Priority / Age'], ['name', 'STEM'], ['delivery', 'Delivery'],
            ['buyer', 'Buyer invoice'], ['bdn', 'Supplier BDNs'], ['why', 'Why it’s here']]
            .map(([id, label]) => ({id, label, sort: this.desktopSort === id ? (this.desktopDirection === 'asc' ? 'ascending' : 'descending') : undefined,
                marker: this.desktopSort === id ? (this.desktopDirection === 'asc' ? ' ↑' : ' ↓') : ''}));
    }
    sortValue(r, key) {
        switch (key) {
            case 'urgency': return r.age == null || r.cancelled ? null : r.age;
            case 'name': return r.name || '';
            case 'delivery': return r.actual || r.expected || '';
            case 'buyer': return r.buyerAction || r.buyer || '';
            case 'bdn': return r.bdn ? (r.bdnUrgent ? 'Urgent · Check BDN' : 'Check BDN') : (r.cancelled ? 'Not required' : 'Uploaded');
            case 'why': return r.recordedDue || r.expected || '';
            default: return '';
        }
    }
    compareRows(a, b) {
        const left = this.sortValue(a, this.desktopSort), right = this.sortValue(b, this.desktopSort);
        const blank = value => value == null || value === '';
        if (blank(left) !== blank(right)) return blank(left) ? 1 : -1;
        const comparison = blank(left) ? 0 : typeof left === 'number' && typeof right === 'number'
            ? left - right : String(left).localeCompare(String(right), undefined, {numeric:true, sensitivity:'base'});
        return (this.desktopDirection === 'asc' ? comparison : -comparison) ||
            String(a.name || '').localeCompare(String(b.name || ''), undefined, {numeric:true, sensitivity:'base'}) || String(a.id).localeCompare(String(b.id));
    }
    handleDesktopSort(e) {
        const key = e.currentTarget.dataset.id;
        this.desktopDirection = this.desktopSort === key && this.desktopDirection === 'asc' ? 'desc' : 'asc';
        this.desktopSort = key;
    }
    handleRecent(e) { this.recentOnly = e.target.checked; }
    get tabs() {
        const rows = this.filtered;
        return [['all','All open',rows.length],['buyer','Buyer invoicing',rows.filter(r => r.buyerAction).length],['bdn','Supplier BDNs',rows.filter(r => r.bdn).length],['supplier','Awaiting supplier invoice',rows.filter(r => r.supplierAction).length]].map(([id,label,count]) => ({id,label,count,css: id === this.tab ? 'active' : ''}));
    }
    get tabRows() {
        return this.filtered.filter(r => this.tab === 'all' || (this.tab === 'buyer' && r.buyerAction)
            || (this.tab === 'bdn' && r.bdn) || (this.tab === 'supplier' && r.supplierAction));
    }
    get visibleRows() {
        return this.tabRows.sort((a, b) => this.compareRows(a, b)).map(r => {
            const suppliers = (r.suppliers || []).map(s => ({...s, key:s.id || 'unknown', pendingText: (s.pending || []).join(', '), coveredText: (s.covered || []).join(', ')}));
            return {...r, suppliers, open: this.expanded === r.id, rowClass: this.expanded === r.id ? 'open' : '', arrow: this.expanded === r.id ? '▾' : '▸', url: '/' + r.id,
                priority: r.cancelled ? '—' : r.age === null || r.age === undefined ? '—' : `${r.buyerUrgent || r.bdnUrgent ? 'Urgent · ' : ''}Day ${r.age}`,
                priorityClass: r.buyerUrgent || r.bdnUrgent ? 'tag late' : 'tag', delivery: r.cancelled ? 'Cancelled' : r.actual ? `Actual ${this.date(r.actual)}` : r.expected ? `Expected ${this.date(r.expected)}` : '—',
                dueText: r.cancelled ? 'Cancellation charges' : r.due ? `${r.estimated ? 'Est. due' : 'Due'} ${this.date(r.due)}` : 'Due date unavailable',
                whyDate: r.recordedDue ? `Due ${this.date(r.recordedDue)}` : r.expected ? `Expected delivery ${this.date(r.expected)}` : 'Date unavailable',
                whyReason: r.buyerAction || r.supplierAction || (r.bdn ? 'Check BDN' : ''),
                bdnText: r.bdn ? (r.bdnUrgent ? 'Urgent · Check BDN' : 'Check BDN') : (r.cancelled ? 'Not required' : 'Uploaded'),
                buyerText: (r.buyerUrgent ? 'Urgent · ' : '') + (r.buyerAction || 'No buyer action'), canChase: r.bdn && suppliers.some(s => s.bdn && s.id)};
        });
    }
    date(value) { const parts = String(value).slice(0,10).split('-'); return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : value; }
    get count() { return this.tabRows.length; }
    get empty() { return !this.loading && !this.error && this.count === 0; }
    handleTab(e) { this.tab = e.currentTarget.dataset.id; }
    handleFilter(e) { this[e.target.name] = e.target.value; }
    toggle(e) { const id = e.currentTarget.dataset.id; this.expanded = this.expanded === id ? '' : id; }
    reset() { this.tab = 'all'; this.search = ''; this.account = ''; this.expected = ''; this.actual = ''; this.due = ''; this.expanded = ''; this.recentOnly = false; this.desktopSort = 'why'; this.desktopDirection = 'asc'; }
    openMethod(e) { this.opener = e.currentTarget; this.methodology = true; } closeMethod() { this.methodology = false; }
    async openPreview(e) {
        this.opener = e.currentTarget; const row = this.rows.find(r => r.id === e.currentTarget.dataset.id); if (!row) return;
        this.selectedStem = row.id; this.supplierOptions = (row.suppliers || []).filter(s => s.bdn && s.id).map(s => ({label:s.name, value:s.id}));
        this.selectedSupplier = this.supplierOptions.length === 1 ? this.supplierOptions[0].value : ''; this.preview = undefined; this.previewOpen = true;
        if (this.selectedSupplier) await this.loadPreview();
    }
    async selectSupplier(e) { this.selectedSupplier = e.detail.value; this.preview = undefined; if (this.selectedSupplier) await this.loadPreview(); }
    async loadPreview() {
        const request = ++this.previewRequest;
        this.previewLoading = true;
        try {
            const preview = await getBdnPreview({ stemId: this.selectedStem, supplierId: this.selectedSupplier });
            if (request === this.previewRequest) this.preview = preview;
        } catch (e) {
            if (request === this.previewRequest) this.toast('Preview unavailable', e?.body?.message || e.message, 'error');
        } finally {
            if (request === this.previewRequest) this.previewLoading = false;
        }
    }
    editPreview(event) {
        this.preview = { ...this.preview, [event.target.name]: event.target.value };
    }
    closePreview() {
        if (this.sending) return;
        this.previewRequest++;
        this.previewOpen = false;
        this.previewLoading = false;
        this.preview = undefined;
    }
    async send() {
        if (!this.preview || this.sending) return;
        const fields = [...this.template.querySelectorAll('[data-draft-field]')];
        const valid = fields.map(field => {
            field.reportValidity();
            return field.checkValidity();
        }).every(Boolean);
        if (!valid) return;

        this.sending = true;
        try {
            await sendBdnReminder({ stemId: this.selectedStem, supplierId: this.selectedSupplier, ...this.preview });
            this.previewOpen = false;
            this.preview = undefined;
            this.toast('Reminder sent', 'The BDN reminder was sent.', 'success');
        } catch (e) {
            this.toast('Reminder not sent', e?.body?.message || e.message, 'error');
        } finally {
            this.sending = false;
        }
    }
    toast(title, message, variant) { this.dispatchEvent(new ShowToastEvent({title,message,variant})); }

    // Retain the existing tablet and phone workflow.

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

    loadLegacy() {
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
