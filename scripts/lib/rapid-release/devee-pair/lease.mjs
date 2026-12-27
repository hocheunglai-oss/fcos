import { createPublicKey } from 'node:crypto';
import { digest, requireCondition as check, targets } from '../contract.mjs';
import { pair } from '../outlook-devee-pair.mjs';
import { deploymentPattern, hashText, kinds, operationPattern, origin, pinnedFiles, projectId } from './protocol.mjs';

export function verifyLeaseInputs({ lease, active, capture, descriptor, key, pilotUserId, files }, now = Date.now()) {
  const deadline = Date.parse(lease.deadline);
  const opened = Date.parse(active.verifiedAt);
  check(active.isolatedDeployment === lease.candidateAlias && deploymentPattern.test(lease.candidateAlias)
    && lease.projectId === projectId && descriptor.projectId === projectId && projectId === pair.projectId
    && origin === pair.origin && active.hostname === new URL(origin).hostname && active.testOnly === true
    && active.productionFilingDisabled === true && active.bothPreviewsProtected === true
    && lease.operation === active.operation && /^fcos-nom-b-devee-pair-\d{8}t\d{6}z-[a-f0-9]{12}$/.test(lease.operation)
    && /^[0-9a-f]{40}$/.test(lease.ownerCommit) && descriptor.source === pair.applicationSha
    && descriptor.artifactDigest === pair.workerSha256 && descriptor.credentialFree === true
    && hashText(pilotUserId) === pair.pilotSha256 && operationPattern.test(descriptor.operationId)
    && key.asymmetricKeyType === 'ed25519'
    && createPublicKey(key).export({type:'spki',format:'der'}).toString('base64') === descriptor.operatorPublicKey
    && active.immutableExpiry === lease.expiresAt && Date.parse(lease.expiresAt) >= deadline
    && Date.parse(lease.expiresAt) <= now + 35 * 60000
    && deadline === Date.parse(active.deadline) && opened <= now && deadline - opened <= 15 * 60000 && deadline > now,
  'DEVEE_PAIR_HOST_REFUSED');
  check(capture.mailboxVerified === true && capture.operationId === descriptor.operationId
    && capture.deploymentId === lease.candidateAlias && capture.verifier === active.hostname
    && capture.reviewerCommit === pair.applicationSha && capture.scope === 'NomB.PreviewIdentity'
    && capture.deadline === lease.deadline && capture.reviews?.length === 2 && files?.length === 2
    && new Set(capture.reviews.map(r => r.submissionId)).size === 2
    && kinds.every((kind,i) => {
      const r = capture.reviews[i], pin = pinnedFiles[kind];
      return r.sourceKind === ['email_body','pdf_attachment'][i] && r.filename === pin.name
        && typeof r.submissionId === 'string' && r.submissionId.length > 0 && Date.parse(r.capturedAt) >= opened
        && Date.parse(r.capturedAt) <= now && files[i].bytes.length === pin.size && files[i].filename === pin.name
        && digest(files[i].bytes) === pair.cases[i] && r.reviewedPdfSha256 === pair.cases[i];
    }), 'DEVEE_PAIR_CAPTURE_REFUSED');
  return deadline;
}

export async function checkProviders({ github, lease, descriptor, controllerSha, getVercel }) {
  const base = '/repos/' + targets().repository;
  const host = new URL(origin).hostname;
  const path = 'codex/lease/fcos-outlook-isolated-review';
  const [refs, owner, pr, project, alias, deployment] = await Promise.all([
    github.read(base + '/git/matching-refs/heads/' + path),
    github.read(base + '/contents/fcos-isolated-outlook-lease.json?ref=' + lease.ownerCommit),
    github.read(base + '/pulls/578'), getVercel('/v9/projects/' + projectId), getVercel('/v4/aliases/' + host),
    getVercel('/v13/deployments/' + lease.candidateAlias),
  ]);
  check(refs.length === 1 && refs[0].ref === 'refs/heads/' + path && refs[0].object?.sha === lease.ownerCommit
    && owner.encoding === 'base64' && digest(JSON.parse(Buffer.from(owner.content, 'base64').toString())) ===
      digest({ operation: lease.operation, pilotProject: projectId, kind: 'fcos-isolated-outlook-owner/v1' })
    && pr.head?.sha === pair.applicationSha && pr.head?.repo?.id === 1278654816, 'DEVEE_PAIR_LOCK_DRIFT');
  const meta = deployment.meta;
  check(project.id === projectId && project.accountId === targets().teamId && project.oidcTokenConfig?.enabled === true
    && alias.projectId === project.id && alias.alias === host && (alias.deploymentId || alias.deployment?.id) === lease.candidateAlias
    && deployment.id === lease.candidateAlias && deployment.projectId === project.id && deployment.readyState === 'READY'
    && meta?.fcosOutlookStartupOperationId === lease.operation && meta.fcosOutlookStartupExpiresAt === lease.expiresAt
    && meta.fcosOutlookStartupArtifactSha256 === pair.workerSha256 && meta.githubCommitSha === pair.applicationSha
    && meta.fcosHostedController === controllerSha && meta.fcosHostedOperator === hashText(descriptor.operatorPublicKey)
    && meta.fcosHostedPairId === descriptor.operationId, 'DEVEE_PAIR_HOST_DRIFT');
}
