import { createHash } from 'node:crypto';
import { parseDocument } from 'htmlparser2';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { currentDeploymentRequestSafety } from './_deploymentReadOnly.js';
import { marketCronDeploymentId } from './_marketCronIngress.js';
import { isVerifiedReadOnlyCiProfile } from './_readOnlyCiAccess.js';
import { getAccessToken, getApiVersion, getInstanceUrl, salesforceAuthMode } from './_salesforce.js';
import { salesforceUserInfoEnvelope } from './_salesforceCurrency.js';
import { publicReleaseIdentity } from './release-identity.js';

const production = fcosSalesforceEnvironment('production');
const actorId = /^005[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/u;
const reject = () => Object.assign(new Error('The staging identity diagnostic is unavailable.'), {
  status: 404, code: 'FCOS_REPORTING_IDENTITY_DIAGNOSTIC_UNAVAILABLE',
});
const lookupFailed = () => Object.assign(new Error('Salesforce did not verify the staged application identity.'), {
  status: 424, code: 'FCOS_REPORTING_IDENTITY_DIAGNOSTIC_FAILED',
});

function onlyChild(parent, name) {
  const matches = parent.children?.filter((node) => node.type === 'tag' && node.name.split(':').at(-1) === name);
  if (matches?.length !== 1) throw lookupFailed();
  return matches[0];
}

function identityText(parent, name) {
  const { children } = onlyChild(parent, name);
  if (children.length !== 1 || children[0].type !== 'text') throw lookupFailed();
  return children[0].data.trim();
}

function nativeActorHash(xml) {
  if (typeof xml !== 'string' || Buffer.byteLength(xml) > 100000 || /<!\s*(?:DOCTYPE|ENTITY)/iu.test(xml)) throw lookupFailed();
  const envelope = onlyChild(parseDocument(xml, { xmlMode: true, decodeEntities: true }), 'Envelope');
  const result = onlyChild(onlyChild(onlyChild(envelope, 'Body'), 'getUserInfoResponse'), 'result');
  const org = identityText(result, 'organizationId');
  const actor = identityText(result, 'userId');
  if (![production.orgId, production.orgId.slice(0, 15)].includes(org) || !actorId.test(actor)) throw lookupFailed();
  return createHash('sha256').update(actor.slice(0, 15)).digest('hex');
}

/** Read the identity of the application connection after authContext verifies FCUNO. */
export async function stagedReportingIdentity(req, profile, {
  env = process.env, safety = currentDeploymentRequestSafety(), identity = publicReleaseIdentity,
  authMode = salesforceAuthMode, accessToken = getAccessToken, instanceUrl = getInstanceUrl,
  apiVersion = getApiVersion, request = fetch,
} = {}) {
  const challenge = req.headers?.['x-fcos-salesforce-actor-challenge'];
  const deploymentId = marketCronDeploymentId(env);
  const { buildId, commit } = identity();
  if (!isVerifiedReadOnlyCiProfile(profile) || safety?.reason !== 'noncanonical_or_unknown_host'
    || !safety.readOnly || safety.canonical || !/^fcos-[a-z0-9-]+\.vercel\.app$/u.test(safety.hostname ?? '')
    || safety.hostname !== env.VERCEL_URL || !deploymentId || !/^[a-f0-9]{64}$/u.test(buildId ?? '')
    || !/^[a-f0-9]{40}$/u.test(commit ?? '') || typeof challenge !== 'string'
    || !/^[a-f0-9]{32}$/u.test(challenge) || req.method !== 'POST') throw reject();

  try {
    const version = apiVersion();
    if (authMode() !== 'jwt' || instanceUrl().replace(/\/$/u, '') !== production.instanceUrl
      || !/^v[1-9][0-9]\.0$/u.test(version)) throw lookupFailed();
    const token = await accessToken();
    if (!token || instanceUrl().replace(/\/$/u, '') !== production.instanceUrl) throw lookupFailed();
    const response = await request(new URL('/services/Soap/u/' + version.slice(1), production.instanceUrl), {
      method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(12000),
      headers: { 'content-type': 'text/xml; charset=UTF-8', SOAPAction: 'getUserInfo' },
      body: salesforceUserInfoEnvelope(token),
    });
    if (response.status !== 200) throw lookupFailed();
    return { orgId: production.orgId, actorHash: nativeActorHash(await response.text()), deploymentId, buildId, commit,
      challenge, businessWrites: 0 };
  } catch {
    // Keep provider details and credential material out of response and telemetry.
    throw lookupFailed();
  }
}
