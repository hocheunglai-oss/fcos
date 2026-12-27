import { createPrivateKey, randomUUID, sign } from 'node:crypto';
import {
  actions, clientIdPattern, commandBytes, deploymentPattern, hashText, hostedLeaseDigest,
  noncePattern, oidcPattern, operationPattern, operatorPath, origin, validHostedProof,
} from './protocol.mjs';

export function signOperatorCommand({
  action, deploymentId, operationId, privateKey, issuedAt = Date.now(), nonce = randomUUID(),
  scope, leaseDigest, assertion, clientId,
}) {
  if (!actions.includes(action) || typeof deploymentId !== 'string' || !deploymentPattern.test(deploymentId)
    || typeof operationId !== 'string' || !operationPattern.test(operationId)
    || !Number.isSafeInteger(issuedAt) || typeof nonce !== 'string' || !noncePattern.test(nonce)) {
    throw new Error('RELAY_OPERATOR_COMMAND_INVALID');
  }
  let key;
  try {
    key = privateKey?.type === 'private' ? privateKey : createPrivateKey(privateKey);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error();
  } catch {
    throw new Error('RELAY_OPERATOR_KEY_INVALID');
  }
  const command = { action, deploymentId, operationId, issuedAt, nonce };
  if (action === 'execute') {
    const expectedDigest = hostedLeaseDigest({ deploymentId, operationId, scope });
    if (leaseDigest !== expectedDigest || typeof clientId !== 'string' || !clientIdPattern.test(clientId)
      || hashText(clientId) !== scope.clientIdSha256
      || typeof assertion !== 'string' || assertion.length > 8192 || !oidcPattern.test(assertion)) {
      throw new Error('RELAY_EXECUTION_COMMAND_INVALID');
    }
    Object.assign(command, { scope, leaseDigest, assertion, clientId });
  }
  const signature = sign(null, commandBytes(command), key).toString('base64url');
  return { ...command, signature };
}

export async function sendOperatorCommand({ fetchImpl = fetch, ...inputs }) {
  const command = signOperatorCommand(inputs);
  let response, content;
  try {
    response = await fetchImpl(origin + operatorPath, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(command),
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(command.action === 'execute' ? 60_000 : 25_000),
    });
    content = await response.json();
  } catch {
    throw new Error('RELAY_OPERATOR_RESPONSE_UNAVAILABLE');
  }
  if (response.status !== 200 || content?.ok !== true) {
    const code = typeof content?.code === 'string' && /^RELAY_[A-Z_]{1,48}$/u.test(content.code)
      ? content.code : 'RELAY_OPERATOR_COMMAND_REFUSED';
    throw Object.assign(new Error(code), { status: response.status, code });
  }
  return content;
}

export async function sendHostedExecution(inputs) {
  return sendOperatorCommand({ ...inputs, action: 'execute' });
}

// Reattach the independently reviewed journal IDs only in the local operator
// process. The relay receipt and storage contain only the scope commitment.
export function asHostedOwnerProof(execution, { deploymentId, operationId, scope, orgId, actorId }) {
  if (execution?.state !== 'succeeded' || execution.leaseDigest !== hostedLeaseDigest({ deploymentId, operationId, scope })
    || !validHostedProof(execution.proof) || typeof orgId !== 'string' || !/^00D[A-Za-z0-9]{15}$/u.test(orgId)
    || typeof actorId !== 'string' || !/^005[A-Za-z0-9]{15}$/u.test(actorId)) {
    throw new Error('RELAY_EXECUTION_PROOF_UNVERIFIED');
  }
  return {
    ...execution.proof, orgId, actorId,
    cases: execution.proof.cases.map((item, index) => ({ ...item, nominationId: scope.nominations[index].nominationId })),
  };
}
