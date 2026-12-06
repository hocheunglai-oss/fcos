import { createRemoteJWKSet, jwtVerify } from 'jose';
import { fcosConnectionIdentifier, fcosSalesforceEnvironment } from '../../config/fcosConnections.js';
import { deploymentRequestSafety, withDeploymentRequestSafety } from '../_deploymentReadOnly.js';
import { marketCronDeploymentId } from '../_marketCronIngress.js';
import { STAFF_PAYMENT_REPORT_PATH, tradeFxReportingClient } from '../_tradeFxReportingSalesforce.js';
import { publicReleaseIdentity } from '../release-identity.js';

const issuer = 'https://token.actions.githubusercontent.com';
const jwks = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks'), { timeoutDuration: 5000 });
const repository = fcosConnectionIdentifier('github', 'Repository');
const repositoryId = '1278654816';
const ownerId = '265701760';
const environment = 'fcos-production-release';
const [ownerName, repositoryName] = repository.split('/');
const subjects = [
  `repo:${repository}:environment:${environment}`,
  `repo:${ownerName}@${ownerId}/${repositoryName}@${repositoryId}:environment:${environment}`,
];
const workflow = repository + '/.github/workflows/fcos-rapid-release.yml@refs/heads/main';
const native = fcosSalesforceEnvironment('production');
const purpose = 'staff-payment-readiness';
const boundedPath = STAFF_PAYMENT_REPORT_PATH + '?fromDate=2099-01-01&toDate=2099-01-01';
const digest = /^[a-f0-9]{64}$/u;
const sha = /^[a-f0-9]{40}$/u;
const fields = ['buildId', 'deploymentId', 'manifestHash', 'purpose', 'version'];

function exactBinding(req, env, buildIdentity) {
  const request = req.body;
  const identity = buildIdentity();
  return request && Object.getPrototypeOf(request) === Object.prototype
    && Object.keys(request).sort().join(',') === fields.join(',')
    && request.purpose === purpose && request.version === 1
    && request.deploymentId === marketCronDeploymentId(env)
    && /^dpl_[A-Za-z0-9]+$/u.test(request.deploymentId || '')
    && request.buildId === identity?.buildId && digest.test(request.buildId || '')
    && request.manifestHash === env.FCOS_STAFF_PAYMENT_MANIFEST_HASH && digest.test(request.manifestHash || '');
}

export function createStaffPaymentReadinessHandler({
  env = process.env, buildIdentity = publicReleaseIdentity, reportingClient = tradeFxReportingClient,
  fetchImpl = fetch, signingKeys = jwks,
} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ ok: false });
    const safety = deploymentRequestSafety(req, env);
    if (!safety.readOnly || safety.canonical || safety.hostname !== env.VERCEL_URL
        || env.VERCEL_ENV !== 'production' || env.FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ !== 'true'
        || !sha.test(env.FCOS_STAFF_PAYMENT_WORKFLOW_SHA || '')
        || !digest.test(env.FCOS_TRADE_FX_REPORTER_ACTOR_HASH || '') || !exactBinding(req, env, buildIdentity)) {
      return res.status(404).json({ ok: false });
    }
    const bearer = /^Bearer ([A-Za-z0-9_.-]{1,8192})$/u.exec(req.headers?.authorization || '');
    if (!bearer) return res.status(401).json({ ok: false });
    const { deploymentId, buildId, manifestHash } = req.body;
    try {
      const { payload } = await jwtVerify(bearer[1], signingKeys, {
        issuer, algorithms: ['RS256'], audience: `fcos:${purpose}:${deploymentId}:${buildId}:${manifestHash}`,
        requiredClaims: ['iat', 'nbf', 'exp'], maxTokenAge: 300,
      });
      if (payload.exp - payload.iat > 300 || !subjects.includes(payload.sub)
          || payload.repository !== repository || payload.repository_id !== repositoryId || payload.repository_owner_id !== ownerId
          || payload.actor_id !== ownerId || payload.environment !== environment || payload.workflow_ref !== workflow
          || payload.workflow_sha !== env.FCOS_STAFF_PAYMENT_WORKFLOW_SHA || payload.event_name !== 'workflow_dispatch'
          || payload.ref !== 'refs/heads/main') return res.status(401).json({ ok: false });
    } catch {
      return res.status(401).json({ ok: false });
    }

    try {
      const signal = AbortSignal.timeout(18000);
      const [actorHash, report, denied] = await Promise.all([
        reportingClient.actorHash(),
        reportingClient.request(boundedPath, { method: 'GET', signal }),
        fetchImpl(new URL(boundedPath, native.instanceUrl), {
          method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', signal,
        }),
      ]);
      if (actorHash !== env.FCOS_TRADE_FX_REPORTER_ACTOR_HASH || report?.ok !== true || report.version !== 1
          || Object.keys(report).sort().join(',') !== 'ok,records,version' || !Array.isArray(report.records)
          || report.records.length !== 0 || denied.status !== 401) return res.status(502).json({ ok: false });
      return res.status(200).json({ ok: true, version: 1, purpose, deploymentId, buildId, manifestHash,
        orgId: native.orgId, reportingActorHash: actorHash, positiveHttp: 200, negativeHttp: 401, returnedRows: 0, businessWrites: 0 });
    } catch {
      return res.status(502).json({ ok: false });
    }
  };
}

export default withDeploymentRequestSafety(createStaffPaymentReadinessHandler());
