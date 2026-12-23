import { outlookPilotBinding, verifyOutlookPilotToken } from '../../../api/_outlookPilotMailbox.js';
import { canonical, digest, requireCondition as check } from './outlook-devee-wire.mjs';
import { createDeveeBlobLease, createHostedDeveeBlobJournal } from './outlook-devee-blob-journal.mjs';
import { createHostedDeveeRehearsalHandler, readDeveeHostedJson } from './outlook-devee-hosted-handler.mjs';
import { DEVEE_HOSTED_ENDPOINT, verifyHostedDeveeReceipt } from './outlook-devee-hosted-request.mjs';
import { verifyHostedDeveeOperator } from './outlook-devee-hosted-operator.mjs';
import { runDeveeJwtRollback } from './outlook-devee-jwt-rollback-client.mjs';

const origin = new URL(DEVEE_HOSTED_ENDPOINT).origin;
const identity = origin + '/api/outlook/nom-b-startup-identity';
const storeId = 'store_ksedF91Vhuo5ATAb';
const projectId = 'prj_dviygOrSrbDYtWgIJdkSUYr18ekr';
const app = '305c034b57f953001d2c338afb15d0669ee4a5c7';
const respond = (status, body) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const exact = (value, keys) => value && typeof value === 'object' && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));

export function createOutlookDeveeHostedWorker({ env, oidcToken, getBlob, putBlob,
  verifyPilot = verifyOutlookPilotToken, execute = runDeveeJwtRollback, now = Date.now } = {}) {
  check(env.BLOB_STORE_ID === storeId && (!env.VERCEL_PROJECT_ID || env.VERCEL_PROJECT_ID === projectId)
    && ['production','preview'].includes(env.VERCEL_ENV) && /^dpl_[A-Za-z0-9]+$/u.test(env.VERCEL_DEPLOYMENT_ID)
    && /^[a-f0-9]{40}$/u.test(env.FCOS_DEVEE_WORKER_CONTROLLER_SHA ?? '')
    && /^[a-f0-9]{64}$/u.test(env.FCOS_DEVEE_WORKER_OAUTH_CLIENT_SHA ?? '')
    && env.FCOS_DEVEE_WORKER_OPERATOR_CERT && typeof oidcToken === 'string'
    && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u.test(oidcToken) && oidcToken.length <= 8192,
  'DEVEE_WORKER_WRONG_DEPLOYMENT');
  check(typeof getBlob === 'function' && typeof putBlob === 'function', 'DEVEE_WORKER_STORAGE_REQUIRED');
  const pilot = outlookPilotBinding({ ...env, FCOS_OUTLOOK_PILOT_SCOPE: 'NomB.PreviewIdentity' });
  check(pilot, 'DEVEE_WORKER_MAILBOX_BINDING_REQUIRED');
  const prefix = 'pr542/' + env.VERCEL_DEPLOYMENT_ID.toLowerCase();
  const descriptorPath = prefix + '/readiness.json';
  const mailboxPath = prefix + '/mailbox.json';
  const scoped = { access: 'private', storeId };
  // Vercel supplies a fresh runtime token per invocation. Blob verifies it against the pinned store.
  const oidc = options => ({ ...options, oidcToken });
  const readBlob = (path, options) => getBlob(path, oidc(options));
  const writeBlob = (path, data, options) => putBlob(path, data, oidc(options));
  const verifyMailbox = token => verifyPilot({ token, binding: pilot, now: now() });
  const options = { ...scoped, contentType: 'application/json', addRandomSuffix: false, allowOverwrite: false };

  async function readDescriptor() {
    const existing = await readBlob(descriptorPath, { ...scoped, useCache: false });
    check(existing?.statusCode === 200 && existing.blob.pathname === descriptorPath && existing.blob.size <= 4096,
      'DEVEE_WORKER_NOT_INITIALIZED');
    const value = await new Response(existing.stream).json();
    check(exact(value, ['leaseReceipt', 'deploymentId', 'applicationSha', 'controllerSha', 'expiresAt'])
      && Number.isSafeInteger(value.leaseReceipt) && value.leaseReceipt > 0
      && value.deploymentId === env.VERCEL_DEPLOYMENT_ID && value.applicationSha === app
      && value.controllerSha === env.FCOS_DEVEE_WORKER_CONTROLLER_SHA && Number.isSafeInteger(value.expiresAt)
      && value.expiresAt > now(), 'DEVEE_WORKER_DESCRIPTOR_REFUSED');
    return value;
  }

  function journal(binding) {
    check(/^[a-f0-9]{64}$/u.test(binding?.operationDigest), 'DEVEE_WORKER_BINDING_REFUSED');
    return createHostedDeveeBlobJournal({ get: readBlob, put: writeBlob, storeId,
      pathname: prefix + '/' + binding.operationDigest + '.json', now });
  }

  async function readMailbox() {
    const descriptor = await readDescriptor();
    const existing = await readBlob(mailboxPath, { ...scoped, useCache: false });
    check(existing?.statusCode === 200 && existing.blob.pathname === mailboxPath && existing.blob.size <= 2048,
      'DEVEE_WORKER_MAILBOX_PROOF_REQUIRED');
    const proof = await new Response(existing.stream).json();
    check(exact(proof, ['leaseReceipt','mailboxDigest','expiresAt'])
      && proof.leaseReceipt === descriptor.leaseReceipt && proof.mailboxDigest === digest(pilot)
      && Number.isSafeInteger(proof.expiresAt) && proof.expiresAt > now() && proof.expiresAt <= descriptor.expiresAt,
    'DEVEE_WORKER_MAILBOX_PROOF_REQUIRED');
    return proof;
  }

  const handle = createHostedDeveeRehearsalHandler({
    now, async verifyMailbox(assertion, binding) {
      await verifyHostedDeveeOperator({
        action: 'file', value: binding, assertion, certificate: env.FCOS_DEVEE_WORKER_OPERATOR_CERT, now,
      });
      return (await readMailbox()).expiresAt;
    },
    async readReadiness() {
      const { expiresAt: _, ...readiness } = await readDescriptor();
      return readiness;
    },
    async claim(binding, expiresAt) {
      const descriptor = await readDescriptor();
      return journal(binding).claim(binding, Math.min(expiresAt, descriptor.expiresAt));
    },
    async rollback({ binding, files, delegatedAssertion, signal }) {
      check(typeof delegatedAssertion === 'string' && delegatedAssertion.length <= 8192,
        'DEVEE_WORKER_DELEGATION_REQUIRED');
      const segments = delegatedAssertion.split('.');
      check(segments.length === 3, 'DEVEE_WORKER_DELEGATION_REQUIRED');
      const { iss: clientId } = JSON.parse(Buffer.from(segments[1], 'base64url').toString('utf8'));
      check(typeof clientId === 'string' && digest(clientId) === env.FCOS_DEVEE_WORKER_OAUTH_CLIENT_SHA,
        'DEVEE_WORKER_DELEGATION_REQUIRED');
      return execute({ files, unrelatedNominationId: binding.unrelatedNominationId, clientId, delegatedAssertion, signal });
    },
    recordFailure: failure => journal(failure.binding).recordFailure(failure),
    readReceipt: proof => journal(proof.binding).complete(proof),
  });
  const bearer = request => /^Bearer ([A-Za-z0-9_.-]{1,8192})$/u.exec(request.headers.get('authorization') ?? '')?.[1];

  return async function worker(request) {
    try {
      const url = new URL(request.url);
      if (url.origin !== origin) return respond(404, { ok: false });
      if (url.href === identity) {
        if (request.method === 'GET') return respond(200, { mailboxAuth: {
          tenantId: pilot.tenantId, clientId: pilot.applicationId, scope: pilot.scope,
        } });
        if (request.method !== 'POST' || request.headers.get('origin') !== origin) return respond(403, { ok: false });
        const descriptor = await readDescriptor();
        const expiresAt = Math.min(descriptor.expiresAt, await verifyMailbox(bearer(request)));
        check(expiresAt > now(), 'DEVEE_WORKER_MAILBOX_PROOF_REQUIRED');
        const proof = { leaseReceipt: descriptor.leaseReceipt, mailboxDigest: digest(pilot), expiresAt };
        try { await writeBlob(mailboxPath, canonical(proof), options); } catch { /* Existing exact scope proof is retained. */ }
        const observed = await readMailbox();
        return respond(200, { ok: true, expiresAt: Math.min(observed.expiresAt, now() + 15 * 60_000) });
      }
      const action = url.searchParams.get('action');
      if (!action) return handle(request);
      if (url.href !== DEVEE_HOSTED_ENDPOINT + '?action=' + action || request.method !== 'POST'
        || !['initialize','seed','read','read-diagnostic','mailbox'].includes(action) || Number(request.headers.get('content-length')) > 8192) {
        return respond(404, { ok: false });
      }
      const assertion = bearer(request);
      check(assertion, 'DEVEE_WORKER_OPERATOR_ACTION_REFUSED');
      const value = await readDeveeHostedJson(request, 8192);
      await verifyHostedDeveeOperator({
        action, value, assertion, certificate: env.FCOS_DEVEE_WORKER_OPERATOR_CERT, now,
      });
      if (action === 'initialize') {
        check(exact(value, ['leaseReceipt', 'deploymentId', 'applicationSha', 'controllerSha', 'expiresAt'])
          && Number.isSafeInteger(value.leaseReceipt) && value.leaseReceipt > 0
          && value.deploymentId === env.VERCEL_DEPLOYMENT_ID && value.applicationSha === app
          && value.controllerSha === env.FCOS_DEVEE_WORKER_CONTROLLER_SHA && Number.isSafeInteger(value.expiresAt)
          && value.expiresAt > now() && value.expiresAt <= now() + 3600000, 'DEVEE_WORKER_DESCRIPTOR_REFUSED');
        try { await writeBlob(descriptorPath, canonical(value), options); } catch { /* Reconcile existing exact write. */ }
        check(canonical(await readDescriptor()) === canonical(value), 'DEVEE_WORKER_DESCRIPTOR_REFUSED');
        return respond(200, { initialized: true });
      }
      if (action === 'mailbox') {
        check(exact(value, ['leaseReceipt']), 'DEVEE_WORKER_BINDING_REFUSED');
        const observed = await readMailbox();
        check(observed.leaseReceipt === value.leaseReceipt, 'DEVEE_WORKER_BINDING_REFUSED');
        return respond(200, { ok: true, expiresAt: observed.expiresAt });
      }
      if (action === 'read-diagnostic') {
        await readDescriptor();
        const diagnostic = await journal(value).readFailure(value);
        return diagnostic ? respond(200, diagnostic) : respond(404, { ok: false });
      }
      if (action === 'read') {
        const receipt = await journal(value).readResult(value);
        if (!receipt) return respond(404, { ok: false });
        verifyHostedDeveeReceipt(value, receipt, [3454, 618]);
        return respond(200, receipt);
      }
      const descriptor = await readDescriptor();
      const lease = createDeveeBlobLease({ binding: value, expiresAt: Math.min(descriptor.expiresAt, value?.expiresAt) });
      if (action === 'seed') {
        check(value.expiresAt > now() && value.expiresAt <= now() + 300000, 'DEVEE_WORKER_BINDING_REFUSED');
        const path = prefix + '/' + value.operationDigest + '.json';
        try { await writeBlob(path, canonical(lease), options); } catch { /* Reconcile original exact seed. */ }
        const stored = await readBlob(path, { ...scoped, useCache: false });
        check(stored?.statusCode === 200 && stored.blob.pathname === path && stored.blob.size <= 8192
          && canonical(await new Response(stored.stream).json()) === canonical(lease),
        'DEVEE_WORKER_SEED_UNVERIFIED');
        return respond(200, { seeded: true });
      }
      return respond(404, { ok: false });
    } catch {
      return respond(409, { code: 'DEVEE_HOSTED_REHEARSAL_UNVERIFIED' });
    }
  };
}

export async function runOutlookDeveeHostedWorker(request, dependencies) {
  try {
    const oidcToken = request.headers.get('x-vercel-oidc-token');
    return await createOutlookDeveeHostedWorker({ ...dependencies, oidcToken })(request);
  } catch {
    return respond(503, { code: 'DEVEE_WORKER_CONFIGURATION_REQUIRED' });
  }
}
