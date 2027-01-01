import assert from 'node:assert/strict';
import test from 'node:test';
import { pilotPdfProof } from '../api/_nominationFiling.js';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { buildGrantPair, buildGrantSwitch } from '../scripts/lib/nom-b-pilot-grants.mjs';

const now = Date.parse('2026-01-01T00:00:00Z');
const plan = {
  environment: 'devee',
  userId: '00000000-0000-4000-8000-000000000576',
  salesforceUserId: '005000000000000AAA',
  expiresAt: now + 60_000,
  cases: [
    { recordId: 'a0N000000000001AAA', pdfSha256: 'a'.repeat(64) },
    { recordId: 'a0N000000000002AAA', pdfSha256: 'b'.repeat(64) },
  ],
};

test('switch queries use one bounded transaction lock and bind both requested rows as data', () => {
  const on = buildGrantSwitch('issue', plan, now);
  const off = buildGrantSwitch('revoke', plan, now);
  assert.deepEqual(on.before, off.before);
  assert.equal(on.before[0].text, 'begin isolation level read committed');
  assert.match(on.before[1].text, /lock_timeout/);
  assert.match(on.before[2].text, /pg_advisory_xact_lock\(hashtextextended\(\$1, 0\)\)/);
  const { orgId } = fcosSalesforceEnvironment(plan.environment);
  assert.deepEqual(on.before[2].values, [`fcos-nom-b-grants/v1:${plan.userId}:${orgId}`]);
  assert.match(on.mutation.text, /not exists/);
  assert.match(on.mutation.text, /statement_timestamp\(\)/);
  assert.match(off.mutation.text, /delete from public\.fcos_nomination_filing_grants/);
  assert.match(off.mutation.text, /existing\.proof_hash = original\.proof_hash/);
  assert.match(off.mutation.text, /existing\.expires_at = original\.expires_at/);
  assert.doesNotMatch(off.mutation.text, /statement_timestamp\(\)/);
  for (const { mutation } of [on, off]) {
    assert.match(mutation.text, /\$1::jsonb/);
    assert.equal(mutation.text.includes(plan.userId), false);
    assert.equal(mutation.text.includes(plan.cases[0].recordId), false);
    const rows = JSON.parse(mutation.values[0]);
    assert.deepEqual(rows, buildGrantPair(plan, now));
    for (const [index, row] of rows.entries()) {
      const { recordId, pdfSha256 } = plan.cases[index];
      assert.equal(row.record_id, recordId);
      assert.equal(row.proof_hash, pilotPdfProof({
        userId: plan.userId, salesforceUserId: plan.salesforceUserId, orgId, recordId,
        slot: 'NOM B', expiresAt: plan.expiresAt, companionRecordId: plan.cases[1 - index].recordId,
      }, pdfSha256));
    }
  }
});

test('the original grant pair can be revoked at or after expiry without enabling it', () => {
  const issue = buildGrantSwitch('issue', plan, now);
  for (const time of [plan.expiresAt, plan.expiresAt + 24 * 60 * 60_000]) {
    assert.throws(() => buildGrantSwitch('issue', plan, time), /INVALID_NOM_B_PILOT_PAIR/);
    assert.deepEqual(buildGrantSwitch('revoke', plan, time).mutation.values, issue.mutation.values);
  }
});

test('switch builder rejects invalid actions, out-of-range expiries and mismatched destinations', () => {
  assert.throws(() => buildGrantSwitch('update', plan, now), /INVALID_NOM_B_PILOT_SWITCH/);
  for (const action of ['issue', 'revoke']) {
    for (const changes of [
      { expiresAt: now + 600_001 },
      { expiresAt: NaN },
      { expiresAt: 0 },
      { environment: 'qat' },
      { userId: 'unbound' },
      { salesforceUserId: 'unbound' },
      { cases: [plan.cases[0], { ...plan.cases[1], recordId: 'a0N000000000001AAB' }] },
      { cases: [plan.cases[0], { ...plan.cases[1], pdfSha256: plan.cases[0].pdfSha256 }] },
    ]) {
      assert.throws(() => buildGrantSwitch(action, { ...plan, ...changes }, now), /INVALID_NOM_B_PILOT_PAIR/);
    }
  }
});
