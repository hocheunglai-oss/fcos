import { nomBRevisionRetry } from './outlook-nom-b-revision-retry.mjs';
import { digest, isSha, requireCondition as check, targets } from './contract.mjs';
import { nomBRevisionDeveeAdmission as scope } from './outlook-nom-b-revision-devee-admission.mjs';

const repo = '/repos/' + targets().repository;
const projectId = 'prj_dviygOrSrbDYtWgIJdkSUYr18ekr';
const host = 'fcos-outlook-startup-pilot.vercel.app';
const leaseRef = 'codex/lease/fcos-outlook-isolated-review';
const dormant = 'dpl_2kaYf6Yet8KFuUwmZV73PY8Ec5oA';
const artifactDigest = nomBRevisionRetry.correctedArtifact;
const refuse = 'NOM_B_REVISION_ISOLATED_HOST_UNVERIFIED';

export async function readNomBRevisionActiveHost({ github, getVercel, lease, controllerSha, operatorPublicKey, now = Date.now() }) {
  check(isSha(controllerSha) && isSha(lease?.ownerCommit) && /^dpl_[A-Za-z0-9]+$/u.test(lease.deploymentId ?? '')
    && lease.deploymentId !== dormant && /^fcos-nom-b-devee-pair-[a-z0-9-]+$/u.test(lease.operation ?? '')
    && typeof lease.operationId === 'string' && /^[a-z0-9][a-z0-9_-]{0,99}$/u.test(lease.operationId)
    && typeof operatorPublicKey === 'string' && operatorPublicKey.length > 0, refuse);
  const [refs, owner, pr, project, alias, deployment] = await Promise.all([
    github.read(repo + '/git/matching-refs/heads/' + leaseRef),
    github.read(repo + '/contents/fcos-isolated-outlook-lease.json?ref=' + lease.ownerCommit),
    github.read(repo + '/pulls/599'),
    getVercel('/v9/projects/' + projectId),
    getVercel('/v4/aliases/' + host),
    getVercel('/v13/deployments/' + lease.deploymentId),
  ]);
  check(refs.length === 1 && refs[0].ref === 'refs/heads/' + leaseRef && refs[0].object?.sha === lease.ownerCommit
    && owner.encoding === 'base64' && digest(JSON.parse(Buffer.from(owner.content, 'base64').toString())) ===
      digest({operation:lease.operation,pilotProject:projectId,kind:'fcos-isolated-outlook-owner/v1'})
    && pr?.state === 'open' && pr.draft === false && pr.head?.repo?.id === 1278654816 && pr.head?.sha === scope.applicationSha, refuse);
  const meta = deployment?.meta;
  const expiration = Date.parse(lease.expiresAt);
  const createdAt = deployment?.createdAt;
  check(project?.id === projectId && project.accountId === targets().teamId && project.link == null
    && project.ssoProtection?.deploymentType === 'all_except_custom_domains' && project.oidcTokenConfig?.enabled === true
    && alias.projectId === projectId && alias.alias === host && (alias.deploymentId ?? alias.deployment?.id) === lease.deploymentId
    && deployment.id === lease.deploymentId && deployment.projectId === projectId && deployment.ownerId === targets().teamId
    && deployment.readyState === 'READY' && meta?.githubCommitSha === scope.applicationSha
    && meta.fcosOutlookStartupArtifactSha256 === artifactDigest && meta.fcosOutlookStartupOperationId === lease.operation
    && meta.fcosHostedPairId === lease.operationId && meta.fcosHostedController === controllerSha
    && meta.fcosHostedOperator === digest(operatorPublicKey) && meta.fcosOutlookStartupExpiresAt === lease.expiresAt
    && Number.isSafeInteger(createdAt) && Number.isSafeInteger(expiration) && createdAt <= now && now < expiration
    && expiration - createdAt <= 35 * 60_000, refuse);
  return {
    applicationSha:scope.applicationSha, deploymentId:lease.deploymentId, operationId:lease.operationId,
    artifactDigest, openedAt:createdAt, expiresAt:expiration, nativeScopeVerified:true, rollbackOnly:true,
  };
}
