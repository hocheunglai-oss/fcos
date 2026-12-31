import { pathToFileURL } from 'node:url';
import { SCHEMA_FINGERPRINT_SQL, verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { digest, git, requireCondition as check, targets, validateManifest } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations, validateChain } from './lib/rapid-release/journal.mjs';
import { lockStagingTransition } from './lib/rapid-release/staging-ownership.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';

const original = Object.freeze({
  runId: 53019819403,
  jobId: 164173957136,
  controller: '730f99f4f693374d11e596e1e1859d6668c81f9f',
  dispatcher: '1c4cfb8071e552794efb47c97205c68f4d5f7097',
  candidate: '85fe8633383a60ee52d41135f1212ae2b7bc3d17',
  manifestHash: 'c29ed29cd5e2006e5e8ba8467d38dca5301f83dd640df267f71ec60f26084de0',
  releaseId: 'rapid-sc-legacy-dispute-routing-v1',
  stage: 'dpl_6qpot3oXu2BmQAn5WvrYM2JVdkd9',
  journalHead: 'a99c667cc2d7fce1834c14ae6e391511e96f8e2fb0c1e413a7fdf2df71a4ca61',
  operationDigest: '907c8d540b26021bb18d1ff954813521543290a89922596c948c6ec4510bf8f1',
  handoverId: 8991295341,
  databaseReceipt: 474,
});
const originalRecordIds = [8991368530, 8991368731, 8991374287, 8991375849, 8991476028,
  8991532992, 8991540511, 8991565129, 8991565835];
const ownerId = 265701760;
const actionsId = 41898282;
const environment = 'fcos-production-release';
const environmentId = 23178773471;
const repositoryId = 1278654816;
const repository = '/repos/' + targets().repository;
const organizationId = 'yxyxcenpgqutvoctrdkj';
const workflowPath = '.github/workflows/fcos-sc-legacy-rollback-closure.yml';
const workflowTitle = 'Close the rolled-back SC LEGACY migration from run 53019819403';
const operationId = original.releaseId + '-prerequisites';
const owner = user => user?.id === ownerId && user.login === targets().account;
const approved = reviews => reviews.some(row => row.state === 'approved' && owner(row.user)
  && row.environments?.some(gate => gate.id === environmentId && gate.name === environment));
const closureResult = evidenceDigest => ({
  operationId, outcome: 'failed_rolled_back', originalRunId: original.runId, originalAttempt: 1,
  originalSubmissionReceipt: 8991565129, originalOperationDigest: original.operationDigest, evidenceDigest,
});

const rollbackQuery = `select
  not exists(select 1 from supabase_migrations.schema_migrations where version='20261231085500') as ledger_absent,
  to_regclass('public.dispute_handoff_outbox') is null
    and to_regclass('public.dispute_handoff_buyer_credits') is null
    and to_regclass('public.dispute_handoff_outbox_event_sequence_seq') is null
    and not exists(select 1 from pg_attribute where attrelid='public.dispute_beta_actions'::regclass
      and attname='currency_iso_code' and not attisdropped) as objects_absent,
  not exists(select 1 from public.email_sender_purposes where purpose_key='dispute_updates')
    and not exists(select 1 from public.email_sender_routes where purpose_key='dispute_updates')
    and not exists(select 1 from public.email_sender_events where purpose_key='dispute_updates'
      and metadata->>'migration'='20261231085500_dispute_settlement_handoffs.sql') as route_absent`;

export function verifyDisputeRollbackEvidence(rows, baseline, previous) {
  const expectedKeys = ['ledger_absent', 'objects_absent', 'route_absent'];
  check(Array.isArray(rows) && rows.length === 1
    && Object.keys(rows[0]).sort().join(',') === expectedKeys.join(',')
    && expectedKeys.every(key => rows[0][key] === true), 'SC_LEGACY_CLOSURE_ROLLBACK_UNVERIFIED');
  check(baseline.sha === previous.sha && baseline.currentDeploymentId === previous.deploymentId
    && baseline.configurationDigest === previous.configurationDigest && baseline.schemaDigest === previous.schemaDigest
    && baseline.tradeFxRuntimeDigest === previous.tradeFxRuntimeDigest
    && baseline.tradeFxReporterDigest === previous.tradeFxReporterDigest,
  'SC_LEGACY_CLOSURE_BASELINE_CHANGED');
  return { ...rows[0], sha: baseline.sha, deploymentId: baseline.currentDeploymentId,
    configurationDigest: baseline.configurationDigest, schemaDigest: baseline.schemaDigest,
    tradeFxRuntimeDigest: baseline.tradeFxRuntimeDigest, tradeFxReporterDigest: baseline.tradeFxReporterDigest };
}

function verifyOriginal({ run, jobs, reviews, records }) {
  check(run.id === original.runId && run.run_attempt === 1 && run.repository.id === repositoryId
    && run.status === 'completed' && run.conclusion === 'failure' && run.head_sha === original.dispatcher
    && run.event === 'workflow_dispatch' && owner(run.actor) && owner(run.triggering_actor)
    && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml' && approved(reviews)
    && jobs.jobs.some(job => job.id === original.jobId && job.run_id === original.runId && job.run_attempt === 1
      && job.name === 'go-live' && job.status === 'completed' && job.conclusion === 'failure'),
  'SC_LEGACY_CLOSURE_ORIGINAL_RUN_CHANGED');
  const own = records.filter(row => row.payload?.releaseId === original.releaseId);
  const chain = validateChain(own, original.manifestHash, original.releaseId);
  check(chain.length === own.length && [originalRecordIds.length, originalRecordIds.length + 1].includes(chain.length)
    && originalRecordIds.every((id, index) => chain[index]?.id === id && chain[index]?.sha === original.candidate
      && chain[index]?.creator?.id === actionsId && chain[index]?.creator?.login === 'github-actions[bot]')
    && chain[8]?.payload.recordHash === original.journalHead, 'SC_LEGACY_CLOSURE_ORIGINAL_JOURNAL_CHANGED');
  const manifest = chain[0].payload.data.manifest;
  check(validateManifest(manifest) === original.manifestHash && manifest.controllerSha === original.controller
    && manifest.candidate.sha === original.candidate && manifest.prerequisites.adapter === 'dispute-handoff-migration'
    && manifest.selection.database && !manifest.selection.salesforce && !manifest.authorization.financialAuthority
    && chain[3].payload.data.result.id === original.stage && chain[5].payload.data.runId === original.runId
    && chain[6].payload.data.operationId === operationId && chain[7].payload.data.operationId === operationId
    && chain[7].payload.data.operationDigest === original.operationDigest, 'SC_LEGACY_CLOSURE_OPERATION_CHANGED');
  const pending = pendingOperations(chain);
  const receipt = chain[originalRecordIds.length];
  if (receipt) {
    const expectedProof = { ledger_absent: true, objects_absent: true, route_absent: true, ...manifest.previous };
    check(owner(receipt.creator) && receipt.payload.event === 'prerequisites.result' && pending.length === 0
      && digest(receipt.payload.data) === digest(closureResult(digest(expectedProof))),
    'SC_LEGACY_CLOSURE_RECEIPT_CHANGED');
  } else {
    check(pending.length === 1 && pending[0].event === 'prerequisites.intent'
      && pending[0].data.operationId === operationId, 'SC_LEGACY_CLOSURE_PENDING_OPERATION_CHANGED');
  }
  return { manifest, receipt, stageResult: chain[3].payload.data.result };
}

async function readOriginal(github) {
  const path = repository + '/actions/runs/' + original.runId;
  const [run, jobs, reviews, records] = await Promise.all([
    github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'), github.read(path + '/approvals'),
    github.pages(repository + '/deployments?environment=fcos-release-journal-v1&sha=' + original.candidate + '&per_page=100'),
  ]);
  return verifyOriginal({ run, jobs, reviews, records });
}

async function verifyExecution(env, github) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '')
    && env.GITHUB_RUN_ATTEMPT === '1', 'SC_LEGACY_CLOSURE_HOSTED_OWNER_REQUIRED');
  const { user, repo } = await github.identity();
  const path = repository + '/actions/runs/' + env.GITHUB_RUN_ID;
  const [run, reviews, gate, branch, pointer, enabled] = await Promise.all([
    github.read(path), github.read(path + '/approvals'), github.read(repository + '/environments/' + environment),
    github.read(repository + '/branches/main'), github.read(repository + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
    github.read(repository + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
  ]);
  check(owner(user) && repo.id === repositoryId && repo.default_branch === 'main' && repo.permissions?.admin
    && run.id === Number(env.GITHUB_RUN_ID) && run.status === 'in_progress' && run.run_attempt === 1
    && run.event === 'workflow_dispatch' && owner(run.actor) && owner(run.triggering_actor) && run.repository?.id === repositoryId
    && nativeWorkflowPath(run) === workflowPath && run.display_title === workflowTitle && run.head_branch === 'main'
    && run.head_sha === env.GITHUB_SHA && branch.protected && branch.commit.sha === run.head_sha
    && git(process.cwd(), ['rev-parse', 'HEAD']) === run.head_sha
    && pointer.value === String(original.handoverId) && enabled.value === 'true'
    && gate.id === environmentId && gate.name === environment && gate.can_admins_bypass === false
    && gate.protection_rules?.find(rule => rule.type === 'required_reviewers')?.reviewers?.some(row => owner(row.reviewer))
    && approved(reviews), 'SC_LEGACY_CLOSURE_EXECUTION_NOT_APPROVED');
}

async function readRollback(token) {
  check(typeof token === 'string' && token.length > 0, 'SC_LEGACY_CLOSURE_DATABASE_READ_UNAVAILABLE');
  const target = 'https://api.supabase.com/v1/projects/' + targets().supabaseProject;
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' };
  async function request(url, method, status, body) {
    const response = await fetch(url, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(20000) });
    check(response.status === status && response.url === url && !response.redirected, 'SC_LEGACY_CLOSURE_DATABASE_READ_UNAVAILABLE');
    const value = await response.text();
    check(value.length <= 16384, 'SC_LEGACY_CLOSURE_DATABASE_READ_UNAVAILABLE');
    return JSON.parse(value);
  }
  const project = await request(target, 'GET', 200);
  check(project.id === targets().supabaseProject && project.organization_id === organizationId
    && project.name === 'FCOS' && project.status === 'ACTIVE_HEALTHY', 'SC_LEGACY_CLOSURE_DATABASE_TARGET_CHANGED');
  return request(target + '/database/query', 'POST', 201, JSON.stringify({ query: rollbackQuery, read_only: true }));
}

async function main(env) {
  const github = githubClient({ token: env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN, candidateSha: original.candidate, actions: false });
  await verifyExecution(env, github);
  return withPinnedReadOnlyDatabase({ env }, async db => {
    await lockStagingTransition(db);
    const { manifest, receipt, stageResult } = await readOriginal(github);
    if (receipt) return { originalRunId: original.runId, closureReceipt: receipt.id, businessWrites: 0 };
    const handover = assertPermanentHandover(await github.read(repository + '/deployments/' + original.handoverId), manifest, ownerId);
    check(handover.databaseReceiptId === original.databaseReceipt, 'SC_LEGACY_CLOSURE_CONTROLLER_CHANGED');
    const provider = vercelProvider({ manifest, env });
    await verifyNativeHandoverDatabase(db, handover);
    const { rows: [schema] } = await db.query(SCHEMA_FINGERPRINT_SQL);
    const [configuration, live, rows, stage] = await Promise.all([
      provider.nativeConfiguration(), provider.currentProduction(), readRollback(env.FCOS_RAPID_CLOSURE_DATABASE_READ_TOKEN),
      provider.rawDeployment(original.stage),
      assertFrozenWorkflow({ github, controllerSha: original.controller, dispatcherSha: original.dispatcher }),
    ]);
    const proof = verifyDisputeRollbackEvidence(rows, { sha: live.sha, currentDeploymentId: live.id,
      schemaDigest: schema?.digest, configurationDigest: digest(configuration),
      tradeFxRuntimeDigest: live.tradeFxRuntimeDigest, tradeFxReporterDigest: live.tradeFxReporterDigest }, manifest.previous);
    check(stage.id === original.stage && stage.readyState === 'READY' && !stage.aliasAssigned
      && Array.isArray(stage.alias) && stage.alias.length === 0 && stage.meta?.githubCommitSha === original.candidate
      && stage.meta?.fcosRapidBuildId === stageResult.buildId
      && stage.meta?.fcosRapidArtifactDigest === stageResult.artifactDigest
      && stage.meta?.fcosRapidOperationId === stageResult.operationId
      && stage.meta?.fcosRapidManifestHash === stageResult.manifestHash, 'SC_LEGACY_CLOSURE_ORIGINAL_STAGE_CHANGED');
    await verifyExecution(env, github);
    const checked = await readOriginal(github);
    if (checked.receipt) return { originalRunId: original.runId, closureReceipt: checked.receipt.id, businessWrites: 0 };
    const journal = new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.manifestHash,
      actorIds: [ownerId, actionsId] });
    const result = closureResult(digest(proof));
    try { await journal.append('prerequisites.result', result, { expectedPreviousHash: original.journalHead }); }
    catch { /* A lost acknowledgement is reconciled through readback only. */ }
    const saved = (await readOriginal(github)).receipt;
    check(saved && digest(saved.payload.data) === digest(result), 'SC_LEGACY_CLOSURE_APPEND_UNCERTAIN');
    return { originalRunId: original.runId, closureReceipt: saved.id, businessWrites: 0 };
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.env).then(result => console.log(JSON.stringify(result))).catch(error => {
    const code = error?.code || error?.message;
    console.error(/^(?:SC_LEGACY_CLOSURE|JOURNAL|GITHUB|HANDOVER)_[A-Z_]+$/u.test(code)
      ? code : 'SC_LEGACY_CLOSURE_READBACK_FAILED');
    process.exitCode = 1;
  });
}
