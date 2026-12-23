const stages = new Set([
  'delegation', 'oauth-exchange', 'token-identity', 'userinfo', 'unrelated-denial',
  'swapped-denial', 'filing', 'rollback-proof', 'revocation', 'execution', 'receipt',
]);
const revocations = new Set(['not-attempted', 'verified', 'unverified']);

export function readHostedDeveeDiagnostic(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !Object.hasOwn(value, 'stage') || !Object.hasOwn(value, 'revocation')
    || !stages.has(value.stage) || !revocations.has(value.revocation)
    || Object.keys(value).some(key => !['stage', 'revocation', 'httpStatus'].includes(key))) return null;
  const { stage, revocation, httpStatus } = value;
  if (httpStatus !== undefined && (!Number.isInteger(httpStatus) || httpStatus < 100 || httpStatus > 599)) return null;
  return { stage, revocation, ...(httpStatus !== undefined && { httpStatus }) };
}
