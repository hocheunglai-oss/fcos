import assert from 'node:assert/strict';
import test from 'node:test';
import { createNominationFilingService, filingHash, pilotPdfProof } from '../api/_nominationFiling.js';
import { createNominationGateway } from '../api/_nominationFilingGateway.js';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { prepareSource, readCurrent, renderBodyPdf, revalidateSource } from '../src/outlook/hostedSources.js';
import { filingIdentity, isVerifiedReceipt } from '../src/outlookFiling/api.js';
import { createHandoffReceiver, encodeHandoff } from '../src/outlookFiling/handoff.js';

const environment = fcosSalesforceEnvironment('production');
const context = { profile: { active: true, id: 'synthetic-fcos-pilot' } };
const destination = { environment: 'production', recordId: 'a0N000000000000AAA', slot: 'NOM B' };
const salesforceUserId = '005000000000000AAA';
const contentDocumentId = '069000000000000AAA';
const contentVersionId = '068000000000000AAA';
const now = Date.parse('2026-01-01T00:00:00Z');
const bridge = '/apexrest/fcos/nomination-filing/v1';
const clone = structuredClone;

async function reviewedFile(kind) {
  const email = {
    from: 'synthetic-sender@example.test',
    to: 'synthetic-recipient@example.test',
    date: 'Thu, 01 Jan 2026 00:00:00 +0000',
    subject: 'Synthetic nomination for pilot lifecycle test',
    text: 'Synthetic test message. No real nomination or business transaction.',
  };
  const attachment = kind === 'attachment'
    ? Buffer.from(await renderBodyPdf({ ...email, text: 'Synthetic attachment content.' }))
    : null;
  const attachmentId = 'synthetic-attachment-id';
  const succeed = (returnValue) => (callback) => callback({ status: 'succeeded', value: returnValue });
  const item = {
    itemId: 'synthetic-message-' + kind,
    itemType: 'message',
    subject: email.subject,
    attachments: attachment ? [{
      id: attachmentId, name: 'Synthetic nomination attachment.pdf', contentType: 'application/pdf',
      size: attachment.length, attachmentType: 'file', isInline: false,
    }] : [],
    body: { getAsync: (_format, callback) => succeed(email.text)(callback) },
    getAllInternetHeadersAsync: succeed(`From: ${email.from}\r\nTo: ${email.to}\r\nDate: ${email.date}`),
    getAttachmentContentAsync: (id, callback) => {
      assert.equal(id, attachmentId);
      succeed({ format: 'base64', content: attachment.toString('base64') })(callback);
    },
  };
  const office = { context: { requirements: { isSetSupported: () => true }, mailbox: { item } } };
  const selected = await readCurrent(office);
  const source = kind === 'attachment' ? { kind, id: attachmentId } : { kind };
  const prepared = await prepareSource(office, selected, source);
  const fresh = await revalidateSource(office, selected, prepared);
  const { meta, parts } = encodeHandoff(fresh);
  const origin = 'https://fcos.example.test';
  const attempt = 'a'.repeat(48);
  const receive = createHandoffReceiver(origin, attempt);
  const transfer = (message) => receive({ origin, message: JSON.stringify({ ...message, attempt }) });
  await transfer({ type: 'start', meta });
  let result;
  for (const [index, part] of parts.entries()) result = await transfer({ type: 'file-part', index, part });
  assert.equal(result.file.kind, kind);
  assert.equal(result.file.sourceId, selected.snapshot);
  assert.deepEqual(Buffer.from(result.file.base64, 'base64'), attachment ?? Buffer.from(fresh.bytes));
  return result.file;
}

function memoryLedger() {
  const operations = new Map();

  function settle(op, result) {
    op.receipts.push(clone(result.receipt));
    op.snapshot = clone(result.snapshot);
    op.cursor += 1;
    op.state = 'complete';
    delete op.pending;
    return clone(op);
  }

  return {
    async create(op) { operations.set(op.id, clone(op)); },
    async read(id) { return clone(operations.get(id)); },
    async completed(userId, orgId, target, files) {
      const receipts = [...operations.values()].filter(op => op.userId === userId && op.orgId === orgId
        && filingHash(op.destination) === filingHash(target)).flatMap(op => op.receipts);
      return files.map(file => clone(receipts.find(receipt => receipt.sha256 === file.sha256
        && receipt.fileName === file.name && receipt.mime === file.mime) ?? null));
    },
    async claim(id, userId, cursor, pending) {
      const op = operations.get(id);
      if (op.userId !== userId || op.cursor !== cursor || op.state !== 'confirmed') return null;
      const attemptId = 'synthetic-claim-' + id;
      op.pending = { ...pending, attemptId };
      op.state = 'uncertain';
      return attemptId;
    },
    async advance(id, claim, result) {
      const op = operations.get(id);
      assert.equal(claim, op.pending.attemptId);
      return settle(op, result);
    },
    async uncertain(id, claim, pending) {
      const op = operations.get(id);
      assert.equal(claim, op.pending.attemptId);
      assert.equal(pending.requestKey, op.pending.requestKey);
      op.pending.code = pending.code;
    },
    async recover(id, { cursor, requestKey, attemptId }, result) {
      const op = operations.get(id);
      if (op.state !== 'uncertain' || op.cursor !== cursor
        || op.pending.requestKey !== requestKey || op.pending.attemptId !== attemptId) return null;
      return settle(op, result);
    },
  };
}

function createHarness(file, { loseCommitResponse = false } = {}) {
  const sourceHash = 'b'.repeat(64);
  const env = {
    FCOS_ENABLE_NOMINATION_FILING: 'true',
    FCOS_ENABLE_NOMINATION_RECEIPT_RECOVERY: 'true',
    FCOS_NOMINATION_FILING_ENVIRONMENT: environment.key,
    FCOS_NOMINATION_FILING_DEPLOYED_SOURCE_HASH: sourceHash,
    FCOS_NOMINATION_FILING_APPROVED_SOURCE_HASH: sourceHash,
  };
  function grantFor(approvedFile) {
    const grant = {
      userId: context.profile.id, orgId: environment.orgId, recordId: destination.recordId, slot: destination.slot,
      salesforceUserId, expiresAt: now + 60_000, permissionsVerified: true, audienceVerified: true,
    };
    return { ...grant, proofHash: pilotPdfProof(grant, approvedFile.sha256) };
  }
  let activeGrant = grantFor(file);
  let exposeReceipt = !loseCommitResponse;
  const calls = [];
  const files = [];
  const audit = new Map();
  const originalResults = new Map();
  let snapshot = {
    recordId: destination.recordId, slot: destination.slot, salesforceUserId, fingerprint: 'synthetic-before',
    versionNumber: 0, documentId: null, receivedStatus: null,
  };

  // The real gateway is wired only to this in-memory Salesforce protocol fixture.
  const request = async (path, options) => {
    const url = new URL(path, 'https://transport.example.test');
    calls.push({ method: options?.method ?? 'GET', path: url.pathname });
    if (url.pathname === '/query/') {
      assert.equal(url.searchParams.get('q'), 'SELECT Id, IsSandbox FROM Organization LIMIT 1');
      return { records: [{ Id: environment.orgId, IsSandbox: false }] };
    }
    if (url.pathname === bridge + '/snapshot') {
      assert.equal(url.searchParams.get('recordId'), destination.recordId);
      assert.equal(url.searchParams.get('slot'), destination.slot);
      assert.equal(url.searchParams.get('userId'), salesforceUserId);
      return clone(snapshot);
    }
    if (url.pathname === bridge + '/receipt') {
      const previous = audit.get(url.searchParams.get('key'));
      return exposeReceipt && previous ? { ...clone(originalResults.get(previous.key)), currentSnapshot: clone(snapshot) } : null;
    }
    if (url.pathname === bridge + '/reconcile') {
      const original = originalResults.get(url.searchParams.get('key'));
      assert.equal(url.searchParams.get('recordId'), destination.recordId);
      return exposeReceipt && original?.requestHash === url.searchParams.get('requestHash') ? clone(original) : null;
    }
    assert.equal(url.pathname, bridge);
    assert.equal(options?.method, 'POST');
    assert.equal(options.retryOnExpiredSession, false);
    const payload = options.body;
    assert.deepEqual(payload.destination, destination);
    assert.equal(payload.salesforceUserId, salesforceUserId);
    assert.equal(payload.expectedSnapshot, snapshot.fingerprint);
    assert.equal(audit.has(payload.requestKey), false, 'duplicate write reached transport');
    const uploaded = payload.file;
    assert.equal(filingHash(Buffer.from(uploaded.base64, 'base64')), uploaded.sha256);
    const versionNumber = snapshot.versionNumber + 1;
    const versionId = versionNumber === 1 ? contentVersionId : contentVersionId.slice(0,-1) + String(versionNumber);

    snapshot = {
      ...snapshot, fingerprint: 'synthetic-after-' + versionNumber, versionNumber, documentId: contentDocumentId,
      receivedStatus: '🟢', currentMime: uploaded.mime, latestName: uploaded.name,
    };
    const receipt = {
      // This flag is part of the native receipt schema. The entire fixture is synthetic.
      mock: false, key: payload.requestKey, sha256: uploaded.sha256, fileName: uploaded.name, mime: uploaded.mime, size: uploaded.size,
      recordId: destination.recordId, slot: destination.slot, salesforceUserId, contentDocumentId, contentVersionId: versionId,
      versionNumber: snapshot.versionNumber, slotVerified: true, receivedVerified: true,
      receivedStatus: snapshot.receivedStatus, snapshotFingerprint: snapshot.fingerprint,
      recordUrl: environment.instanceUrl + '/lightning/r/Nomination__c/' + destination.recordId + '/view',
      fileUrl: environment.instanceUrl + '/lightning/r/ContentDocument/' + contentDocumentId + '/view',
    };
    files.push({ contentDocumentId, contentVersionId: versionId, fileName: uploaded.name, base64: uploaded.base64 });
    audit.set(receipt.key, clone(receipt));
    originalResults.set(receipt.key, { receipt: clone(receipt), snapshot: clone(snapshot), requestHash: payload.requestHash });
    if (loseCommitResponse) throw new Error('Synthetic lost response after commit');
    return { receipt, snapshot: clone(snapshot) };
  };

  const ledger = memoryLedger();
  const gateway = createNominationGateway({ request, instance: () => environment.instanceUrl, env });
  const service = createNominationFilingService({ ledger, gateway, authorize: async () => clone(activeGrant), now: () => now });
  return {
    service, ledger, calls, files, audit,
    approveFile: (approvedFile) => { activeGrant = grantFor(approvedFile); },
    switchOff: () => { env.FCOS_ENABLE_NOMINATION_FILING = 'false'; },
    revokeGrant: () => { activeGrant = null; },
    publishReceipt: () => { exposeReceipt = true; },
  };
}

async function confirmFile(service, file) {
  const input = { destination, files: [filingIdentity(file)] };
  const proposal = await service.proposal(context, input);
  const confirmation = await service.confirm(context, { ...input, proposalHash: filingHash(proposal) });
  assert.equal(confirmation.proposalHash, filingHash(proposal));
  return { proposal, upload: { ...confirmation, destination, file } };
}

for (const kind of ['body', 'attachment']) {
  test(`synthetic Outlook ${kind} files once and retains the file and audit after pilot shutdown`, async () => {
    const file = await reviewedFile(kind);
    const { service, ledger, calls, files, audit, approveFile, switchOff, revokeGrant } = createHarness(file);
    const input = { destination, files: [filingIdentity(file)] };
    const otherFile = await reviewedFile(kind === 'body' ? 'attachment' : 'body');
    await assert.rejects(service.proposal(context, { ...input, files: [filingIdentity(otherFile)] }),
      { code: 'PILOT_PDF_NOT_GRANTED' });

    const { proposal, upload } = await confirmFile(service, file);
    assert.equal(proposal.files[0].action, 'new-version');
    assert.equal(proposal.files[0].projectedVersion, 1);
    assert.equal(proposal.projectedLatest, file.name);
    assert.equal(files.length, 0);
    assert.equal(audit.size, 0);

    const receipt = await service.upload(context, upload);
    assert.equal(isVerifiedReceipt(receipt, file, destination), true);
    assert.equal(receipt.action, 'new-version');
    assert.equal(receipt.workflow, 'set-received-green');
    assert.equal(receipt.receivedStatus, '🟢');
    const completed = await service.reconcile(context, upload);
    assert.deepEqual(completed, { state: 'complete', receipts: [receipt], cursor: 1 });
    assert.deepEqual(files, [{ contentDocumentId, contentVersionId, fileName: file.name, base64: file.base64 }]);
    assert.equal(audit.get(receipt.key).contentVersionId, receipt.contentVersionId);

    await assert.rejects(service.upload(context, upload), { code: 'FILE_ORDER_OR_IDENTITY_CHANGED' });
    const duplicate = await confirmFile(service, file);
    assert.equal(duplicate.proposal.files[0].action, 'already-filed');
    assert.equal(duplicate.proposal.files[0].projectedVersion, 1);
    assert.deepEqual(await service.upload(context, duplicate.upload), {
      ...receipt, action: 'already-filed', workflow: 'unchanged',
    });

    approveFile(otherFile);
    const pending = await confirmFile(service, otherFile);
    assert.equal(pending.proposal.files[0].action, 'new-version');
    assert.equal(pending.proposal.files[0].projectedVersion, 2);
    const nextInput = { destination, files: [filingIdentity(otherFile)] };
    const savedFile = clone(files);
    const savedAudit = clone(audit);
    const savedOperation = await ledger.read(upload.operationId);
    const pendingOperation = await ledger.read(pending.upload.operationId);
    const beforeShutdown = calls.length;

    switchOff();
    await assert.rejects(service.proposal(context, nextInput), { code: 'NOMINATION_FILING_NOT_ACTIVATED' });
    await assert.rejects(service.upload(context, pending.upload), { code: 'NOMINATION_FILING_NOT_ACTIVATED' });
    revokeGrant();
    await assert.rejects(service.proposal(context, nextInput), { code: 'RECORD_SLOT_FORBIDDEN' });
    await assert.rejects(service.upload(context, pending.upload), { code: 'RECORD_SLOT_FORBIDDEN' });
    assert.equal(calls.length, beforeShutdown);
    assert.equal(calls.filter(call => call.method === 'POST').length, 1);
    assert.deepEqual(files, savedFile);
    assert.deepEqual(audit, savedAudit);
    assert.deepEqual(await ledger.read(upload.operationId), savedOperation);
    assert.deepEqual(await ledger.read(pending.upload.operationId), pendingOperation);
    assert.equal(pendingOperation.state, 'confirmed');
    assert.deepEqual(pendingOperation.receipts, []);
  });
}

test('synthetic lost commit response requires readback before completing and blocks a repeat write', async () => {
  const file = await reviewedFile('attachment');
  const { service, ledger, calls, files, audit, publishReceipt, revokeGrant, switchOff } = createHarness(file, { loseCommitResponse: true });
  const { upload } = await confirmFile(service, file);
  await assert.rejects(service.upload(context, upload), { code: 'RECONCILIATION_REQUIRED' });
  const pending = await ledger.read(upload.operationId);
  assert.equal(pending.state, 'uncertain');
  assert.deepEqual(pending.receipts, []);
  assert.equal(files.length, 1);
  assert.equal(audit.size, 1);
  assert.equal(audit.has(pending.pending.requestKey), true);
  await assert.rejects(service.upload(context, upload), { code: 'OPERATION_BUSY_OR_RECONCILIATION_REQUIRED' });
  assert.deepEqual(await service.reconcile(context, upload), { state: 'uncertain', receipts: [], cursor: 0 });

  publishReceipt();
  revokeGrant();
  switchOff();
  const recovered = await service.reconcile(context, upload);
  assert.equal(recovered.state, 'recovered');
  assert.equal(recovered.receipt.key, pending.pending.requestKey);
  assert.equal(isVerifiedReceipt(recovered.receipt, file, destination), true);
  assert.deepEqual(await service.reconcile(context, upload), { state: 'complete', receipts: [recovered.receipt], cursor: 1 });
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  assert.equal(files.length, 1);
  assert.equal(audit.size, 1);
});

test('Outlook body followed by PDF attachment appends to the same nomination document', async () => {
  const body = await reviewedFile('body');
  const attachment = await reviewedFile('attachment');
  const harness = createHarness(body);
  const first = await confirmFile(harness.service, body);
  const initial = await harness.service.upload(context, first.upload);
  harness.approveFile(attachment);
  const second = await confirmFile(harness.service, attachment);
  const revision = await harness.service.upload(context, second.upload);
  assert.deepEqual([initial.versionNumber, revision.versionNumber], [1, 2]);
  assert.equal(initial.contentDocumentId, revision.contentDocumentId);
  assert.notEqual(initial.contentVersionId, revision.contentVersionId);
  assert.equal(harness.files[0].base64, body.base64);
  assert.equal(harness.files[1].base64, attachment.base64);
});
