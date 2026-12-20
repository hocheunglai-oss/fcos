import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { assertBuildArtifact } from './build.mjs';
import { digest, isDigest, requireCondition as check, targets } from './contract.mjs';
import { RAPID_VERCEL_CLI_VERSION } from './providers.mjs';
import { prepareOutlookNomBPreview } from './outlook-nom-b-preview-plan.mjs';

const refused = 'OUTLOOK_NOM_B_PREVIEW_UPLOAD_REFUSED';

// Called by the protected executor after the native enrollment, ownership and
// live-alias reads. Returning arguments has no provider effect.
export function prepareOutlookNomBPreviewUpload({ inputs, outputDirectory, buildManifest, reviewedPlanHash }) {
  const plan = prepareOutlookNomBPreview(inputs);
  const planHash = digest(plan);
  check(planHash === reviewedPlanHash && typeof outputDirectory === 'string' && isAbsolute(outputDirectory)
    && buildManifest?.candidate?.sha === plan.candidate.sha
    && buildManifest.candidate.sourceDigest === plan.candidate.sourceDigest
    && buildManifest.candidate.lockDigest === plan.candidate.lockDigest
    && buildManifest.build?.buildId === plan.build.id, refused);
  const { projectId, teamId } = targets();
  const link = JSON.parse(readFileSync(join(outputDirectory, '.vercel/project.json'), 'utf8'));
  check(link.projectId === projectId && link.orgId === teamId, refused);
  assertBuildArtifact(outputDirectory, inputs.build, buildManifest);
  const nativeBuild = JSON.parse(readFileSync(join(outputDirectory, '.vercel/output/builds.json'), 'utf8'));
  check(nativeBuild.target === 'preview' && nativeBuild.cliVersion === RAPID_VERCEL_CLI_VERSION
    && !Object.hasOwn(nativeBuild, 'error'), refused);

  const metadata = previewMetadata(plan, planHash);
  const args = [
    'deploy', '--prebuilt', '--environment', 'preview', '--skip-domain', '--no-wait', '--yes', '--cwd', outputDirectory,
    ...Object.entries(metadata).flatMap(([key, value]) => ['--meta', `${key}=${value}`]),
    ...Object.entries(plan.environment).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
  ];
  return { plan, planHash, metadata, args };
}

// A missing match is inconclusive after durable intent. Recovery uses readback
// of the same operation and never treats an empty provider page as permission.
export function readOutlookNomBPreviewOperation({ upload, deployments }) {
  check(Array.isArray(deployments), refused);
  const matches = deployments.filter(deployment =>
    deployment.meta?.fcosNomBPreviewOperationId === upload.plan.operationId);
  if (matches.length === 0) return { outcome: 'unknown' };
  check(matches.length === 1, refused);
  const [deployment] = matches;
  const { projectId, teamId } = targets();
  check(deployment.projectId === projectId && deployment.ownerId === teamId
    && deployment.target === null && /^dpl_[a-zA-Z0-9]+$/u.test(deployment.id)
    && deployment.id !== upload.plan.live.id
    && Object.entries(upload.metadata).every(([key, value]) => deployment.meta[key] === value), refused);
  return { outcome: 'found', id: deployment.id, state: deployment.readyState };
}


function previewMetadata(plan, planHash) {
  return {
    githubCommitSha: plan.candidate.sha,
    fcosNomBPreviewOperationId: plan.operationId,
    fcosNomBPreviewPlanHash: planHash,
    fcosNomBPreviewBuildId: plan.build.id,
    fcosNomBPreviewArtifactDigest: plan.build.artifactDigest,
  };
}

// The protected caller supplies an exclusive owner and the authenticated native
// provider. Losing the upload acknowledgement leaves a readback-only operation.
export async function executeOutlookNomBPreviewUpload({
  plan, reviewedPlanHash, readUploadInputs, withOwner, journal, provider, now = Date.now,
}) {
  const planHash = digest(plan);
  const operationId = plan.operationId;
  check(plan.kind === 'fcos-outlook-nom-b-protected-preview/v1' && plan.target === 'preview'
    && planHash === reviewedPlanHash, refused);
  const metadata = previewMetadata(plan, planHash);
  return withOwner(plan, async assertOwner => {
    const chain = await journal.read();
    const records = chain.filter(({ payload }) => payload.data.operationId === operationId);
    const intent = records.find(({ payload }) => payload.event === 'outlook_nom_b_preview.intent');
    const prior = records.find(({ payload }) => payload.event === 'outlook_nom_b_preview.result');
    check(records.length === Number(Boolean(intent)) + Number(Boolean(prior))
      && records.every(({ payload }) => payload.data.planHash === planHash) && (!prior || intent), refused);
    const discover = async () => readOutlookNomBPreviewOperation({
      upload: { plan, metadata }, deployments: await provider.discover(operationId),
    });
    if (prior) {
      const found = await discover();
      check(found.outcome === 'found' && found.id === prior.payload.data.deploymentId, refused);
      return prior;
    }

    let intentRecord = intent;
    if (!intentRecord) {
      const upload = prepareOutlookNomBPreviewUpload({ ...await readUploadInputs(), reviewedPlanHash });
      // Before submission the provider must explicitly attest absence under
      // this owner. After intent, even an empty inventory is inconclusive.
      check(await provider.verifyAbsent(operationId) === true, refused);
      const ownerDigest = await assertOwner();
      check(isDigest(ownerDigest), refused);
      intentRecord = await journal.append('outlook_nom_b_preview.intent', { operationId, planHash, ownerDigest },
        { expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null });
      check(isDigest(intentRecord?.payload?.recordHash) && await assertOwner() === ownerDigest
        && now() < Date.parse(plan.expiresAt), refused);
      try { await provider.submit(upload.args); }
      catch { throw new Error('OUTLOOK_NOM_B_PREVIEW_OUTCOME_UNKNOWN'); }
    }
    const found = await discover();
    check(found.outcome === 'found', 'OUTLOOK_NOM_B_PREVIEW_OUTCOME_UNKNOWN');
    const ownerDigest = await assertOwner();
    check(isDigest(ownerDigest) && isDigest(intentRecord?.payload?.recordHash), refused);
    return journal.append('outlook_nom_b_preview.result', {
      operationId, planHash, ownerDigest, deploymentId: found.id,
    }, { expectedPreviousHash: intentRecord.payload.recordHash });
  });
}
