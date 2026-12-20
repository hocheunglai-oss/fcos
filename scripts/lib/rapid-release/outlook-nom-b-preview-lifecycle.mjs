import { digest, requireCondition as check, targets } from './contract.mjs';
import { executeOutlookNomBPreviewUpload } from './outlook-nom-b-preview-upload.mjs';
import { verifyOutlookNomBPreviewDeployment } from './outlook-nom-b-preview-plan.mjs';

const refused = 'OUTLOOK_NOM_B_PREVIEW_LIFECYCLE_REFUSED';

// Provider, ownership, journal and runtime callbacks belong to the protected
// caller. An existing upload intent is always resolved by the upload executor.
export async function executeOutlookNomBPreviewLifecycle({
  plan, reviewedPlanHash, readUploadInputs, withOwner, journal, provider,
  readLive, readProject, readDeployment, readRuntime,
  now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  maxReads = 30, intervalMs = 2000,
}) {
  const pins = targets();
  check(plan?.kind === 'fcos-outlook-nom-b-protected-preview/v1' && plan.target === 'preview'
    && digest(plan) === reviewedPlanHash && plan.project?.id === pins.projectId
    && plan.project.accountId === pins.teamId && plan.protection === 'all_except_custom_domains'
    && Number.isInteger(maxReads) && maxReads >= 1 && maxReads <= 60
    && Number.isInteger(intervalMs) && intervalMs >= 0 && intervalMs <= 10000, refused);
  async function current() {
    const [live, project] = await Promise.all([readLive(), readProject()]);
    check(live?.id === plan.live.id && live.sha === plan.live.sha
      && project?.id === pins.projectId && project.accountId === pins.teamId
      && project.autoAssignCustomDomains === false
      && project.ssoProtection?.deploymentType === plan.protection
      && Number.isFinite(now()) && now() < Date.parse(plan.expiresAt), refused);
    return { live, project };
  }
  await current();
  const result = await executeOutlookNomBPreviewUpload({
    plan, reviewedPlanHash, readUploadInputs, journal, provider, now,
    withOwner: (ownedPlan, work) => withOwner(ownedPlan, async assertOwner => {
      await current();
      return work(assertOwner);
    }),
  });
  const deploymentId = result?.payload?.data?.deploymentId;
  check(/^dpl_[a-zA-Z0-9]+$/u.test(deploymentId || '')
    && result.payload.data.operationId === plan.operationId
    && result.payload.data.planHash === reviewedPlanHash, refused);
  for (let index = 0; index < maxReads; index += 1) {
    const deployment = await readDeployment(deploymentId);
    check(deployment?.id === deploymentId, refused);
    if (deployment.readyState === 'READY') {
      const { live, project } = await current();
      const { origin, manifestHash } = verifyOutlookNomBPreviewDeployment({ plan, deployment, live, project, now: now() });
      const proof = await readRuntime({ plan, deployment, live, project });
      check(proof?.operationId === plan.operationId && proof.manifestHash === manifestHash
        && proof.candidateSha === plan.candidate.sha && proof.deploymentId === deploymentId
        && proof.origin === origin && proof.mailboxAuthorizationPending === true, refused);
      return { upload: result, runtime: proof };
    }
    check(['QUEUED', 'BUILDING', 'INITIALIZING'].includes(deployment.readyState), refused);
    if (index + 1 < maxReads) await sleep(intervalMs);
  }
  throw new Error('OUTLOOK_NOM_B_PREVIEW_READY_TIMEOUT');
}
