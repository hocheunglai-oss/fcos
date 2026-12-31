import { disputeCreditKey, processDisputeHandoffs, publicDisputeHandoffs, readDisputeHandoffs } from './_disputeHandoffs.js';
import { prepareDisputeBuyerCredit, submitDisputeBuyerCredit } from './_disputeBuyerCredit.js';
import { resolveGraphEmailSender, sendGraphPurposeMail } from './_graphEmail.js';
import { disputeSalesforceIdKey } from './_disputeParties.js';

const DISPUTE_HANDOFF_SAVE_ROUTES = new Set([
  'disputeBetaSaveDraft', 'disputeBetaSubmitApproval', 'disputeBetaApprove', 'disputeBetaReject',
  'disputeBetaMarkExecuted', 'disputeBetaClose', 'disputeWorkflowSaveDraft', 'disputeWorkflowSubmitApproval',
  'disputeWorkflowApprove', 'disputeWorkflowReject', 'disputeWorkflowAccountingUpdate',
  'disputeWorkflowSupplierInstructionUpdate', 'disputeWorkflowSupplierAmountAmend',
  'disputeWorkflowUploadDocument', 'disputeWorkflowMarkExecuted', 'disputeWorkflowClose',
  'disputeWorkflowCompensationClaimLink', 'disputeWorkflowAcceptExternalClosure', 'disputeWorkflowBuyerAmendment',
]);

export function createDisputeHandoffHandlers({
  appError, requireActiveUser, requireCapability, requireInterofficeStemAccess, getDisputeBetaCase,
  loadDisputeWorkflowActions, serializeDisputeBetaCase, escapeSoql, queryRows, sfRequest,
  writeDisputeWorkflowStatusToSalesforce, isSalesforceDisputeClosed,
}) {
  const disputeHandoffSoql = soql => queryRows(soql, { softFail: false });

  async function verifyDisputeHandoffSalesforce(client, caseRow, profile, snapshot) {
    const latest = await getDisputeBetaCase(client, caseRow.id);
    const targetStatus = latest.workflow_status === 'Draft' ? 'Open - Trader Review' : latest.workflow_status;
    const current = await disputeHandoffSoql(
      `SELECT Id, Dispute_Status__c FROM STEM__c WHERE Id = '${escapeSoql(latest.stem_id)}' LIMIT 1`,
    );
    if (current.length !== 1) throw appError('The disputed STEM is unavailable.', 409, 'DISPUTE_STEM_UNAVAILABLE');
    if (current[0].Dispute_Status__c === targetStatus) return;
    if (latest.workflow_status !== snapshot.workflowStatus ||
        isSalesforceDisputeClosed(current[0].Dispute_Status__c)) {
      throw appError('The dispute status needs current verification.', 409, 'DISPUTE_STATUS_READBACK_REQUIRED');
    }
    const result = await writeDisputeWorkflowStatusToSalesforce(client, latest, profile, targetStatus);
    if (result.salesforce_writeback_status !== 'success') {
      throw appError('Salesforce has not confirmed the dispute status.', 409, 'DISPUTE_STATUS_READBACK_REQUIRED');
    }
  }

  async function prepareCurrentDisputeBuyerCredit(client, caseRow, action, saved) {
    const latest = await getDisputeBetaCase(client, caseRow.id);
    const { actionRows, partyRows } = await loadDisputeWorkflowActions(client, caseRow.id);
    const current = actionRows.find(row => row.id === action.id);
    const party = partyRows.find(row => row.id === current?.party_id);
    if (latest.approval_status !== 'Approved' || current?.party_side !== 'buyer'
      || current.action_type !== 'issue_buyer_credit_note' || Number(current.amount) !== Number(action.amount)
      || current.currency_iso_code !== action.currencyIsoCode
      || disputeSalesforceIdKey(party?.account_id) !== disputeSalesforceIdKey(action.partyAccountId)) {
      throw appError('This approved buyer credit changed and requires Finance review.', 409, 'DISPUTE_APPROVAL_CHANGED');
    }
    const [stem] = await disputeHandoffSoql(
      `SELECT Id, Account__c FROM STEM__c WHERE Id = '${escapeSoql(latest.stem_id)}' LIMIT 1`,
    );
    return prepareDisputeBuyerCredit({ caseRow: latest, action, stem, query: disputeHandoffSoql, expectedChargeId: saved?.charge_id });
  }

  function disputeHandoffDependencies(client, profile) {
    return {
      env: process.env,
      verifyStatus: (caseRow, snapshot) => verifyDisputeHandoffSalesforce(client, caseRow, profile, snapshot),
      prepareCredit: (caseRow, action, saved) => prepareCurrentDisputeBuyerCredit(client, caseRow, action, saved),
      submitCredit: async (plan) => {
        const result = await submitDisputeBuyerCredit({
          plan, claimed: true, query: disputeHandoffSoql,
          create: (objectName, fields) => sfRequest(`/sobjects/${objectName}`, { method: 'POST', body: fields }),
        });
        return result.found;
      },
      checkSender: database => resolveGraphEmailSender(database, 'dispute_updates'),
      sendMail: (database, message) => sendGraphPurposeMail({ client: database, purposeKey: 'dispute_updates', message }),
    };
  }

  async function finishDisputeHandoffs(name, body, result, req, accessContext) {
    if (!DISPUTE_HANDOFF_SAVE_ROUTES.has(name) || !result || result.error) return result;
    const caseId = result.case?.id || result.document?.caseId || body.caseId;
    if (!caseId) return result;
    try {
      const { client, profile } = accessContext || (await requireActiveUser(req));
      const caseRow = await getDisputeBetaCase(client, caseId);
      await requireInterofficeStemAccess(caseRow.stem_id, accessContext || { client, profile });
      return { ...result, handoffs: await processDisputeHandoffs(client, caseRow, disputeHandoffDependencies(client, profile)) };
    } catch {
      // A provider or receipt error must not misreport the committed business save.
      return { ...result, handoffWarning: 'Saved. Salesforce and email handoff status needs verification.' };
    }
  }

  async function disputeWorkflowHandoffStatus(body = {}, req, accessContext = null) {
    const { client, profile } = accessContext || (await requireActiveUser(req));
    const caseRow = await getDisputeBetaCase(client, body.caseId);
    await requireInterofficeStemAccess(caseRow.stem_id, accessContext || { client, profile });
    return { handoffs: publicDisputeHandoffs(await readDisputeHandoffs(client, caseRow.id)) };
  }

  async function disputeWorkflowHandoffRetry(body = {}, req, accessContext = null) {
    const { client, profile } = accessContext || (await requireActiveUser(req));
    await requireCapability(client, profile, 'disputes_account', 'Dispute accounting permission is required to retry a handoff.', 403);
    const caseRow = await getDisputeBetaCase(client, body.caseId);
    await requireInterofficeStemAccess(caseRow.stem_id, accessContext || { client, profile });
    return { handoffs: await processDisputeHandoffs(client, caseRow, disputeHandoffDependencies(client, profile), { retry: true }) };
  }

  async function disputeWorkflowBuyerAmendment(body = {}, req, accessContext = null) {
    const { client, profile } = accessContext || (await requireActiveUser(req));
    await requireCapability(client, profile, 'disputes_account', 'Dispute accounting permission is required to request a buyer credit amendment.', 403);
    const caseRow = await getDisputeBetaCase(client, body.caseId);
    await requireInterofficeStemAccess(caseRow.stem_id, accessContext || { client, profile });
    const { actions } = await loadDisputeWorkflowActions(client, caseRow.id);
    const action = actions.find(row => row.id === body.actionId && row.partySide === 'buyer' && row.actionType === 'issue_buyer_credit_note');
    if (!action) throw appError('Select the original buyer credit action.', 400);
    const raw = String(body.revisedAmount ?? '');
    const reason = String(body.reason || '').trim();
    if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(raw) || Number(raw) === Number(action.amount) || !reason || reason.length > 1000) {
      throw appError('Enter a different amount with up to two decimals and provide a reason.', 400);
    }
    const { data: credit, error: creditError } = await client.from('dispute_handoff_buyer_credits')
      .select('charge_id,currency_iso_code').eq('credit_key', disputeCreditKey(caseRow.id, action.partyAccountId))
      .eq('case_id',caseRow.id).eq('state','complete').maybeSingle();
    if (creditError) throw creditError;
    if (!credit?.charge_id) throw appError('The original Salesforce credit charge needs verification.', 409);
    const { found } = await prepareCurrentDisputeBuyerCredit(client, caseRow, action, credit);
    if (!found?.issuedInvoiceId) throw appError('The original credit note has not been issued. Finance must review the pending settlement before it changes.', 409);
    const { error: proofError } = await client.from('dispute_handoff_buyer_credits')
      .update({ issued_invoice_id: found.issuedInvoiceId }).eq('credit_key', disputeCreditKey(caseRow.id, action.partyAccountId))
      .eq('case_id', caseRow.id).eq('charge_id', found.chargeId).eq('state', 'complete');
    if (proofError) throw proofError;
    const { error } = await client.rpc('request_dispute_buyer_amendment', {
      p_action_id: action.id, p_revised_amount: Number(raw), p_currency_iso_code: credit.currency_iso_code,
      p_reason: reason, p_original_charge_id: found.chargeId, p_issued_invoice_id: found.issuedInvoiceId,
      p_actor: { id: profile.id, email: profile.email },
    });
    if (error) throw error;
    return { case: serializeDisputeBetaCase(caseRow), amendmentRequested: true };
  }

  return { finishDisputeHandoffs, disputeWorkflowHandoffStatus, disputeWorkflowHandoffRetry, disputeWorkflowBuyerAmendment };
}
