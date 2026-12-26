import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL(
  '../force-app/main/default/lwc/fcbEnquiryProgressBar/fcbEnquiryProgressBar.js',
  import.meta.url,
), 'utf8');
const script = source.replace(/^import .+$/gm, '')
  .replace(/^ *\s*@wire\([^\n]+\)\s*$/gm, '')
  .replace(/@(api|track) /g, '')
  .replace('export default class FcbEnquiryProgressBar', 'globalThis.Enquiry = class');

function component({ currentStage = 'RFQ', update = async () => {}, confirm = async () => true } = {}) {
  const saves = [];
  const quoteStatuses = [];
  const confirmations = [];
  const toasts = [];
  const context = {
    LightningElement: class {
      dispatchEvent(event) { toasts.push(event.detail); }
    },
    ShowToastEvent: class {
      constructor(detail) { this.detail = detail; }
    },
    STAGE_FIELD: { fieldApiName: 'StageName' },
    updateRecord: ({ fields }) => {
      saves.push([fields.Id, fields.StageName]);
      return update();
    },
    updateQuoteStatuses: ({ enquiryId, status }) => quoteStatuses.push([enquiryId, status]),
    LightningConfirm: {
      open: options => {
        confirmations.push(options);
        return confirm();
      },
    },
    refreshApex() {},
    publish() {},
    REFRESH_ENQUIRY_PAGE: {},
    $A: { get: () => ({ fire() {} }) },
  };
  runInNewContext(script, context);
  const view = new context.Enquiry();
  view.recordId = 'enquiry-id';
  view.currentStage = currentStage;
  return { view, saves, quoteStatuses, confirmations, toasts };
}

test('a pending save leaves the old stage visible and success propagates the saved stage', async () => {
  const save = Promise.withResolvers();
  const { view, saves, quoteStatuses, toasts } = component({ update: () => save.promise });
  view.changedStage = 'Requirements Gathering';
  const result = view.nextStage();
  assert.deepEqual(saves, [['enquiry-id', 'Requirements Gathering']]);
  assert.equal(view.currentStage, 'RFQ');
  assert.deepEqual(quoteStatuses, []);

  view.changedStage = 'Quote Collection';
  save.resolve();
  await result;
  assert.equal(view.currentStage, 'Requirements Gathering');
  assert.deepEqual(quoteStatuses, [['enquiry-id', 'RFQ']]);
  assert.equal(toasts[0].variant, 'success');
});

test('a rejected stage save shows the Salesforce reason and can be retried', async () => {
  let reject = true;
  const { view, saves, quoteStatuses, toasts } = component({
    update: async () => {
      if (reject) throw { body: { output: { fieldErrors: {
        StageName: [{ message: 'Complete the required fields first.' }],
      } } } };
    },
  });
  view.changedStage = 'Quote Collection';
  await view.nextStage();
  assert.equal(view.currentStage, 'RFQ');
  assert.deepEqual(quoteStatuses, []);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].variant, 'error');
  assert.equal(toasts[0].message, 'Complete the required fields first.');

  reject = false;
  await view.nextStage();
  assert.deepEqual(saves, Array(2).fill(['enquiry-id', 'Quote Collection']));
  assert.equal(view.currentStage, 'Quote Collection');
  assert.deepEqual(quoteStatuses, [['enquiry-id', 'Quote Collection']]);
  assert.equal(toasts[1].variant, 'success');
});

for (const confirmed of [false, true]) {
  test(`leaving Closed Won only saves when confirmed (${confirmed})`, async () => {
    const decision = Promise.withResolvers();
    const { view, saves, quoteStatuses, confirmations } = component({
      currentStage: 'Closed Won',
      confirm: () => decision.promise,
    });
    view.changedStage = 'RFQ';
    const result = view.nextStage();
    assert.equal(confirmations.length, 1);
    assert.match(confirmations[0].message, /undo Closed Won/);
    assert.deepEqual(saves, []);
    assert.equal(view.currentStage, 'Closed Won');

    decision.resolve(confirmed);
    await result;
    assert.deepEqual(saves, confirmed ? [['enquiry-id', 'RFQ']] : []);
    assert.deepEqual(quoteStatuses, confirmed ? [['enquiry-id', 'RFQ']] : []);
    assert.equal(view.currentStage, confirmed ? 'RFQ' : 'Closed Won');
  });
}
