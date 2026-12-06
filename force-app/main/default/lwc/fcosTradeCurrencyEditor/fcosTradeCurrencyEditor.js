import { api, LightningElement } from 'lwc';
import preview from '@salesforce/apex/FcosTradeCurrencyController.preview';
import previewCurrency from '@salesforce/apex/FcosTradeCurrencyController.previewCurrency';
import saveDraft from '@salesforce/apex/FcosTradeCurrencyController.saveDraft';
import previewFixture from '@salesforce/apex/FcosTradeCurrencyController.previewFixture';
import saveFixture from '@salesforce/apex/FcosTradeCurrencyController.saveFixture';
import previewAmendmentRate from '@salesforce/apex/FcosTradeCurrencyController.previewAmendmentRate';
import amendCurrency from '@salesforce/apex/FcosTradeCurrencyController.amendCurrency';
import canAmendCurrency from '@salesforce/customPermission/Fcos_Trading_FX_Amend';
import FORM_FACTOR from '@salesforce/client/formFactor';
import previewOfferEditor from '@salesforce/apex/FcosTradeCurrencyController.previewOfferEditor';
import reviewOfferV2 from '@salesforce/apex/FcosTradeCurrencyController.reviewOfferV2';
import confirmOfferV2 from '@salesforce/apex/FcosTradeCurrencyController.confirmOfferV2';
import previewBidStemEditor from '@salesforce/apex/FcosTradeCurrencyController.previewBidStemEditor';
import reviewBidStemV2 from '@salesforce/apex/FcosTradeCurrencyController.reviewBidStemV2';
import confirmBidStemV2 from '@salesforce/apex/FcosTradeCurrencyController.confirmBidStemV2';

const CURRENCY_OPTIONS = [
    { label: 'USD', value: 'USD' },
    { label: 'HKD', value: 'HKD' },
];

const AMENDMENT_PRICE_SCALE = 8;
const UNIT_PRICE_PATTERN = /^[0-9]{1,10}(\.[0-9]{1,8})?$/u;
const CHARGE_PATTERN = /^-?[0-9]{1,12}(\.[0-9]{1,6})?$/u;
const STEM_REVIEW_DELAY = 400;
// Lightning Locker can hide the global BigInt constructor. Keep exact arithmetic using literals.
const DECIMAL_DIGITS = [0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n];

function decimalInteger(digits) {
    let integer = 0n;
    for (const digit of digits) {
        integer = integer * 10n + DECIMAL_DIGITS[digit];
    }
    return integer;
}

function powerOfTen(scale) {
    return 10n ** decimalInteger(String(scale));
}

function decimalParts(value) {
    const raw = String(value ?? '').trim();
    if (!/^\d+(?:\.\d+)?$/.test(raw)) return null;
    const [whole, fraction = ''] = raw.split('.');
    if (fraction.length > 16) return null;
    return {
        integer: decimalInteger(whole + fraction),
        scale: fraction.length,
    };
}

function formatScaled(integer, scale) {
    const text = integer.toString().padStart(scale + 1, '0');
    const whole = scale === 0 ? text : text.slice(0, -scale);
    const fraction = scale === 0 ? '' : text.slice(-scale).replace(/0+$/, '');
    return fraction ? `${whole}.${fraction}` : whole;
}

function roundDivision(numerator, denominator) {
    return (numerator + denominator / 2n) / denominator;
}

function multiplyDecimal(left, right) {
    const a = decimalParts(left);
    const b = decimalParts(right);
    if (!a || !b) return '';
    const scale = a.scale + b.scale;
    let integer = a.integer * b.integer;
    if (scale > AMENDMENT_PRICE_SCALE) {
        integer = roundDivision(integer, powerOfTen(scale - AMENDMENT_PRICE_SCALE));
    } else if (scale < AMENDMENT_PRICE_SCALE) {
        integer *= powerOfTen(AMENDMENT_PRICE_SCALE - scale);
    }
    return formatScaled(integer, AMENDMENT_PRICE_SCALE);
}

function divideDecimal(left, right) {
    const a = decimalParts(left);
    const b = decimalParts(right);
    if (!a || !b || b.integer === 0n) return '';
    const numerator = a.integer * powerOfTen(b.scale + AMENDMENT_PRICE_SCALE);
    const denominator = b.integer * powerOfTen(a.scale);
    return formatScaled(roundDivision(numerator, denominator), AMENDMENT_PRICE_SCALE);
}

function errorMessage(error) {
    return error?.body?.message || error?.message || 'The trading currency review could not be completed. Refresh and try again.';
}

export default class FcosTradeCurrencyEditor extends LightningElement {
    _recordId;
    _direction;
    _fixtureId;
    isLifecycleConnected = false;
    scopeVersion = 0;
    reviewScheduled = false;
    review;
    currency;
    nativeUnitPrice;
    error;
    isLoading = false;
    isSaving = false;
    requestVersion = 0;
    lastReviewKey;
    amendmentRate;
    amendmentOriginalReview;
    amendmentCurrency;
    amendmentNativeUnitPrice;
    amendmentReason = '';
    isAmending = false;
    v2Scope;
    v2Open = false;
    v2Currency = 'USD';
    v2Rows = [];
    v2Review;
    v2Error;
    v2Version = 0;
    v2Reviewing = false;
    v2Saving = false;

    @api
    v2OfferHost = false;

    @api
    v2TradeHost = false;

    @api
    compactStemPricing = false;

    @api
    normalPriceSave = false;

    get useNormalPriceSave() {
        return this.normalPriceSave && Boolean(this.v2Actions);
    }

    @api
    get hasFormPriceDraft() {
        return Boolean(this.useNormalPriceSave && this.canStartV2 &&
            (this.v2Currency !== 'USD' || (this.v2Open && this.v2TermsEdited)));
    }

    emitFormPriceDraft() {
        if (this.useNormalPriceSave) {
            this.dispatchEvent(new CustomEvent('formpricedraft', {
                detail: { recordId: this.recordId, direction: this.direction, pending: this.hasFormPriceDraft },
            }));
        }
    }

    @api
    displayedPriceDraft() {
        if (!this.hasFormPriceDraft) return null;
        if (this.v2ReviewDisabled || !this.v2Review?.fingerprint) {
            throw new Error('Wait for the USD estimate for each selected currency before saving.');
        }
        return { ...this.v2Arguments(), reviewedFingerprint: this.v2Review.fingerprint };
    }

    @api
    async refreshDisplayedPrice() {
        if (!this.hasFormPriceDraft) return;
        const previous = this.v2Review;
        this.invalidateV2Review();
        await this.handleReviewV2();
        if (!this.v2Review && this.v2Error) {
            await this.readV2ConfirmationStatus({ recordId: this.recordId, direction: this.direction });
        } else if (previous && this.v2Review && previous.fingerprint !== this.v2Review.fingerprint) {
            const oldRate = previous.rate || '1';
            const newRate = this.v2Review.rate || '1';
            this.v2Error = oldRate === newRate
                ? 'Line details changed. Check the refreshed USD estimates before saving.'
                : `The approved rate changed from ${oldRate} to ${newRate}. Check the refreshed USD estimates before saving.`;
        }
    }

    @api
    legacyBlocked = false;

    @api
    get recordId() {
        return this._recordId;
    }
    set recordId(value) {
        if (this._recordId === value) return;
        this._recordId = value;
        this.handleScopeChange();
    }

    @api
    get direction() {
        return this._direction;
    }
    set direction(value) {
        if (this._direction === value) return;
        this._direction = value;
        this.handleScopeChange();
    }

    @api
    get fixtureId() {
        return this._fixtureId;
    }
    set fixtureId(value) {
        if (this._fixtureId === value) return;
        this._fixtureId = value;
        this.handleScopeChange();
    }

    get fixtureMode() {
        return this.fixtureId !== undefined && this.fixtureId !== null;
    }

    handleScopeChange() {
        this.scopeVersion += 1;
        this.requestVersion += 1;
        this.lastReviewKey = undefined;
        this.error = undefined;
        this.isLoading = false;
        this.applyReview(undefined);
        this.applyV2Scope(undefined);
        this.cancelAmendment();
        this.scheduleReview();
    }

    scheduleReview() {
        if (this.reviewScheduled) return;
        this.reviewScheduled = true;
        Promise.resolve().then(() => {
            this.reviewScheduled = false;
            if (this.isLifecycleConnected) return this.refreshReview();
            return undefined;
        });
    }

    connectedCallback() {
        this.isLifecycleConnected = true;
        this.scheduleReview();
    }

    disconnectedCallback() {
        this.isLifecycleConnected = false;
        this.scopeVersion += 1;
        this.requestVersion += 1;
        this.invalidateV2Review();
        this.isLoading = false;
    }

    get currencyOptions() {
        return CURRENCY_OPTIONS;
    }

    get showEditor() {
        return this.review?.enabled === true && this.review?.hongKong === true;
    }

    get isConfirmed() {
        return Boolean(this.review?.confirmedAt);
    }

    get requiresConfirmation() {
        return this.review?.needsConfirmation === true;
    }

    get controlsDisabled() {
        return this.isLoading || this.isSaving || this.legacyBlocked || this.v2Saving;
    }

    get currencyDisabled() {
        return this.controlsDisabled || this.isConfirmed;
    }

    get canAmend() {
        return !this.fixtureMode && Boolean(canAmendCurrency) && this.isConfirmed;
    }

    get amendmentVisible() {
        return this.isAmending;
    }

    get amendmentControlsDisabled() {
        return this.controlsDisabled || !this.amendmentRate;
    }

    get amendmentRateLabel() {
        return this.amendmentRate?.usdHkdRate == null
            ? 'Loading current amendment rate'
            : `${this.amendmentRate.usdHkdRate} HKD per USD`;
    }

    get amendmentNativePriceLabel() {
        return `${this.amendmentCurrency || 'USD'} amended unit price`;
    }

    get sideLabel() {
        return this.direction === 'Buy' ? 'Supplier / payable side' : 'Buyer / receivable side';
    }

    get nativePriceLabel() {
        return `${this.currency || 'USD'} unit price`;
    }

    get rateLabel() {
        return this.review?.rate == null ? 'Rate unavailable' : `${this.review.rate} HKD per USD`;
    }

    get rateStatus() {
        if (this.isConfirmed) return `Locked on ${this.review.confirmedAt}`;
        return this.review?.rateId ? `Review rate ${this.review.rateId}` : 'USD side';
    }

    applyReview(reviewResult) {
        this.review = reviewResult;
        this.currency = reviewResult?.currencyCode || 'USD';
        this.nativeUnitPrice = reviewResult?.nativeUnitPrice == null ? '' : String(reviewResult.nativeUnitPrice);
    }

    get v2Actions() {
        if ((!this.v2OfferHost && !this.v2TradeHost) || this.fixtureMode || FORM_FACTOR !== 'Large') return undefined;
        if (this.v2OfferHost === true) return { preview: previewOfferEditor, review: reviewOfferV2, confirm: confirmOfferV2 };
        if (this.v2TradeHost === true) return { preview: previewBidStemEditor, review: reviewBidStemV2, confirm: confirmBidStemV2 };
        return undefined;
    }

    get showV2Panel() {
        return this.v2Scope?.confirmedV2 === true || this.canStartV2;
    }

    get useCompactStemPricing() {
        return this.compactStemPricing && this.v2TradeHost && !this.fixtureMode && FORM_FACTOR === 'Large';
    }

    get showCompactUsdPrice() {
        return !this.v2Confirmed && (!this.canStartV2 || this.v2Currency === 'USD');
    }

    get showSeparatePriceConfirmation() {
        return !this.useNormalPriceSave;
    }

    get compactConfirmLabel() {
        return this.direction === 'Buy' ? 'Confirm buy price' : 'Confirm sell price';
    }

    get compactSideCurrencyLabel() {
        return this.direction === 'Buy' ? 'Buy currency' : 'Sell currency';
    }

    get compactPriceLabel() {
        return this.direction === 'Buy' ? 'Unit buy price' : 'Unit sell price';
    }

    get canStartV2() {
        return this.v2Scope?.entryAllowed === true && !this.v2Scope.amendmentRequired;
    }

    get v2Confirmed() {
        return this.v2Scope?.confirmedV2 === true;
    }

    get v2CurrencyOptions() {
        return (this.v2Scope?.allowedCurrencies || []).map(value => ({ label: value, value }));
    }

    get hasRelatedPricingRows() {
        return this.v2Rows.length > 1;
    }

    get v2DisplayRows() {
        return this.v2Rows.map((row, index) => ({
            ...row,
            label: row.rowId === this.recordId ? 'Selected line' : `Related line ${index + 1}`,
            usdReview: this.v2Review?.usdPricesById?.[row.rowId],
        }));
    }

    get v2ControlsDisabled() {
        return this.isLoading || this.isSaving || this.v2Saving;
    }

    get v2ReviewDisabled() {
        return this.v2ControlsDisabled || this.v2Reviewing;
    }

    get v2ConfirmDisabled() {
        return this.v2ReviewDisabled || !this.v2Review;
    }

    get v2RateLabel() {
        return this.v2Review?.pair ? `${this.v2Review.pair} ${this.v2Review.rate}` : 'USD';
    }

    applyV2Scope(scope) {
        this.v2TermsEdited = false;
        this.v2Scope = scope;
        this.v2Open = false;
        this.v2Currency = scope?.confirmedV2 ? scope.nativeCurrencyCode : 'USD';
        this.v2Rows = scope?.rows || [];
        this.v2Error = undefined;
        this.invalidateV2Review();
    }

    invalidateV2Review() {
        if (this.stemReviewTimer !== undefined) clearTimeout(this.stemReviewTimer);
        this.stemReviewTimer = undefined;
        this.v2Version += 1;
        this.v2Review = undefined;
        this.v2Reviewing = false;
    }

    handleOpenV2() {
        this.v2Open = true;
    }

    handleV2Currency(event) {
        event.stopPropagation();
        this.v2TermsEdited = false;
        this.v2Currency = event.detail.value;
        const dollars = this.v2Currency === 'USD';
        this.v2Rows = this.v2Scope.rows.map(row => ({
            ...row,
            unitPrice: dollars ? row.usdUnitPrice : null,
            minimum: dollars ? row.usdMinimum : null,
            lumpSum: dollars ? row.usdLumpSum : null,
        }));
        this.v2Error = undefined;
        this.invalidateV2Review();
        if (this.useCompactStemPricing) {
            this.dispatchEvent(new CustomEvent('v2currencyselection', {
                detail: { recordId: this.recordId, direction: this.direction, currency: this.v2Currency },
            }));
        }
        this.emitFormPriceDraft();
        if (this.useCompactStemPricing || this.useNormalPriceSave) this.scheduleStemReview();
    }

    handleV2Price(event) {
        event.stopPropagation();
        this.v2TermsEdited = true;
        const { rowId, term } = event.target.dataset;
        this.v2Rows = this.v2Rows.map(row => row.rowId === rowId ? { ...row, [term]: event.target.value } : row);
        this.v2Error = undefined;
        this.invalidateV2Review();
        this.emitFormPriceDraft();
        if (this.useCompactStemPricing || this.useNormalPriceSave) this.scheduleStemReview();
    }

    scheduleStemReview() {
        if (!this.canStartV2 || (this.v2Currency === 'USD' && !this.hasFormPriceDraft) || !this.v2Rows.length) return;
        const term = value => String(value ?? '').trim();
        const valid = this.v2Rows.every(row => {
            const unit = term(row.unitPrice);
            const minimum = term(row.minimum);
            const lumpSum = term(row.lumpSum);
            return (row.fixedCharge || !!unit) && (!unit || UNIT_PRICE_PATTERN.test(unit))
                && (!minimum || CHARGE_PATTERN.test(minimum))
                && (!lumpSum || CHARGE_PATTERN.test(lumpSum))
                && (!row.fixedCharge || !!lumpSum)
                && (row.supportsCharges || (!minimum && !lumpSum));
        });
        if (!valid) return;
        this.stemReviewTimer = setTimeout(() => {
            this.stemReviewTimer = undefined;
            this.handleReviewV2();
        }, STEM_REVIEW_DELAY);
    }

    v2Arguments() {
        const clean = value => value == null || value.trim() === '' ? null : value.trim();
        const exactTerms = this.v2Rows.map(({ rowId, unitPrice, minimum, lumpSum }) => ({
            rowId, unitPrice: clean(unitPrice), minimum: clean(minimum), lumpSum: clean(lumpSum),
        }));
        return { recordId: this.recordId, direction: this.direction, currencyCode: this.v2Currency, termsJson: JSON.stringify(exactTerms) };
    }

    async handleReviewV2() {
        if (!this.canStartV2 || this.v2ReviewDisabled) return;
        const version = ++this.v2Version;
        this.v2Reviewing = true;
        this.v2Error = undefined;
        this.v2Review = undefined;
        try {
            const result = JSON.parse(await this.v2Actions.review(this.v2Arguments()));
            if (version === this.v2Version) this.v2Review = result;
        } catch (error) {
            if (version === this.v2Version) this.v2Error = errorMessage(error);
        } finally {
            if (version === this.v2Version) this.v2Reviewing = false;
        }
    }

    emitV2Phase(phase, scope, cancelable = false) {
        return this.dispatchEvent(new CustomEvent('v2priceconfirmation', {
            detail: { ...scope, phase }, bubbles: true, composed: true, cancelable,
        }));
    }

    async handleConfirmV2() {
        if (!this.canStartV2 || this.v2ConfirmDisabled) return;
        const request = this.v2Arguments();
        const scope = { recordId: request.recordId, direction: request.direction };
        const version = this.v2Version;
        if (!this.emitV2Phase('before', scope, true)) {
            this.v2Error = 'Save or reopen the form before confirming its pricing.';
            return;
        }
        this.v2Saving = true;
        this.v2Error = undefined;
        const reviewed = this.v2Review;
        try {
            const result = JSON.parse(await this.v2Actions.confirm({ ...request, reviewedFingerprint: reviewed.fingerprint }));
            if (result.recordId !== scope.recordId || result.direction !== scope.direction || !result.sideId) {
                throw new Error('The confirmation response did not match this side.');
            }
            this.emitV2Phase('committed', scope);
            if (version === this.v2Version) {
                this.invalidateV2Review();
                this.v2Scope = { ...this.v2Scope, confirmedV2: true, entryAllowed: false, nativeCurrencyCode: this.v2Currency,
                    valuationDate: reviewed.valuationDate };
            }
        } catch (error) {
            if (version === this.v2Version) {
                this.invalidateV2Review();
                this.v2Error = errorMessage(error);
                await this.readV2ConfirmationStatus(scope);
            }
        } finally {
            this.v2Saving = false;
            this.emitV2Phase('finished', scope);
        }
    }

    async readV2ConfirmationStatus(scope) {
        try {
            const current = JSON.parse(await this.v2Actions.preview(scope));
            if (this.recordId !== scope.recordId || this.direction !== scope.direction || !current.v2?.confirmedV2) return;
            this.applyReview(undefined);
            this.applyV2Scope(current.v2);
            this.v2Error = 'The trading side is confirmed. Reopen the form to review the saved prices.';
            this.emitV2Phase('existing', scope);
        } catch {
            // Preserve the original confirmation error and require another review.
        }
    }

    async refreshReview({ keepError = false } = {}) {
        if (!this.recordId || !this.direction) return;
        const version = ++this.requestVersion;
        this.isLoading = true;
        if (!keepError) this.error = undefined;
        try {
            const args = { recordId: this.recordId, direction: this.direction };
            const actions = this.v2Actions;
            const tradeResult = actions ? JSON.parse(await actions.preview(args)) : undefined;
            const reviewResult = tradeResult ? tradeResult.legacy : this.fixtureMode
                ? await previewFixture({ ...args, fixtureId: this.fixtureId, currencyCode: null })
                : await preview(args);
            if (version === this.requestVersion) {
                this.applyReview(reviewResult);
                if (tradeResult) this.applyV2Scope(tradeResult.v2);
                if (tradeResult?.v2?.confirmedV2) this.emitV2Phase('existing', args);
                else this.emitCurrencyReview(reviewResult);
            }
        } catch (error) {
            if (version === this.requestVersion) this.error = errorMessage(error);
        } finally {
            if (version === this.requestVersion) this.isLoading = false;
        }
    }

    async handleCurrencyChange(event) {
        const currency = event.detail.value;
        const version = ++this.requestVersion;
        this.isLoading = true;
        this.error = undefined;
        try {
            const args = { recordId: this.recordId, direction: this.direction, currencyCode: currency };
            const reviewResult = this.fixtureMode
                ? await previewFixture({ ...args, fixtureId: this.fixtureId })
                : await previewCurrency(args);
            if (version === this.requestVersion) this.applyReview(reviewResult);
        } catch (error) {
            if (version === this.requestVersion) {
                this.error = errorMessage(error);
                await this.refreshReview({ keepError: true });
            }
        } finally {
            if (version === this.requestVersion) this.isLoading = false;
        }
    }

    handleNativePriceChange(event) {
        this.nativeUnitPrice = event.target.value;
    }

    emitCurrencyReview(reviewResult) {
        const key = `${this.recordId}:${this.direction}:${reviewResult?.fingerprint || ''}`;
        if (this.lastReviewKey === key) return;
        this.lastReviewKey = key;
        this.dispatchEvent(new CustomEvent('currencyreview', {
            detail: { recordId: this.recordId, direction: this.direction, review: reviewResult },
            bubbles: true,
            composed: true,
        }));
    }

    async save(confirmSide) {
        const input = this.template.querySelector('[data-id="native-price"]');
        if (!input?.checkValidity()) {
            input?.reportValidity();
            return;
        }
        const { recordId, direction, scopeVersion } = this;
        if (!recordId || !direction || this.controlsDisabled) return;
        this.isSaving = true;
        this.error = undefined;
        try {
            const args = {
                recordId,
                direction,
                currencyCode: this.currency,
                nativeUnitPrice: this.nativeUnitPrice,
                reviewedFingerprint: this.review?.fingerprint,
                reviewedRateId: this.review?.rateId,
                confirmSide,
            };
            const reviewResult = this.fixtureMode
                ? await saveFixture({ ...args, fixtureId: this.fixtureId })
                : await saveDraft(args);
            if (this.scopeVersion !== scopeVersion || this.recordId !== recordId || this.direction !== direction) return;
            this.applyReview(reviewResult);
            if (this.v2Scope) this.applyV2Scope(undefined);
            this.dispatchEvent(new CustomEvent('currencychange', {
                detail: { recordId, direction, review: reviewResult },
                bubbles: true,
                composed: true,
            }));
        } catch (error) {
            if (this.scopeVersion !== scopeVersion || this.recordId !== recordId || this.direction !== direction) return;
            this.error = errorMessage(error);
            await this.refreshReview({ keepError: true });
        } finally {
            this.isSaving = false;
        }
    }

    handleSaveDraft() {
        return this.save(false);
    }

    handleConfirm() {
        return this.save(true);
    }

    originalUsdUnitPrice() {
        if (this.amendmentOriginalReview?.currencyCode === 'HKD') {
            return divideDecimal(this.amendmentOriginalReview.nativeUnitPrice, this.amendmentOriginalReview.rate);
        }
        return String(this.amendmentOriginalReview?.nativeUnitPrice ?? '');
    }

    async handleStartAmendment() {
        if (this.fixtureMode) return;
        const { recordId, direction, review, scopeVersion } = this;
        if (!recordId || !direction || !review || this.controlsDisabled) return;
        this.error = undefined;
        this.isSaving = true;
        try {
            const rate = await previewAmendmentRate();
            if (this.scopeVersion !== scopeVersion) return;
            this.amendmentOriginalReview = { ...review };
            this.amendmentRate = rate;
            this.amendmentCurrency = review.currencyCode;
            this.amendmentNativeUnitPrice = String(review.nativeUnitPrice ?? '');
            this.amendmentReason = '';
            this.isAmending = true;
        } catch (error) {
            if (this.scopeVersion === scopeVersion) this.error = errorMessage(error);
        } finally {
            this.isSaving = false;
        }
    }

    handleAmendmentCurrencyChange(event) {
        const currency = event.detail.value;
        const usdUnitPrice = this.originalUsdUnitPrice();
        this.amendmentCurrency = currency;
        this.amendmentNativeUnitPrice = currency === 'HKD'
            ? multiplyDecimal(usdUnitPrice, this.amendmentRate?.usdHkdRate)
            : usdUnitPrice;
    }

    handleAmendmentNativePriceChange(event) {
        this.amendmentNativeUnitPrice = event.target.value;
    }

    handleAmendmentReasonChange(event) {
        this.amendmentReason = event.target.value;
    }

    cancelAmendment() {
        this.isAmending = false;
        this.amendmentRate = undefined;
        this.amendmentOriginalReview = undefined;
        this.amendmentReason = '';
    }

    async handleSaveAmendment() {
        if (this.fixtureMode) return;
        const priceInput = this.template.querySelector('[data-id="amendment-native-price"]');
        if (!priceInput?.checkValidity()) {
            priceInput?.reportValidity();
            return;
        }
        if (!this.amendmentReason?.trim() || this.amendmentReason.trim().length < 5) {
            this.error = 'Enter a specific amendment reason of at least five characters.';
            return;
        }
        const { recordId, direction, scopeVersion } = this;
        if (!recordId || !direction || this.controlsDisabled) return;
        this.isSaving = true;
        this.error = undefined;
        try {
            const reviewResult = await amendCurrency({
                recordId,
                direction,
                currencyCode: this.amendmentCurrency,
                nativeUnitPrice: this.amendmentNativeUnitPrice,
                reviewedFingerprint: this.amendmentOriginalReview?.fingerprint,
                reviewedRateId: this.amendmentRate?.rateId,
                reason: this.amendmentReason.trim(),
            });
            if (this.scopeVersion !== scopeVersion) return;
            this.applyReview(reviewResult);
            if (this.v2Scope) this.applyV2Scope(undefined);
            this.cancelAmendment();
            this.dispatchEvent(new CustomEvent('currencychange', {
                detail: { recordId, direction, review: reviewResult },
                bubbles: true,
                composed: true,
            }));
        } catch (error) {
            if (this.scopeVersion !== scopeVersion) return;
            this.error = errorMessage(error);
            await this.refreshReview({ keepError: true });
        } finally {
            this.isSaving = false;
        }
    }
}
