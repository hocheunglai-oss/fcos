import { createHash } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';

import { readHostedDeveeDiagnostic } from './outlook-devee-hosted-diagnostic.mjs';

const ACTOR = '005HF000006agBlYAI';
const USERNAME = 'fcos-nom-b-filing@cosulich.com.hk.devee';
const ENDPOINT = '/services/apexrest/fcos/devee/nom-b-rollback/v1';
const NAMES = ['NOM B email body.pdf', 'FCOS-DEVEE-synthetic-NOM-B.pdf'];
const hash = value => createHash('sha256').update(value).digest('hex');
const fail = code => { throw new Error(code); };

export async function exchangeDeveeRollbackAssertion({ assertion, clientId, fetchImpl = fetch,
  signal = AbortSignal.timeout(15000), now = Date.now } = {}) {
  const org = fcosSalesforceEnvironment('devee');
  if (typeof assertion !== 'string' || assertion.length > 8192
    || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u.test(assertion)
    || !org.isSandbox || typeof clientId !== 'string' || !clientId) fail('DEVEE_ROLLBACK_AUTH_INVALID');
  try {
    const [encodedHeader, encodedClaims] = assertion.split('.');
    const header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'));
    const claims = JSON.parse(Buffer.from(encodedClaims, 'base64url').toString('utf8'));
    const seconds = Math.floor(now() / 1000);
    if (header.alg !== 'RS256' || claims.sub !== USERNAME || claims.iss !== clientId
      || claims.aud !== org.instanceUrl || !Number.isSafeInteger(claims.exp)
      || claims.exp <= seconds || claims.exp > seconds + 180) fail('DEVEE_ROLLBACK_AUTH_INVALID');
    const response = await fetchImpl(org.instanceUrl + '/services/oauth2/token', {
      method: 'POST', redirect: 'error', signal, headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    });
    if (!response.ok) fail('DEVEE_ROLLBACK_AUTH_INVALID');
    return await response.json();
  } catch { fail('DEVEE_ROLLBACK_AUTH_INVALID'); }
}

// Credentials and the existing JWT requester are supplied by the protected owner;
// this module neither reads credentials nor caches tokens.
export async function runDeveeJwtRollback({ files, unrelatedNominationId, clientId, privateKey,
  requestSalesforceJwtToken, delegatedAssertion, fetchImpl = fetch, signal = AbortSignal.timeout(60000) } = {}) {
  const org = fcosSalesforceEnvironment('devee');
  const locallySigned = typeof requestSalesforceJwtToken === 'function' && typeof privateKey === 'string' && privateKey;
  const delegated = typeof delegatedAssertion === 'string' && delegatedAssertion && !privateKey;
  if (!Array.isArray(files) || files.length !== 2 || Boolean(locallySigned) === Boolean(delegated)
      || typeof clientId !== 'string' || !clientId
      || typeof fetchImpl !== 'function') fail('DEVEE_ROLLBACK_INPUT_INVALID');
  const idPattern = /^[a-zA-Z0-9]{18}$/;
  if (!idPattern.test(unrelatedNominationId ?? '')) fail('DEVEE_ROLLBACK_INPUT_INVALID');
  const prepared = files.map((file, index) => {
    if (!file || file.filename !== NAMES[index] || !idPattern.test(file.nominationId ?? '')
        || !Buffer.isBuffer(file.bytes) || file.bytes.length === 0 || file.bytes.length > 524288
        || file.bytes.subarray(0, 5).toString() !== '%PDF-'
        || !/^[0-9a-f]{64}$/.test(file.sha256 ?? '') || hash(file.bytes) !== file.sha256) {
      fail('DEVEE_ROLLBACK_INPUT_INVALID');
    }
    return { nominationId: file.nominationId, filename: file.filename, sha256: file.sha256,
      base64: file.bytes.toString('base64') };
  });
  if (new Set([...prepared.map(file => file.nominationId), unrelatedNominationId]).size !== 3
      || prepared[0].sha256 === prepared[1].sha256
      || Buffer.byteLength(JSON.stringify({ files: prepared })) > 16384) fail('DEVEE_ROLLBACK_INPUT_INVALID');
  let token;
  let failure;
  let receipt;
  let stage = 'oauth-exchange';
  let httpStatus;
  let revocation = 'not-attempted';
  try {
    const auth = delegated
      ? await exchangeDeveeRollbackAssertion({ assertion: delegatedAssertion, clientId, fetchImpl, signal })
      : await requestSalesforceJwtToken({ clientId, username: USERNAME, privateKey,
        loginUrl: org.instanceUrl, fetchImpl, signal });
    stage = 'token-identity';
    token = auth?.access_token;
    if (typeof token !== 'string' || token.length <= 10) fail('DEVEE_ROLLBACK_AUTH_INVALID');
    let identity;
    try { identity = new URL(auth.id); } catch { fail('DEVEE_ROLLBACK_AUTH_INVALID'); }
    if (![new URL(org.instanceUrl).origin, 'https://test.salesforce.com'].includes(identity.origin)
        || identity.pathname !== `/id/${org.orgId}/${ACTOR}` || identity.search || identity.hash
        || auth.instance_url !== org.instanceUrl) fail('DEVEE_ROLLBACK_AUTH_INVALID');
    const request = (path, options = {}) => fetchImpl(`${org.instanceUrl}${path}`, {
      ...options, redirect: 'error', signal,
      headers: { Authorization: `Bearer ${token}`, ...options.headers },
    });
    stage = 'userinfo';
    const infoResponse = await request('/services/oauth2/userinfo');
    httpStatus = infoResponse.status;
    if (!infoResponse.ok) fail('DEVEE_ROLLBACK_IDENTITY_INVALID');
    const info = await infoResponse.json();
    if (info.organization_id !== org.orgId || info.user_id !== ACTOR || info.preferred_username !== USERNAME)
      fail('DEVEE_ROLLBACK_IDENTITY_INVALID');
    const post = async pair => request(ENDPOINT, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ files: pair }) });
    const unrelated = [{ ...prepared[0], nominationId: unrelatedNominationId }, prepared[1]];
    const swapped = [{ ...prepared[0], nominationId: prepared[1].nominationId },
      { ...prepared[1], nominationId: prepared[0].nominationId }];
    for (const [denial, negative] of [['unrelated-denial', unrelated], ['swapped-denial', swapped]]) {
      stage = denial;
      httpStatus = undefined;
      const response = await post(negative);
      httpStatus = response.status;
      if (response.status !== 403) fail('DEVEE_ROLLBACK_NEGATIVE_NOT_REFUSED');
      const body = await response.json();
      if (body?.code !== 'DEVEE_ROLLBACK_REFUSED' || Object.keys(body).length !== 1)
        fail('DEVEE_ROLLBACK_NEGATIVE_NOT_REFUSED');
    }
    stage = 'filing';
    httpStatus = undefined;
    const response = await post(prepared);
    httpStatus = response.status;
    if (response.status !== 200) fail('DEVEE_ROLLBACK_UNVERIFIED');
    stage = 'rollback-proof';
    const result = await response.json();
    if (result?.rolledBack !== true || !Array.isArray(result.cases) || result.cases.length !== 2
        || Object.keys(result).sort().join(',') !== 'cases,rolledBack') fail('DEVEE_ROLLBACK_UNVERIFIED');
    for (const file of prepared) {
      const matches = result.cases.filter(item => item?.nominationId === file.nominationId);
      const proof = matches[0];
      if (matches.length !== 1 || proof.sha256 !== file.sha256
          || proof.bytes !== Buffer.from(file.base64, 'base64').length || proof.receivedVerified !== true
          || Object.keys(proof).sort().join(',') !== 'bytes,nominationId,receivedVerified,sha256')
        fail('DEVEE_ROLLBACK_UNVERIFIED');
    }
    receipt = { orgId: org.orgId, actorId: ACTOR, unrelatedRefused: true, swappedRefused: true,
      rolledBack: true, cases: result.cases };
  } catch (error) {
    // Never propagate provider responses, credentials, or payloads.
    failure = /^DEVEE_ROLLBACK_[A-Z_]+$/.test(error?.message ?? '') ? error.message : 'DEVEE_ROLLBACK_UNVERIFIED';
  } finally {
    if (token) {
      try {
        const response = await fetchImpl(`${org.instanceUrl}/services/oauth2/revoke`, { method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token }), redirect: 'error', signal: AbortSignal.timeout(12000) });
        revocation = response.ok ? 'verified' : 'unverified';
        if (!response.ok && !failure) httpStatus = response.status;
      } catch {
        revocation = 'unverified';
        if (!failure) httpStatus = undefined;
      }
      token = undefined;
    }
  }
  if (!failure && revocation === 'unverified') {
    failure = 'DEVEE_ROLLBACK_REVOCATION_UNVERIFIED';
    stage = 'revocation';
  }
  if (failure) {
    const diagnostic = readHostedDeveeDiagnostic({ stage, revocation, httpStatus });
    throw Object.assign(new Error(failure), { diagnostic });
  }
  return receipt;
}
