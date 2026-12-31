import { createHash } from 'node:crypto';
import { isExternalActionEnabled } from './_externalActionGates.js';

const outboxTable = 'dispute_handoff_outbox';
const creditsTable = 'dispute_handoff_buyer_credits';
const outboxFields = 'event_id,case_id,stem_id,event_type,snapshot,status_state,notice_state,status_error,notice_error,notice_receipt,created_at';
const safeCode = (error, fallback) => /^[A-Z][A-Z_0-9]{2,80}$/.test(error?.code || '') ? error.code : fallback;
const now = () => new Date().toISOString();
const buyerCredit = action => action.partySide === 'buyer' && action.actionType === 'issue_buyer_credit_note';
const protectedNotice = eventType => eventType === 'approved' || eventType === 'buyer_amendment_requested';

function readMany(result) {
  if (result.error) throw result.error;
  return result.data || [];
}

async function patch(client, table, key, id, values, from) {
  let request = client.from(table).update({ ...values, updated_at: now() }).eq(key, id);
  if (from) request = request.in(from.column, from.values);
  const { data, error } = await request.select(key).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

const changeOutbox = (client, row, values, from) => patch(client, outboxTable, 'event_id', row.event_id, values, from);
const changeCredit = (client, key, values, from) => patch(client, creditsTable, 'credit_key', key, values, from);

function recipientList(value) {
  return String(value || '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean);
}

export function disputeNoticeRecipients(env = process.env) {
  const finance = recipientList(env.FCOS_DISPUTE_FINANCE_TO);
  const trading = recipientList(env.FCOS_DISPUTE_TRADING_CC);
  const everyone = [...finance, ...trading];
  if (finance.length !== 2 || trading.length !== 1 || new Set(everyone).size !== 3
    || everyone.some(email => !/^[a-z0-9._-]+@cosulich\.com\.hk$/.test(email))) {
    throw Object.assign(new Error('Set the verified internal dispute recipient groups.'), { code: 'DISPUTE_RECIPIENTS_UNVERIFIED' });
  }
  return { finance, trading, everyone };
}

const safeLine = value => String(value || '').replace(/[\r\n\u0000]/g, ' ').trim().slice(0, 140);

export function disputeNoticeMessage(row, { salesforceState, charges = [], recipients }) {
  const snapshot = row.snapshot || {};
  const ref = safeLine(snapshot.stemName || row.stem_id);
  const event = row.event_type;
  const credit = event === 'approved' && charges.length > 0;
  const amendment = event === 'buyer_amendment_requested';
  const subject = credit ? 'Buyer credit note ready to issue' : amendment ? 'Buyer credit amendment for Finance review' : 'Dispute updated';
  const lines = [`STEM ${ref}`, `Workflow status ${safeLine(snapshot.workflowStatus)}`];
  if (credit) {
    lines.push('Please issue the buyer credit note in Salesforce using the confirmed Extra Cost.');
    for (const charge of charges) lines.push(`${charge.currency} ${Number(charge.amount).toFixed(2)} | Salesforce Extra Cost ${charge.chargeId}`);
  } else if (amendment) {
    const amendmentDetails = snapshot.event?.metadata || {};
    lines.push('Review this proposed amendment in FCOS. The issued credit and original charge are preserved.');
    const keys = ['originalAmount', 'revisedAmount', 'difference'];
    if (keys.every(key => amendmentDetails[key] != null && Number.isFinite(Number(amendmentDetails[key])))) {
      lines.push(`Currency ${safeLine(amendmentDetails.currencyIsoCode)} | Original ${amendmentDetails.originalAmount} | Revised ${amendmentDetails.revisedAmount} | Difference ${amendmentDetails.difference}`);
    }
  } else {
    lines.push(`Update ${safeLine(event).replaceAll('_', ' ')}`);
  }
  lines.push(salesforceState === 'complete' ? 'Salesforce status verified.' : 'Salesforce status still needs verification.');
  // The stable reference supports mailbox reconciliation if Graph accepts without responding.
  const reference = String(row.event_id);
  return {
    to: credit || amendment ? recipients.finance : recipients.everyone,
    ...(credit || amendment ? { cc: recipients.trading } : {}),
    subject: `${subject} — ${ref} [FCOS ${reference}]`,
    text: [...lines, 'Open FCOS Disputes to review the saved update.', `FCOS reference ${reference}`].join('\n'),
  };
}

export function disputeCreditKey(caseId, buyerId) {
  const account = String(buyerId || '').slice(0, 15);
  if (!/^[a-f0-9-]{36}$/i.test(caseId) || !/^[A-Za-z0-9]{15}$/.test(account)) return null;
  return createHash('sha256').update(`${caseId.toLowerCase()}:${account}`).digest('hex');
}

export function publicDisputeHandoffs(rows) {
  return rows.map(row => ({
    id: row.event_id,
    type: row.event_type,
    salesforce: row.status_state,
    email: row.notice_state,
    salesforceIssue: row.status_error ?? null,
    emailIssue: row.notice_error ?? null,
    createdAt: row.created_at,
  }));
}

export async function readDisputeHandoffs(client, caseId) {
  return readMany(await client.from(outboxTable).select(outboxFields).eq('case_id', caseId)
    .order('created_at', { ascending: false }).order('event_id', { ascending: false }).limit(12));
}

async function retryPendingNotice(client, row, deps, detail, options) {
  if (!['pending', 'failed'].includes(row.notice_state) || row.notice_state === 'failed' && !options.retry) return;
  let message;
  try {
    if (!isExternalActionEnabled('email_delivery', deps.env)) {
      throw Object.assign(new Error('Email delivery is disabled.'), { code: 'DISPUTE_EMAIL_DISABLED' });
    }
    message = disputeNoticeMessage(row, { ...detail, recipients: disputeNoticeRecipients(deps.env) });
    await deps.checkSender(client);
  } catch (error) {
    await changeOutbox(client, row, { notice_state: 'failed', notice_error: safeCode(error, 'DISPUTE_SENDER_UNAVAILABLE') },
      { column: 'notice_state', values: ['pending', 'failed'] });
    return;
  }
  const claimed = await changeOutbox(client, row, { notice_state: 'processing', notice_error: null },
    { column: 'notice_state', values: options.retry ? ['pending', 'failed'] : ['pending'] });
  if (!claimed) return;
  let receipt;
  try {
    receipt = await deps.sendMail(client, message);
    if (!receipt?.id) throw Object.assign(new Error('Acceptance was not confirmed.'), { uncertain: true });
  } catch (error) {
    const rejected = ['MICROSOFT_GRAPH_MAIL_UNAUTHORIZED', 'MICROSOFT_GRAPH_MAIL_THROTTLED', 'MICROSOFT_GRAPH_RECIPIENT_REJECTED'].includes(error?.code);
    await changeOutbox(client, row, { notice_state: rejected ? 'failed' : 'uncertain',
      notice_error: safeCode(error, 'DISPUTE_EMAIL_OUTCOME_UNCERTAIN') }, { column: 'notice_state', values: ['processing'] });
    return;
  }
  await changeOutbox(client, row, { notice_state: 'complete', notice_error: null,
    notice_receipt: { requestId: receipt.id, senderMailboxId: receipt.senderMailboxId ?? null, acceptedAt: now() } },
    { column: 'notice_state', values: ['processing'] });
}

async function readCredit(client, creditKey) {
  const { data, error } = await client.from(creditsTable).select('*').eq('credit_key', creditKey).maybeSingle();
  if (error) throw error;
  return data;
}

async function processCredit(client, caseRow, action, deps) {
  const creditKey = disputeCreditKey(caseRow.id, action.partyAccountId);
  if (!creditKey) throw Object.assign(new Error('Buyer identity unavailable.'), { code: 'DISPUTE_BUYER_IDENTITY_UNVERIFIED' });
  const { error: insertError } = await client.from(creditsTable).upsert({
    credit_key: creditKey, case_id: caseRow.id, stem_id: caseRow.stem_id, action_id: action.id,
    approved_amount: action.amount, currency_iso_code: action.currencyIsoCode, snapshot: action,
  }, { onConflict: 'credit_key', ignoreDuplicates: true });
  if (insertError) throw insertError;
  const saved = await readCredit(client, creditKey);
  if (!saved || Number(saved.approved_amount) !== Number(action.amount) || saved.currency_iso_code !== action.currencyIsoCode) {
    throw Object.assign(new Error('Buyer terms changed after a credit was reserved.'), { code: 'DISPUTE_CREDIT_REQUIRES_REVIEW' });
  }
  const prepared = await deps.prepareCredit(caseRow, action, saved);
  let receipt = prepared.found;
  if (!receipt && saved.state !== 'pending') {
    throw Object.assign(new Error('A prior charge requires readback.'), { code: 'DISPUTE_CREDIT_READBACK_REQUIRED' });
  }
  if (!receipt) {
    const claimed = await changeCredit(client, creditKey, { state: 'processing', error: null }, { column: 'state', values: ['pending'] });
    if (!claimed) throw Object.assign(new Error('Another request owns the buyer credit.'), { code: 'DISPUTE_CREDIT_READBACK_REQUIRED' });
    try {
      receipt = await deps.submitCredit(prepared.plan);
    } catch (error) {
      await changeCredit(client, creditKey, { state: 'uncertain', error: safeCode(error, 'DISPUTE_CREDIT_OUTCOME_UNCERTAIN') },
        { column: 'state', values: ['processing'] });
      throw error;
    }
  }
  if (receipt?.status === 'finance_review') {
    await changeCredit(client, creditKey, { state: 'review_required', charge_id: receipt.chargeId,
      issued_invoice_id: receipt.issuedInvoiceId ?? null, error: 'DISPUTE_CREDIT_REQUIRES_REVIEW' },
      { column: 'state', values: ['pending','processing','uncertain','complete'] });
    throw Object.assign(new Error('The existing charge requires Finance review.'), { code: 'DISPUTE_CREDIT_REQUIRES_REVIEW' });
  }
  if (!receipt?.chargeId) throw Object.assign(new Error('Charge readback is incomplete.'), { code: 'DISPUTE_CREDIT_READBACK_REQUIRED' });
  await changeCredit(client, creditKey, { state: 'complete', charge_id: receipt.chargeId,
    issued_invoice_id: receipt.issuedInvoiceId ?? null, error: null }, { column: 'state', values: ['pending', 'processing', 'uncertain', 'complete'] });
  return { ...receipt, amount: Number(action.amount), currency: action.currencyIsoCode };
}

export async function processDisputeHandoffs(client, caseRow, deps, options = {}) {
  const events = await readDisputeHandoffs(client, caseRow.id);
  for (const row of [...events].reverse()) {
    // A pending or failed business update can be retried; an uncertain email is never replayed.
    if (['complete', 'not_required', 'processing', 'uncertain'].includes(row.notice_state)
      && ['complete', 'not_required'].includes(row.status_state)) continue;
    const buyerActions = row.event_type === 'approved' ? (row.snapshot?.actions || []).filter(buyerCredit) : [];
    let salesforceState = row.status_state;
    const charges = [];
    if (!['complete','not_required'].includes(salesforceState)) {
      try {
        // Never apply an old status after the case has advanced to a newer revision.
        await deps.verifyStatus(caseRow, row.snapshot);
        if (buyerActions.length) {
          if (caseRow.approval_status !== 'Approved') {
            throw Object.assign(new Error('Current approval no longer authorizes this credit.'), { code: 'DISPUTE_APPROVAL_CHANGED' });
          }
          for (const action of buyerActions) charges.push(await processCredit(client, caseRow, action, deps));
        }
        await changeOutbox(client, row, { status_state: 'complete', status_error: null }, { column: 'status_state', values: ['pending','failed'] });
        salesforceState = 'complete';
      } catch (error) {
        await changeOutbox(client, row, { status_state: 'failed', status_error: safeCode(error, 'DISPUTE_SALESFORCE_PENDING') },
          { column: 'status_state', values: ['pending','failed'] });
        salesforceState = 'failed';
      }
    } else if (buyerActions.length && !['complete','not_required','processing','uncertain'].includes(row.notice_state)) {
      for (const action of buyerActions) charges.push(await processCredit(client, caseRow, action, deps));
    }
    if (protectedNotice(row.event_type) && buyerActions.length) {
      if (salesforceState !== 'complete' || charges.length !== buyerActions.length) continue;
      if (charges.some(charge => charge.issuedInvoiceId)) {
        await changeOutbox(client, row, { notice_state: 'not_required', notice_error: 'DISPUTE_CREDIT_ALREADY_ISSUED' },
          { column: 'notice_state', values: ['pending','failed'] });
        continue;
      }
    }
    await retryPendingNotice(client, row, deps, { salesforceState, charges }, options);
  }
  return publicDisputeHandoffs(await readDisputeHandoffs(client, caseRow.id));
}
