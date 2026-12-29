import { digest, requireCondition as check, targets } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { nomBFixtureDeveeValidation } from './nom-b-fixture-devee-adoption.mjs';
import { verifyNomBProductionFilingOff } from './outlook-nom-b-production-pilot-proof.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';
import { salesforceMetadataDecision, salesforceMetadataWorkflow } from './salesforce-metadata-release-owner.mjs';

export const outlookFixtureRelease = Object.freeze({
  releaseId: nomBFixtureDeveeValidation.releaseId,
  candidate: '98e91cf390614495e7a942c4ee384f753774ef04',
  controller: 'e36d203c0fa95bcb6c30be2c560c617a98efdfc7',
  dispatcher: 'c922dba2cad11dcf24851aead8f2fe8ffd9a9797',
  manifestHash: 'b156d15ec94810de865ec3ba2858143e876063973b644b4b442dea79070c99b6',
  sandboxReceipt: 8928941806,
  installedReceipt: 8929494744,
  installedRun: 52507763917,
  mirror: 'fc8877db890dab79fa764fe8f1a31ddc1153cabf',
  productionValidation: '0Affu000001IApxCAG',
  productionDeployment: '0Affu000001IAwPCAW',
  packageSha256: nomBFixtureDeveeValidation.packageSha256,
  liveApp: nomBFixtureDeveeValidation.liveAppSha,
});

const repositoryId = 1278654816;
const approvedActorId = 265701760;
const workflowActorId = 41898282;
const productionGateId = 23178773471;
const repo = '/repos/' + targets().repository;

export function assertOutlookFixtureReleaseEvidence({ chain, publishedReceipt, run, jobs, reviews }) {
  const p = outlookFixtureRelease;
  const installed = chain.at(-1);
  const sandbox = chain.find(item => item.id === p.sandboxReceipt);
  const data = installed?.payload?.data;
  const prior = sandbox?.payload?.data;
  const validation = chain.findLast(item => item.payload.data.stage === 'production'
    && item.payload.data.operation === 'validation' && item.payload.data.outcome === 'resolved');
  const deployment = chain.findLast(item => item.payload.data.stage === 'production'
    && item.payload.data.operation === 'deployment' && item.payload.data.outcome === 'resolved');
  check(installed?.id === p.installedReceipt && publishedReceipt?.id === installed.id
    && publishedReceipt.payload?.recordHash === installed.payload.recordHash
    && installed.creator?.id === workflowActorId && installed.sha === p.candidate
    && installed.payload?.releaseId === p.releaseId && installed.payload.manifestHash === p.manifestHash
    && installed.payload.event === 'release.complete' && data?.state === 'salesforce_metadata_live'
    && data.runId === p.installedRun && data.controllerSha === p.controller
    && data.sandboxReceiptId === p.sandboxReceipt && data.mirror?.pullRequest === 9 && data.mirror.commit === p.mirror
    && data.production?.validationJob === p.productionValidation && data.production.deploymentJob === p.productionDeployment
    && data.production.packageSha256 === p.packageSha256
    && validation?.payload.data.job?.id === p.productionValidation
    && deployment?.payload.data.job?.id === p.productionDeployment
    && deployment.payload.data.job.validationId === p.productionValidation
    && pendingOperations(chain).length === 0, 'NOM_B_FIXTURE_INSTALLED_RELEASE_CHANGED');
  check(sandbox?.creator?.id === workflowActorId && sandbox.sha === p.candidate
    && sandbox.payload.event === 'release.waiting' && prior?.controllerSha === p.controller
    && prior.state === 'salesforce_metadata_awaiting_production'
    && prior.devee?.validationJob === nomBFixtureDeveeValidation.id
    && prior.devee.packageSha256 === p.packageSha256 && prior.qat?.packageSha256 === p.packageSha256
    && prior.mirror?.pullRequest === 9 && prior.mirror.commit === p.mirror, 'NOM_B_FIXTURE_SANDBOX_EVIDENCE_CHANGED');
  const decision = salesforceMetadataDecision({ phase: 'production', manifestHash: p.manifestHash, sandboxReceiptId: p.sandboxReceipt });
  check(run?.id === p.installedRun && run.run_attempt === 1 && run.head_sha === p.dispatcher
    && run.head_branch === 'main' && run.event === 'workflow_dispatch'
    && nativeWorkflowPath(run) === salesforceMetadataWorkflow && run.repository?.id === repositoryId
    && run.actor?.id === approvedActorId && run.triggering_actor?.id === approvedActorId
    && run.display_title === decision.title && run.status === 'completed' && run.conclusion === 'success',
  'NOM_B_FIXTURE_PRODUCTION_RUN_CHANGED');
  check(jobs.length === 3 && ['preflight', 'sandbox-evidence', 'production'].every(name =>
    jobs.filter(job => job.name === name && job.run_id === p.installedRun && job.run_attempt === 1
      && job.status === 'completed' && job.conclusion === 'success').length === 1),
  'NOM_B_FIXTURE_PRODUCTION_JOBS_CHANGED');
  check(reviews.length === 1 && reviews[0].user?.id === approvedActorId && reviews[0].state === 'approved'
    && reviews[0].comment === decision.comment && reviews[0].environments?.length === 1
    && reviews[0].environments[0].id === productionGateId,
  'NOM_B_FIXTURE_PRODUCTION_APPROVAL_CHANGED');
  return { ...p, installedRecordHash: installed.payload.recordHash, sandboxRecordHash: sandbox.payload.recordHash };
}

export async function qualifyOutlookFixturePrerequisites({ github, inspectFiling = verifyNomBProductionFilingOff }) {
  const p = outlookFixtureRelease;
  const route = repo + '/actions/runs/' + p.installedRun;
  const journal = new DeploymentJournal({ github: { ...github, candidateSha: p.candidate },
    releaseId: p.releaseId, manifestHash: p.manifestHash, actorIds: [workflowActorId] });
  const [chain, publishedReceipt, run, jobs, reviews, ref, workflow] = await Promise.all([
    journal.read(),
    github.read(repo + '/deployments/' + p.installedReceipt),
    github.read(route),
    github.read(route + '/attempts/1/jobs?per_page=100'),
    github.read(route + '/approvals'),
    github.read(repo + '/git/ref/heads/codex/fcos-salesforce-review/' + p.candidate),
    assertFrozenWorkflow({ github, controllerSha: p.controller, dispatcherSha: p.dispatcher, path: salesforceMetadataWorkflow }),
  ]);
  check(jobs.total_count === jobs.jobs.length && ref.object?.type === 'commit' && ref.object.sha === p.candidate
    && ref.ref === 'refs/heads/codex/fcos-salesforce-review/' + p.candidate,
  'NOM_B_FIXTURE_RELEASE_SOURCE_CHANGED');
  const evidence = assertOutlookFixtureReleaseEvidence({ chain, publishedReceipt, run, jobs: jobs.jobs, reviews });
  await inspectFiling(p.liveApp);
  const binding = { ...evidence, workflowBlob: workflow.blobSha, filingOff: true, bothPreviewsProtected: true };
  return { binding, evidenceDigest: digest(binding) };
}
