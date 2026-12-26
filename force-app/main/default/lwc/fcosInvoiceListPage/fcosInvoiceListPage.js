import { LightningElement, api, wire } from 'lwc';
import { gql, graphql } from 'lightning/graphql';

const BUYER_LINES = gql`
    query BuyerInvoiceLines($invoice: ID!, $after: String) {
        uiapi {
            query {
                lines: STEM_Line_Item__c(
                    first: 25
                    after: $after
                    where: { Buyer_Invoice__c: { eq: $invoice } }
                    orderBy: { Id: { order: ASC } }
                ) {
                    edges { node { Id Name { value } Buyer_Invoice__c { value } } }
                    pageInfo { hasNextPage endCursor }
                }
            }
        }
    }
`;
const BUYER_COSTS = gql`
    query BuyerInvoiceCosts($invoice: ID!, $after: String) {
        uiapi {
            query {
                costs: STEM_Extra_Cost__c(
                    first: 25
                    after: $after
                    where: { Buyer_Invoice__c: { eq: $invoice } }
                    orderBy: { Id: { order: ASC } }
                ) {
                    edges { node { Id Name { value } Buyer_Invoice__c { value } } }
                    pageInfo { hasNextPage endCursor }
                }
            }
        }
    }
`;
const SUPPLIER_LINES = gql`
    query SupplierInvoiceLines($invoice: ID!, $after: String) {
        uiapi {
            query {
                lines: STEM_Line_Item__c(
                    first: 25
                    after: $after
                    where: { Supplier_Invoice__c: { eq: $invoice } }
                    orderBy: { Id: { order: ASC } }
                ) {
                    edges { node { Id Name { value } Supplier_Invoice__c { value } } }
                    pageInfo { hasNextPage endCursor }
                }
            }
        }
    }
`;
const SUPPLIER_COSTS = gql`
    query SupplierInvoiceCosts($invoice: ID!, $after: String) {
        uiapi {
            query {
                costs: STEM_Extra_Cost__c(
                    first: 25
                    after: $after
                    where: { Supplier_Invoice__c: { eq: $invoice } }
                    orderBy: { Id: { order: ASC } }
                ) {
                    edges { node { Id Name { value } Supplier_Invoice__c { value } } }
                    pageInfo { hasNextPage endCursor }
                }
            }
        }
    }
`;
const QUERIES = Object.freeze({ BUYER_LINES, BUYER_COSTS, SUPPLIER_LINES, SUPPLIER_COSTS });

export default class FcosInvoiceListPage extends LightningElement {
    @api request;
    pending;
    mounted = false;
    get query() {
        const kind = this.request?.queryKind;
        return Object.hasOwn(QUERIES, kind) ? QUERIES[kind] : undefined;
    }

    get variables() {
        return this.query ? { invoice: this.request.invoice, after: this.request.after } : undefined;
    }

    connectedCallback() {
        this.mounted = true;
        Promise.resolve().then(() => {
            const detail = this.pending;
            this.pending = undefined;
            if (detail && this.mounted && detail.key === this.request?.key) this.deliver(detail);
        });
    }

    disconnectedCallback() {
        this.mounted = false;
        this.pending = undefined;
    }

    @wire(graphql, { query: '$query', variables: '$variables' })
    receive(payload) {
        const key = this.request?.key;
        if (key === undefined || (!payload?.data && !payload?.errors?.length)) return;
        const detail = { key, payload };
        if (this.mounted) this.deliver(detail);
        else this.pending = detail;
    }

    deliver(detail) {
        this.dispatchEvent(new CustomEvent('pageread', { detail }));
    }
}
