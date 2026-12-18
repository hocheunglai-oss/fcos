import { LightningElement, api } from 'lwc';

const BASE_OPTIONS = [
    { label: 'USD', value: 'USD' },
    { label: 'EUR', value: 'EUR' }
];

export default class FcosChargeCurrencyPicker extends LightningElement {
    @api direction;
    @api currency = 'USD';
    @api allowHkd = false;
    @api disabled = false;
    @api detailText;

    get label() {
        return `${this.direction === 'buy' ? 'Buy' : 'Sell'} currency`;
    }

    get options() {
        return this.allowHkd
            ? [...BASE_OPTIONS, { label: 'HKD', value: 'HKD' }]
            : BASE_OPTIONS;
    }

    handleChange(event) {
        this.dispatchEvent(new CustomEvent('currencychange', {
            detail: { currency: event.detail.value, direction: this.direction }
        }));
    }
}
