import { randomUUID } from 'node:crypto';
import { canonical, digest, isDigest, requireCondition as check } from './outlook-devee-wire.mjs';
import { createHostedDeveeBinding, verifyHostedDeveeReceipt } from './outlook-devee-hosted-request.mjs';

import { readHostedDeveeDiagnostic } from './outlook-devee-hosted-diagnostic.mjs';

const kind = 'fcos-outlook-devee-blob-journal/v1';
const commonKeys = ['kind', 'binding', 'expiresAt', 'state'];
const fileSizes = [3454, 618];
const maximumRecordBytes = 8192;
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const validTime = value => Number.isSafeInteger(value) && value > 0;

function assertStrongEtag(etag) {
  // Conditional mutations must use the provider's actual strong validator.
  check(typeof etag === 'string' && etag.length <= 256 && /^"[^"\s]+"$/u.test(etag),
    'DEVEE_HOSTED_JOURNAL_ETAG_REFUSED');
}

function verifiedBinding(binding) {
  check(validTime(binding?.expiresAt), 'DEVEE_HOSTED_JOURNAL_BINDING_REFUSED');
  const pinned = createHostedDeveeBinding(binding, binding.expiresAt - 1);
  check(canonical(binding) === canonical(pinned), 'DEVEE_HOSTED_JOURNAL_BINDING_REFUSED');
  return pinned;
}

export function createDeveeBlobLease({ binding, expiresAt }) {
  const pinned = verifiedBinding(binding);
  check(validTime(expiresAt) && expiresAt <= pinned.expiresAt, 'DEVEE_HOSTED_JOURNAL_EXPIRY_REFUSED');
  return { kind, binding: pinned, expiresAt, state: 'ready' };
}

function verifyCompletion(binding, traceDigest, result, receiptDigest) {
  check(isDigest(traceDigest) && result?.traceDigest === traceDigest && digest(result) === receiptDigest,
    'DEVEE_HOSTED_JOURNAL_RECEIPT_REFUSED');
  verifyHostedDeveeReceipt(binding, { ...result, receiptDigest }, fileSizes);
  check(!Object.hasOwn(result, 'receiptDigest'), 'DEVEE_HOSTED_JOURNAL_RECEIPT_REFUSED');
}

async function readRecord(stream) {
  const reader = stream.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maximumRecordBytes) {
        await reader.cancel();
        check(false, 'DEVEE_HOSTED_JOURNAL_RECORD_REFUSED');
      }
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } finally {
    reader.releaseLock();
  }
}

export function createHostedDeveeBlobJournal({ get, put, remove, storeId, pathname, now = Date.now } = {}) {
  check(typeof get === 'function' && typeof put === 'function' && typeof now === 'function'
    && (remove === undefined || typeof remove === 'function')
    && typeof storeId === 'string' && /^store_[A-Za-z0-9]{6,128}$/u.test(storeId)
    && typeof pathname === 'string' && pathname.length <= 300
    && /^(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_-]*\.json$/u.test(pathname),
  'DEVEE_HOSTED_JOURNAL_CONFIGURATION_REFUSED');
  const scope = { access: 'private', storeId };
  const readOptions = { ...scope, useCache: false, headers: { 'accept-encoding': 'identity' } };

  async function read(binding) {
    let value, etag;
    try {
      const native = await get(pathname, readOptions);
      etag = native?.blob?.etag;
      check(native?.statusCode === 200 && native.blob.pathname === pathname && native.stream,
      'DEVEE_HOSTED_JOURNAL_RECORD_REFUSED');
      value = await readRecord(native.stream);
    } catch {
      check(false, 'DEVEE_HOSTED_JOURNAL_RECORD_REFUSED');
    }

    check(value?.kind === kind && canonical(value.binding) === canonical(binding)
      && validTime(value.expiresAt) && value.expiresAt <= binding.expiresAt, 'DEVEE_HOSTED_JOURNAL_RECORD_REFUSED');
    const ready = value.state === 'ready' && exact(value, commonKeys);
    const claimed = value.state === 'claimed' && exact(value, [...commonKeys, 'traceDigest']) && isDigest(value.traceDigest);
    const complete = value.state === 'complete' && exact(value, [...commonKeys, 'traceDigest', 'result', 'receiptDigest']);
    const failed = value.state === 'failed' && exact(value, [...commonKeys, 'traceDigest', 'diagnostic'])
      && isDigest(value.traceDigest) && readHostedDeveeDiagnostic(value.diagnostic);
    check(ready || claimed || complete || failed, 'DEVEE_HOSTED_JOURNAL_RECORD_REFUSED');
    if (complete) verifyCompletion(binding, value.traceDigest, value.result, value.receiptDigest);
    return { value, etag };
  }

  async function replace(binding, etag, next) {
    assertStrongEtag(etag);
    try {
      await put(pathname, canonical(next), {
        ...scope, contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, ifMatch: etag,
      });
    } catch {
      // The original write may have reached storage. Check its exact postimage once.
    }
    return (await read(binding)).value;
  }

  return {
    async claim(binding, expiresAt) {
      const pinned = verifiedBinding(binding);
      const { value, etag } = await read(pinned);
      const leaseExpiry = Math.min(expiresAt, value.expiresAt);
      check(validTime(expiresAt) && expiresAt <= pinned.expiresAt && validTime(leaseExpiry)
        && leaseExpiry > now() && value.state === 'ready', 'DEVEE_HOSTED_JOURNAL_CLAIM_REFUSED');
      const traceDigest = digest({ binding: pinned, leaseExpiry, nonce: randomUUID() });
      const next = { ...value, expiresAt: leaseExpiry, state: 'claimed', traceDigest };
      const observed = await replace(pinned, etag, next);
      check(canonical(observed) === canonical(next) && now() < leaseExpiry, 'DEVEE_HOSTED_JOURNAL_CLAIM_REFUSED');
      return { claimed: true, traceDigest, expiresAt: leaseExpiry };
    },

    async complete({ binding, traceDigest, result }) {
      const pinned = verifiedBinding(binding);
      check(result && typeof result === 'object' && !Array.isArray(result), 'DEVEE_HOSTED_JOURNAL_RECEIPT_REFUSED');
      const receiptDigest = digest(result);
      verifyCompletion(pinned, traceDigest, result, receiptDigest);
      const { value, etag } = await read(pinned);
      check(value.traceDigest === traceDigest, 'DEVEE_HOSTED_JOURNAL_RECEIPT_REFUSED');
      if (value.state === 'complete') {
        check(value.receiptDigest === receiptDigest, 'DEVEE_HOSTED_JOURNAL_RECEIPT_REFUSED');
        return receiptDigest;
      }
      check(value.state === 'claimed' && now() < value.expiresAt, 'DEVEE_HOSTED_JOURNAL_RECEIPT_REFUSED');
      const next = { ...value, state: 'complete', result, receiptDigest };
      const observed = await replace(pinned, etag, next);
      check(canonical(observed) === canonical(next), 'DEVEE_HOSTED_JOURNAL_RECEIPT_REFUSED');
      return receiptDigest;
    },

    async recordFailure({ binding, traceDigest, diagnostic }) {
      const pinned = verifiedBinding(binding);
      const safe = readHostedDeveeDiagnostic(diagnostic);
      const { value, etag } = await read(pinned);
      check(safe && value.traceDigest === traceDigest && value.state === 'claimed',
        'DEVEE_HOSTED_JOURNAL_DIAGNOSTIC_REFUSED');
      const next = { ...value, state: 'failed', diagnostic: safe };
      const observed = await replace(pinned, etag, next);
      check(canonical(observed) === canonical(next), 'DEVEE_HOSTED_JOURNAL_DIAGNOSTIC_REFUSED');
    },

    async readFailure(binding) {
      const { value } = await read(verifiedBinding(binding));
      return value.state === 'failed' ? readHostedDeveeDiagnostic(value.diagnostic) : null;
    },

    async readResult(binding) {
      const { value } = await read(verifiedBinding(binding));
      return value.state === 'complete' ? { ...value.result, receiptDigest: value.receiptDigest } : null;
    },

    // Only the owner may supply a delete adapter after retaining the native receipt.
    async removeCompleted(binding, receiptDigest) {
      const pinned = verifiedBinding(binding);
      const { value, etag } = await read(pinned);
      check(typeof remove === 'function' && value.state === 'complete' && value.receiptDigest === receiptDigest
        && now() >= pinned.expiresAt, 'DEVEE_HOSTED_JOURNAL_REMOVAL_REFUSED');
      assertStrongEtag(etag);
      try {
        await remove(pathname, { storeId, ifMatch: etag });
      } catch {
        // Confirm deletion without repeating the conditional operation.
      }
      const observed = await get(pathname, readOptions);
      check(observed === null, 'DEVEE_HOSTED_JOURNAL_REMOVAL_REFUSED');
      return { removed: true };
    },
  };
}
