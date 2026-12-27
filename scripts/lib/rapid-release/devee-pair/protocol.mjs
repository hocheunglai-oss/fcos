export const origin = 'https://fcos-outlook-startup-pilot.vercel.app';
export const capturePath = '/api/outlook/devee-pair';
export const operatorPath = capturePath + '/operator';
export const projectId = 'prj_dviygOrSrbDYtWgIJdkSUYr18ekr';
export const storeId = 'store_ksedF91Vhuo5ATAb';
export const scope = 'NomB.PreviewIdentity';
export const maximumLease = 35 * 60_000;
export const cleanupGrace = 5 * 60_000;
export const commandLifetime = 30_000;

export const pinnedFiles = Object.freeze({
  body: Object.freeze({
    name: 'NOM B email body.pdf',
    sha256: '09699b78814238ed457859edd937e000ae4e5aa1d945466cfab612bb9bb74adf',
    size: 3454,
  }),
  attachment: Object.freeze({
    name: 'FCOS-DEVEE-synthetic-NOM-B.pdf',
    sha256: '93739d082cacc9e4e82354188ea4dc0f276555e5da9d364297a8825b46f3fc2f',
    size: 618,
  }),
});
export const kinds = Object.freeze(Object.keys(pinnedFiles));
export const actions = Object.freeze(['read', 'probe', 'close', 'delete', 'status', 'execute']);
export const deploymentPattern = /^dpl_[A-Za-z0-9]{1,100}$/u;
export const operationPattern = /^[a-z0-9][a-z0-9_-]{0,99}$/u;
export const noncePattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
export const oidcPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;
export const digestPattern = /^[a-f0-9]{64}$/u;
export const clientIdPattern = /^[A-Za-z0-9._-]{20,256}$/u;
const receiptIdPattern = /^[A-Za-z0-9]{18}$/u;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
export const hashText = value => createHash('sha256').update(value, 'utf8').digest('hex');
export const proofFlags = Object.freeze([
  'organizationVerified', 'identityVerified', 'isSandbox', 'unrelatedRefused', 'swappedRefused',
  'rolledBack', 'sessionRevoked',
]);
export const caseFlags = Object.freeze([
  'proposalVerified', 'confirmVerified', 'uploadVerified', 'receivedVerified', 'snapshotRestored',
]);

export function exact(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

export function commandBytes({ action, deploymentId, operationId, issuedAt, nonce, leaseDigest, clientId, assertion }) {
  return Buffer.from(JSON.stringify([
    'fcos-outlook-devee-pair/v1', origin, operatorPath, 'POST',
    projectId, storeId, deploymentId, operationId, action, issuedAt, nonce,
    ...(action === 'execute' ? [leaseDigest, hashText(clientId), hashText(assertion)] : []),
  ]), 'utf8');
}
import { createHash } from 'node:crypto';


export function validHostedScope(value) {
  const fields = ['pilotUserId', 'controllerSha', 'clientIdSha256', 'filingSourceSha256',
    'expiresAt', 'nominations', 'unrelatedNominationId'];
  if (!exact(value, fields) || typeof value.pilotUserId !== 'string' || !uuidPattern.test(value.pilotUserId)
    || typeof value.controllerSha !== 'string' || !/^[a-f0-9]{40}$/u.test(value.controllerSha)
    || ![value.clientIdSha256, value.filingSourceSha256].every(hash => typeof hash === 'string' && digestPattern.test(hash))
    || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= 0
    || !Array.isArray(value.nominations) || value.nominations.length !== kinds.length
    || !value.nominations.every((row, index) => exact(row, ['nominationId', 'sha256'])
      && typeof row.nominationId === 'string' && receiptIdPattern.test(row.nominationId)
      && row.sha256 === pinnedFiles[kinds[index]].sha256)
    || typeof value.unrelatedNominationId !== 'string' || !receiptIdPattern.test(value.unrelatedNominationId)) return false;
  return new Set([...value.nominations.map(row => row.nominationId), value.unrelatedNominationId]
    .map(id => id.slice(0, 15).toLowerCase())).size === 3;
}

export function hostedLeaseDigest({ deploymentId, operationId, scope }) {
  if (typeof deploymentId !== 'string' || !deploymentPattern.test(deploymentId)
    || typeof operationId !== 'string' || !operationPattern.test(operationId) || !validHostedScope(scope)) {
    throw new Error('RELAY_EXECUTION_SCOPE_INVALID');
  }
  return hashText(JSON.stringify([
    'fcos-outlook-devee-execution-lease/v1', origin, projectId, storeId, deploymentId, operationId,
    scope.pilotUserId, scope.controllerSha, scope.clientIdSha256, scope.filingSourceSha256, scope.expiresAt,
    scope.nominations.map(({ nominationId, sha256 }) => [nominationId, sha256]), scope.unrelatedNominationId,
  ]));
}

export function validHostedProof(value) {
  return exact(value, [...proofFlags, 'cases']) && proofFlags.every(flag => value[flag] === true)
    && Array.isArray(value.cases) && value.cases.length === kinds.length
    && value.cases.every((item, index) => {
      const kind = kinds[index];
      const pin = pinnedFiles[kind];
      return exact(item, ['kind', 'sha256', 'bytes', ...caseFlags])
        && item.kind === kind && item.sha256 === pin.sha256 && item.bytes === pin.size
        && caseFlags.every(flag => item[flag] === true);
    });
}
