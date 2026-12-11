import { api, LightningElement } from 'lwc';

export default class FcbStemTransportationSide extends LightningElement {
    @api direction;
    @api row;
    @api ready;
    @api disabled;
    @api allowHkd;

    get isBuy() {
        return this.direction === 'Buy';
    }

    get label() {
        return this.isBuy ? 'Supplier transportation cost' : 'Buyer transportation charge';
    }

    get productDescription() {
        if (!this.row) return '';
        const { productName, fixedCost, unitOfMeasure } = this.row;
        return !fixedCost && unitOfMeasure ? `${productName} · ${unitOfMeasure}` : productName;
    }

    get inputs() {
        const { fixedCost, isQuantityRange, fields } = this.row;
        const currency = this.row.currency || 'USD';
        const definitions = fixedCost
            ? [[this.isBuy ? 'lumpsumCostBuyAt' : 'lumpsumCostSellAt', `Lump sum (${currency})`, '0.01']]
            : [
                ['quantity', 'Quantity', '1'],
                ...(isQuantityRange ? [['quantityMaximum', 'Maximum quantity', '1']] : []),
                [this.isBuy ? 'unitCost' : 'unitPrice', this.isBuy ? `Unit cost (${currency})` : `Unit charge (${currency})`, '0.01'],
                [this.isBuy ? 'minimumBuyAt' : 'minimumSellAt', `Minimum (${currency})`, '0.01'],
            ];
        return definitions.map(([name, label, step]) => ({
            name, label, step, value: fields[name].value, invalid: fields[name].invalid,
        }));
    }

    get pickerDirection() {
        return this.isBuy ? 'buy' : 'sell';
    }

    get pickerDisabled() {
        return this.disabled || this.row?.currencyDisabled;
    }

    handleCurrencyChange(event) {
        event.stopPropagation();
        if (this.pickerDisabled) return;
        this.dispatchEvent(new CustomEvent('transportedit', {
            detail: { direction: this.direction, name: 'currency', value: event.detail.currency },
        }));
    }

    handleEdit(event) {
        event.stopPropagation();
        if (this.disabled) return;
        const { name, value, checked } = event.target;
        this.dispatchEvent(new CustomEvent('transportedit', {
            detail: { direction: this.direction, name, value, checked },
        }));
    }
}
