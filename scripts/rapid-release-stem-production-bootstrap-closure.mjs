import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FCOS_CONNECTION_POLICY, fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider, loadReviewedSalesforcePlan } from './deploy-salesforce-reviewed-manifest.mjs';
import { verifyReviewedOrgInventory } from './lib/salesforce-reviewed-release.mjs';
import { SCHEMA_FINGERPRINT_SQL, verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { digest, git, isDigest, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { lockStagingTransition } from './lib/rapid-release/staging-ownership.mjs';
import { readStemProductionHistory, stemProductionClosureRecords, stemProductionOriginal as original } from './lib/rapid-release/stem-production-resumption.mjs';

const workflow = '.github/workflows/fcos-rapid-stem-production-bootstrap-closure.yml';
const title = 'Close FCOS STEM Production bootstrap 47380340576';
const repository = '/repos/' + targets().repository;
const environment = 'fcos-production-release';
const jobName = 'close-stem-production-bootstrap';
const policy = FCOS_CONNECTION_POLICY.providers.find(({ id }) => id === 'salesforce');
const owner = user => user?.id === original.ownerId && user.login === targets().account;
const productionPrincipal = '0052x000000hz8XAAQ';
const positiveControls = [
  { Id: '0Affu000001DPssCAG', CreatedDate: '2026-12-04T09:59:14.000Z', TestLevel: null },
  { Id: '0Affu000001DJFZCA4', CreatedDate: '2026-12-03T20:24:37.000Z', TestLevel: 'RunRelevantTests' },
];
const originalProductionInventory = '818a37bfd0d21dfc2546b103d7872abf28ed0543095e61c8f8d03ae3d3fc683b';
const fresh = (timestamp, limit = 180_000) => {
  const age = Date.now() - Date.parse(timestamp);
  return age >= 0 && age < limit;
};
const targetRun = run => run?.run_attempt === 1 && run.event === 'workflow_dispatch'
  && run.repository?.id === original.repoId && run.repository.full_name === targets().repository
  && run.head_branch === 'main' && owner(run.actor) && owner(run.triggering_actor)
  && nativeWorkflowPath(run) === workflow && run.display_title === title;
const approved = reviews => Array.isArray(reviews) && reviews.filter(review =>
  review.environments?.some(item => item.id === original.environmentId && item.name === environment)).length === 1
  && reviews.some(review => review.state === 'approved' && owner(review.user)
    && review.environments?.some(item => item.id === original.environmentId && item.name === environment));

async function verifySplitRun(github, bootstrapClosure, run) {
  const { closureRunId, closureController } = bootstrapClosure.payload.data;
  const path = `${repository}/actions/runs/${closureRunId}`;
  const [previous, attempt, reviews] = await Promise.all([
    github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'), github.read(path + '/approvals'),
  ]);
  const job = attempt.jobs?.[0];
  check(targetRun(previous) && previous.id === closureRunId && previous.id !== run.id
    && closureController === previous.head_sha && previous.head_sha === run.head_sha
    && previous.status === 'completed' && ['failure', 'cancelled', 'timed_out'].includes(previous.conclusion)
    && attempt.total_count === 1 && attempt.jobs.length === 1 && job.name === jobName
    && job.run_id === previous.id && job.run_attempt === 1 && job.status === 'completed' && job.conclusion === previous.conclusion
    && Date.parse(job.started_at) <= Date.parse(bootstrapClosure.created_at)
    && Date.parse(bootstrapClosure.created_at) <= Date.parse(job.completed_at)
    && Date.parse(job.completed_at) <= Date.parse(run.created_at) && approved(reviews),
  'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_SPLIT_RUN_MISMATCH');
}

async function verifyHostedOwner(env, github) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '')
    && env.GITHUB_RUN_ATTEMPT === '1' && isSha(env.GITHUB_SHA), 'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_HOSTED_RUNNER_REQUIRED');
  const { user, repo } = await github.identity();
  check(owner(user) && repo.id === original.repoId && repo.default_branch === 'main' && repo.permissions?.admin === true,
    'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_OWNER_REQUIRED');
}

async function verifyExecution(env, github, history) {
  const runPath = `${repository}/actions/runs/${env.GITHUB_RUN_ID}`;
  const [run, branch, pointer, enabled, workflowRuns, gate, approvals] = await Promise.all([
    github.read(runPath),
    github.read(repository + '/branches/main'),
    github.read(repository + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
    github.read(repository + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
    github.read(`${repository}/actions/workflows/${workflow.split('/').at(-1)}/runs?event=workflow_dispatch&per_page=100`),
    github.read(`${repository}/environments/${environment}`),
    github.read(runPath + '/approvals'),
  ]);
  const split = history.bootstrapClosure && history.bootstrapClosure.payload.data.closureRunId !== run.id;
  const expectedRuns = split ? [run.id, history.bootstrapClosure.payload.data.closureRunId] : [run.id];
  check(targetRun(run) && run.id === Number(env.GITHUB_RUN_ID) && run.status === 'in_progress'
    && run.head_sha === env.GITHUB_SHA && branch.protected === true && branch.commit.sha === env.GITHUB_SHA
    && git(process.cwd(), ['rev-parse', 'HEAD']) === env.GITHUB_SHA && pointer.value === String(original.activePointer)
    && enabled.value === 'true' && workflowRuns.total_count === expectedRuns.length
    && workflowRuns.workflow_runs?.length === expectedRuns.length
    && expectedRuns.every(id => workflowRuns.workflow_runs.some(row => row.id === id)),
  'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_EXECUTION_IDENTITY_MISMATCH');
  const rule = gate.protection_rules?.find(item => item.type === 'required_reviewers');
  check(gate.id === original.environmentId && gate.name === environment && gate.can_admins_bypass === false
    && rule?.reviewers?.some(item => owner(item.reviewer)) && approved(approvals),
  'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_NATIVE_APPROVAL_REQUIRED');
  const [active] = await Promise.all([
    Promise.all(['queued', 'in_progress', 'waiting', 'requested', 'pending'].map(status =>
      github.read(`${repository}/actions/runs?status=${status}&per_page=100`))),
    ...(split ? [verifySplitRun(github, history.bootstrapClosure, run)] : []),
  ]);
  check(active.every(page => page.total_count === page.workflow_runs?.length && page.total_count < 100
    && page.workflow_runs.every(row => row.id === run.id)), 'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_COMPETING_RUN');
  return run;
}

async function verifyNativeBaseline(env, db, github, history) {
  const { prior: manifest, stage } = history;
  const handoverRecord = await github.read(`${repository}/deployments/${original.activePointer}`);
  check(handoverRecord.id === original.activePointer && owner(handoverRecord.creator),
    'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_CONTROLLER_IDENTITY_CHANGED');
  await verifyNativeHandoverDatabase(db, assertPermanentHandover(handoverRecord, manifest, original.ownerId));
  const schemaDigest = (await db.query(SCHEMA_FINGERPRINT_SQL)).rows[0]?.digest;
  const provider = vercelProvider({ manifest, env });
  const configuration = await provider.nativeConfiguration();
  const deployment = await provider.rawDeployment(stage.id);
  const live = await provider.currentProduction();
  const previous = manifest.previous;
  check(live.id === previous.deploymentId && live.sha === previous.sha && live.state === 'READY'
    && digest(configuration) === previous.configurationDigest && schemaDigest === previous.schemaDigest,
  'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_PRODUCTION_PREIMAGE_CHANGED');
  check(stage.id === original.stagedDeployment && digest(stage) === original.stagedResultDigest
    && deployment.id === stage.id && deployment.projectId === targets().projectId && deployment.ownerId === targets().teamId
    && deployment.target === 'production' && deployment.readyState === 'READY' && deployment.aliasAssigned === false
    && deployment.meta?.githubCommitSha === stage.sha && deployment.meta.fcosRapidBuildId === stage.buildId
    && deployment.meta.fcosRapidArtifactDigest === stage.artifactDigest && deployment.meta.fcosRapidManifestHash === original.manifestHash
    && deployment.meta.fcosRapidOperationId === stage.operationId && `https://${deployment.url}` === stage.url,
  'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_STAGED_DEPLOYMENT_CHANGED');
  return digest(previous);
}

async function withSalesforce(env, history, onlyProductionForSigningRead, callback) {
  const cwd = join(process.cwd(), 'original-application');
  const packageBuilder = 'scripts/deploy-salesforce-reviewed-manifest.mjs';
  check(git(cwd, ['rev-parse', 'HEAD']) === original.candidate && !git(cwd, ['status', '--porcelain'])
    && git(process.cwd(), ['rev-parse', `HEAD:${packageBuilder}`])
      === git(cwd, ['rev-parse', `${original.controller}:${packageBuilder}`]),
  'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_APPLICATION_SOURCE_CHANGED');
  const locator = history.prior.prerequisites.plan;
  const plan = loadReviewedSalesforcePlan({ cwd, policy, manifestPath: locator.salesforceManifestPath,
    reviewPath: locator.salesforceReviewPath });
  check(plan.fingerprint === original.salesforceFingerprint && plan.binding.sourceTreeHash === original.sourceTreeHash
    && history.prior.selection.database === false, 'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_SALESFORCE_SCOPE_CHANGED');
  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'stem-production-bootstrap-readback-'));
  try {
    const commandEnvironment = authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory },
      requireMirrorCredential: false, onlyProductionForSigningRead });
    const provider = cliSalesforceProvider({ cwd, policy, commandEnvironment });
    return await callback({ provider, plan, cwd, commandEnvironment });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const expectedInventories = { devee: 'final', qat: 'final', production: 'baseline' };

async function readSalesforceInventories({ provider, plan }) {
  const production = fcosSalesforceEnvironment('production');
  await provider.verifyIdentity(production);
  const packageProof = await provider.prepareBootstrap(production, plan);
  const packageSha256 = packageProof.packageSha256;
  await packageProof.cleanup();
  check(packageSha256 === original.bootstrapPackageSha256, 'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_PACKAGE_CHANGED');
  const evidence = { packageSha256 };
  const inventoryReadAt = {};
  for (const [name, type] of Object.entries(expectedInventories)) {
    const target = fcosSalesforceEnvironment(name);
    const verified = await verifyReviewedOrgInventory({ provider, environment: target, plan,
      expected: plan.nativeInventories[name][type] });
    if (name === 'production') check(verified.inventoryHash === originalProductionInventory,
      'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_SALESFORCE_PREIMAGE_CHANGED');
    evidence[name + 'Inventory'] = verified.evidenceSha256;
    inventoryReadAt[name] = verified.verifiedAt;
  }
  return { evidence, inventoryReadAt };
}

function readCompleteSalesforceQuery({ cwd, commandEnvironment, production, query, tooling = false }) {
  const flags = ['data', 'query', '--target-org', production.alias, '--api-version', '68.0', '--query', query, '--json'];
  if (tooling) flags.push('--use-tooling-api');
  const command = spawnSync('sf', flags, { cwd, env: commandEnvironment, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 << 20, timeout: 30_000 });
  let parsed;
  try { parsed = JSON.parse(command.stdout); }
  catch { throw new Error('STEM_PRODUCTION_BOOTSTRAP_DEPLOY_LOG_UNAVAILABLE'); }
  const result = parsed.result;
  check(command.status === 0 && parsed.status === 0 && result?.done === true && !result.nextRecordsUrl
    && Array.isArray(result.records) && result.records.length === result.totalSize,
  'STEM_PRODUCTION_BOOTSTRAP_DEPLOY_LOG_INCOMPLETE');
  return result.records.map(({ attributes, ...fields }) => fields);
}

async function readOriginalDeployRequests({ provider, cwd, commandEnvironment }, history) {
  const production = fcosSalesforceEnvironment('production');
  await provider.verifyIdentity(production);
  check(/^[a-zA-Z0-9@._+\-]+$/u.test(production.username), 'STEM_PRODUCTION_BOOTSTRAP_PRINCIPAL_INVALID');
  const query = (soql, tooling) => readCompleteSalesforceQuery({ cwd, commandEnvironment, production, query: soql, tooling });
  const user = query(`SELECT Id, Username, IsActive FROM User WHERE Username = '${production.username}'`);
  check(user.length === 1 && user[0].Id === productionPrincipal && user[0].Username === production.username
    && user[0].IsActive === true, 'STEM_PRODUCTION_BOOTSTRAP_PRINCIPAL_CHANGED');
  const submitted = Date.parse(original.bootstrapSubmittedAt);
  const from = new Date(Math.floor((submitted - 30_000) / 1000) * 1000).toISOString();
  const through = new Date().toISOString();
  check(Date.parse(through) - submitted >= 5 * 60 * 60 * 1000 && Date.parse(history.finishedAt) >= submitted
    && Date.parse(history.finishedAt) < Date.parse(through), 'STEM_PRODUCTION_BOOTSTRAP_DEPLOY_LOG_WINDOW_INCOMPLETE');
  const select = 'SELECT Id, CreatedById, CreatedDate, Status, CheckOnly, RollbackOnError, TestLevel FROM DeployRequest';
  // An exact earlier Production write and an earlier RunRelevantTests bootstrap prove visibility for the actor and operation type.
  const ids = positiveControls.map(({ Id }) => `'${Id}'`).join(', ');
  const loggingControls = query(`${select} WHERE Id IN (${ids})`, true);
  check(loggingControls.length === positiveControls.length && positiveControls.every(expected => loggingControls.some(row =>
    row.Id === expected.Id && Date.parse(row.CreatedDate) === Date.parse(expected.CreatedDate)
    && Date.parse(row.CreatedDate) < Date.parse(from) && row.CreatedById === productionPrincipal
    && row.Status === 'Succeeded' && row.CheckOnly === false && row.RollbackOnError === true && row.TestLevel === expected.TestLevel)),
  'STEM_PRODUCTION_BOOTSTRAP_DEPLOY_LOG_CONTROL_MISSING');
  const window = query(`${select} WHERE CreatedDate >= ${from} AND CreatedDate <= ${through} ORDER BY CreatedDate DESC`, true);
  const active = query(`${select} WHERE Status NOT IN ('Succeeded', 'SucceededPartial', 'Failed', 'Canceled')`, true);
  check(window.length === 0 && active.length === 0, 'STEM_PRODUCTION_BOOTSTRAP_NATIVE_OPERATION_PRESENT');
  return { orgId: production.orgId, principal: productionPrincipal, from, through, window, active,
    loggingControls: loggingControls.sort((left, right) => left.Id.localeCompare(right.Id)),
    originalRun: original.runId, finishedAt: history.finishedAt, submittedAt: original.bootstrapSubmittedAt,
    originalIntent: original.bootstrapIntentId };
}

async function appendAndRead({ github, journal, event, payload, previous, resultKey }) {
  try {
    await journal.append(event, payload, { expectedPreviousHash: previous });
  } catch {
    // Resolve a lost acknowledgement by reading the same chain. This path never resubmits a write.
  }
  const history = await readStemProductionHistory(github);
  check(history[resultKey] && digest(history[resultKey].payload.data) === digest(payload),
    'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_APPEND_OUTCOME_UNCERTAIN');
  return history;
}

async function main(env) {
  const github = githubClient({ token: env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN, candidateSha: original.candidate, actions: false });
  await verifyHostedOwner(env, github);
  const history = await readStemProductionHistory(github);
  const run = await verifyExecution(env, github, history);
  const summary = { originalRunId: original.runId, providerMetadataWrites: 0, paymentWrites: 0 };
  if (history.receipt) return { ...summary, receiptId: history.receipt.id };
  const stamp = { runId: run.id, attempt: 1, source: run.head_sha,
    originalHead: history.bootstrapClosure?.payload.recordHash ?? original.chainHead, mirrorReceiptId: history.mirror.receipt.id };
  const stampPath = join(env.RUNNER_TEMP, `stem-production-bootstrap-closure-${run.id}-1.json`);
  if (env.FCOS_CLOSURE_PHASE === 'preflight') {
    const preflight = await withSalesforce(env, history, false, readSalesforceInventories);
    const finishedAt = new Date().toISOString();
    writeFileSync(stampPath, JSON.stringify({ stamp, ...preflight, finishedAt }), { flag: 'wx', mode: 0o600 });
    return { ...summary, preflightVerified: true };
  }
  check(env.FCOS_CLOSURE_PHASE === 'append', 'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_PHASE_REQUIRED');
  const saved = JSON.parse(readFileSync(stampPath, 'utf8'));
  check(digest(saved.stamp) === digest(stamp) && fresh(saved.finishedAt)
    && ['deveeInventory', 'qatInventory', 'productionInventory'].every(key => isDigest(saved.evidence?.[key]))
    && saved.evidence.packageSha256 === original.bootstrapPackageSha256, 'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_PREFLIGHT_REQUIRED');

  const databaseEnvironment = { FCOS_RAPID_DATABASE_URL: env.FCOS_RAPID_DATABASE_URL, FCOS_RAPID_DATABASE_CA: env.FCOS_RAPID_DATABASE_CA };
  const outcome = await withPinnedReadOnlyDatabase({ env: databaseEnvironment }, async db => {
    await lockStagingTransition(db);
    const alias = await verifyNativeBaseline(env, db, github, history);
    const current = await readStemProductionHistory(github);
    await verifyExecution(env, github, current);
    if (current.receipt) return { receiptId: current.receipt.id };
    check((current.bootstrapClosure?.payload.recordHash ?? original.chainHead) === stamp.originalHead,
      'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_PREFLIGHT_JOURNAL_CHANGED');
    const deployRequests = await withSalesforce(env, current, true, context => readOriginalDeployRequests(context, current));
    check(fresh(deployRequests.through) && fresh(saved.finishedAt)
      && Object.keys(expectedInventories).every(name => fresh(saved.inventoryReadAt?.[name], 300_000)),
    'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_PREFLIGHT_STALE');
    const freshEvidence = { ...saved.evidence, alias, deployRequestEvidence: digest(deployRequests), observedAt: new Date().toISOString() };
    const prior = current.bootstrapClosure?.payload.data;
    if (prior) check(prior.evidence.alias === freshEvidence.alias && prior.evidence.packageSha256 === freshEvidence.packageSha256,
      'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_SPLIT_EVIDENCE_CHANGED');
    const { checkpoint, prerequisites } = stemProductionClosureRecords(prior?.evidence ?? freshEvidence, {
      closureRunId: run.id, closureController: run.head_sha,
      bootstrapClosureRunId: prior?.closureRunId, bootstrapClosureController: prior?.closureController,
    });
    const journal = new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.manifestHash,
      actorIds: [original.ownerId, original.botId] });
    const acknowledged = current.bootstrapClosure ? current : await appendAndRead({ github, journal,
      event: 'salesforce.checkpoint', payload: checkpoint, previous: original.chainHead, resultKey: 'bootstrapClosure' });
    check(digest(acknowledged.bootstrapClosure.payload.data) === digest(checkpoint),
      'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_CHECKPOINT_CHANGED');
    const closed = await appendAndRead({ github, journal, event: 'prerequisites.result', payload: prerequisites,
      previous: acknowledged.bootstrapClosure.payload.recordHash, resultKey: 'receipt' });
    return { receiptId: closed.receipt.id, checkpointId: acknowledged.bootstrapClosure.id,
      deployRequestWindow: { from: deployRequests.from, through: deployRequests.through } };
  });
  return { ...summary, ...outcome };
}

main(process.env).then(result => console.log(JSON.stringify(result))).catch(error => {
  const code = error?.code || error?.message;
  console.error(/^(?:STEM[A-Z_]*|JOURNAL|GITHUB|SALESFORCE|VERCEL|DEPLOYMENT|DISPATCHER|FROZEN|NATIVE|CURRENT|PINNED|HANDOVER|RAPID)_[A-Z_]+$/u.test(code)
    ? code : 'STEM_PRODUCTION_BOOTSTRAP_CLOSURE_READBACK_FAILED');
  process.exitCode = 1;
});
