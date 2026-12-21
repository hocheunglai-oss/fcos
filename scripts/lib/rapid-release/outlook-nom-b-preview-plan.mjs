import { canonical, digest, isDigest, requireCondition as check, targets } from './contract.mjs';
import { canonicalFcosE2eCandidateUrl } from '../../verify-e2e-candidate.mjs';
import { FCOS_CONNECTION_POLICY } from '../../../config/fcosConnections.js';

export const CURRENT_PREVIEW_SHA = 'bdfa3d053388bba5ddc9f11db32d8350966990ba';
export const CURRENT_PREVIEW_LIVE_ID = 'dpl_93HWiFQYk2ShcTTRUoRKinoc4Dhv';
const releasePairs = new Map([
  [CURRENT_PREVIEW_SHA, CURRENT_PREVIEW_SHA],
  ['2d57216783149cb0368d624e2ef4db954bdd994d', '59882ea38f608fe89ee5cd234f34ce631dee1e4b'],
  ['e0535c3e65b4b6782183257640affa06160edced', '47f50b5dcf25c3678558314e8ae63c22012d593e'],
]);
export function isOutlookNomBPreviewBaseline(candidateSha, baselineSha) {
  return releasePairs.has(candidateSha) && releasePairs.get(candidateSha) === baselineSha;
}

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const operationIdPattern = /^nom-b-outlook-preview-[a-f0-9]{12}-([a-f0-9-]{36})$/u;
export function isOutlookNomBPreviewOperationId(value) {
  const suffix = typeof value === 'string' ? value.match(operationIdPattern)?.[1] : undefined;
  return uuid.test(suffix ?? '');
}

const deploymentId = /^dpl_[a-zA-Z0-9]+$/u;
const refused = 'OUTLOOK_NOM_B_PROTECTED_PREVIEW_REFUSED';
const mailbox = 'fcos-outlook-pilot@cosulich.com.hk';
const scope = 'NomB.PreviewIdentity';

// This plan contains no provider credentials and does not authorize writes.
// Its caller must obtain the source, protection, and enrollment fields from
// independently verified native provider readbacks under the release lock.
export function prepareOutlookNomBPreview({
  candidate, build, live, project, enrollment, sandboxReceipt, expiresAt, operationId, now = Date.now(),
}) {
  const pins = targets();
  check(isOutlookNomBPreviewBaseline(candidate?.sha, live?.sha) && deploymentId.test(live.id)
    && isDigest(candidate.sourceDigest) && isDigest(candidate.lockDigest), refused);
  if (candidate.sha === CURRENT_PREVIEW_SHA) {
    check(live.id === CURRENT_PREVIEW_LIVE_ID && Number.isSafeInteger(sandboxReceipt?.id) && sandboxReceipt.id > 0
      && isDigest(sandboxReceipt.manifestHash), refused);
  } else check(sandboxReceipt === undefined, refused);
  check(build?.target === 'preview' && build.candidateSha === candidate.sha
    && build.sourceDigest === candidate.sourceDigest && build.lockDigest === candidate.lockDigest
    && isDigest(build.buildId) && isDigest(build.artifactDigest) && build.qualityPassed === true, refused);
  check(project?.id === pins.projectId && project.accountId === pins.teamId
    && project.autoAssignCustomDomains === false && project.ssoProtection?.deploymentType === 'all_except_custom_domains', refused);
  const at = Date.parse(expiresAt);
  check(Number.isFinite(now) && Number.isFinite(at) && new Date(at).toISOString() === expiresAt
    && at > now && at - now <= 24 * 60 * 60 * 1000
    && isOutlookNomBPreviewOperationId(operationId)
    && operationId.startsWith('nom-b-outlook-preview-' + candidate.sha.slice(0, 12) + '-'), refused);
  const { tenantId, applicationId, productionApplicationId, mailboxId, fcosUserId } = enrollment ?? {};
  check([tenantId, applicationId, mailboxId, fcosUserId].every(id => uuid.test(id || ''))
    && (productionApplicationId === null || uuid.test(productionApplicationId || ''))
    && applicationId !== productionApplicationId && enrollment.mailbox === mailbox
    && enrollment.scope === scope && enrollment.singleTenant === true && enrollment.assignmentRequired === true
    && enrollment.accessTokenVersion === 2 && enrollment.activeFcosPilot === true && enrollment.fcosAdmin === false
    && canonical(enrollment.assignedPrincipalIds) === canonical([mailboxId])
    && canonical(enrollment.graphScopes) === canonical([]) && enrollment.clientSecrets === 0, refused);
  const environment = {
    SUPABASE_URL: `https://${pins.supabaseProject}.supabase.co`,
    FCOS_ENABLE_NOMINATION_FILING: 'false',
    FCOS_ENABLE_NOM_B_PREVIEW_IDENTITY: 'true',
    FCOS_ENABLE_FCUNO_FEDERATION: 'true',
    FCUNO_IDENTITY_ISSUER: FCOS_CONNECTION_POLICY.integrations.fcunoIdentityFederation.issuer,
    FCOS_NOM_B_PREVIEW_IDENTITY_APP_ID: applicationId,
    FCOS_NOM_B_PREVIEW_IDENTITY_EXPIRES_AT: expiresAt,
    FCOS_OUTLOOK_PILOT_TENANT_ID: tenantId,
    FCOS_OUTLOOK_PILOT_MAILBOX_ID: mailboxId,
    FCOS_OUTLOOK_PILOT_FCOS_USER_ID: fcosUserId,
  };
  return {
    kind: 'fcos-outlook-nom-b-protected-preview/v1', target: 'preview', operationId,
    candidate: { sha: candidate.sha, sourceDigest: candidate.sourceDigest, lockDigest: candidate.lockDigest },
    build: { id: build.buildId, artifactDigest: build.artifactDigest },
    live: { id: live.id, sha: live.sha }, project: { id: project.id, accountId: project.accountId },
    protection: project.ssoProtection.deploymentType, expiresAt, environment,
    ...(sandboxReceipt ? { sandboxReceipt: { id: sandboxReceipt.id, manifestHash: sandboxReceipt.manifestHash } } : {}),
  };
}

export function previewMetadata(plan, planHash) {
  return {
    githubCommitSha: plan.candidate.sha,
    fcosNomBPreviewOperationId: plan.operationId,
    fcosNomBPreviewPlanHash: planHash,
    fcosNomBPreviewBuildId: plan.build.id,
    fcosNomBPreviewArtifactDigest: plan.build.artifactDigest,
  };
}

export function previewUploadArgs(plan, planHash, directory) {
  const metadata = previewMetadata(plan, planHash);
  return [
    'deploy', '--prebuilt', '--environment', 'preview', '--no-wait', '--yes', '--cwd', directory,
    ...Object.entries(metadata).flatMap(([key, value]) => ['--meta', `${key}=${value}`]),
    ...Object.keys(plan.environment).sort().flatMap(key => ['--env', `${key}=${plan.environment[key]}`]),
  ];
}

export function verifyOutlookNomBPreviewDeployment({ plan, deployment, live, project, now = Date.now() }) {
  const manifestHash = digest(plan);
  const pins = targets();
  check(plan?.kind === 'fcos-outlook-nom-b-protected-preview/v1' && plan.target === 'preview'
    && plan.project?.id === pins.projectId && plan.project.accountId === pins.teamId
    && project?.id === pins.projectId && project.accountId === pins.teamId
    && project.autoAssignCustomDomains === false && project.ssoProtection?.deploymentType === plan.protection
    && plan.protection === 'all_except_custom_domains'
    && isOutlookNomBPreviewBaseline(plan.candidate?.sha, plan.live?.sha)
    && isDigest(plan.build?.id) && isDigest(plan.build.artifactDigest)
    && plan.environment?.SUPABASE_URL === `https://${pins.supabaseProject}.supabase.co`
    && plan.environment.FCOS_ENABLE_NOMINATION_FILING === 'false'
    && (plan.candidate.sha !== CURRENT_PREVIEW_SHA || (plan.live.id === CURRENT_PREVIEW_LIVE_ID
      && Number.isSafeInteger(plan.sandboxReceipt?.id) && plan.sandboxReceipt.id > 0 && isDigest(plan.sandboxReceipt.manifestHash)))
    && Number.isFinite(now) && now < Date.parse(plan.expiresAt)
    && deploymentId.test(deployment?.id || '') && deployment.id !== plan.live.id
    && deployment.projectId === pins.projectId && deployment.ownerId === pins.teamId
    && deployment.target === null && deployment.readyState === 'READY'
    && deployment.meta?.fcosNomBPreviewOperationId === plan.operationId
    && deployment.meta?.fcosNomBPreviewPlanHash === manifestHash
    && deployment.meta?.fcosNomBPreviewBuildId === plan.build.id
    && deployment.meta?.fcosNomBPreviewArtifactDigest === plan.build.artifactDigest
    && deployment.meta?.githubCommitSha === plan.candidate.sha
    && live?.id === plan.live.id && live.sha === plan.live.sha, refused);
  const origin = canonicalFcosE2eCandidateUrl('https://' + deployment.url);
  check(origin === 'https://' + deployment.url && origin !== pins.origin, refused);
  return { origin, manifestHash };
}

export function verifyOutlookNomBPreviewReadback({ plan, deployment, live, project, runtime, now = Date.now() }) {
  const { origin, manifestHash } = verifyOutlookNomBPreviewDeployment({ plan, deployment, live, project, now });
  check(runtime?.commit === plan.candidate.sha && runtime.sourceDigest === plan.candidate.sourceDigest
    && runtime.buildId === plan.build.id
    && runtime.filingStatus === 'NOMINATION_FILING_NOT_ACTIVATED'
    && runtime.mailboxAuth?.tenantId === plan.environment.FCOS_OUTLOOK_PILOT_TENANT_ID
    && runtime.mailboxAuth?.clientId === plan.environment.FCOS_NOM_B_PREVIEW_IDENTITY_APP_ID
    && runtime.mailboxAuth?.scope === scope, refused);
  return { operationId: plan.operationId, manifestHash, candidateSha: plan.candidate.sha,
    deploymentId: deployment.id, origin, mailboxAuthorizationPending: true,
    outlookBrokerRedirect: 'brk-multihub://' + deployment.url,
    outlookSpaRedirect: origin + '/outlook/nom-b.html' };
}
