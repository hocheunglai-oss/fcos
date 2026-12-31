import assert from 'node:assert/strict';
import test from 'node:test';
import { disputeCreditKey, disputeNoticeMessage, disputeNoticeRecipients, processDisputeHandoffs } from '../api/_disputeHandoffs.js';

const caseRow = { id: 'c0000000-0000-0000-0000-000000000001', stem_id: 'a0H000000000001AAA', approval_status: 'Approved' };
const credit = { id: 'c0000000-0000-0000-0000-000000000002', partySide: 'buyer', partyAccountId: '001000000000001AAA',
  actionType: 'issue_buyer_credit_note', amount: 175, currencyIsoCode: 'USD' };
const environment = {
  NODE_ENV: 'production',
  FCOS_DISPUTE_FINANCE_TO: 'finance1@cosulich.com.hk,finance2@cosulich.com.hk',
  FCOS_DISPUTE_TRADING_CC: 'sales-team@cosulich.com.hk',
};

function storage(eventType, initialActions = [credit]) {
  const notice = { event_id: 'b0000000-0000-0000-0000-000000000001', case_id: caseRow.id, stem_id: caseRow.stem_id,
    status_state: 'pending', notice_state: 'pending', event_type: eventType, created_at: '2026-12-31T09:00:00Z',
    snapshot: { stemName: 'HK-SYNTHETIC', workflowStatus: 'Approved - Pending Accounting', actions: initialActions } };
  const credits = [];
  const tables = { dispute_handoff_outbox: [notice], dispute_handoff_buyer_credits: credits };
  const client = {
    from(name) {
      const conditions = [];
      const rows = tables[name];
      let action = 'read';
      let values;
      const builder = {
        select: () => builder,
        eq: (key, expected) => { conditions.push(row => row[key] === expected); return builder; },
        in: (key, expected) => { conditions.push(row => expected.includes(row[key])); return builder; },
        order: () => builder,
        limit: () => builder,
        update: data => { action = 'update'; values = data; return builder; },
        upsert: data => {
          if (!rows.some(row => row.credit_key === data.credit_key)) rows.push({ state: 'pending', ...data });
          return Promise.resolve({ error: null });
        },
        maybeSingle: async () => ({ data: builder.result()[0] || null }),
        result() {
          const matches = rows.filter(row => conditions.every(condition => condition(row)));
          if (action === 'update') matches.forEach(row => Object.assign(row, values));
          return matches.map(row => ({ ...row }));
        },
        then: (resolve, reject) => Promise.resolve({ data: builder.result() }).then(resolve, reject),
      };
      return builder;
    },
  };
  return { client, notice, credits };
}

const bought = { status: 'matched', chargeId: 'a1x000000000001AAA' };
function dependencies(overrides = {}) {
  return {
    env: environment,
    verifyStatus: async () => {},
    prepareCredit: async () => ({ plan: {}, found: null }),
    submitCredit: async () => bought,
    checkSender: async () => {},
    sendMail: async () => ({ id: 'synthetic-acceptance-id' }),
    ...overrides,
  };
}

test('ordinary save notifies all three internal recipients without a charge or false Salesforce success', async () => {
  const { client, notice } = storage('draft_saved');
  let messages = [];
  const result = await processDisputeHandoffs(client, caseRow, dependencies({
    verifyStatus: async () => { throw Error('unverified'); },
    prepareCredit: async () => assert.fail('a draft cannot prepare a charge'),
    sendMail: async (_, message) => { messages.push(message); return { id: 'draft-acceptance' }; },
  }));
  assert.equal(result[0].salesforce, 'failed');
  assert.equal(notice.notice_state, 'complete');
  assert.deepEqual(messages[0].to, disputeNoticeRecipients(environment).everyone);
  assert.match(messages[0].text, /still needs verification/);
});

test('concurrent approval processing creates and sends once, in that order', async () => {
  const { client, notice, credits } = storage('approved');
  const effects = [];
  let found = null;
  const deps = dependencies({
    prepareCredit: async () => ({ plan: {}, found }),
    submitCredit: async () => { effects.push('charge'); found = bought; return found; },
    sendMail: async (_, message) => {
      effects.push('mail');
      assert.deepEqual(message.to, disputeNoticeRecipients(environment).finance);
      assert.deepEqual(message.cc, disputeNoticeRecipients(environment).trading);
      assert.match(message.text, /USD 175\.00/);
      return { id: 'approval-acceptance' };
    },
  });
  await Promise.all([processDisputeHandoffs(client, caseRow, deps), processDisputeHandoffs(client, caseRow, deps)]);
  await processDisputeHandoffs(client, caseRow, deps, { retry: true });
  assert.deepEqual(effects, ['charge', 'mail']);
  assert.equal(credits[0].credit_key, disputeCreditKey(caseRow.id, credit.partyAccountId));
  assert.equal(notice.notice_state, 'complete');
});

test('uncertain charge submission is read back on retry and never created again', async () => {
  const { client, credits, notice } = storage('approved');
  let creates = 0;
  let found = null;
  const deps = dependencies({
    prepareCredit: async () => ({ plan: {}, found }),
    submitCredit: async () => { creates++; throw Error('response unavailable'); },
  });
  await processDisputeHandoffs(client, caseRow, deps);
  await processDisputeHandoffs(client, caseRow, deps, { retry: true });
  assert.equal(creates, 1);
  assert.equal(credits[0].state, 'uncertain');
  assert.equal(notice.notice_state, 'pending');
  found = bought;
  await processDisputeHandoffs(client, caseRow, deps, { retry: true });
  assert.equal(creates, 1);
  assert.equal(notice.notice_state, 'complete');
});

test('uncertain Graph submission never resends', async () => {
  const { client, notice } = storage('submitted');
  let sends = 0;
  const deps = dependencies({ sendMail: async () => { sends++; throw Object.assign(Error('timeout'), { uncertain: true }); } });
  await processDisputeHandoffs(client, caseRow, deps);
  await processDisputeHandoffs(client, caseRow, deps, { retry: true });
  assert.equal(sends, 1);
  assert.equal(notice.notice_state, 'uncertain');
});

test('a linked issued credit suppresses the original handoff', async () => {
  const { client, notice } = storage('approved');
  await processDisputeHandoffs(client, caseRow, dependencies({
    prepareCredit: async () => ({ plan: {}, found: { ...bought, status: 'issued', issuedInvoiceId: 'a0K000000000001AAA' } }),
    sendMail: async () => assert.fail('the original credit is already issued'),
  }));
  assert.equal(notice.notice_state, 'not_required');
});

test('amendment mail summarizes original, revised and difference and does not direct issue', () => {
  const { notice } = storage('buyer_amendment_requested');
  notice.snapshot.event = { metadata: { originalAmount: 175, revisedAmount: 150, difference: -25, currencyIsoCode: 'USD' } };
  const message = disputeNoticeMessage(notice, { salesforceState: 'complete', recipients: disputeNoticeRecipients(environment) });
  assert.match(message.text, /Original 175 .* Revised 150 .* Difference -25/);
  assert.doesNotMatch(message.text, /Please issue/);
});

test('refuses external or duplicate recipient configuration', () => {
  assert.throws(() => disputeNoticeRecipients({ ...environment, FCOS_DISPUTE_TRADING_CC: 'external@example.com' }), { code: 'DISPUTE_RECIPIENTS_UNVERIFIED' });
  assert.throws(() => disputeNoticeRecipients({ ...environment, FCOS_DISPUTE_TRADING_CC: 'finance1@cosulich.com.hk' }), { code: 'DISPUTE_RECIPIENTS_UNVERIFIED' });
});
