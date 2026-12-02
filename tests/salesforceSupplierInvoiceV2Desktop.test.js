import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const bundle = new URL('../force-app/main/default/lwc/fcbSupplierInvoices/', import.meta.url);
const source = readFileSync(new URL('fcbSupplierInvoices.js', bundle), 'utf8');
const methods = source.slice(source.indexOf('  get isHkdInvoice()'), source.indexOf('  @track productColumns'));
const event = { type: 'click' };

function form({ versioned = true, review, record, attach, load, save, pendingAttachments } = {}) {
  const calls = { legacy: [], review: [], record: [], attachments: 0, files: [] };
  const Constructor = runInNewContext(`(class FcbSupplierInvoices { ${methods} })`, {
    loadDraft: async scope => load ? load(scope) : null,
    saveDraft: async request => save ? save(request) : { revision: 1 },
    supplierUsesInvoiceDateRates: async () => versioned,
    pendingSupplierInvoiceV2Attachments: async input => pendingAttachments ? pendingAttachments(input) : [],
    previewTradeDocument: async request => {
      calls.legacy.push(request);
      return { currencyCode: 'USD', usdTotal: 100 };
    },
    reviewSupplierInvoiceV2: async request => {
      calls.review.push(request);
      return review ? review(request) : { currencyCode: 'EUR', nativeTotal: 100, usdTotal: 110,
        invoiceDate: request.invoiceDate, fxFingerprint: 'f'.repeat(64), intentFingerprint: 'a'.repeat(64) };
    },
    recordSupplierInvoiceV2: async request => {
      calls.record.push(request);
      return record ? record(request, calls.record.length) : 'synthetic-invoice';
    },
    attachSupplierInvoiceV2File: async request => {
      calls.files.push(request);
      if (attach) await attach(request, calls.files.length);
    },
    refreshApex: async () => {},
    ShowToastEvent: class {},
    fireEvent: () => {},
    crypto: { randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
  });
  const instance = Object.assign(new Constructor(), {
    recordId: 'stem', supplierValue: 'supplier', selectedProducts: ['line'],
    invoiceDateValue: '2026-12-01', deliveryDateValue: '2026-11-30', invoiceNumber: 'synthetic',
    bankDetailsValue: 'fixture bank', isSaved: true, currencyReviewRequest: 0, draftRequest: 0, pendingAttachments: [], attachmentLookupSequence: 0,
  });
  if (!attach) {
    instance.finishNativeInvoice = async () => { calls.attachments++; };
  } else {
    instance.template = { querySelector: () => ({
      async bindWithParent(bind) {
        if (!instance.uploadedDocumentId) return false;
        await bind({ fileId: instance.uploadedDocumentId });
        return true;
      },
    }) };
    instance.handleReset = () => {};
    instance.dispatchEvent = () => {};
  }
  return { instance, calls };
}

test('native invoice-date terms are reviewed explicitly and kept separate from USD reporting', async () => {
  const { instance, calls } = form();
  await instance.refreshCurrencyReview();
  assert.equal(instance.usesInvoiceDateRates, true);
  assert.equal(instance.currencyReview, null);
  assert.equal(calls.review.length, 0);
  assert.equal(calls.legacy.length, 0);
  await instance.refreshCurrencyReview(event);
  assert.equal(instance.invoiceAmountLabel, 'Invoice Amount (EUR)');
  assert.equal(instance.invoiceAmountDisabled, true);
  assert.equal(instance.invoiceAmountValue, 100);
  assert.equal(calls.review[0].invoiceDate, '2026-12-01');
  assert.equal(calls.review[0].deliveryDate, '2026-11-30');
  instance.invoiceDateValue = '2026-12-02';
  await assert.rejects(instance.recordReviewedV2Invoice(), /Review the exact supplier invoice/);
  assert.equal(calls.record.length, 0);
});

test('an uncertain invoice response recovers only the original details and operation ID', async () => {
  const { instance, calls } = form({ record: (_request, attempt) => {
    if (attempt === 1) throw new Error('fixture acknowledgement lost');
    return 'synthetic-invoice';
  } });
  await instance.refreshCurrencyReview(event);
  await assert.rejects(instance.recordReviewedV2Invoice(), /acknowledgement lost/);
  assert.equal(instance.invoiceDetailsLocked, true);
  assert.equal(instance.createButtonLabel, 'Recover Supplier Invoice');
  assert.equal(calls.attachments, 0);
  await instance.recordReviewedV2Invoice();
  assert.equal(calls.record[0], calls.record[1]);
  assert.equal(calls.record[1].operationId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  assert.equal(instance.createdNativeInvoiceId, 'synthetic-invoice');
  assert.equal(calls.attachments, 1);
  assert.equal(instance.createButtonLabel, 'Retry Invoice File Attachment');
});

test('the legacy selection keeps its existing review path and an edited V2 review can never arrive late', async () => {
  const legacy = form({ versioned: false });
  await legacy.instance.refreshCurrencyReview();
  assert.equal(legacy.calls.legacy.length, 1);
  assert.equal(legacy.calls.review.length, 0);
  let resolution, signalStarted;
  const started = new Promise(resolve => { signalStarted = resolve; });
  const v2 = form({ review: () => new Promise(resolve => { resolution = resolve; signalStarted(); }) });
  const pending = v2.instance.refreshCurrencyReview(event);
  await started;
  v2.instance.invalidateV2Review();
  resolution({ nativeTotal: 100 });
  await pending;
  assert.equal(v2.instance.currencyReview, null);
  assert.equal(v2.instance.reviewedV2Request, null);
});

test('V2 keeps the recorded invoice across missing files and ambiguous attachment results', async () => {
  const { instance, calls } = form({ attach: (_request, attempt) => {
    if (attempt === 1) throw new Error('attachment acknowledgement lost');
  } });
  await instance.refreshCurrencyReview(event);
  await assert.rejects(instance.recordReviewedV2Invoice(), /Choose the supplier invoice/);
  assert.equal(instance.createdNativeInvoiceId, 'synthetic-invoice');
  assert.equal(calls.files.length, 0);
  instance.uploadedDocumentId = 'document-id';
  await assert.rejects(instance.finishNativeInvoice(), /acknowledgement lost/);
  assert.equal(instance.createdNativeInvoiceId, 'synthetic-invoice');
  await instance.finishNativeInvoice();
  assert.equal(calls.record.length, 1);
  assert.equal(calls.files.length, 2);
  for (const { invoiceId, fileId } of calls.files) {
    assert.equal(invoiceId, 'synthetic-invoice');
    assert.equal(fileId, 'document-id');
  }
  assert.equal(instance.createdNativeInvoiceId, null);
});


test('V2 draft restores exact scope and saves without a rate review', async () => {
  let saved;
  const f = form({ load: async scope => {
    assert.equal(scope.direction, 'Buy');
    return { revision: 4, payload: JSON.stringify({ invoiceDate: '2026-11-01', deliveryDate: '2026-11-02', reference: 'saved', bankDetails: 'bank', fcbsReference: '' }) };
  }, save: async request => { saved = request; return { revision: 5 }; } });
  await f.instance.refreshCurrencyReview();
  assert.equal(f.instance.invoiceNumber, 'saved');
  assert.equal(f.instance.currencyReview, null);
  assert.equal(f.instance.draftSaveDisabled, false);
  await f.instance.handleSaveDraft();
  assert.equal(saved.expectedRevision, 4);
  assert.equal(JSON.parse(saved.payload).reference, 'saved');
  assert.equal(f.instance.draftRevision, 5);
  assert.match(f.instance.draftMessage, /saved/i);
  assert.equal(f.calls.review.length, 0);
});

test('late draft load cannot overwrite a changed scope and load errors cannot overwrite a draft', async () => {
  let resolve;
  const f = form({ load: () => new Promise(r => { resolve = r; }) });
  const pending = f.instance.refreshCurrencyReview();
  while (!resolve) await Promise.resolve();
  f.instance.resetDraftScope();
  f.instance.selectedProducts = ['other'];
  resolve({ revision: 1, payload: JSON.stringify({ reference: 'stale' }) });
  await pending;
  assert.equal(f.instance.invoiceNumber, 'synthetic');
  const failure = form({ load: async () => { throw new Error('load failed'); } });
  await failure.instance.refreshCurrencyReview();
  assert.equal(failure.instance.draftSaveDisabled, true);
  assert.match(failure.instance.draftError, /load failed/);
});

test('a supplier review with no Finance rate never records an invoice', async () => {
  const { instance, calls } = form({ review: async request => ({
    currencyCode: 'HKD', nativeTotal: 780, usdTotal: null, invoiceDate: request.invoiceDate,
    fxFingerprint: 'f'.repeat(64), intentFingerprint: 'a'.repeat(64),
  }) });
  instance._numberWithCommas = amount => String(amount);
  await instance.refreshCurrencyReview(event);
  assert.match(instance.currencyReviewSummary, /Pending Finance rate approval/);
  await assert.rejects(instance.recordReviewedV2Invoice(), /Finance must approve an exchange rate/);
  assert.equal(instance.pendingV2Invoice, undefined);
  assert.equal(calls.record.length, 0);
});

test('a reopened supplier form finishes an existing invoice without reissuing or reusing the draft uploader', async () => {
  const { instance, calls } = form({
    pendingAttachments: async ({ stemId }) => {
      assert.equal(stemId, 'stem');
      return [{ Id: 'original-invoice', Name: 'Reviewed supplier invoice' }];
    },
    attach: async () => {},
  });
  await instance.loadPendingAttachments();
  assert.equal(instance.showPendingAttachments, true);
  instance.handleResumeAttachment({ detail: { value: 'other-invoice' } });
  assert.equal(instance.nativeInvoiceRecorded, false);
  instance.handleResumeAttachment({ detail: { value: 'original-invoice' } });
  assert.equal(instance.createButtonLabel, 'Retry Invoice File Attachment');
  assert.equal(instance.invoiceDetailsLocked, true);
  let fileAttached = false;
  instance.template.querySelector = selector => {
    assert.equal(selector, '[data-supplier-recovery-upload]');
    return { bindWithParent: async bind => {
      await bind({fileId: 'recovery-file'});
      fileAttached = true;
      return true;
    } };
  };
  await instance.finishNativeInvoice();
  assert.equal(fileAttached, true);
  assert.equal(calls.record.length, 0);
  assert.equal(calls.files.length, 1);
  assert.equal(calls.files[0].invoiceId, 'original-invoice');
});

test('an earlier STEM lookup cannot populate a changed or newer recovery view', async () => {
  let resolve;
  const { instance } = form({ pendingAttachments: () => new Promise(r => { resolve = r; }) });
  const old = instance.loadPendingAttachments();
  instance.recordId = 'other-stem';
  resolve([{ Id: 'out-of-scope', Name: 'Old view' }]);
  await old;
  assert.equal(instance.pendingAttachments.length, 0);
});

test('a failed attachment lookup does not interrupt the legacy USD review', async () => {
  const { instance, calls } = form({
    versioned: false,
    pendingAttachments: async () => { throw new Error('Read unavailable'); },
  });
  await instance.loadPendingAttachments();
  assert.match(instance.attachmentLookupError, /could not be loaded/);
  assert.equal(instance.showPendingAttachments, false);
  await instance.refreshCurrencyReview();
  assert.equal(instance.usesInvoiceDateRates, false);
  assert.equal(calls.legacy.length, 1);
  assert.equal(calls.record.length, 0);
});
