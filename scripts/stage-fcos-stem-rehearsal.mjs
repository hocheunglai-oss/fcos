#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fcosConnectionIdentifier } from '../config/fcosConnections.js';

const repository = fcosConnectionIdentifier('github', 'Repository');
const repositoryId = 1278654816;
const owner = fcosConnectionIdentifier('github', 'Required account');
const workflowPath = '.github/workflows/fcos-stem-staging-rehearsal.yml';
const sourcePath = 'scripts/stage-fcos-stem-rehearsal.mjs';
const stageJob = 'hosted-stage';
const environment = 'fcos-hosted-preview';
const stageCommand = 'node scripts/stage-fcos-stem-rehearsal.mjs controller qualified-build hosted-stage-result.json';
const activeControllerSha = 'b63d44a4d7e097e1a804f6da40d841377475e4e0';
const activeHandoverId = 8265411762;
const workerSha = '5b99ffc6e39200082053a180f5250ab98911ca14';
const candidateSha = 'cfc000d18e492c6cff095ea8afc177b56bdb098c';
const originalManifestHash = '0df2902502a9f7c4913edb81395b523a7c314b8dc71a8eedeadbc68f8fe423dc';
const rehearsalManifestHash = '7d56257ac7a5fc4064374aafa7f604438166ea4029463b53fec1ba99970595c2';
const buildId = '08dbb23257ac5fdc697ff958db4142e8f6625d774f14f736cc07fa2d94856662';
const artifactId = 15806179170;
const artifactDigest = 'd15f06f802e2816cb7f9e183723168348dc97e51433507d020260c7f5887d258';
const archiveDigest = 'sha256:73dd3df5ce54d3b491c06118257ace6df3d26d22a1863ff231b3cd78ddc5049c';
const buildRunId = 47260379988;
const buildDispatcherSha = '40ec8dfc024d1a0b330258e4907966a5245f128c';
const buildWorkflowBlob = 'dd1f40249a0658e0fb012f580df2978e4f8e12f5';
const jobEventKinds = new Set(['release.prepared', 'build.passed', 'stage.intent', 'stage.result', 'smoke.passed', 'release.waiting']);
const api = `/repos/${repository}`;
const localRoot = fileURLToPath(new URL('../', import.meta.url));

function check(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function prepareRehearsal({ original, build, validateManifest, digest, assertBuildReceipt }) {
  validateManifest(original);
  check(original.controllerSha === workerSha && original.candidate.sha === candidateSha
    && original.runtimeProfile === 'eur-hkd-stem-successor-v1' && digest(original) === originalManifestHash
    && build.artifactDigest === artifactDigest && build.buildId === buildId, 'STEM_REHEARSAL_ARTIFACT_BINDING');
  assertBuildReceipt(build, original);
  const manifest = { ...original, releaseId: `${original.releaseId}-staging-rehearsal` };
  validateManifest(manifest);
  assertBuildReceipt(build, manifest);
  check(digest(manifest) === rehearsalManifestHash, 'STEM_REHEARSAL_MANIFEST_BINDING');
  return manifest;
}

export function assertStageWorkflow(workflow) {
  const job = workflow?.jobs?.[stageJob];
  const step = job?.steps?.find(entry => entry.run?.trim() === stageCommand);
  check(Object.keys(workflow?.jobs || {}).sort().join(',') === 'hosted-stage,rehearsal'
    && workflow.on?.workflow_dispatch?.inputs?.hosted_stage?.default === false
    && workflow.concurrency?.group === "${{ github.event_name == 'workflow_dispatch' && inputs.hosted_stage && 'fcos-production-release' || 'fcos-stem-read-only-rehearsal' }}"
    && workflow.concurrency['cancel-in-progress'] === false
    && job?.name === stageJob && (job.environment === environment || job.environment?.name === environment)
    && job.concurrency?.group === 'fcos-unaliased-staging' && job.concurrency['cancel-in-progress'] === false
    && step?.env?.VERCEL_TOKEN === '${{ secrets.FCOS_RAPID_VERCEL_STAGE_TOKEN }}'
    && step.env.FCOS_RAPID_DATABASE_URL === '${{ secrets.FCOS_RAPID_READONLY_DATABASE_URL }}'
    && step.env.FCOS_STEM_REHEARSAL_ENVIRONMENT === environment, 'STEM_REHEARSAL_WORKFLOW_SCOPE');
}

export async function verifyDispatch({ env, event, github, parseYaml, dispatcherSha, assertPermanentHandover }) {
  const runId = Number(env.GITHUB_RUN_ID);
  const attempt = Number(env.GITHUB_RUN_ATTEMPT);
  check(env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && env.GITHUB_REPOSITORY === repository && env.GITHUB_REPOSITORY_ID === String(repositoryId)
    && env.GITHUB_ACTOR === owner && env.GITHUB_TRIGGERING_ACTOR === owner && env.GITHUB_JOB === stageJob
    && event?.repository?.id === repositoryId && event.sender?.login === owner
    && [true, 'true'].includes(event.inputs?.hosted_stage)
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true'
    && /^[a-f0-9]{40}$/.test(dispatcherSha) && env.GITHUB_SHA === dispatcherSha && env.GITHUB_WORKFLOW_SHA === dispatcherSha
    && env.GITHUB_WORKFLOW_REF === `${repository}/${workflowPath}@refs/heads/main`
    && env.FCOS_STEM_REHEARSAL_ENVIRONMENT === environment && Number.isSafeInteger(runId) && runId > 0
    && Number.isSafeInteger(attempt) && attempt > 0 && env.FCOS_RAPID_RELEASE_ENABLED === 'true'
    && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(activeHandoverId), 'STEM_REHEARSAL_NATIVE_DISPATCH_REQUIRED');
  const [identity, run, jobs, workflow, handover] = await Promise.all([
    github.identity(),
    github.read(`${api}/actions/runs/${runId}`),
    github.read(`${api}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`),
    github.read(`${api}/contents/${workflowPath}?ref=${dispatcherSha}`),
    github.read(`${api}/deployments/${activeHandoverId}`),
  ]);
  const matchingJobs = jobs.jobs?.filter(job => job.name === stageJob) ?? [];
  check(identity.repo.id === repositoryId && identity.repo.owner?.login === owner && identity.repo.default_branch === 'main'
    && identity.user.login === 'github-actions[bot]' && Number.isSafeInteger(identity.user.id)
    && run.id === runId && run.event === 'workflow_dispatch' && run.status === 'in_progress'
    && run.repository?.id === repositoryId && run.head_branch === 'main' && run.head_sha === dispatcherSha
    && run.path?.split('@')[0] === workflowPath && run.run_attempt === attempt && run.actor?.login === owner
    && run.triggering_actor?.login === owner && Number.isSafeInteger(run.actor.id)
    && jobs.total_count === jobs.jobs?.length && matchingJobs.length === 1 && matchingJobs[0].status === 'in_progress',
  'STEM_REHEARSAL_NATIVE_JOB_MISMATCH');
  check(workflow.type === 'file' && workflow.encoding === 'base64' && /^[a-f0-9]{40}$/.test(workflow.sha), 'STEM_REHEARSAL_WORKFLOW_BLOB');
  const bytes = Buffer.from(workflow.content, 'base64');
  const blobSha = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  check(blobSha === workflow.sha, 'STEM_REHEARSAL_WORKFLOW_BLOB');
  assertStageWorkflow(parseYaml(bytes.toString('utf8')));
  check(handover.id === activeHandoverId, 'STEM_REHEARSAL_ACTIVE_HANDOVER_CHANGED');
  const receipt = assertPermanentHandover(handover, { controllerSha: activeControllerSha }, run.actor.id);
  const setup = await github.read(`${api}/contents/${receipt.nativeReview.workflowPath}?ref=${activeControllerSha}`);
  check(setup.type === 'file' && setup.sha === receipt.nativeReview.workflowBlobSha, 'NATIVE_HANDOVER_SOURCE_MISMATCH');
  return { runId, attempt, receipt, journalActor: identity.user.id, ownerActor: run.actor.id };
}

export async function verifyNativeBuild({ github, original, assertFrozenWorkflow, assertNativeQualityProducer }) {
  const [run, jobs, artifact, workflowProof] = await Promise.all([
    github.read(`${api}/actions/runs/${buildRunId}`),
    github.read(`${api}/actions/runs/${buildRunId}/attempts/1/jobs?per_page=100`),
    github.read(`${api}/actions/artifacts/${artifactId}`),
    assertFrozenWorkflow({ github, controllerSha: workerSha, dispatcherSha: buildDispatcherSha }),
  ]);
  const quality = jobs.jobs?.filter(job => job.name === 'quality') ?? [];
  check(run.id === buildRunId && run.head_sha === buildDispatcherSha && run.run_attempt === 1 && run.conclusion === 'success'
    && run.display_title === `FCOS rapid qualify ${originalManifestHash} ${candidateSha}`
    && workflowProof.blobSha === buildWorkflowBlob && jobs.total_count === jobs.jobs?.length && quality.length === 1
    && jobs.jobs.every(job => job.name === 'quality' || job.conclusion === 'skipped')
    && artifact.id === artifactId && artifact.workflow_run?.id === buildRunId && artifact.name === `rapid-build-${buildRunId}`
    && artifact.expired === false && Date.parse(artifact.expires_at) > Date.now() && artifact.digest === archiveDigest,
  'STEM_REHEARSAL_NATIVE_BUILD_MISMATCH');
  assertNativeQualityProducer(run, jobs, original, workflowProof);
}

export async function stageUnderActiveController({ manifest, build, provider, journal, admission, env, tools }) {
  let lease;
  let submitted = false;
  const checkBaseline = async db => {
    const [schema, configuration, current] = await Promise.all([
      db.query(tools.SCHEMA_FINGERPRINT_SQL), provider.nativeConfiguration(), provider.currentProduction(),
    ]);
    tools.assertTradeFxSignedPredecessor(current);
    check(current.id === manifest.previous.deploymentId && current.sha === manifest.previous.sha
      && tools.digest(configuration) === manifest.previous.configurationDigest
      && schema.rows[0]?.digest === manifest.previous.schemaDigest, 'STEM_REHEARSAL_BASELINE_CHANGED');
  };
  const withStageOwnership = work => tools.withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    await tools.verifyNativeHandoverDatabase(db, admission.receipt);
    await journal.assertNoUnresolvedOtherRelease();
    const records = await journal.read();
    check(records.every(record => jobEventKinds.has(record.payload.event)), 'STEM_REHEARSAL_JOURNAL_SCOPE');
    const intents = records.filter(record => record.payload.event === 'stage.intent');
    const results = records.filter(record => record.payload.event === 'stage.result');
    const operationId = `${manifest.releaseId}-stage`;
    check(intents.length <= 1 && results.length <= intents.length
      && [...intents, ...results].every(record => record.payload.data.operationId === operationId), 'STEM_REHEARSAL_JOURNAL_SCOPE');
    check(intents.length === 1 || admission.attempt === 1, 'STEM_REHEARSAL_SINGLE_SUBMISSION_REQUIRED');
    await checkBaseline(db);
    lease = { intent: intents.length === 1, operationId, absenceChecked: false };
    try { return await work(); }
    finally { lease = undefined; }
  });
  const stageOnly = {
    async assertOwnership({ phase }) {
      check(phase === 'stage' && lease, 'STEM_REHEARSAL_STAGE_OWNERSHIP_REQUIRED');
      await provider.assertOwnership({ phase });
      if (!lease.intent && !lease.absenceChecked) {
        await provider.assertStageOperationAbsent(lease.operationId);
        lease.absenceChecked = true;
      }
    },
    currentProduction: provider.currentProduction,
    ready: provider.ready,
    async stage(values) {
      check(lease?.absenceChecked && !lease.intent && admission.attempt === 1 && !submitted
        && values.operationId === lease.operationId, 'STEM_REHEARSAL_SINGLE_SUBMISSION_REQUIRED');
      tools.assertTradeFxSignedPredecessor(await provider.currentProduction());
      submitted = true;
      return provider.stage(values);
    },
    async discover(values) {
      check(values.phase === 'stage' && lease?.intent && values.operationId === lease.operationId,
        'STEM_REHEARSAL_ORIGINAL_INTENT_REQUIRED');
      return provider.discover(values);
    },
  };
  return tools.stageRelease({ manifest, journal, provider: stageOnly, build, withStageOwnership,
    verifyStageBaseline: async () => check(lease, 'STEM_REHEARSAL_STAGE_OWNERSHIP_REQUIRED'),
    smoke: async ({ staged }) => {
      const [deployed] = await Promise.all([provider.rawDeployment(staged.id), withStageOwnership(async () => {})]);
      check(deployed.id === staged.id && deployed.aliasAssigned === false, 'STEM_REHEARSAL_ALIAS_ASSIGNED');
      await tools.collectTradeFxStagedDenials({ manifest, staged, bypass: env.FCOS_E2E_VERCEL_BYPASS });
      return tools.runStagedSmoke({ manifest, staged, env, requireNormalRole: true });
    },
  });
}

async function main(args, env) {
  check(args.length === 3 && args[0] === 'controller' && args[1] === 'qualified-build'
    && args[2] === 'hosted-stage-result.json', 'STEM_REHEARSAL_ARGUMENTS');
  const worker = resolve(args[0]);
  const artifact = resolve(args[1]);
  const dispatcherSha = git(localRoot, ['rev-parse', 'HEAD']);
  check(git(worker, ['rev-parse', 'HEAD']) === workerSha && git(worker, ['status', '--porcelain', '--untracked-files=no']) === '',
    'STEM_REHEARSAL_FROZEN_WORKER_REQUIRED');
  check(git(localRoot, ['status', '--porcelain', '--', sourcePath, workflowPath]) === '', 'STEM_REHEARSAL_DISPATCH_SOURCE_CHANGED');
  const fromWorker = path => import(pathToFileURL(resolve(worker, path)));
  const tools = Object.assign({}, ...await Promise.all([
    ...['contract', 'engine', 'providers', 'journal', 'compatibility', 'trade-fx-runtime-profile', 'smoke'].map(name =>
      fromWorker(`scripts/lib/rapid-release/${name}.mjs`)),
    fromWorker('scripts/rapid-release-artifact.mjs'),
    fromWorker('config/fcosConnections.js'),
  ]));
  const parseYaml = createRequire(resolve(worker, 'package.json'))('js-yaml').load;
  const original = readJson(resolve(artifact, 'manifest.json'));
  const build = readJson(resolve(artifact, 'build.json'));
  const manifest = prepareRehearsal({ original, build, ...tools });
  check(!env.FCOS_RAPID_SUPABASE_ACCESS_TOKEN && env.FCOS_RAPID_DATABASE_URL && env.FCOS_RAPID_DATABASE_CA && env.VERCEL_TOKEN
    && decodeURIComponent(new URL(env.FCOS_RAPID_DATABASE_URL).username) === tools.fcosConnectionIdentifier('supabase', 'Database release read-only user'),
  'STEM_REHEARSAL_DEDICATED_CREDENTIALS_REQUIRED');
  const github = tools.githubClient({ token: env.GITHUB_TOKEN, candidateSha, actions: true });
  const admission = await verifyDispatch({ env, event: readJson(env.GITHUB_EVENT_PATH), github, dispatcherSha, parseYaml, ...tools });
  await verifyNativeBuild({ github, original, ...tools });
  tools.qualifyDownloadedArtifact(artifact);
  const provider = tools.vercelProvider({ manifest, github, env, outputDirectory: resolve(artifact, 'candidate'),
    ownershipVerifier: async ({ phase, manifestHash }) => {
      check(phase === 'stage' && manifestHash === rehearsalManifestHash, 'STEM_REHEARSAL_STAGE_OWNERSHIP_REQUIRED');
    },
  });
  const journal = new tools.DeploymentJournal({ github, releaseId: manifest.releaseId, manifestHash: rehearsalManifestHash,
    actorIds: [admission.journalActor], otherReleaseActorIds: [admission.journalActor, admission.ownerActor] });
  const result = await stageUnderActiveController({ manifest, build, provider, journal, admission, env, tools });
  const receipt = { state: result.waiting ? 'checkpoint_preserved' : 'rehearsal_staged',
    runId: admission.runId, releaseId: manifest.releaseId, candidateSha, buildId, artifactDigest, activeControllerSha,
    manifestHash: rehearsalManifestHash, productionApprovalEligible: false,
    ...(result.waiting ? { code: result.code, operationId: result.operationId } : {
      staged: result.staged, liveProductionDeploymentId: manifest.previous.deploymentId, businessWrites: 0,
    }),
  };
  writeFileSync(args[2], `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  console.log(JSON.stringify(receipt));
  if (result.waiting) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2), process.env).catch(error => {
    const code = error.code || error.message;
    console.error(JSON.stringify({ state: 'checkpoint_preserved', code: /^[A-Z][A-Z0-9_]{0,120}$/.test(code) ? code : 'STEM_REHEARSAL_FAILED' }));
    process.exitCode = 1;
  });
}
