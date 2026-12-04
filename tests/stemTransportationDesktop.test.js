import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = (bundle, extension) => readFileSync(new URL(
  `../force-app/main/default/lwc/${bundle}/${bundle}.${extension}`, import.meta.url,
), 'utf8');
const ownerBundle = 'fcbStemLineItemExtraCosts';
const panelBundle = 'fcbStemTransportationSide';
const barge = { Id: 'barge', Name: 'Transport (Barge)', Family: 'Transportation' };
const truck = { Id: 'truck', Name: 'Transport (Truck)', Family: 'Transportation' };
const included = { Id: 'included', Name: 'Transport (Barge Included)', Family: 'Transportation' };
const unknown = { Id: 'unknown', Name: 'Transport (Unknown)', Family: 'Transportation' };
const line = { Id: 'stem-line', Quantity__c: 100, Quantity_Max__c: 125, Is_Quantity_Range__c: true,
  Unit_of_Measure__c: 'MT', Unit_Buy_At__c: 200, Unit_Sell_At__c: 300 };

class LightningElement {
  events = [];
  dispatchEvent(event) {
    this.events.push(event);
  }
}

function load(bundle, variables = {}) {
  const definition = source(bundle, 'js').replace(/^import\b[\s\S]*?;[ \t]*\r?\n/gmu, '')
    .replace(/@(?:api|track)\s+/gu, '').replace(/@wire\([^)]*\)\s*/gu, '')
    .replace('export default class', 'return class');
  return new Function('LightningElement', ...Object.keys(variables), definition)(
    LightningElement, ...Object.values(variables),
  );
}

async function getOwner(fields = {}) {
  const upserts = [];
  const Owner = load(ownerBundle, {
    loadExtraCostProducts: async () => [barge, truck, included, unknown],
    getUnitOfMeasurePickListValues: async () => ({ MT: 'MT' }),
    upsertStemExtraCosts: async ({ stemExtraCosts }) => upserts.push(stemExtraCosts),
  });
  const owner = new Owner();
  owner.inlineTransportation = true;
  owner.stemLineItem = { ...line, ...fields };
  assert.equal(owner.isExtraCostTableValid(), false);
  owner.connectedCallback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(owner.extraCostsReady, true);
  return { owner, upserts };
}

const change = (owner, direction, name, value, checked) => owner.editTransportation({ direction, name, value, checked });
const types = {
  Buy: 'Transportation_Type_Buy__c',
  Sell: 'Transportation_Type_Sell__c',
};

test('each side is displayed by its own selector and only the existing owner saves costs', () => {
  const template = source('fcbEditStemLineItemModal', 'html');
  for (const side of ['Buy', 'Sell']) {
    assert.match(template, new RegExp(`field-name="${types[side]}"[^>]*>\\s*</lightning-input-field>\\s*<c-fcb-stem-transportation-side[^>]*direction="${side}"`, 'u'));
  }
  assert.equal((template.match(/<c-fcb-stem-line-item-extra-costs inline-transportation\b/gu) || []).length, 1);
  assert.match(source(ownerBundle, 'html'), /if:true=\{showBuyTransportationInTable\}/u);
  assert.match(source(ownerBundle, 'html'), /if:true=\{showSellTransportationInTable\}/u);
  assert.doesNotMatch(source(panelBundle, 'js'), /@salesforce\/apex|lightning\/uiRecordApi/u);
});

test('excluded transportation can render before either side has a charge snapshot', () => {
  const Modal = load('fcbEditStemLineItemModal', { FORM_FACTOR: 'Large' });
  const modal = new Modal();
  modal.currentStemLineItem = {
    ...line, Transportation_Type_Buy__c: 'Barge (Excluded)', Transportation_Type_Sell__c: 'Truck (Excluded)',
  };

  assert.equal(modal.showBuyTransportationCost, true);
  assert.equal(modal.showSellTransportationCost, true);
  assert.equal(modal.buyTransportationAllowsHkd, false);
  assert.equal(modal.sellTransportationAllowsHkd, false);

  modal.handleTransportationSnapshot({ detail: { recordId: line.Id, ready: true, buy: { allowHkd: true }, sell: null } });
  assert.equal(modal.buyTransportationAllowsHkd, true);
  assert.equal(modal.sellTransportationAllowsHkd, false);
  const template = source('fcbEditStemLineItemModal', 'html');
  assert.match(template, /allow-hkd=\{buyTransportationAllowsHkd\}/u);
  assert.match(template, /allow-hkd=\{sellTransportationAllowsHkd\}/u);
});

for (const side of ['Buy', 'Sell']) {
  test(`a lone ${side} draft uses a new charge ID and saves the correct fixed amount`, async () => {
    const { owner, upserts } = await getOwner({ [types[side]]: 'Barge (Excluded)' });
    const other = side === 'Buy' ? 'sell' : 'buy';
    const snapshot = owner.events.at(-1).detail;
    assert.equal(snapshot[other], null);
    assert.equal(snapshot[side.toLowerCase()].fixedCost, true);
    assert.equal(owner.showBuyTransportationInTable, false);
    assert.equal(owner.showSellTransportationInTable, false);
    change(owner, side, side === 'Buy' ? 'lumpsumCostBuyAt' : 'lumpsumCostSellAt', '125.50');
    assert.equal(owner.isExtraCostTableValid(), true);
    await owner.upsertExtraCosts(line.Id, 'stem');
    assert.equal(upserts.length, 1);
    assert.equal(upserts[0].length, 1);
    const charge = upserts[0][0];
    assert.equal(charge.Id, null);
    assert.equal(charge.STEM_Line_Item__c, line.Id);
    assert.equal(charge.Product2Id__c, barge.Id);
    assert.equal(charge.Nundination_Type__c, side);
    assert.equal(charge[side === 'Buy' ? 'Lumpsum_Cost__c' : 'Lumpsum_Price__c'], 125.5);
  });
}

test('a Sell type change seeds the Buy terms once, and both edits retain their original row IDs', async () => {
  const { owner, upserts } = await getOwner({
    [types.Buy]: 'Barge (Excluded)', [types.Sell]: 'Barge (Included)',
    STEM_Extra_Costs__r: [
      { Id: 'buy-row', Product2Id__c: barge.Id, Nundination_Type__c: 'Buy', Fixed__c: false,
        Unit_Cost__c: 12, Minimum_Buy_At__c: 70, Quantity__c: 100, Quantity_Range_Max__c: 125 },
      { Id: 'sell-row', Product2Id__c: included.Id, Nundination_Type__c: 'Sell', Fixed__c: true },
    ],
  });
  assert.equal(owner.events.at(-1).detail.sell, null);
  const excluded = { ...owner.stemLineItem, [types.Sell]: 'Truck (Excluded)', transportationChanged: 'Sell' };
  owner.stemLineItem = excluded;
  assert.equal(owner.events.at(-1).detail.sell.fields.unitPrice.value, 12);
  change(owner, 'Sell', 'unitPrice', '20');
  change(owner, 'Sell', 'minimumSellAt', '100');
  owner.stemLineItem = { ...excluded, Supplier_Constraints__c: 'Synthetic instruction' };
  assert.equal(owner.events.at(-1).detail.sell.fields.unitPrice.value, 20);
  assert.equal(owner.events.at(-1).detail.sell.fields.quantityMaximum.value, 125);
  assert.equal(owner.isExtraCostTableValid(), true);
  await owner.upsertExtraCosts(line.Id, 'stem');
  assert.deepEqual(upserts[0].map(charge => [charge.Id, charge.Nundination_Type__c, charge.Product2Id__c]),
    [['sell-row', 'Sell', truck.Id], ['buy-row', 'Buy', barge.Id]]);
  assert.equal(upserts[0][0].Unit_Price__c, 20);
  assert.equal(upserts[0][0].Minimum_Sell_At__c, 100);

  owner.stemLineItem = { ...excluded, [types.Sell]: 'Barge (Included)' };
  change(owner, 'Sell', 'lumpsumCostSellAt', '999');
  assert.equal(owner.events.at(-1).detail.sell, null);
  await owner.upsertExtraCosts(line.Id, 'stem');
  assert.equal(upserts.at(-1)[0].Id, 'sell-row');
  assert.equal(upserts.at(-1)[0].Product2Id__c, included.Id);
  assert.notEqual(upserts.at(-1)[0].Lumpsum_Price__c, 999);
});

test('saved excluded transport unlocks both currencies after the scoped context loads', async () => {
  const savedCharges = [
    { Id: 'buy-charge', Product2Id__c: barge.Id, Nundination_Type__c: 'Buy', Fixed__c: true,
      Quantity__c: 1, Lumpsum_Cost__c: 125.50,
      Buy_Charge_Pricing__c: JSON.stringify({ currencyCode: 'EUR', original: { lumpSum: '125.50' } }) },
    { Id: 'sell-charge', Product2Id__c: truck.Id, Nundination_Type__c: 'Sell', Fixed__c: false,
      Quantity__c: 100, Unit_Price__c: 8.50, Minimum_Sell_At__c: 91,
      Sell_Charge_Pricing__c: JSON.stringify({ currencyCode: 'HKD', original: { unitPrice: '8.50', minimum: '91.00' } }) },
  ];
  const Owner = load(ownerBundle, {
    loadExtraCostProducts: async () => [barge, truck],
    getUnitOfMeasurePickListValues: async () => ({ MT: 'MT' }),
    getChargeCurrencyContext: async () => ({ allowHkd: true, entryAllowed: true, charges: savedCharges }),
  });
  const owner = new Owner();
  owner.inlineTransportation = true;
  owner.stemId = 'stem';
  owner.stemLineItem = { ...line, [types.Buy]: 'Barge (Excluded)', [types.Sell]: 'Truck (Excluded)',
    STEM_Extra_Costs__r: savedCharges };
  owner.connectedCallback();
  await new Promise(resolve => setImmediate(resolve));
  const { buy, sell } = owner.events.at(-1).detail;
  assert.equal(buy.currencyDisabled, false);
  assert.equal(sell.currencyDisabled, false);
  assert.equal(sell.currency, 'HKD');
  change(owner, 'Sell', 'currency', 'EUR');
  const updated = owner.events.at(-1).detail;
  assert.equal(updated.sell.currency, 'EUR');
  assert.equal(updated.sell.fields.unitPrice.value, null);
  assert.equal(updated.sell.fields.minimumSellAt.value, null);
  assert.equal(updated.buy.currency, 'EUR');
  assert.equal(updated.buy.fields.lumpsumCostBuyAt.value, '125.50');
});

test('pricing reload retains governed and malformed currency locks', () => {
  const Owner = load(ownerBundle);
  const owner = new Owner();
  owner.chargeCurrencyEntryAllowed = true;
  const row = {};
  owner.initializePricing(row, { Buy_FX_Side__c: 'confirmed-side', Sell_Charge_Pricing__c: '{' });
  assert.equal(row.buyCurrencyDisabled, true);
  assert.equal(row.sellCurrencyDisabled, true);
  assert.equal(row.pricingInvalid, true);

  owner.initializePricing(row, { Buy_FX_Side__c: 'confirmed-side' });
  assert.equal(row.buyCurrencyDisabled, true);
  assert.equal(row.sellCurrencyDisabled, false);
  assert.equal(row.pricingInvalid, false);
});

test('the panels present only the matching price fields and honor the lock', () => {
  const Panel = load(panelBundle);
  const fields = Object.fromEntries(['quantity', 'quantityMaximum', 'unitCost', 'unitPrice',
    'minimumBuyAt', 'minimumSellAt'].map(name => [name, { value: 1, invalid: false }]));
  const panel = new Panel();
  panel.row = { fields, isQuantityRange: true, fixedCost: false, productName: 'Transport (Truck)', unitOfMeasure: 'MT' };
  assert.equal(panel.productDescription, 'Transport (Truck) · MT');
  panel.direction = 'Sell';
  assert.deepEqual(panel.inputs.map(input => input.name), ['quantity', 'quantityMaximum', 'unitPrice', 'minimumSellAt']);
  panel.direction = 'Buy';
  assert.deepEqual(panel.inputs.map(input => input.name), ['quantity', 'quantityMaximum', 'unitCost', 'minimumBuyAt']);
  panel.row = { ...panel.row, fixedCost: true, unitOfMeasure: '1.' };
  assert.equal(panel.productDescription, 'Transport (Truck)');
  panel.disabled = true;
  panel.handleEdit({ target: { name: 'unitCost', value: '5' }, stopPropagation() {} });
  assert.equal(panel.events.length, 0);
});


test('a failed related save blocks an in-place retry after charges may have been inserted', async () => {
  const Modal = load('fcbEditStemLineItemModal', { FORM_FACTOR: 'Large' });
  const modal = new Modal();
  let costWrites = 0;
  modal.template = { querySelector: () => ({
    removeExtraCosts: async () => {},
    upsertExtraCosts: async () => { costWrites += 1; },
  }) };
  modal.createStemLineItemBuyerBrokers = async () => { throw new Error('Synthetic later failure'); };
  modal.showOperationError = () => {};
  assert.equal(modal.v2LegacySaveBlocked, false);
  await modal.handleStemLineItemAdded({ detail: { id: 'stem-line' } });
  assert.equal(costWrites, 1);
  assert.equal(modal.relatedCostsRequireReload, true);
  assert.equal(modal.v2LegacySaveBlocked, true);
});
