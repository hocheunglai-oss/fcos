// @ts-check
import { authenticatedFunction } from '../_authenticatedFunction.js';
import { deploymentRequestSafety } from '../_deploymentReadOnly.js';
import { createNominationFilingService, filingError, filingHash, FILING_LIMITS } from '../_nominationFiling.js';
import { createNominationGateway } from '../_nominationFilingGateway.js';
import { createNominationPilotTransport, nominationPilotConnection } from '../_nominationPilotSalesforce.js';
import { createNominationLedger, authorizeNominationGrant, nominationGrantTargets } from '../_nominationFilingLedger.js';
import { outlookPilotBinding, requireOutlookPilotMailbox } from '../_outlookPilotMailbox.js';

export const config = { api: { bodyParser: false } };
const actions = new Set(['destinations', 'proposal', 'confirm', 'upload', 'reconcile', 'cancel']);
const authenticated = authenticatedFunction({
  handlerName: 'outlookNominationFiling', moduleId: 'outlook_nomination_filing', mutation: true, externalAction: true, maxJsonBodyBytes: 1024 * 1024,
  execute: async (body, req, context) => {
    if (['administrator', 'general_manager'].includes(context.profile.user_type)) {
      throw filingError('NOMINATION_FILING_PILOT_ROLE_REQUIRED', 403);
    }
    if (req.method !== 'POST' || typeof body.action !== 'string' || !actions.has(body.action)) throw filingError('INVALID_FILING_ACTION', 400);
    if (process.env.FCOS_ENABLE_NOMINATION_FILING !== 'true'
      && (process.env.FCOS_ENABLE_NOMINATION_RECEIPT_RECOVERY !== 'true' || req.query?.reconcile !== '1' || body.action !== 'reconcile')) {
      throw filingError('NOMINATION_FILING_NOT_ACTIVATED', 503);
    }
    await requireOutlookPilotMailbox({ context, req, binding: outlookPilotBinding() });
    if (body.action !== 'destinations' && (body.destination?.environment !== process.env.FCOS_NOMINATION_FILING_ENVIRONMENT
      || body.destination?.slot !== 'NOM B')) {
      throw filingError('OUTLOOK_PILOT_DESTINATION_REQUIRED', 403);
    }
    // No object names, instance URLs, SOQL or credentials are accepted from the client.
    const service = createNominationFilingService({ ledger: createNominationLedger(context.client),
      gateway: createNominationGateway(createNominationPilotTransport()), authorize: authorizeNominationGrant, targets: nominationGrantTargets });
    const result = await service[body.action](context, body);
    return body.action === 'proposal' ? { ...result, proposalHash: filingHash(result), limits: FILING_LIMITS } : result;
  },
});

export default function handler(req, res) {
  const explicitlyEnabled = process.env.FCOS_ENABLE_NOMINATION_FILING === 'true';
  const readOnly = deploymentRequestSafety(req).readOnly;
  const receiptRecovery = !readOnly && req?.method === 'POST' && req.query?.reconcile === '1'
    && process.env.FCOS_ENABLE_NOMINATION_RECEIPT_RECOVERY === 'true';
  // Preserve the protected staging response before authentication or a body read.
  if (explicitlyEnabled && readOnly && req?.method === 'POST') return authenticated(req, res);
  // Fail closed before authentication, storage or provider calls.
  const binding = !readOnly && (explicitlyEnabled || receiptRecovery) ? outlookPilotBinding() : null;
  if (!binding || !nominationPilotConnection()) {
    res.statusCode = 503; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store');
    return res.end(JSON.stringify({ code: 'NOMINATION_FILING_NOT_ACTIVATED', error: 'Nomination filing awaits approved setup and DEVEE verification.' }));
  }
  if (req?.method === 'GET') {
    const { tenantId, applicationId, scope } = binding;
    res.statusCode = 200; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store');
    return res.end(JSON.stringify({ enabled: true, mailboxAuth: { tenantId, clientId: applicationId, scope } }));
  }
  return authenticated(req, res);
}
