import { createHash } from 'node:crypto';
import { digest } from './outlook-devee-wire.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { rollbackOwnerScope, pr542DeveeRehearsal, pr542DeveeRehearsalScopeHash } from './outlook-devee-wire.mjs';

export const DEVEE_HOSTED_ENDPOINT = 'https://fcos-outlook-startup-pilot.vercel.app/api/outlook/nom-b-devee-rehearsal';
export const DEVEE_HOSTED_FILENAMES = Object.freeze(['NOM B email body.pdf', 'FCOS-DEVEE-synthetic-NOM-B.pdf']);
const endpoint = DEVEE_HOSTED_ENDPOINT;
const id = value => typeof value === 'string' && /^[A-Za-z0-9]{18}$/.test(value);
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const fail = code => { throw new Error(code); };
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));

// This client does not install or authorize a host. The caller must hold the
// protected owner lock and resolve uncertain submissions through its journal.
export function createHostedDeveeBinding(enrollment, timestamp) {
  const org = fcosSalesforceEnvironment('devee');
  const ids = [...(Array.isArray(enrollment?.nominationIds) ? enrollment.nominationIds : []), enrollment?.unrelatedNominationId];
  if (!org.isSandbox || enrollment?.isSandbox !== true || enrollment.orgId !== org.orgId
    || enrollment.actorId !== rollbackOwnerScope.actorId || ids.length !== 3 || !ids.every(id)
    || new Set(ids).size !== 3 || !Number.isSafeInteger(enrollment.expiresAt)
    || !Number.isFinite(timestamp) || enrollment.expiresAt <= timestamp || enrollment.expiresAt > timestamp + 300000
    || !hash(enrollment.operationDigest)) {
    fail('DEVEE_HOSTED_REQUEST_INVALID');
  }
  const binding = Object.freeze({ applicationSha: pr542DeveeRehearsal.applicationSha, scopeHash: pr542DeveeRehearsalScopeHash,
    orgId: org.orgId, actorId: rollbackOwnerScope.actorId, isSandbox: true, expiresAt: enrollment.expiresAt,
    nominationIds: Object.freeze(ids.slice(0, 2)), unrelatedNominationId: ids[2],
    caseHashes: Object.freeze([...rollbackOwnerScope.cases]), operationDigest: enrollment.operationDigest });
  return binding;
}

export async function requestHostedDeveeRehearsal({ enrollment, files, signedAssertion, getOperatorAssertion, delegatedAssertion, verifyLease, fetchImpl = fetch, now = Date.now } = {}) {
  const binding = createHostedDeveeBinding(enrollment, now());
  const validAssertion = value => typeof value === 'string' && value.length <= 8192
    && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u.test(value);
  if (!(validAssertion(signedAssertion) || typeof getOperatorAssertion === 'function') || (delegatedAssertion !== undefined
      && (typeof delegatedAssertion !== 'string' || delegatedAssertion.length > 8192
        || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u.test(delegatedAssertion)))
    || typeof verifyLease !== 'function' || typeof fetchImpl !== 'function'
    || !Array.isArray(files) || files.length !== 2) fail('DEVEE_HOSTED_REQUEST_INVALID');
  const payloadFiles = files.map((file, index) => {
    if (file?.filename !== DEVEE_HOSTED_FILENAMES[index] || !Buffer.isBuffer(file.bytes)
      || file.bytes.length === 0 || file.bytes.length > 524288 || file.bytes.subarray(0, 5).toString() !== '%PDF-'
      || createHash('sha256').update(file.bytes).digest('hex') !== binding.caseHashes[index]) fail('DEVEE_HOSTED_REQUEST_INVALID');
    return { filename: file.filename, nominationId: binding.nominationIds[index], sha256: binding.caseHashes[index], base64: file.bytes.toString('base64') };
  });
  if (Buffer.byteLength(JSON.stringify({ files: payloadFiles })) > 16384) fail('DEVEE_HOSTED_REQUEST_INVALID');
  let verified;
  try { verified = await verifyLease(binding); } catch { fail('DEVEE_HOSTED_LEASE_UNVERIFIED'); }
  if (verified !== true || now() >= binding.expiresAt) fail('DEVEE_HOSTED_LEASE_UNVERIFIED');
  let response, body;
  try {
    const assertion = getOperatorAssertion ? await getOperatorAssertion(binding) : signedAssertion;
    if (!validAssertion(assertion)) fail('DEVEE_HOSTED_REQUEST_INVALID');
    response = await fetchImpl(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(Math.max(1, Math.min(60000, binding.expiresAt - now()))),
      headers: { origin: new URL(endpoint).origin, 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${assertion}`,
        ...(delegatedAssertion && { 'x-fcos-devee-oauth-assertion': delegatedAssertion }) },
      body: JSON.stringify({ binding, files: payloadFiles }) });
    if (!response.ok || response.redirected || (response.url && response.url !== endpoint)) fail('DEVEE_HOSTED_OUTCOME_UNKNOWN');
    body = await response.json();
  } catch { fail('DEVEE_HOSTED_OUTCOME_UNKNOWN'); }
  return verifyHostedDeveeReceipt(binding, body, files.map(file => file.bytes.length));
}

export function verifyHostedDeveeReceipt(binding, body, byteLengths) {
  const keys = ['applicationSha', 'scopeHash', 'orgId', 'actorId', 'isSandbox', 'expiresAt', 'unrelatedNominationId',
    'operationDigest', 'rolledBack', 'unrelatedRefused', 'swappedRefused', 'cases', 'traceDigest', 'receiptDigest'];
  if (!Array.isArray(byteLengths) || byteLengths.length !== 2 || !byteLengths.every(n => Number.isSafeInteger(n) && n > 0 && n <= 524288)
    || !exact(body, keys) || body.applicationSha !== binding.applicationSha || body.scopeHash !== binding.scopeHash
    || body.orgId !== binding.orgId || body.actorId !== binding.actorId || body.isSandbox !== true
    || body.expiresAt !== binding.expiresAt || body.unrelatedNominationId !== binding.unrelatedNominationId
    || body.operationDigest !== binding.operationDigest || body.rolledBack !== true || body.unrelatedRefused !== true || body.swappedRefused !== true
    || !hash(body.traceDigest) || !hash(body.receiptDigest) || !Array.isArray(body.cases) || body.cases.length !== 2
    || !body.cases.every((item, index) => exact(item, ['nominationId', 'sha256', 'bytes', 'receivedVerified'])
      && item.nominationId === binding.nominationIds[index] && item.sha256 === binding.caseHashes[index]
      && item.bytes === byteLengths[index] && item.receivedVerified === true)) fail('DEVEE_HOSTED_RESPONSE_UNVERIFIED');
  const { receiptDigest, ...content } = body;
  if (digest(content) !== receiptDigest) fail('DEVEE_HOSTED_RESPONSE_UNVERIFIED');
  return { passed: true, orgId: binding.orgId, actorId: binding.actorId, scopeHash: binding.scopeHash,
    traceDigest: body.traceDigest, receiptDigest: body.receiptDigest, rolledBack: true,
    unrelatedRefused: true, swappedRefused: true, cases: body.cases };
}
