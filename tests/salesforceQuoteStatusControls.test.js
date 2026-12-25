import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

const bundle = new URL('../force-app/main/default/lwc/fcbQuoteProgressBar/', import.meta.url);
const source = await readFile(new URL('fcbQuoteProgressBar.js', bundle), 'utf8');
const script = source
  .replace(/^import .+$/gm, '')
  .replace(/^ *\s*@wire\([^\n]+\)\s*$/gm, '')
  .replace(/@(api|track) /g, '')
  .replace('export default class FcbQuoteProgressBar', 'globalThis.QuoteProgressBar = class');

function fixture({ saveFailure } = {}) {
  const updates = [];
  const toasts = [];
  const refreshed = [];
  const context = {
    LightningElement: class {
      dispatchEvent(event) { toasts.push(event.details); }
    },
    getWinningQuoteLineItems: async () => [],
    getKoreaDeskChoices: async () => '[]',
    updateRecord: async input => {
      updates.push(input);
      if (saveFailure !== undefined) throw saveFailure;
    },
    STATUS_FIELD: { fieldApiName: 'Status' },
    refreshApex: record => { refreshed.push(record); },
    ShowToastEvent: class {
      constructor(details) { this.details = details; }
    },
  };
  runInNewContext(script, context, { filename: 'fcbQuoteProgressBar.js' });
  const component = new context.QuoteProgressBar();
  component.recordId = 'synthetic-quote';
  component.currentStatus = 'Quote Collection';
  return { component, updates, toasts, refreshed };
}

function selectStatus(component, value) {
  component.handleClick({ target: { value } });
}

test('canceling Close This Quote leaves the existing step selected and lets staff reopen it', async () => {
  const template = await readFile(new URL('fcbQuoteProgressBar.html', bundle), 'utf8');
  assert.match(template, /title="Close" onclick=\{closeModal\}/);
  assert.match(template, /onclick=\{closeModal\}>Cancel/);
  const { component, updates } = fixture();
  selectStatus(component, 'Closed Won');

  await component.nextStatus();
  await setImmediate();
  assert.equal(component.openModal, true);
  assert.equal(component.disabledButton, true);
  component.closeModal();
  assert.equal(component.openModal, false);
  assert.equal(component.changedStatus, 'Closed Won');
  assert.equal(component.disabledButton, false);

  await component.nextStatus();
  await setImmediate();
  assert.equal(component.openModal, true);
  assert.equal(updates.length, 0);
});

const failureCases = [
  ['network rejection', new Error('Connection interrupted'), 'Connection interrupted'],
  ['record error', { body: { message: 'Quote was not saved' } }, 'Quote was not saved'],
  ['array error', { body: [{ message: 'Quote is unavailable' }] }, 'Quote is unavailable'],
  ['structured LDS error', { body: { output: { errors: [{ message: 'Invalid status' }] } } }, 'Invalid status'],
  ['unrecognized error', {}, 'Please try again.'],
];

for (const [name, saveFailure, message] of failureCases) {
  test(`an unsuccessful status save restores retry and reports the ${name}`, async () => {
    const { component, updates, toasts, refreshed } = fixture({ saveFailure });
    selectStatus(component, 'RFQ');
    await component.nextStatus();
    await setImmediate();

    assert.equal(component.disabledButton, false);
    assert.equal(component.actionExecuting, false);
    assert.equal(component.currentStatus, 'Quote Collection');
    assert.equal(updates.length, 1);
    assert.equal(refreshed.length, 0);
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0].message, message);
    assert.equal(toasts[0].variant, 'error');
  });
}

test('a successful status save keeps the same update and refresh path', async () => {
  const { component, updates, toasts, refreshed } = fixture();
  component.wiredRecord = { id: 'quote-wire' };
  selectStatus(component, 'Offer Sent & Negotiation');
  await component.nextStatus();
  await setImmediate();

  assert.equal(updates.length, 1);
  assert.equal(updates[0].fields.Id, 'synthetic-quote');
  assert.equal(updates[0].fields.Status, 'Offer Sent & Negotiation');
  assert.deepEqual(refreshed, [component.wiredRecord]);
  assert.equal(component.disabledButton, false);
  assert.equal(component.actionExecuting, false);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].variant, 'success');
});
