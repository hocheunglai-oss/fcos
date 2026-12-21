import { createOutlookStartupIdentity, hostedPilotOrigin } from './outlook-startup-identity.mjs';

export function createHostedOutlookStartup({
  env = process.env, now = Date.now, createIdentity = createOutlookStartupIdentity,
} = {}) {
  const end = Date.parse(env.FCOS_OUTLOOK_STARTUP_EXPIRES_AT ?? '');
  const host = new URL(hostedPilotOrigin).host;

  return async function hostedIdentity(req, res) {
    const time = now();
    if (req.headers.host !== host || env.VERCEL !== '1' || env.FCOS_OUTLOOK_STARTUP_ORIGIN !== hostedPilotOrigin ||
        env.FCOS_ENABLE_NOMINATION_FILING !== 'false' || !(time < end && end <= time + 60 * 60_000)) {
      return res.writeHead(404, { 'cache-control': 'no-store' }).end();
    }
    let verify;
    try {
      verify = createIdentity({ env, origin: hostedPilotOrigin, now, expiresAt: Math.min(end, time + 15 * 60_000) });
    } catch {
      return res.writeHead(404, { 'cache-control': 'no-store' }).end();
    }
    return verify(req, res);
  };
}

export default createHostedOutlookStartup();
