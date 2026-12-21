import { outlookPilotBinding, verifyOutlookPilotToken } from '../../api/_outlookPilotMailbox.js';

export const startupIdentityPath = '/api/outlook/nom-b-startup-identity';
export const startupIdentityScope = 'NomB.PreviewIdentity';
export const pilotOrigin = 'https://localhost:9443';
export const hostedPilotOrigin = 'https://fcos-outlook-startup-pilot.vercel.app';
export const hostedPilotProject = Object.freeze({ id: 'prj_dviygOrSrbDYtWgIJdkSUYr18ekr', teamId: 'team_MbKDazzCrou3eKTuausPv4X2' });
const maxWindow = 15 * 60_000;

export function createOutlookStartupIdentity({ env, expiresAt, origin = pilotOrigin, now = Date.now,
  verify = verifyOutlookPilotToken } = {}) {
  const binding = outlookPilotBinding({ ...env, FCOS_OUTLOOK_PILOT_SCOPE: startupIdentityScope });
  if (![pilotOrigin, hostedPilotOrigin].includes(origin) || !binding || !Number.isSafeInteger(expiresAt) || expiresAt <= now() ||
      expiresAt > now() + maxWindow) throw new Error('OUTLOOK_STARTUP_BINDING_REQUIRED');

  return async function identity(req, res) {
    function reply(status, data) {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data));
    }
    if (now() >= expiresAt) return reply(404, { ok: false });
    if (req.method === 'GET') {
      return reply(200, { mailboxAuth: {
        tenantId: binding.tenantId, clientId: binding.applicationId, scope: binding.scope,
      } });
    }
    if (req.method !== 'POST') return reply(405, { ok: false });
    if (req.headers.origin !== origin || req.headers['transfer-encoding'] ||
        ![undefined, '0'].includes(req.headers['content-length'])) return reply(403, { ok: false });
    try {
      const auth = req.headers.authorization;
      const token = typeof auth === 'string' && auth.length <= 8199 ? /^Bearer ([\w.-]+)$/.exec(auth)?.[1] : null;
      if (!token) return reply(403, { ok: false });
      const validUntil = Math.min(expiresAt, await verify({ token, binding, now: now() }));
      if (!Number.isSafeInteger(validUntil) || validUntil <= now()) return reply(403, { ok: false });
      return reply(200, { ok: true, expiresAt: validUntil });
    } catch {
      return reply(403, { ok: false });
    }
  };
}
