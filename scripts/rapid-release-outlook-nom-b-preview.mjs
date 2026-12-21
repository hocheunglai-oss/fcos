import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertBuildArtifact } from './lib/rapid-release/build.mjs';
import { canonical, digest, git, isDigest, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { CURRENT_PREVIEW_SHA, prepareOutlookNomBPreview } from './lib/rapid-release/outlook-nom-b-preview-plan.mjs';
import { verifyCurrentNomBSandboxEvidence } from './lib/rapid-release/outlook-nom-b-preview-sandbox-evidence.mjs';
import { executeOutlookNomBPreviewLifecycle } from './lib/rapid-release/outlook-nom-b-preview-lifecycle.mjs';
import { executeOutlookNomBPreviewUpload } from './lib/rapid-release/outlook-nom-b-preview-upload.mjs';
import { readOutlookNomBPreviewRuntime } from './lib/rapid-release/outlook-nom-b-preview-runtime.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';
import { fcosConnectionIdentifier } from '../config/fcosConnections.js';

const pins = targets();
const repositoryId = 1278654816;
const ownerId = 265701760;
const botId = 41898282;
const repo = '/repos/' + pins.repository;
const workflow = '.github/workflows/fcos-outlook-nom-b-preview.yml';
const buildWorkflow = '.github/workflows/fcos-outlook-nom-b-preview-build.yml';
const gate = 'fcos-hosted-preview';
const gateId = 24559760405;
const refused = 'OUTLOOK_NOM_B_PROTECTED_PREVIEW_ADMISSION_REFUSED';
const owner = actor => actor?.id === ownerId && actor.login === pins.account;
const nativeId = id => Number.isSafeInteger(id) && id > 0;

const env = process.env;
const mode = process.argv[2];
const execution = env.FCOS_NOM_B_PREVIEW_MODE;
const reconcileOnly = execution === 'reconcile';
const controllerDirectory = resolve('controller');
const artifactDirectory = resolve('artifact');

async function main() {
  const request = JSON.parse(env.FCOS_NOM_B_PREVIEW_REQUEST);
  const requestHash = env.FCOS_NOM_B_PREVIEW_REQUEST_HASH;
  const { plan, enrollment, controllerSha, buildRunId, artifactId, enrollmentReceiptId } = request;
  const runId = Number(env.GITHUB_RUN_ID);
  const handoverId = Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  check(['preflight', 'preview'].includes(mode) && ['preview', 'reconcile'].includes(execution) && isDigest(requestHash) && digest(request) === requestHash
    && plan?.kind === 'fcos-outlook-nom-b-protected-preview/v1' && plan.target === 'preview'
    && isSha(controllerSha) && isSha(plan.candidate.sha)
    && [runId, handoverId, buildRunId, artifactId, enrollmentReceiptId].every(nativeId)
    && env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === pins.repository && env.GITHUB_REPOSITORY_ID === String(repositoryId)
    && env.GITHUB_RUN_ATTEMPT === '1' && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_WORKFLOW_REF === pins.repository + '/' + workflow + '@refs/heads/main'
    && isSha(env.GITHUB_SHA) && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true' && git(controllerDirectory, ['rev-parse', 'HEAD']) === controllerSha
    && !git(controllerDirectory, ['status', '--porcelain', '--untracked-files=no']), refused);

  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: plan.candidate.sha, actions: true });
  const identity = await github.identity();
  check(identity.repo.id === repositoryId && identity.user.id === botId, refused);
  const outputDirectory = resolve(artifactDirectory, 'candidate');
  let receipt, buildManifest;
  if (!reconcileOnly) {
    const [source, artifact, attestation] = await Promise.all([
      github.read(repo + '/actions/runs/' + buildRunId),
      github.read(repo + '/actions/artifacts/' + artifactId),
      github.read(repo + '/deployments/' + enrollmentReceiptId),
    ]);
    check(source.id === buildRunId && source.repository?.id === repositoryId && nativeWorkflowPath(source) === buildWorkflow
      && source.head_branch === 'main' && source.event === 'workflow_dispatch' && source.run_attempt === 1
      && source.status === 'completed' && source.conclusion === 'success' && owner(source.actor) && owner(source.triggering_actor)
      && source.display_title === 'FCOS NOM B Preview build ' + plan.candidate.sha
      && artifact.id === artifactId && artifact.expired === false && artifact.workflow_run?.id === buildRunId
      && artifact.name === 'nom-b-preview-build-' + buildRunId && /^sha256:[a-f0-9]{64}$/u.test(artifact.digest ?? '')
      && attestation.id === enrollmentReceiptId && owner(attestation.creator)
      && attestation.environment === 'fcos-nom-b-preview-enrollment-v1' && attestation.sha === plan.candidate.sha
      && attestation.payload?.kind === 'fcos-nom-b-preview-enrollment/v1'
      && attestation.payload.planHash === digest(plan) && attestation.payload.enrollmentDigest === digest(enrollment)
      && attestation.payload.artifactId === artifactId, refused);

    const [controllerBuild, dispatcherBuild] = await Promise.all([controllerSha, source.head_sha].map(
      ref => github.read(repo + '/contents/' + buildWorkflow + '?ref=' + ref),
    ));
    check(controllerBuild.type === 'file' && dispatcherBuild.type === 'file' && isSha(controllerBuild.sha)
      && controllerBuild.sha === dispatcherBuild.sha, refused);

    const envelope = JSON.parse(readFileSync(resolve(artifactDirectory, 'preview-build-receipt.json'), 'utf8'));
    receipt = envelope.receipt;
    buildManifest = envelope.manifest;
    check(receipt?.target === 'preview' && receipt.controllerSha === controllerSha && receipt.candidateSha === plan.candidate.sha && receipt.sourceDigest === plan.candidate.sourceDigest
      && receipt.lockDigest === plan.candidate.lockDigest && receipt.buildId === plan.build.id
      && receipt.artifactDigest === plan.build.artifactDigest && receipt.qualityPassed === true && receipt.performancePassed === true
      && canonical(buildManifest?.candidate) === canonical(plan.candidate) && buildManifest.build?.buildId === plan.build.id, refused);
    assertBuildArtifact(outputDirectory, receipt, buildManifest);
  }

  const route = repo + '/actions/runs/' + runId;
  const handover = await github.read(repo + '/deployments/' + handoverId);
  const active = assertPermanentHandover(handover, { controllerSha }, ownerId);
  check(handover.id === handoverId, refused);
  const frozen = await assertFrozenWorkflow({ github, controllerSha, dispatcherSha: env.GITHUB_SHA, path: workflow });
  const verifyOwner = async () => {
    const [run, branch] = await Promise.all([github.read(route), github.read(repo + '/branches/main')]);
    check(run.id === runId && run.repository?.id === repositoryId && nativeWorkflowPath(run) === workflow
      && run.head_sha === env.GITHUB_SHA && run.head_branch === 'main' && run.event === 'workflow_dispatch'
      && run.run_attempt === 1 && run.status === 'in_progress' && owner(run.actor) && owner(run.triggering_actor)
      && run.display_title === 'FCOS NOM B protected Preview ' + execution + ' ' + requestHash && branch.protected === true, refused);
    if (branch.commit.sha !== env.GITHUB_SHA) {
      await assertFrozenWorkflow({ github, controllerSha, dispatcherSha: branch.commit.sha, path: workflow });
    }
  };
  await verifyOwner();
  const verifySandbox = () => plan.candidate.sha === CURRENT_PREVIEW_SHA
    ? verifyCurrentNomBSandboxEvidence({ github, receipt: plan.sandboxReceipt }) : Promise.resolve();
  await verifySandbox();
  if (mode === 'preflight') return { requestHash, planHash: digest(plan), artifactId, providerWrites: 0 };

  check(URL.parse(env.FCOS_RAPID_DATABASE_URL || '')?.username === fcosConnectionIdentifier('supabase', 'Database release read-only user')
    && !env.FCOS_RAPID_SUPABASE_ACCESS_TOKEN && env.FCOS_RAPID_DATABASE_CA
    && (reconcileOnly || env.FCOS_E2E_VERCEL_BYPASS), refused);
  const [environment, jobs] = await Promise.all([
    github.read(repo + '/environments/' + gate), github.read(route + '/attempts/1/jobs?per_page=100'),
  ]);
  check(environment.id === gateId && environment.name === gate && environment.deployment_branch_policy?.protected_branches === true
    && environment.can_admins_bypass === false && jobs.total_count === 2 && jobs.jobs?.every(job => job.run_id === runId && job.run_attempt === 1)
    && jobs.jobs.some(job => job.name === 'preflight' && job.conclusion === 'success')
    && jobs.jobs.some(job => job.name === 'preview' && job.status === 'in_progress'), refused);
  const reviewedPlanHash = digest(plan);
  const vercel = vercelProvider({ env, outputDirectory });
  const journal = new DeploymentJournal({ github, manifestHash: reviewedPlanHash, releaseId: plan.operationId, actorIds: [botId], otherReleaseActorIds: [botId, ownerId] });
  const withOwner = (_plan, work) => withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    const assertOwner = async () => {
      await verifyOwner();
      await verifySandbox();
      // The finalized database receipt is checked under the staging lock on every write admission.
      const database = await verifyNativeHandoverDatabase(db, active);
      return digest({ runId, requestHash, handoverId, receiptId: database.databaseReceiptId, workflowBlob: frozen.blobSha });
    };
    await assertOwner();
    return work(assertOwner);
  });
  if (reconcileOnly) {
    const result = await executeOutlookNomBPreviewUpload({
      plan, reviewedPlanHash, withOwner, journal, reconcileOnly,
      provider: { discover: id => vercel.discoverOutlookNomBPreview(id) },
    });
    return { journalId: result.id, deploymentId: result.payload.data.deploymentId, operationId: plan.operationId };
  }
  const provider = vercel.outlookNomBPreview({ plan, reviewedPlanHash, outputDirectory });
  return executeOutlookNomBPreviewLifecycle({
    plan, reviewedPlanHash, withOwner, journal, provider,
    readUploadInputs: async () => {
      await journal.assertNoUnresolvedOtherRelease();
      const [live, project] = await Promise.all([vercel.currentProduction(), vercel.project()]);
      const inputs = { candidate: plan.candidate, build: receipt, live, project, enrollment, sandboxReceipt: plan.sandboxReceipt,
        expiresAt: plan.expiresAt, operationId: plan.operationId };
      check(digest(prepareOutlookNomBPreview(inputs)) === reviewedPlanHash, refused);
      return { inputs, outputDirectory, buildManifest };
    },
    readLive: () => vercel.currentProduction(),
    readProject: () => vercel.project(),
    readDeployment: id => vercel.previewDeployment(id),
    readRuntime: inputs => readOutlookNomBPreviewRuntime({ ...inputs, automationAccess: env.FCOS_E2E_VERCEL_BYPASS }),
  });
}

try {
  const result = await main();
  if (mode === 'preview') {
    const receipt = reconcileOnly ? result : { uploadId: result.upload.id, ...result.runtime };
    writeFileSync(resolve('nom-b-preview-receipt.json'), JSON.stringify(receipt) + '\n',
      { flag: 'wx', mode: 0o600 });
  } else {
    console.log(JSON.stringify(result));
  }
} catch (error) {
  const code = error?.code || error?.message;
  console.error(/^OUTLOOK_NOM_B_[A-Z_]+$/u.test(code ?? '') ? code : refused);
  process.exitCode = 1;
}
