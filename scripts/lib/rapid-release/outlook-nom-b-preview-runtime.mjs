import { requireCondition as check } from './contract.mjs';
import { verifyOutlookNomBPreviewDeployment, verifyOutlookNomBPreviewReadback } from './outlook-nom-b-preview-plan.mjs';

const refused = 'OUTLOOK_NOM_B_PREVIEW_RUNTIME_REFUSED';

export async function readOutlookNomBPreviewRuntime({
  plan, deployment, live, project, automationAccess, fetchImpl = fetch, now = Date.now,
}) {
  const before = { plan, deployment, live, project, now: now() };
  const { origin } = verifyOutlookNomBPreviewDeployment(before);
  check(typeof automationAccess === 'string' && automationAccess.length > 0 && !/\s/u.test(automationAccess), refused);
  async function probe(path, status) {
    const response = await fetchImpl(new URL(path, origin), {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000),
      headers: { accept: 'application/json', 'x-vercel-protection-bypass': automationAccess },
    });
    check(response.status === status && response.url === origin + path
      && response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() === 'application/json', refused);
    const body = await response.text();
    check(body.length <= 32_768, refused);
    return JSON.parse(body);
  }
  const publicUrl = new URL('/app-version.json', origin);
  const unauthenticated = await fetchImpl(publicUrl, {
    method: 'GET', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15_000),
    headers: { accept: 'application/json' },
  });
  const destination = URL.parse(unauthenticated.headers.get('location') || '', origin);
  const requiresSignIn = [302, 303, 307, 308].includes(unauthenticated.status)
    && destination?.origin === 'https://vercel.com'
    && ['/login', '/sso-api'].includes(destination.pathname);
  check(unauthenticated.url === publicUrl.href
    && ([401, 403].includes(unauthenticated.status) || requiresSignIn), refused);
  const [version, filing, identity] = await Promise.all([
    probe('/app-version.json', 200),
    probe('/api/outlook/nomination-filing', 503),
    probe('/api/outlook/nom-b-preview-identity', 200),
  ]);
  return verifyOutlookNomBPreviewReadback({
    ...before, now: now(), runtime: { commit: version.commit, sourceDigest: version.sourceDigest,
      buildId: version.buildId, filingStatus: filing.code, mailboxAuth: identity.mailboxAuth },
  });
}
