// @ts-check
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { filingError } from './_nominationFiling.js';
import { outlookPilotBinding } from './_outlookPilotMailbox.js';

const grantFields = 'user_id,org_id,record_id,slot,salesforce_user_id,proof_hash,permissions_verified,audience_verified,expires_at';

// Use one snapshot of both grants. Never cache a successful decision across requests.
export async function readPilotPair(context, env = process.env) {
  const binding = outlookPilotBinding(env);
  const actor = env.FCOS_NOM_B_SALESFORCE_USER_ID;
  const environment = env.FCOS_NOMINATION_FILING_ENVIRONMENT;
  if (env.FCOS_ENABLE_NOMINATION_FILING !== 'true' || !binding || !['devee', 'production'].includes(environment)
    || context?.profile?.active !== true || context.profile.id !== binding.fcosUserId
    || context.authUser?.id !== binding.fcosUserId || context.profile.email?.toLowerCase() !== 'fcos-outlook-pilot@cosulich.com.hk'
    || !/^005[A-Za-z0-9]{15}$/.test(actor || '')) return [];
  const { orgId } = fcosSalesforceEnvironment(environment);
  const { data, error } = await context.client.from('fcos_nomination_filing_grants').select(grantFields)
    .eq('user_id', binding.fcosUserId).eq('org_id', orgId).limit(3);
  if (error) throw filingError('FILING_AUTHORIZATION_UNAVAILABLE', 503);
  const now = Date.now();
  if (!Array.isArray(data) || data.length !== 2 || !data.every(row =>
    row?.user_id === binding.fcosUserId && row.org_id === orgId && row.salesforce_user_id === actor
    && row.slot === 'NOM B' && /^[A-Za-z0-9]{18}$/.test(row.record_id) && /^[a-f0-9]{64}$/.test(row.proof_hash)
    && row.permissions_verified === true && row.audience_verified === true
    && Date.parse(row.expires_at) > now && Date.parse(row.expires_at) <= now + 600000)
    || data[0].record_id.slice(0,15) === data[1].record_id.slice(0,15) || data[0].proof_hash === data[1].proof_hash
    || Date.parse(data[0].expires_at) !== Date.parse(data[1].expires_at)) return [];
  return data.map((row, index) => ({
    userId: row.user_id, orgId, environment, recordId: row.record_id, companionRecordId: data[1-index].record_id,
    slot: row.slot, salesforceUserId: actor, proofHash: row.proof_hash, expiresAt: Date.parse(row.expires_at),
    permissionsVerified: true, audienceVerified: true,
  }));
}
