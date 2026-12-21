import { requireActiveUser } from '../_authenticatedFunction.js';
import { deploymentRequestSafety, withDeploymentRequestSafety } from '../_deploymentReadOnly.js';
import { outlookPilotBinding, requireOutlookPilotMailbox } from '../_outlookPilotMailbox.js';

export const config = { api: { bodyParser: false } };

// A short-lived opt-in for an immutable Preview URL. This endpoint proves only
// the two identities; it never opens a filing, Salesforce connection or ledger.
export function createPreviewIdentityHandler({ env = process.env, now = Date.now, authenticate = requireActiveUser, verifyMailbox = requireOutlookPilotMailbox } = {}) {
  return async (req, res) => {
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    const reply = (status, body) => { res.statusCode = status; res.end(JSON.stringify(body)); };
    const safety = deploymentRequestSafety(req, env);
    const expiry = Date.parse(env.FCOS_NOM_B_PREVIEW_IDENTITY_EXPIRES_AT || '');
    const time = now();
    const binding = outlookPilotBinding({
      ...env,
      FCOS_OUTLOOK_PILOT_APP_ID: env.FCOS_NOM_B_PREVIEW_IDENTITY_APP_ID,
      FCOS_OUTLOOK_PILOT_SCOPE: 'NomB.PreviewIdentity',
    });
    if (!['GET', 'POST'].includes(req.method) || env.VERCEL !== '1' || env.VERCEL_ENV !== 'preview'
      || env.FCOS_ENABLE_NOMINATION_FILING === 'true'
      || env.FCOS_ENABLE_NOM_B_PREVIEW_IDENTITY !== 'true' || !binding
      || binding.applicationId === env.FCOS_OUTLOOK_PILOT_APP_ID
      || !safety.readOnly || safety.canonical || !safety.hostname || safety.hostname !== env.VERCEL_URL
      || !/^[a-z0-9-]+\.vercel\.app$/u.test(safety.hostname)
      || !/^dpl_[a-zA-Z0-9]+$/u.test(env.VERCEL_DEPLOYMENT_ID || '')
      || !Number.isFinite(expiry) || expiry <= time || expiry - time > 24 * 60 * 60 * 1000) {
      return reply(404, { ok: false });
    }
    if (req.method === 'GET') {
      return reply(200, { mailboxAuth: { tenantId: binding.tenantId, clientId: binding.applicationId, scope: binding.scope } });
    }
    try {
      const context = await authenticate(req, { existingFederatedSessionOnly: true });
      if (context.profile.active !== true || typeof context.profile.user_type !== 'string' || !context.profile.user_type
        || ['administrator', 'general_manager'].includes(context.profile.user_type)) throw new Error('denied');
      await verifyMailbox({ context, req, binding });
      return reply(200, { ok: true });
    } catch {
      return reply(403, { ok: false });
    }
  };
}

export default withDeploymentRequestSafety(createPreviewIdentityHandler());
