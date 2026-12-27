import test from 'node:test';
import assert from 'node:assert/strict';
import { readPilotPair } from '../api/_nominationPilotPair.js';
import { buildGrantPair } from '../scripts/lib/nom-b-pilot-grants.mjs';
import { pilotPdfProof } from '../api/_nominationFiling.js';

const userId = '11111111-1111-1111-1111-111111111111';
const salesforceUserId = '005000000000001AAA';
const plan = { userId, salesforceUserId, environment: 'devee', expiresAt: Date.now() + 120000,
  cases: [{ recordId: 'a0N000000000001AAA', pdfSha256: '1'.repeat(64) },
    { recordId: 'a0N000000000002AAA', pdfSha256: '2'.repeat(64) }] };
const env = { FCOS_ENABLE_NOMINATION_FILING: 'true', FCOS_NOMINATION_FILING_ENVIRONMENT: plan.environment,
  FCOS_NOM_B_SALESFORCE_USER_ID: salesforceUserId, FCOS_OUTLOOK_PILOT_FCOS_USER_ID: userId,
  FCOS_OUTLOOK_PILOT_SCOPE: 'NomB.Pilot', FCOS_OUTLOOK_PILOT_APP_ID: userId.replaceAll('1', '2'),
  FCOS_OUTLOOK_PILOT_MAILBOX_ID: userId.replaceAll('1', '3'), FCOS_OUTLOOK_PILOT_TENANT_ID: userId.replaceAll('1', '4') };
const rows = buildGrantPair(plan);
function fixture() {
  let data = [];
  const query = {
    from(table) { assert.equal(table, 'fcos_nomination_filing_grants'); return this; },
    select() { return this; },
    eq(column, value) { assert.equal(rows[0][column], value); return this; },
    limit(count) { assert.equal(count, 3); return { data }; },
  };
  const context = { client: query, authUser: { id: userId }, profile: { active: true, id: userId, email: 'fcos-outlook-pilot@cosulich.com.hk' } };
  return { context, change: value => { data = value; } };
}
test('pilot switch requires one intact pair and stops the same session immediately after revocation', async () => {
  const { context, change } = fixture();
  const read = () => readPilotPair(context, env);
  assert.deepEqual(await read(), []);
  change(rows);
  const grants = await read();
  assert.equal(grants.length, 2);
  for (const [index, grant] of grants.entries()) {
    assert.equal(pilotPdfProof(grant, plan.cases[index].pdfSha256), grant.proofHash);
    assert.notEqual(pilotPdfProof(grant, plan.cases[1-index].pdfSha256), grant.proofHash);
    assert.notEqual(pilotPdfProof({ ...grant, companionRecordId: 'a0N000000000003AAA' }, plan.cases[index].pdfSha256), grant.proofHash);
  }
  change([]);
  assert.deepEqual(await read(), []);
  change(rows);
  assert.deepEqual(await readPilotPair(context, { ...env, FCOS_ENABLE_NOMINATION_FILING: 'false' }), []);
  context.profile.email = 'other@example.test';
  assert.deepEqual(await read(), []);
});
test('a partial, ambiguous, expired or unauthorized pilot pair stays off', async () => {
  const { context, change } = fixture();
  for (const data of [[rows[0]], [...rows, rows[0]], [rows[0], rows[0]],
    ...[{ permissions_verified: false }, { audience_verified: false }, { org_id: 'other' }, { user_id: 'other' },
      { salesforce_user_id: '005000000000002AAA' }, { slot: 'Others' }, { proof_hash: 'broken' },
      { expires_at: new Date(plan.expiresAt - 1000).toISOString() }].map(edit => [rows[0], { ...rows[1], ...edit }]),
    ...[0, Date.now()+700000].map(time => rows.map(row => ({ ...row, expires_at: new Date(time).toISOString() })))]) {
    change(data);
    assert.deepEqual(await readPilotPair(context, env), []);
  }
});
test('the owner cannot prepare duplicate nominations, duplicate PDFs or an oversized window', () => {
  for (const changes of [{ cases: [] }, { cases: [plan.cases[0], plan.cases[0]] },
    { cases: [plan.cases[0], { ...plan.cases[1], pdfSha256: plan.cases[0].pdfSha256 }] },
    { expiresAt: 100 }, { expiresAt: 600101 }]) {
    assert.throws(() => buildGrantPair({ ...plan, ...changes }, 100), /INVALID_NOM_B_PILOT_PAIR/);
  }
});
