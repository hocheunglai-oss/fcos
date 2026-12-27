// @ts-check
import { filingError } from './_nominationFiling.js';
import { readPilotPair } from './_nominationPilotPair.js';
import { nominationPilotConnection } from './_nominationPilotSalesforce.js';

export function createNominationLedger(client) {
  async function rpc(action, operationId, userId = null, data = {}) {
    const result = await client.rpc('fcos_nomination_operation', { p_action: action, p_operation_id: operationId, p_user_id: userId, p_data: data });
    if (result.error) throw filingError('FILING_LEDGER_UNAVAILABLE', 503);
    return result.data;
  }
  return {
    create: (op) => rpc('create', op.id, op.userId, op),
    read: (id) => rpc('read', id),
    claim: (id, user, cursor, pending) => rpc('claim', id, user, { cursor, pending }),
    advance: (id, claim, result) => rpc('advance', id, null, { claim, ...result }),
    uncertain: (id, claim, pending) => rpc('uncertain', id, null, { claim, pending }),
    failed: (id, claim) => rpc('failed', id, null, { claim }),
    recover: (id, expected, result) => rpc('recover', id, null, { expected, ...result }),
    cancel: (id, user) => rpc('cancel', id, user),
    completed: (user, orgId, destination, files) => rpc('completed', null, user, { orgId, destination, files }),
  };
}

async function currentPilotGrants(context, env) {
  const connection = nominationPilotConnection(env);
  if (!connection) return [];
  const grants = await readPilotPair(context, env);
  return grants.length === 2 && grants.every(grant => grant.userId === context.profile.id
    && grant.environment === connection.environment.key && grant.orgId === connection.environment.orgId
    && grant.salesforceUserId === connection.userId && grant.slot === 'NOM B') ? grants : [];
}

export async function authorizeNominationGrant(context, target, env = process.env) {
  const grants = await currentPilotGrants(context, env);
  return grants.find(grant => grant.environment === target.environment && grant.orgId === target.orgId
    && grant.recordId === target.recordId && grant.slot === target.slot) || null;
}

export async function nominationGrantTargets(context, env = process.env) {
  return (await currentPilotGrants(context, env)).map(({ environment, recordId, slot }) => ({ environment, recordId, slot }));
}
