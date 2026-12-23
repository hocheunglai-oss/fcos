import { createPrivateKey, X509Certificate } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { canonical, digest, requireCondition as check } from './outlook-devee-wire.mjs';
import { DEVEE_HOSTED_ENDPOINT } from './outlook-devee-hosted-request.mjs';

const issuer = 'fcos-pr542-devee-release-owner';
const audience = DEVEE_HOSTED_ENDPOINT + ':operator';
const actions = new Set(['initialize', 'seed', 'read', 'read-diagnostic', 'mailbox', 'file']);

export async function signHostedDeveeOperator({ action, value, privateKey, now = Date.now }) {
  check(actions.has(action), 'DEVEE_WORKER_OPERATOR_ACTION_REFUSED');
  const timestamp = Math.floor(now() / 1000);
  return new SignJWT({ action, digest: digest(value) }).setProtectedHeader({ alg: 'RS256' })
    .setIssuer(issuer).setAudience(audience).setIssuedAt(timestamp).setExpirationTime(timestamp + 60)
    .sign(createPrivateKey(privateKey));
}

export async function verifyHostedDeveeOperator({ action, value, assertion, certificate, now = Date.now }) {
  check(actions.has(action) && typeof assertion === 'string' && assertion.length <= 4096,
    'DEVEE_WORKER_OPERATOR_ACTION_REFUSED');
  const cert = new X509Certificate(certificate);
  const current = now();
  check(Date.parse(cert.validFrom) <= current && current < Date.parse(cert.validTo), 'DEVEE_WORKER_OPERATOR_CERT_REFUSED');
  const { payload } = await jwtVerify(assertion, cert.publicKey, {
    issuer, audience, algorithms: ['RS256'], requiredClaims: ['iat', 'exp'], maxTokenAge: 60, currentDate: new Date(current),
  });
  check(payload.action === action && payload.digest === digest(value), 'DEVEE_WORKER_OPERATOR_ACTION_REFUSED');
}

export async function callHostedDeveeOperator({ action, value, privateKey, fetchImpl = fetch }) {
  const assertion = await signHostedDeveeOperator({ action, value, privateKey });
  const url = new URL(DEVEE_HOSTED_ENDPOINT);
  url.searchParams.set('action', action);
  const response = await fetchImpl(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + assertion }, body: canonical(value),
  });
  check(response.ok && !response.redirected, 'DEVEE_WORKER_OPERATOR_REPLY_UNVERIFIED');
  return response.json();
}
