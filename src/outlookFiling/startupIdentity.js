export const startupIdentityPath = '/api/outlook/nom-b-startup-identity';

const denied = () => new Error('FCOS could not verify the dedicated Outlook pilot mailbox.');
const options = { cache: 'no-store', credentials: 'omit', redirect: 'error' };

async function identityResponse(fetcher, request) {
  const response = await fetcher(startupIdentityPath, {
    ...options,
    ...request,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw denied();
  return response.json();
}

export async function loadStartupIdentity(fetcher = fetch) {
  const { mailboxAuth } = await identityResponse(fetcher);
  if (mailboxAuth?.scope !== 'NomB.PreviewIdentity') throw denied();
  return mailboxAuth;
}

export async function verifyStartupIdentity(config, {
  fetcher = fetch, acquire, now = Date.now,
} = {}) {
  const acquireToken = acquire ?? (await import('./mailboxToken.js')).acquirePilotMailboxToken;
  const token = await acquireToken(config);
  const receipt = await identityResponse(fetcher, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token },
  });
  const time = now();
  if (receipt.ok !== true || !Number.isSafeInteger(receipt.expiresAt) ||
      receipt.expiresAt <= time || receipt.expiresAt > time + 15 * 60_000) throw denied();
  return receipt.expiresAt;
}
