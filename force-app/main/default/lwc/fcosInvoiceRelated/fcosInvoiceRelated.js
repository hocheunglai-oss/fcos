import { LightningElement, api } from 'lwc';

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/.test(value);

export default class FcosInvoiceRelated extends LightningElement {
    invoice;
    parentObject;
    kind;
    cursor = null;
    nextCursor;
    visitedCursors = new Set();
    priorRowIds = new Set();
    rows = [];
    loading = true;
    failed = false;
    pageRequests = [];
    requestSequence = 0;
    pendingTimer;

    @api
    get objectApiName() { return this.parentObject; }
    set objectApiName(value) {
        if (this.parentObject === value) return;
        this.parentObject = value;
        this.reset(null);
    }

    @api
    get recordId() { return this.invoice; }
    set recordId(value) {
        if (this.invoice === value) return;
        this.invoice = value;
        this.reset(null);
    }

    @api
    get listType() { return this.kind; }
    set listType(value) {
        if (this.kind === value) return;
        this.kind = value;
        this.reset(null);
    }

    get query() {
        if (!validId(this.invoice)) return undefined;
        if (this.parentObject === 'Invoice__c') {
            if (this.kind === 'Lines') return 'BUYER_LINES';
            if (this.kind === 'Costs') return 'BUYER_COSTS';
        }
        if (this.parentObject === 'Supplier_Invoice__c') {
            if (this.kind === 'Lines') return 'SUPPLIER_LINES';
            if (this.kind === 'Costs') return 'SUPPLIER_COSTS';
        }
        return undefined;
    }

    get title() { return this.kind === 'Costs' ? 'STEM Extra Costs' : 'STEM Line Items'; }
    get hasRows() { return this.rows.length > 0; }
    pilotPhase = 'waiting for record context';
    get pilotDiagnostic() { return `FCOS pilot runtime diagnostic 2 · ${this.pilotPhase}`; }

    mounted = false;

    connectedCallback() {
        this.mounted = true;
        this.startDeadline();
    }

    disconnectedCallback() {
        this.mounted = false;
        this.clearDeadline();
    }

    clearDeadline() {
        clearTimeout(this.pendingTimer);
        this.pendingTimer = undefined;
    }

    startDeadline() {
        this.clearDeadline();
        const key = this.pageRequests[0]?.key;
        if (!this.mounted || !this.loading) return;
        this.pilotPhase = key === undefined ? 'waiting for record context' : 'request created; deadline armed';
        this.pendingTimer = setTimeout(() => {
            if (this.pageRequests[0]?.key !== key || !this.loading) return;
            this.pageRequests = [];
            this.loading = false;
            this.failed = true;
            this.pilotPhase = key === undefined ? 'record context timed out' : 'request timed out';
        }, 12000);
    }

    reset(cursor) {
        this.clearDeadline();
        if (cursor === null) {
            this.visitedCursors.clear();
            this.priorRowIds.clear();
        } else {
            this.visitedCursors.add(cursor);
            // A wire refresh may repeat the current page. Only remember rows when leaving it.
            for (const row of this.rows) this.priorRowIds.add(row.id.slice(0, 15));
        }
        this.cursor = cursor;
        this.nextCursor = null;
        this.rows = [];
        const query = this.query;
        this.failed = !query;
        this.loading = !this.failed;
        this.pageRequests = query
            ? [{ key: ++this.requestSequence, queryKind: query, invoice: this.invoice, after: this.cursor }]
            : [];
        this.pilotPhase = query ? 'request created' : 'record context incomplete';
        this.startDeadline();
    }

    acceptPage({ detail: { key, payload } }) {
        if (key !== this.pageRequests[0]?.key || (!payload?.data && !payload?.errors?.length)) return;
        try {
            this.receive(payload);
            this.pilotPhase = this.failed ? 'response rejected' : 'response accepted';
        } catch {
            this.rows = [];
            this.nextCursor = null;
            this.loading = false;
            this.failed = true;
            this.pilotPhase = 'response processing failed';
        } finally {
            this.clearDeadline();
        }
    }

    receive({ data, errors }) {
        if (!data && !errors?.length) return;
        const records = data?.uiapi?.query;
        const page = this.kind === 'Lines' ? records?.lines : records?.costs;
        const info = page?.pageInfo;
        const seen = new Set();
        const valid = this.query && !errors?.length && Array.isArray(page?.edges)
            && page.edges.length <= 25
            && (this.cursor === null || page.edges.length > 0)
            && typeof info?.hasNextPage === 'boolean'
            && (!info.hasNextPage || (page.edges.length > 0 && typeof info.endCursor === 'string' && info.endCursor.trim() && !this.visitedCursors.has(info.endCursor)))
            && page.edges.every(edge => {
                const node = edge?.node;
                const parent = this.parentObject === 'Invoice__c'
                    ? node?.Buyer_Invoice__c?.value : node?.Supplier_Invoice__c?.value;
                if (!validId(parent) || parent.slice(0, 15) !== this.invoice.slice(0, 15)
                    || !validId(node.Id) || typeof node.Name?.value !== 'string' || !node.Name.value.trim()) return false;
                const key = node.Id.slice(0, 15);
                if (seen.has(key) || this.priorRowIds.has(key)) return false;
                seen.add(key);
                return true;
            });
        this.loading = false;
        this.failed = !valid;
        this.rows = valid ? page.edges.map(({ node }) => ({ id: node.Id, name: node.Name.value })) : [];
        this.nextCursor = valid && info.hasNextPage ? info.endCursor : null;
    }

    firstPage() { this.reset(null); }
    nextPage() { if (this.nextCursor) this.reset(this.nextCursor); }
}
