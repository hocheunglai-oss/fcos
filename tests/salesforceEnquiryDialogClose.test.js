import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const bundle = new URL('../force-app/main/default/lwc/fcbEnquiryProgressBar/', import.meta.url);
const source = await readFile(new URL('fcbEnquiryProgressBar.js', bundle), 'utf8');
const template = await readFile(new URL('fcbEnquiryProgressBar.html', bundle), 'utf8');
const script = source.replace(/^import .+$/gm, '')
  .replace(/^ *\s*@wire\([^\n]+\)\s*$/gm, '')
  .replace(/@(api|track) /g, '')
  .replace('export default class FcbEnquiryProgressBar', 'globalThis.Enquiry = class');

function component() {
  const context = { LightningElement: class {} };
  runInNewContext(script, context);
  return new context.Enquiry();
}

test('the first dialog close button dismisses the close enquiry dialog', () => {
  assert.match(template, /if:true=\{openModal\}[\s\S]*?title="Close" onclick=\{closeModal\}/);
  const view = component();
  view.openModal = true;
  view.closeModal();
  assert.equal(view.openModal, false);
});

test('the loss reason close button dismisses the closed lost dialog', () => {
  assert.match(template, /if:true=\{changedToClosedLost\}[\s\S]*?title="Close" onclick=\{closeModal\}/);
  const view = component();
  view.changedToClosedLost = true;
  view.closeModal();
  assert.equal(view.changedToClosedLost, false);
});
