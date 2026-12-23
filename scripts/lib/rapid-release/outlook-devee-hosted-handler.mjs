import { canonical, digest, requireCondition as check } from './outlook-devee-wire.mjs';
import { createHostedDeveeBinding, DEVEE_HOSTED_ENDPOINT, DEVEE_HOSTED_FILENAMES, verifyHostedDeveeReceipt } from './outlook-devee-hosted-request.mjs';

import { readHostedDeveeDiagnostic } from './outlook-devee-hosted-diagnostic.mjs';

const origin = new URL(DEVEE_HOSTED_ENDPOINT).origin;
const isDigest = value => /^[a-f0-9]{64}$/u.test(value ?? '');
const respond = (status, data) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const exact = (record, keys) => record && Object.keys(record).length === keys.length
  && keys.every(key => Object.hasOwn(record, key));

export async function readDeveeHostedJson(request, limit = 20000) {
  const body = request.body?.getReader();
  check(body, 'DEVEE_HOSTED_BODY_REFUSED');
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await body.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await body.cancel();
        check(false, 'DEVEE_HOSTED_BODY_REFUSED');
      }
      chunks.push(value);
    }
  } finally { body.releaseLock(); }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

// The authenticated host uses the signed mailbox verifier and the durable
// owner journal. A claim must be consumed atomically before invoking DEVEE.
export function createHostedDeveeRehearsalHandler({ verifyMailbox, claim, rollback, readReceipt, readReadiness, recordFailure, now = Date.now }) {
  check([verifyMailbox, claim, rollback, readReceipt, readReadiness].every(dependency => typeof dependency === 'function'),
    'DEVEE_HOSTED_ADAPTER_REQUIRED');
  return async request => {
    let claimed;
    let stage = 'execution';
    try {
      if (request.url === DEVEE_HOSTED_ENDPOINT && request.method === 'GET') {
        const observed = await readReadiness();
        check(exact(observed, ['leaseReceipt', 'deploymentId', 'applicationSha', 'controllerSha'])
          && Number.isSafeInteger(observed.leaseReceipt) && observed.leaseReceipt > 0
          && /^dpl_[A-Za-z0-9]+$/u.test(observed.deploymentId)
          && /^[a-f0-9]{40}$/u.test(observed.applicationSha) && /^[a-f0-9]{40}$/u.test(observed.controllerSha),
        'DEVEE_HOSTED_ADAPTER_REQUIRED');
        return respond(200, observed);
      }
      const header = request.headers.get('authorization') ?? '';
      const assertion = /^Bearer ([\w.-]{1,8192})$/u.exec(header)?.[1];
      check(request.url === DEVEE_HOSTED_ENDPOINT && request.method === 'POST'
        && request.headers.get('origin') === origin && request.headers.get('content-type') === 'application/json'
        && assertion, 'DEVEE_HOSTED_REQUEST_REFUSED');
      const parsed = await readDeveeHostedJson(request);
      check(exact(parsed, ['binding', 'files']) && Array.isArray(parsed.files) && parsed.files.length === 2,
        'DEVEE_HOSTED_REQUEST_REFUSED');
      const binding = createHostedDeveeBinding(parsed.binding, now());
      check(canonical(binding) === canonical(parsed.binding), 'DEVEE_HOSTED_REQUEST_REFUSED');
      const validUntil = await verifyMailbox(assertion, binding);
      check(Number.isSafeInteger(validUntil) && validUntil > now(), 'DEVEE_HOSTED_MAILBOX_REFUSED');
      const files = parsed.files.map((file, index) => {
        check(exact(file, ['filename', 'nominationId', 'sha256', 'base64'])
          && file.filename === DEVEE_HOSTED_FILENAMES[index] && file.nominationId === binding.nominationIds[index]
          && file.sha256 === binding.caseHashes[index] && typeof file.base64 === 'string', 'DEVEE_HOSTED_REQUEST_REFUSED');
        const bytes = Buffer.from(file.base64, 'base64');
        check(bytes.toString('base64') === file.base64 && bytes.subarray(0, 5).toString() === '%PDF-'
          && digest(bytes) === file.sha256, 'DEVEE_HOSTED_REQUEST_REFUSED');
        return { filename: file.filename, nominationId: file.nominationId, sha256: file.sha256, bytes };
      });
      const expiresAt = Math.min(binding.expiresAt, validUntil);
      check(now() < expiresAt, 'DEVEE_HOSTED_LEASE_REFUSED');
      const lease = await claim(binding, expiresAt);
      check(lease?.claimed === true && isDigest(lease.traceDigest), 'DEVEE_HOSTED_LEASE_REFUSED');
      claimed = { binding, traceDigest: lease.traceDigest };
      const executionExpiry = Math.min(expiresAt, lease.expiresAt ?? expiresAt);
      check(executionExpiry > now(), 'DEVEE_HOSTED_LEASE_REFUSED');
      const proof = await rollback({ binding, files,
        delegatedAssertion: request.headers.get('x-fcos-devee-oauth-assertion'),
        signal: AbortSignal.timeout(Math.max(1, executionExpiry - now())) });
      stage = 'receipt';
      check(proof?.orgId === binding.orgId && proof.actorId === binding.actorId, 'DEVEE_HOSTED_OUTCOME_UNKNOWN');
      const cases = binding.nominationIds.map(id => proof.cases?.find(item => item.nominationId === id));
      const { applicationSha, scopeHash, orgId, actorId, isSandbox, unrelatedNominationId, operationDigest } = binding;
      const result = { applicationSha, scopeHash, orgId, actorId, isSandbox, unrelatedNominationId, operationDigest,
        expiresAt: binding.expiresAt, rolledBack: proof.rolledBack, unrelatedRefused: proof.unrelatedRefused,
        swappedRefused: proof.swappedRefused, cases, traceDigest: lease.traceDigest };
      verifyHostedDeveeReceipt(binding, { ...result, receiptDigest: digest(result) }, files.map(file => file.bytes.length));
      const receipt = await readReceipt({ binding, traceDigest: lease.traceDigest, result });
      check(receipt === digest(result), 'DEVEE_HOSTED_RECEIPT_UNVERIFIED');
      const body = { ...result, receiptDigest: receipt };
      verifyHostedDeveeReceipt(binding, body, files.map(file => file.bytes.length));
      return respond(200, body);
    } catch (error) {
      if (claimed && recordFailure) {
        const diagnostic = stage === 'execution' && readHostedDeveeDiagnostic(error?.diagnostic);
        try {
          await recordFailure({
            ...claimed, diagnostic: diagnostic || { stage, revocation: stage === 'receipt' ? 'verified' : 'unverified' },
          });
        } catch { /* Preserve the original claim when its diagnostic write is uncertain. */ }
      }
      return respond(409, { code: 'DEVEE_HOSTED_REHEARSAL_UNVERIFIED' });
    }
  };
}
