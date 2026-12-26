import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL(
  '../force-app/main/default/lwc/fcbEnquiryProgressBar/fcbEnquiryProgressBar.js',
  import.meta.url,
), 'utf8');
const script = source.replace(/^import .+$/gm, '')
  .replace(/^ *\s*@wire\([^\n]+\)\s*$/gm, '')
  .replace(/@(api|track) /g, '')
  .replace('export default class FcbEnquiryProgressBar', 'globalThis.Enquiry = class');

function component({ value = 'Closed Lost', update = async () => {}, closeWon = async () => {} } = {}) {
  const saves = [];
  const wonSaves = [];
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
    closeKoreaDeskWon: async ({ recordId, recordType }) => {
      wonSaves.push([recordId, recordType]);
      return closeWon();
    },
    refreshApex() {},
    publish() {},
    REFRESH_ENQUIRY_PAGE: {},
    $A: { get: () => ({ fire() {} }) },
  };
  runInNewContext(script, context);
  const view = new context.Enquiry();
  view.recordId = 'enquiry-id';
  view.currentStage = 'RFQ';
  view.openModal = true;
  view.value = value;
  return { view, saves, wonSaves, toasts };
}

test('Closed Lost is displayed and the loss reason dialog opens only after save succeeds', async () => {
  const save = Promise.withResolvers();
  const { view, saves, toasts } = component({ update: () => save.promise });
  view.handleSave();
  assert.deepEqual(saves, [['enquiry-id', 'Closed Lost']]);
  assert.equal(view.currentStage, 'RFQ');
  assert.equal(view.changedToClosedLost, false);
  assert.equal(view.actionExecuting, true);

  save.resolve();
  await setImmediate();
  assert.equal(view.currentStage, 'Closed Lost');
  assert.equal(view.openModal, false);
  assert.equal(view.changedToClosedLost, true);
  assert.equal(view.actionExecuting, false);
  assert.equal(toasts[0].variant, 'success');

  view.handleSuccess();
  assert.equal(view.changedToClosedLost, false);
  assert.equal(toasts[1].message, 'Loss Reason has been saved');
});

test('rejection leaves the save dialog ready to retry and dismissing it keeps the saved stage', async () => {
  const { view, saves, toasts } = component({
    update: async () => {
      if (saves.length === 1) throw { body: { message: 'Salesforce rejected the stage.' } };
    },
  });
  view.handleSave();
  await setImmediate();
  assert.equal(view.openModal, true);
  assert.equal(view.changedToClosedLost, false);
  assert.equal(view.actionExecuting, false);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].variant, 'error');
  assert.equal(toasts[0].message, 'Salesforce rejected the stage.');
  assert.equal(view.currentStage, 'RFQ');

  view.closeModal();
  assert.equal(view.openModal, false);
  assert.equal(view.changedToClosedLost, false);
  assert.equal(view.currentStage, 'RFQ');

  view.openModal = true;
  view.handleSave();
  await setImmediate();
  assert.deepEqual(saves, [['enquiry-id', 'Closed Lost'], ['enquiry-id', 'Closed Lost']]);
  assert.equal(view.currentStage, 'Closed Lost');
  assert.equal(view.changedToClosedLost, true);
});

test('Closed Won still validates and saves through its Korea Desk action', async () => {
  const { view, saves, wonSaves, toasts } = component({ value: 'Closed Won' });
  view.validateKoreaDeskChoices = () => false;
  view.handleSave();
  assert.deepEqual(wonSaves, []);
  assert.equal(view.currentStage, 'RFQ');

  view.validateKoreaDeskChoices = () => true;
  view.handleSave();
  await setImmediate();
  assert.deepEqual(wonSaves, [['enquiry-id', 'enquiry']]);
  assert.deepEqual(saves, []);
  assert.equal(view.currentStage, 'Closed Won');
  assert.equal(view.openModal, false);
  assert.equal(view.changedToClosedLost, false);
  assert.equal(toasts[0].variant, 'success');
});

test('Closed Won keeps the saved stage during submission and after rejection, then updates on retry', async () => {
  const pending = Promise.withResolvers();
  const { view, wonSaves, toasts } = component({
    value: 'Closed Won',
    closeWon: () => wonSaves.length === 1 ? pending.promise : Promise.resolve(),
  });
  view.validateKoreaDeskChoices = () => true;
  view.handleSave();
  view.handleSave();
  const displayedWhileSaving = view.currentStage;
  pending.reject({ body: { message: 'Rejected by Salesforce' } });
  await setImmediate();
  assert.equal(wonSaves.length, 1);
  assert.equal(view.currentStage, 'RFQ');
  assert.equal(displayedWhileSaving, 'RFQ');
  assert.equal(view.actionExecuting, false);
  assert.equal(toasts[0].variant, 'error');
  assert.equal(toasts[0].message, 'Rejected by Salesforce');
  view.openModal = true;
  view.handleSave();
  await setImmediate();
  assert.equal(wonSaves.length, 2);
  assert.equal(view.currentStage, 'Closed Won');
  assert.equal(toasts[1].variant, 'success');
});
