import { api, LightningElement } from 'lwc';
import userId from '@salesforce/user/Id';
import reviewInvoiceApplication from '@salesforce/apex/FcosTradeCashService.reviewInvoiceApplication';
import recordInvoiceApplication from '@salesforce/apex/FcosTradeCashService.recordInvoiceApplication';

export default class FcosTradeInvoiceCashActions extends LightningElement {
    @api stemId;
    @api invoiceId;
    @api currencyCode;
    @api direction;
    @api events = [];
    @api cashLines = [];
    eventId;
    reversalId;
    nativeAmount;
    review;
    pending;
    busy = false;
    error;
    recoveryUnavailable = false;

    get key() {
        return `fcos:cash-application-v2:${userId}:${this.stemId}:${this.invoiceId}`;
    }

    connectedCallback() {
        try {
            const saved = sessionStorage.getItem(this.key);
            if (saved == null) return;
            const pending = JSON.parse(saved);
            if (pending.stemId !== this.stemId || pending.invoiceId !== this.invoiceId
                || !/^[0-9a-f-]{36}$/.test(pending.operationKey)
                || !/^[0-9a-f]{64}$/.test(pending.reviewedFingerprint)) {
                throw new Error('The saved recovery request is invalid.');
            }
            this.pending = pending;
            this.eventId = pending.eventId;
            this.reversalId = pending.allocationId;
            this.nativeAmount = pending.nativeAmount;
        } catch (error) {
            this.error = error.message;
            this.recoveryUnavailable = true;
        }
    }

    get eventOptions() {
        return this.events.filter(row => row.direction === this.direction && row.currencyCode === this.currencyCode)
            .map(row => ({ value: row.eventId, label: `${row.paymentDate} · ${row.currencyCode} ${row.nativeAmount}` }));
    }

    get reversalOptions() {
        return this.cashLines.map(row => ({ value: row.allocationId, label: `${row.cashDate} · ${this.currencyCode} ${row.nativeAmount}` }));
    }

    get controlsLocked() { return this.busy || Boolean(this.pending) || this.recoveryUnavailable; }

    get amountLocked() { return this.controlsLocked || Boolean(this.reversalId); }

    get reviewDisabled() {
        return this.controlsLocked || !this.eventId || (!this.reversalId && !(Number(this.nativeAmount) > 0));
    }

    get recordDisabled() { return this.busy || this.recoveryUnavailable || (!this.review?.fingerprint && !this.pending); }

    get actionLabel() {
        if (this.pending) return 'Recover reviewed application';
        return this.reversalId ? 'Record reversal' : 'Apply cash';
    }

    changeEvent(event) {
        this.eventId = event.detail.value;
        this.reversalId = undefined;
        this.review = undefined;
    }

    changeAmount(event) {
        this.nativeAmount = event.detail.value;
        this.review = undefined;
    }

    changeReversal(event) {
        this.reversalId = event.detail.value;
        this.eventId = this.cashLines.find(row => row.allocationId === this.reversalId)?.eventId;
        this.nativeAmount = undefined;
        this.review = undefined;
    }

    application() {
        return {
            stemId: this.stemId, invoiceId: this.invoiceId, eventId: this.eventId,
            allocationId: this.reversalId || null, nativeAmount: this.reversalId ? null : this.nativeAmount,
        };
    }

    async preview() {
        if (this.reviewDisabled) return;
        this.busy = true;
        this.error = undefined;
        this.review = undefined;
        try {
            this.review = await reviewInvoiceApplication(this.application());
        } catch (error) {
            this.error = error?.body?.message || error.message;
        } finally {
            this.busy = false;
        }
    }

    async record() {
        if (this.recordDisabled) return;
        const storageKey = this.key;
        this.busy = true;
        this.error = undefined;
        try {
            if (!this.pending) {
                const pending = { ...this.application(), reviewedFingerprint: this.review.fingerprint,
                    operationKey: globalThis.crypto.randomUUID() };
                sessionStorage.setItem(storageKey, JSON.stringify(pending));
                this.pending = pending;
            }
            const outcome = await recordInvoiceApplication(this.pending);
            if (outcome?.state === 'review_required') {
                sessionStorage.removeItem(storageKey);
                this.pending = undefined;
                this.review = undefined;
                this.error = outcome.message;
                return;
            }
            if (outcome?.state !== 'recorded' || !outcome.id) throw new Error('Use recovery to check the original application.');
            sessionStorage.removeItem(storageKey);
            this.pending = undefined;
            this.review = undefined;
            this.eventId = undefined;
            this.reversalId = undefined;
            this.nativeAmount = undefined;
            this.dispatchEvent(new CustomEvent('applicationsaved'));
        } catch (error) {
            this.error = error?.body?.message || error.message;
        } finally {
            this.busy = false;
        }
    }
}
