import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const url = new URL('../force-app/main/default/lwc/fcosTradeInvoiceCashActions/fcosTradeInvoiceCashActions.js', import.meta.url);
const component = readFileSync(url, 'utf8').replace(/^import .+;\n/gm, '')
    .replace('export default ', '').replaceAll('@api ', '');

function fixture(storage, record) {
    const requests = [];
    const Action = runInNewContext(`${component}\nFcosTradeInvoiceCashActions`, {
        LightningElement: class { dispatchEvent() {} },
        CustomEvent: class {},
        userId: 'actor',
        sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
            removeItem: key => storage.delete(key) },
        crypto: { randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
        reviewInvoiceApplication: async request => ({ ...request, fingerprint: 'a'.repeat(64) }),
        recordInvoiceApplication: async request => {
            requests.push(JSON.stringify(request));
            return record();
        },
    });
    const action = Object.assign(new Action(), { stemId: 'stem', invoiceId: 'invoice', direction: 'Sell', currencyCode: 'EUR', events: [
        { eventId: 'eligible', direction: 'Sell', currencyCode: 'EUR', paymentDate: '2026-12-01', nativeAmount: 40 },
        { eventId: 'other', direction: 'Buy', currencyCode: 'EUR', paymentDate: '2026-12-01', nativeAmount: 40 },
    ] });
    action.connectedCallback();
    return { action, requests };
}

test('an uncertain application reopens with the exact original operation', async () => {
    const storage = new Map();
    const first = fixture(storage, () => { throw new Error('response lost'); });
    assert.equal(first.action.eventOptions.length, 1);
    first.action.changeEvent({ detail: { value: 'eligible' } });
    first.action.changeAmount({ detail: { value: '30.00' } });
    await first.action.preview();
    await first.action.record();
    assert.equal(first.action.controlsLocked, true);
    const next = fixture(storage, () => ({ state: 'recorded', id: 'allocation' }));
    await next.action.record();
    assert.equal(next.requests[0], first.requests[0]);
    assert.equal(storage.size, 0);
});

test('a verified review refusal clears the old review and leaves time for a fresh decision', async () => {
    const storage = new Map();
    const { action } = fixture(storage, () => ({ state: 'review_required', message: 'Balance changed' }));
    action.changeEvent({ detail: { value: 'eligible' } });
    action.changeAmount({ detail: { value: '40.00' } });
    await action.preview();
    await action.record();
    assert.equal(action.recordDisabled, true);
    assert.equal(action.error, 'Balance changed');
    assert.equal(storage.size, 0);
});
