import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = '../force-app/main/default/lwc/fcbStemExtraCosts/fcbStemExtraCosts';
const source = extension => readFileSync(new URL(`${root}.${extension}`, import.meta.url), 'utf8');

function component() {
  const saves = [];
  const definition = source('js').replace(/^import\b[\s\S]*?;[ \t]*\r?\n/gmu, '')
    .replace(/@(?:api|track)\s+/gu, '').replace(/@wire\([^)]*\)\s*/gu, '')
    .replace('export default class', 'return class');
  class LightningElement { dispatchEvent() {} }
  const pendingSave = payload => { saves.push(payload); return new Promise(() => {}); };
  const Component = new Function('LightningElement', 'NavigationMixin', 'STEM_Extra_Cost__c',
    'insertStemExtraCosts', 'upsertStemExtraCostsWithCurrency', 'ShowToastEvent', definition)(
    LightningElement, base => base, { objectApiName: 'STEM_Extra_Cost__c' }, pendingSave, pendingSave, class {},
  );
  const instance = new Component();
  instance.extraCostProducts = [{ value: 'product' }];
  instance.objectInfo = { data: { recordTypeInfos: { stem: { name: 'STEM Charge' } } } };
  let id = 0;
  instance.makeId = () => String(++id);
  return { instance, saves };
}
const change = (instance, row, name, value, checked) => instance.handleChange({ target: {
  dataset: { id: row.uniqueIndex }, name, value, checked,
} });
const record = (fixed, unit) => ({ Id: 'saved', Product2Id__c: 'product', Fixed__c: fixed,
  Unit_of_Measure__c: unit, Payment_Term__c: '30 days', Quantity__c: 2,
  Unit_Cost__c: 10, Unit_Price__c: 20, Lumpsum_Cost__c: 30, Lumpsum_Price__c: 40 });

test('desktop unit selector is disabled for its own fixed row', () => {
  const selectors = [...source('html').matchAll(/<lightning-combobox\b[^>]*name="unitOfMeasure"[^>]*>/gu)].map(match => match[0]);
  assert.equal(selectors.length, 2);
  assert.match(selectors[0], /disabled=\{extraCost\.fixedCost\}/u);
});

test('fixed toggle changes only its row, ignores stale unit events, and variable units remain editable', () => {
  const { instance } = component();
  const first = instance.addExtraCostLine(record(false, 'L'));
  const second = instance.addExtraCostLine(record(false, 'BBL'));
  change(instance, first, 'fixedCost', undefined, true);
  assert.equal(first.unitOfMeasure, '1.');
  assert.equal(first.quantity.value, 1);
  assert.equal(second.unitOfMeasure, 'BBL');
  assert.equal(second.fixedCost, false);
  change(instance, first, 'unitOfMeasure', 'MT');
  assert.equal(first.unitOfMeasure, '1.');
  change(instance, second, 'unitOfMeasure', 'L');
  assert.equal(second.unitOfMeasure, 'L');
  change(instance, first, 'fixedCost', undefined, false);
  assert.equal(first.unitOfMeasure, 'MT');
  change(instance, first, 'unitOfMeasure', 'BBL');
  assert.equal(first.unitOfMeasure, 'BBL');
  assert.equal(second.unitOfMeasure, 'L');
});

test('saved legacy fixed rows load canonically and ordinary save and reopen preserves each mode', () => {
  const { instance, saves } = component();
  const fixed = instance.addExtraCostLine(record(true, 'MT'));
  const variable = instance.addExtraCostLine({ ...record(false, 'L'), Id: 'other' });
  assert.equal(fixed.unitOfMeasure, '1.');
  assert.equal(variable.unitOfMeasure, 'L');
  instance.saveStemExtraCosts();
  assert.equal(saves.length, 1);
  const [savedFixed, savedVariable] = saves[0].stemExtraCosts;
  assert.equal(savedFixed.Fixed__c, true);
  assert.equal(savedFixed.Unit_of_Measure__c, '1.');
  assert.equal(savedVariable.Fixed__c, false);
  assert.equal(savedVariable.Unit_of_Measure__c, 'L');
  const reopened = component().instance;
  assert.equal(reopened.addExtraCostLine(savedFixed).unitOfMeasure, '1.');
  assert.equal(reopened.addExtraCostLine(savedVariable).unitOfMeasure, 'L');
});
