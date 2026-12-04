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
import { readStemChargeBootstrapHistory, stemChargeBootstrapClosure, stemChargeOriginal as original,
  verifyStemChargeDeveeBootstrap } from './lib/rapid-release/stem-charge-bootstrap-recovery.mjs';

const workflow = '.github/workflows/fcos-rapid-stem-charge-bootstrap-closure.yml';
const title = 'Close FCOS STEM charge bootstrap 47364975712';
const repository = '/repos/' + targets().repository;
const environment = 'fcos-production-release';
const policy = FCOS_CONNECTION_POLICY.providers.find(({ id }) => id === 'salesforce');
const owner = user => user?.id === original.ownerId && user.login === targets().account;
const fresh = (timestamp, limit = 180_000) => {
  const age = Date.now() - Date.parse(timestamp);
  return age >= 0 && age < limit;
};

async function verifyExecution(env, github) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '')
    && env.GITHUB_RUN_ATTEMPT === '1' && isSha(env.GITHUB_SHA), 'STEM_BOOTSTRAP_CLOSURE_HOSTED_RUNNER_REQUIRED');
  const { user, repo } = await github.identity();
  check(owner(user) && repo.id === original.repoId && repo.default_branch === 'main' && repo.permissions?.admin === true,
    'STEM_BOOTSTRAP_CLOSURE_OWNER_REQUIRED');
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
  check(run.id === Number(env.GITHUB_RUN_ID) && run.status === 'in_progress' && run.run_attempt === 1
    && run.event === 'workflow_dispatch' && run.repository?.id === original.repoId && run.repository.full_name === targets().repository
    && run.head_branch === 'main' && run.head_sha === env.GITHUB_SHA && branch.protected === true && branch.commit.sha === env.GITHUB_SHA
    && git(process.cwd(), ['rev-parse', 'HEAD']) === env.GITHUB_SHA && owner(run.actor) && owner(run.triggering_actor)
    && nativeWorkflowPath(run) === workflow && run.display_title === title && pointer.value === String(original.activePointer)
    && enabled.value === 'true' && workflowRuns.total_count === 1 && workflowRuns.workflow_runs?.[0]?.id === run.id,
  'STEM_BOOTSTRAP_CLOSURE_EXECUTION_IDENTITY_MISMATCH');
  const rule = gate.protection_rules?.find(item => item.type === 'required_reviewers');
  check(gate.id === original.environmentId && gate.name === environment && gate.can_admins_bypass === false
    && rule?.reviewers?.some(item => owner(item.reviewer))
    && Array.isArray(approvals) && approvals.some(review => review.state === 'approved' && owner(review.user)
      && review.environments?.some(item => item.id === gate.id && item.name === gate.name)),
  'STEM_BOOTSTRAP_CLOSURE_NATIVE_APPROVAL_REQUIRED');
  const active = await Promise.all(['queued', 'in_progress', 'waiting', 'requested', 'pending'].map(status =>
    github.read(`${repository}/actions/runs?status=${status}&per_page=100`)));
  check(active.every(page => page.total_count === page.workflow_runs?.length && page.total_count < 100
    && page.workflow_runs.every(row => row.id === run.id)), 'STEM_BOOTSTRAP_CLOSURE_COMPETING_RUN');
  return run;
}

async function readSalesforce(env, history) {
  const cwd = join(process.cwd(), 'original-application');
  check(git(cwd, ['rev-parse', 'HEAD']) === original.candidate && !git(cwd, ['status', '--porcelain']),
    'STEM_BOOTSTRAP_CLOSURE_APPLICATION_SOURCE_CHANGED');
  const locator = history.manifest.prerequisites.plan;
  const reviewed = loadReviewedSalesforcePlan({ cwd, policy, manifestPath: locator.salesforceManifestPath,
    reviewPath: locator.salesforceReviewPath });
  check(reviewed.fingerprint === original.salesforceFingerprint && reviewed.binding.sourceTreeHash === original.sourceTreeHash
    && !history.manifest.selection.database, 'STEM_BOOTSTRAP_CLOSURE_SALESFORCE_SCOPE_CHANGED');

  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'stem-bootstrap-closure-salesforce-'));
  try {
    const commandEnvironment = authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory }, requireMirrorCredential: false });
    const provider = cliSalesforceProvider({ cwd, policy, commandEnvironment });
    const { reportFactsSha256, inventory } = await verifyStemChargeDeveeBootstrap({ history, reviewed, provider });
    const evidence = {
      deveeReport: reportFactsSha256,
      deveeInventory: inventory.evidenceSha256,
      deveeObservedInventory: inventory.observedNativeInventoryHash,
    };
    const inventoryReadAt = { devee: inventory.verifiedAt };
    for (const name of ['qat', 'production']) {
      const verified = await verifyReviewedOrgInventory({ provider, environment: fcosSalesforceEnvironment(name), plan: reviewed,
        expected: reviewed.nativeInventories[name].baseline });
      evidence[name + 'Inventory'] = verified.evidenceSha256;
      inventoryReadAt[name] = verified.verifiedAt;
    }
    return { evidence, inventoryReadAt };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function verifyNativeBaseline(env, db, github, history) {
  const { manifest, stage } = history;
  const handoverRecord = await github.read(`${repository}/deployments/${original.activePointer}`);
  check(handoverRecord.id === original.activePointer && owner(handoverRecord.creator),
    'STEM_BOOTSTRAP_CLOSURE_CONTROLLER_IDENTITY_CHANGED');
  await verifyNativeHandoverDatabase(db, assertPermanentHandover(handoverRecord, manifest, original.ownerId));
  const schemaDigest = (await db.query(SCHEMA_FINGERPRINT_SQL)).rows[0]?.digest;
  const provider = vercelProvider({ manifest, env });
  const configuration = await provider.nativeConfiguration();
  const deployment = await provider.rawDeployment(stage.id);
  const live = await provider.currentProduction();
  const previous = manifest.previous;
  check(live.id === previous.deploymentId && live.sha === previous.sha && live.state === 'READY'
    && digest(configuration) === previous.configurationDigest && schemaDigest === previous.schemaDigest,
  'STEM_BOOTSTRAP_CLOSURE_PRODUCTION_PREIMAGE_CHANGED');
  check(stage.id === original.stagedDeployment && digest(stage) === original.stagedResultDigest
    && deployment.id === stage.id && deployment.projectId === targets().projectId && deployment.ownerId === targets().teamId
    && deployment.target === 'production' && deployment.readyState === 'READY' && deployment.aliasAssigned === false
    && deployment.meta?.githubCommitSha === stage.sha && deployment.meta.fcosRapidBuildId === stage.buildId
    && deployment.meta.fcosRapidArtifactDigest === stage.artifactDigest && deployment.meta.fcosRapidManifestHash === original.manifestHash
    && deployment.meta.fcosRapidOperationId === stage.operationId && `https://${deployment.url}` === stage.url,
  'STEM_BOOTSTRAP_CLOSURE_STAGED_DEPLOYMENT_CHANGED');
  return digest(previous);
}

async function main(env) {
  const github = githubClient({ token: env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN, candidateSha: original.candidate, actions: false });
  const run = await verifyExecution(env, github);
  const history = await readStemChargeBootstrapHistory(github);
  const summary = { originalRunId: original.runId, providerMetadataWrites: 0, paymentWrites: 0 };
  if (history.receipt) return { ...summary, receiptId: history.receipt.id };
  const stamp = { runId: run.id, attempt: 1, source: env.GITHUB_SHA, originalHead: original.chainHead };
  const stampPath = join(env.RUNNER_TEMP, `stem-charge-bootstrap-closure-${run.id}-1.json`);
  if (env.FCOS_CLOSURE_PHASE === 'preflight') {
    const preflight = await readSalesforce(env, history);
    const finishedAt = new Date().toISOString();
    writeFileSync(stampPath, JSON.stringify({ stamp, ...preflight, finishedAt }), { flag: 'wx', mode: 0o600 });
    return { ...summary, preflightVerified: true };
  }
  check(env.FCOS_CLOSURE_PHASE === 'append', 'STEM_BOOTSTRAP_CLOSURE_PHASE_REQUIRED');

  const saved = JSON.parse(readFileSync(stampPath, 'utf8'));
  check(digest(saved.stamp) === digest(stamp) && fresh(saved.finishedAt)
    && ['deveeReport', 'deveeInventory', 'deveeObservedInventory', 'qatInventory', 'productionInventory']
      .every(key => isDigest(saved.evidence?.[key])), 'STEM_BOOTSTRAP_CLOSURE_PREFLIGHT_REQUIRED');
  const databaseEnvironment = { FCOS_RAPID_DATABASE_URL: env.FCOS_RAPID_DATABASE_URL, FCOS_RAPID_DATABASE_CA: env.FCOS_RAPID_DATABASE_CA };
  const receiptId = await withPinnedReadOnlyDatabase({ env: databaseEnvironment }, async db => {
    await lockStagingTransition(db);
    const alias = await verifyNativeBaseline(env, db, github, history);
    await verifyExecution(env, github);
    const current = await readStemChargeBootstrapHistory(github);
    if (current.receipt) return current.receipt.id;
    check(fresh(saved.finishedAt) && ['devee', 'qat', 'production'].every(name => fresh(saved.inventoryReadAt?.[name], 300_000)),
      'STEM_BOOTSTRAP_CLOSURE_PREFLIGHT_STALE');
    const result = stemChargeBootstrapClosure({ ...saved.evidence, alias, observedAt: new Date().toISOString() });
    const journal = new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.manifestHash,
      actorIds: [original.ownerId, original.botId] });
    try {
      await journal.append('prerequisites.result', result, { expectedPreviousHash: original.chainHead });
    } catch {
      // A lost acknowledgement is resolved by reading the original operation.
    }
    const { receipt } = await readStemChargeBootstrapHistory(github);
    check(receipt && digest(receipt.payload.data) === digest(result), 'STEM_BOOTSTRAP_CLOSURE_APPEND_OUTCOME_UNCERTAIN');
    return receipt.id;
  });
  return { ...summary, receiptId };
}

main(process.env).then(result => console.log(JSON.stringify(result))).catch(error => {
  const code = error?.code || error?.message;
  console.error(/^(?:STEM[A-Z_]*|JOURNAL|GITHUB|SALESFORCE|VERCEL|DEPLOYMENT|DISPATCHER|FROZEN|NATIVE|CURRENT|PINNED|HANDOVER|RAPID)_[A-Z_]+$/u.test(code)
    ? code : 'STEM_BOOTSTRAP_CLOSURE_READBACK_FAILED');
  process.exitCode = 1;
});
