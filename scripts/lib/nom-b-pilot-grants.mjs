// Pure preparation only. The protected owner verifies identity, scope and both reviews
// before supplying this plan. The application has SELECT only on the grants table.
import { fcosSalesforceEnvironment } from '../../config/fcosConnections.js';
import { pilotPdfProof } from '../../api/_nominationFiling.js';

function grantRows({ environment, userId, salesforceUserId, expiresAt, cases }, now, issue) {
  if (!['devee', 'production'].includes(environment)
    || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(userId)
    || !/^005[a-zA-Z0-9]{15}$/.test(salesforceUserId)
    || !Number.isSafeInteger(now) || !Number.isSafeInteger(expiresAt) || expiresAt <= 0
    || (issue && expiresAt <= now) || expiresAt > now + 600000 || expiresAt > 8_640_000_000_000_000
    || !Array.isArray(cases) || cases.length !== 2
    || !cases.every(row => /^[a-zA-Z0-9]{18}$/.test(row?.recordId) && /^[a-f0-9]{64}$/.test(row?.pdfSha256))
    || cases[0].recordId.slice(0,15) === cases[1].recordId.slice(0,15) || cases[0].pdfSha256 === cases[1].pdfSha256) {
    throw new Error('INVALID_NOM_B_PILOT_PAIR');
  }
  const { orgId } = fcosSalesforceEnvironment(environment);
  return cases.map(({ recordId, pdfSha256 }, index) => {
    const grant = { userId, orgId, recordId, slot: 'NOM B', salesforceUserId, expiresAt,
      companionRecordId: cases[1-index].recordId };
    return { user_id: userId, org_id: orgId, record_id: recordId, slot: grant.slot,
      salesforce_user_id: salesforceUserId, proof_hash: pilotPdfProof(grant, pdfSha256),
      permissions_verified: true, audience_verified: true, expires_at: new Date(expiresAt).toISOString() };
  });
}

export function buildGrantPair(plan, now = Date.now()) {
  return grantRows(plan, now, true);
}

const grantColumns = 'user_id, org_id, record_id, slot, salesforce_user_id, proof_hash, permissions_verified, audience_verified, expires_at';
const proposed = `jsonb_populate_recordset(null::public.fcos_nomination_filing_grants, $1::jsonb)`;
const issuePair = `
  insert into public.fcos_nomination_filing_grants (${grantColumns})
  select ${grantColumns} from ${proposed} as requested
  where requested.expires_at > statement_timestamp()
    and requested.expires_at <= statement_timestamp() + interval '10 minutes'
    and not exists (
      select 1 from public.fcos_nomination_filing_grants as existing
      where existing.user_id = requested.user_id and existing.org_id = requested.org_id
    )
  returning record_id`;
const revokePair = `
  delete from public.fcos_nomination_filing_grants as existing
  using ${proposed} as original
  where existing.user_id = original.user_id and existing.org_id = original.org_id
    and existing.record_id = original.record_id and existing.slot = original.slot
    and existing.salesforce_user_id = original.salesforce_user_id and existing.proof_hash = original.proof_hash
    and existing.permissions_verified = original.permissions_verified and existing.audience_verified = original.audience_verified
    and existing.expires_at = original.expires_at
  returning existing.record_id`;

// The protected grant owner runs the prelude and mutation on one connection, in order,
// and rolls back on any error or an issue result other than exactly two returned rows.
// Every owner operation on this scope must use the same transaction lock.
export function buildGrantSwitch(action, plan, now = Date.now()) {
  if (action !== 'issue' && action !== 'revoke') throw new Error('INVALID_NOM_B_PILOT_SWITCH');
  const rows = grantRows(plan, now, action === 'issue');
  const [{ user_id: userId, org_id: orgId }] = rows;
  return {
    before: [
      { text: 'begin isolation level read committed' },
      { text: "set local lock_timeout = '2s'" },
      { text: 'select pg_advisory_xact_lock(hashtextextended($1, 0))', values: [`fcos-nom-b-grants/v1:${userId}:${orgId}`] },
    ],
    mutation: { text: action === 'issue' ? issuePair : revokePair, values: [JSON.stringify(rows)] },
  };
}
