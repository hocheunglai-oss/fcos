const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function listPendingTraderIdentities(client) {
  const { data, error } = await client.rpc('fcos_pending_trader_admin_identities', {}, { get: true });
  if (error && !['PGRST202', '42883'].includes(error.code)) throw error;
  return data || [];
}

export async function savePendingTrader({ client, profile, body, appError, federationEnabled }) {
  if (!federationEnabled || typeof body.assignPendingTrader !== 'boolean'
      || typeof body.pendingTraderIdentityId !== 'string'
      || !UUID.test(body.pendingTraderIdentityId)) {
    throw appError('Select a valid FC Uno identity and pending Trader action.', 400);
  }
  const { data, error } = await client.rpc('fcos_set_pending_trader', {
    p_actor_id: profile.id, p_identity_id: body.pendingTraderIdentityId, p_assign: body.assignPendingTrader,
  });
  if (error?.code === '22023') throw appError('This FC Uno identity is unavailable or already linked. Refresh People & Access.', 409);
  if (error?.code === '23514') throw appError('Review the verified FC Uno identity and Trader permission group before assigning access.', 409);
  if (error?.code === '42501') throw appError('Administrator access is required.', 403);
  if (error?.code === '40001') throw appError('Access changed while saving. Refresh and try again.', 409);
  if (error) throw error;
  return { pendingTrader: data };
}
