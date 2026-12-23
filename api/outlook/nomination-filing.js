// @ts-check
import { authenticatedFunction } from '../_authenticatedFunction.js';
import { deploymentRequestSafety } from '../_deploymentReadOnly.js';
import { createNominationFilingService, filingError, filingHash, FILING_LIMITS } from '../_nominationFiling.js';
import { createNominationGateway } from '../_nominationFilingGateway.js';
import { createProductionNominationPilotTransport, productionNominationPilotConnection } from '../_nominationPilotSalesforce.js';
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
    const productionPilot = process.env.FCOS_NOMINATION_FILING_ENVIRONMENT === 'production';
    if (productionPilot) {
      await requireOutlookPilotMailbox({ context, req, binding: outlookPilotBinding() });
      if (body.action !== 'destinations' && (body.destination?.environment !== 'production' || body.destination?.slot !== 'NOM B')) {
        throw filingError('OUTLOOK_PILOT_DESTINATION_REQUIRED', 403);
      }
    }
    // No object names, instance URLs, SOQL or credentials are accepted from the client.
    const targets = productionPilot
      ? async actor => (await nominationGrantTargets(actor)).filter(destination => destination.slot === 'NOM B')
      : nominationGrantTargets;
    const service = createNominationFilingService({ ledger: createNominationLedger(context.client), gateway: createNominationGateway(productionPilot ? createProductionNominationPilotTransport() : undefined), authorize: authorizeNominationGrant, targets });
    const result = await service[body.action](context, body);
    return body.action === 'proposal' ? { ...result, proposalHash: filingHash(result), limits: FILING_LIMITS } : result;
  },
});

export default function handler(req, res) {
  const explicitlyEnabled = process.env.FCOS_ENABLE_NOMINATION_FILING === 'true';
  const readOnly = deploymentRequestSafety(req).readOnly;
  // Preserve the protected staging response before authentication or a body read.
  if (explicitlyEnabled && readOnly && req?.method === 'POST') return authenticated(req, res);
  // Fail closed before authentication, storage or provider calls.
  if (!explicitlyEnabled || readOnly
    || (process.env.VERCEL_ENV === 'production' && process.env.FCOS_NOMINATION_FILING_ENVIRONMENT !== 'production')
    || (process.env.FCOS_NOMINATION_FILING_ENVIRONMENT === 'production'
      && (!outlookPilotBinding() || !productionNominationPilotConnection()))) {
    res.statusCode = 503; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store');
    return res.end(JSON.stringify({ code: 'NOMINATION_FILING_NOT_ACTIVATED', error: 'Nomination filing awaits approved setup and DEVEE verification.' }));
  }
  if (req?.method === 'GET' && process.env.FCOS_NOMINATION_FILING_ENVIRONMENT === 'production') {
    const { tenantId, applicationId, scope } = outlookPilotBinding();
    res.statusCode = 200; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store');
    return res.end(JSON.stringify({ enabled: true, mailboxAuth: { tenantId, clientId: applicationId, scope } }));
  }
  return authenticated(req, res);
}
