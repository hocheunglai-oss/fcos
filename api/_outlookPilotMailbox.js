import { createRemoteJWKSet, jwtVerify } from 'jose';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const pilotEmail = 'fcos-outlook-pilot@cosulich.com.hk';
const headerName = 'x-fcos-outlook-mailbox-token';
const denied = () => Object.assign(new Error('OUTLOOK PILOT IDENTITY REQUIRED'),
  { code: 'OUTLOOK_PILOT_IDENTITY_REQUIRED', status: 403 });

export function outlookPilotBinding(env = process.env) {
  const binding = {
    tenantId: env.FCOS_OUTLOOK_PILOT_TENANT_ID,
    mailboxId: env.FCOS_OUTLOOK_PILOT_MAILBOX_ID,
    applicationId: env.FCOS_OUTLOOK_PILOT_APP_ID,
    fcosUserId: env.FCOS_OUTLOOK_PILOT_FCOS_USER_ID,
    scope: env.FCOS_OUTLOOK_PILOT_SCOPE,
  };
  if (![binding.tenantId, binding.mailboxId, binding.applicationId, binding.fcosUserId]
    .every(value => typeof value === 'string' && uuid.test(value))
    || binding.applicationId === '00000003-0000-0000-c000-000000000000'
    || typeof binding.scope !== 'string' || !/^[a-z][a-z0-9_.-]{0,99}$/iu.test(binding.scope)) return null;
  return binding;
}

let discovery;
function microsoftKeys(tenantId) {
  if (discovery?.tenantId !== tenantId) {
    const url = new URL('https://login.microsoftonline.com/' + tenantId + '/discovery/v2.0/keys');
    discovery = { tenantId, key: createRemoteJWKSet(url, { timeoutDuration: 5_000 }) };
  }
  return discovery.key;
}

export async function requireOutlookPilotMailbox({ context, req, binding, key, now = Date.now() }) {
  if (!binding || context?.profile?.id !== binding.fcosUserId
    || context?.authUser?.id !== binding.fcosUserId || context?.profile?.email?.toLowerCase() !== pilotEmail) throw denied();

  await verifyOutlookPilotToken({ token: req?.headers?.[headerName], binding, key, now });
}

export async function verifyOutlookPilotToken({ token, binding, key, now = Date.now() }) {
  if (!binding) throw denied();
  if (typeof token !== 'string' || token.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(token)) throw denied();

  try {
    const { payload } = await jwtVerify(token, key ?? microsoftKeys(binding.tenantId), {
      issuer: 'https://login.microsoftonline.com/' + binding.tenantId + '/v2.0',
      audience: binding.applicationId,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'sub', 'tid', 'oid', 'azp', 'scp'],
      currentDate: new Date(now),
      clockTolerance: 0,
    });
    if (payload.ver !== '2.0' || payload.tid !== binding.tenantId
      || payload.oid !== binding.mailboxId || payload.azp !== binding.applicationId
      || payload.idtyp === 'app' || typeof payload.scp !== 'string' || !payload.scp.split(' ').includes(binding.scope)
      || !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp)
      || payload.iat * 1000 > now || payload.exp <= payload.iat) throw denied();
    return payload.exp * 1000;
  } catch {
    throw denied();
  }
}
