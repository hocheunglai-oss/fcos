import { api, LightningElement } from 'lwc';

export default class FcbStemTransportationSide extends LightningElement {
    @api direction;
    @api row;
    @api ready;
    @api disabled;

    get isBuy() {
        return this.direction === 'Buy';
    }

    get label() {
        return this.isBuy ? 'Supplier transportation cost' : 'Buyer transportation charge';
    }

    get inputs() {
        const { fixedCost, isQuantityRange, fields } = this.row;
        const definitions = fixedCost
            ? [[this.isBuy ? 'lumpsumCostBuyAt' : 'lumpsumCostSellAt', 'Lump sum (USD)', '0.01']]
            : [
                ['quantity', 'Quantity', '1'],
                ...(isQuantityRange ? [['quantityMaximum', 'Maximum quantity', '1']] : []),
                [this.isBuy ? 'unitCost' : 'unitPrice', this.isBuy ? 'Unit cost (USD)' : 'Unit charge (USD)', '0.01'],
                [this.isBuy ? 'minimumBuyAt' : 'minimumSellAt', 'Minimum (USD)', '0.01'],
            ];
        return definitions.map(([name, label, step]) => ({
            name, label, step, value: fields[name].value, invalid: fields[name].invalid,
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
