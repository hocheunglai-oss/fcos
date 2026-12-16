import { approvalWindowOpen, digest, isSha, requireCondition as check, targets } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';

export const termsMigrationRecoveryReleaseId = 'rapid-1fc5a12704c3-terms-pilot-surface';

const original = Object.freeze({
  releaseId: 'rapid-1fc5a12704c3-terms-pilot-deferred',
  manifestHash: '4cade281023fb8b22c812f93f591d13dcbda0ecbbffe08c829942433906d4418',
  candidateSha: '1fc5a12704c32cecacb28d74787c5bb66263a00d',
  controllerSha: '28fa691d22fc7a54f8962c2ba18c918a4e49d7ec',
  dispatcherSha: 'efefad166bb6ceb878f4a00cfab6d46cac8e891d',
  workflowBlob: '0b9cb00df55fb0e34021ba1960d5da113e69f4c4',
  runId: 49702560297,
  jobs: Object.freeze({ quality: 153103215833, 'stage-and-smoke': 153103520957, 'go-live': 153107017799 }),
  repositoryId: 1278654816,
  ownerId: 265701760,
  botId: 41898282,
  environmentId: 23178773471,
  stagedDeploymentId: 'dpl_6AiiDGu1yvhvRCyu3muve53nJ7Mk',
  chainHead: 'dd88b78c972be43611f37f8931f002fe503843c179abce215c170c4dd560c7cf',
  chainIds: Object.freeze([
    8587728398, 8587728645, 8587733662, 8587735100, 8587830226, 8587897928, 8587902784, 8587918353,
    8587919790, 8587920092, 8587997977,
  ]),
  baselineSchemaDigest: '2afab6be52a4754295cf0b7b5b6ff59ab154c279ccf4c14bfc278c74abe22e93',
  schemaDigest: '40853e288704288e4c9830b3382b4a049fcd5686ac2e34f73a8f6d22b88b8ca5',
  scopeDigest: '304d77966e106cfa4c7ac7828449800284ee7acec4e06b4aa1d4788f917a9ee2',
  migrationPath: 'supabase/migrations/20261216000100_terms_management.sql',
  migrationDigest: '172b8ec0733dc1bf9f90a9e0b97fe41f9988f3d18cb3030e9fd363da27364d41',
  evidenceDigest: '69860fdcdc3455381a30e7395712c0c1e9bc104600de630f61a2acc65b4526ca',
});
const journalEnvironment = 'fcos-release-journal-v1';
const approvalEnvironment = 'fcos-production-release';
const owner = user => user?.id === original.ownerId && user.login === targets().account;

function migrationScope(manifest) {
  const { candidate, paths, selection, authorization, moduleInventory, prerequisites, runtimeProfile,
    reporterConfigDigest, reportingActorHash } = manifest;
  const { observedAt: _observedAt, schemaDigest: _schemaDigest, ...previous } = manifest.previous;
  return digest({ candidate, paths, selection, authorization, moduleInventory, prerequisites, runtimeProfile,
    reporterConfigDigest, reportingActorHash, previous });
}

export async function readTermsMigrationRecovery({ github, manifest }) {
  check(manifest?.releaseId === termsMigrationRecoveryReleaseId && isSha(manifest.controllerSha)
    && manifest.controllerSha !== original.controllerSha && manifest.candidate?.sha === original.candidateSha
    && manifest.previous?.schemaDigest === original.schemaDigest && migrationScope(manifest) === original.scopeDigest,
  'TERMS_MIGRATION_RECOVERY_SCOPE_CHANGED');

  const repo = `/repos/${targets().repository}`;
  const endpoint = `${repo}/actions/runs/${original.runId}`;
  const [run, attempt, approvals, records, workflow, migration] = await Promise.all([
    github.read(endpoint),
    github.read(`${endpoint}/attempts/1/jobs?per_page=100`),
    github.read(`${endpoint}/approvals`),
    github.pages(`${repo}/deployments?environment=${journalEnvironment}&sha=${original.candidateSha}&per_page=100`),
    assertFrozenWorkflow({ github, controllerSha: original.controllerSha, dispatcherSha: original.dispatcherSha }),
    github.read(`${repo}/contents/${original.migrationPath}?ref=${original.candidateSha}`),
  ]);
  check(run?.id === original.runId && run.repository?.id === original.repositoryId
    && run.repository.full_name === targets().repository && owner(run.actor) && owner(run.triggering_actor)
    && run.status === 'completed' && run.conclusion === 'failure' && run.run_attempt === 1
    && run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.head_sha === original.dispatcherSha
    && nativeWorkflowPath(run) === workflow.path && workflow.blobSha === original.workflowBlob
    && run.display_title === `FCOS rapid resume ${original.manifestHash} ${original.candidateSha}`,
  'TERMS_MIGRATION_RECOVERY_RUN_CHANGED');
  const jobs = attempt?.jobs ?? [];
  check(jobs.length === Object.keys(original.jobs).length && Object.entries(original.jobs).every(([name, id]) =>
    jobs.filter(job => job.name === name && job.id === id && job.run_id === original.runId && job.run_attempt === 1
      && job.head_sha === original.dispatcherSha && job.status === 'completed'
      && job.conclusion === (name === 'go-live' ? 'failure' : 'success')).length === 1)
    && approvals.filter(review => review.state === 'approved' && owner(review.user)
      && review.environments?.some(environment => environment.id === original.environmentId
        && environment.name === approvalEnvironment)).length === 1,
  'TERMS_MIGRATION_RECOVERY_APPROVAL_CHANGED');
  check(migration?.type === 'file' && migration.path === original.migrationPath && migration.encoding === 'base64'
    && typeof migration.content === 'string' && digest(Buffer.from(migration.content, 'base64')) === original.migrationDigest,
  'TERMS_MIGRATION_RECOVERY_SQL_CHANGED');

  const own = records.filter(row => row.payload?.releaseId === original.releaseId);
  const chain = validateChain(own, original.manifestHash, original.releaseId);
  check(own.length === original.chainIds.length && chain.length === original.chainIds.length
    && original.chainIds.every((id, index) => {
      const row = chain[index];
      return row.id === id && row.sha === original.candidateSha && row.ref === original.candidateSha
        && row.task === 'fcos-release-journal' && row.environment === journalEnvironment
        && row.creator?.id === original.botId && row.creator.login === 'github-actions[bot]' && row.production_environment === false;
    }) && chain.at(-1).payload.recordHash === original.chainHead && pendingOperations(chain).length === 0,
  'TERMS_MIGRATION_RECOVERY_JOURNAL_CHANGED');

  const [prepared, , , staged, , approved, intent, submitting, resolved, passed, obstacle] = chain.map(row => row.payload.data);
  const before = prepared.manifest;
  const operationId = `${original.releaseId}-prerequisites`;
  const request = { planDigest: digest(before.prerequisites), candidateSha: original.candidateSha };
  const operationDigest = digest({ manifestHash: original.manifestHash, operationId, request });
  const goLive = jobs.find(job => job.id === original.jobs['go-live']);
  const started = Date.parse(goLive.started_at);
  const completed = Date.parse(goLive.completed_at);
  const expected = { passed: true, manifestHash: original.manifestHash, backwardCompatible: true,
    completedOperations: [{ operationId, evidenceDigest: original.evidenceDigest, verified: true, intentRecorded: true }],
    database: { destructiveRollback: false, readbackVerified: true, schemaDigest: original.schemaDigest } };
  check(digest(before) === original.manifestHash && before.controllerSha === original.controllerSha
    && before.previous.schemaDigest === original.baselineSchemaDigest && migrationScope(before) === original.scopeDigest
    && staged.result?.id === original.stagedDeploymentId && staged.result.sha === original.candidateSha
    && digest(approved) === digest({ manifestHash: original.manifestHash, candidateSha: original.candidateSha,
      buildId: before.build.buildId, deploymentId: original.stagedDeploymentId, previousDeploymentId: before.previous.deploymentId,
      environment: approvalEnvironment, reviewer: targets().account, nativeReviewVerified: true,
      runId: original.runId, approvedAt: run.created_at }) && approvalWindowOpen(approved.approvedAt, started)
    && chain.slice(5).every(row => started <= Date.parse(row.created_at) && Date.parse(row.created_at) <= completed)
    && digest(intent) === digest({ operationId, requestHash: digest(request), request })
    && digest(submitting) === digest({ operationId, operationDigest })
    && digest(resolved) === digest({ operationId, outcome: 'applied', result: expected }) && digest(passed) === digest(expected)
    && obstacle.phase === 'promote' && obstacle.code === 'SMOKE_MODULE_DESKTOP_CONTENT_MISSING'
    && obstacle.inputs?.smokeModule === 'terms_management' && obstacle.inputs.smokeSurface === 'desktop',
  'TERMS_MIGRATION_RECOVERY_OPERATION_CHANGED');
  return { operationId, operationDigest, baselineSchemaDigest: original.baselineSchemaDigest,
    schemaDigest: original.schemaDigest, evidenceDigest: original.evidenceDigest };
}
