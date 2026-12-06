import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FCOS_CONNECTION_POLICY, fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider, loadReviewedSalesforcePlan } from './deploy-salesforce-reviewed-manifest.mjs';
import { verifyReviewedOrgInventory } from './lib/salesforce-reviewed-release.mjs';
import { SCHEMA_FINGERPRINT_SQL, verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { digest, git, isDigest, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { assertPermanentHandover, githubClient, vercelProvider } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { lockStagingTransition } from './lib/rapid-release/staging-ownership.mjs';
import {
  readStaffPaymentBootstrapHistory, staffPaymentBootstrapClosure, staffPaymentBootstrapClosureAppendStep as appendStep,
  staffPaymentBootstrapClosureEnvironment as environment, staffPaymentBootstrapClosureJob as closureJob,
  staffPaymentBootstrapClosureWorkflow as workflow, staffPaymentBootstrapOriginal as original,
  staffPaymentBootstrapOwner as owner, verifyStaffPaymentClosureWriter, verifyStaffPaymentDeveeBootstrap, verifyStaffPaymentFormulaJob,
} from './lib/rapid-release/staff-payment-bootstrap-recovery.mjs';
import { assertTradeFxRuntimeDeployment } from './lib/rapid-release/trade-fx-runtime-profile.mjs';

const repository = '/repos/' + targets().repository;
const policy = FCOS_CONNECTION_POLICY.providers.find(({ id }) => id === 'salesforce');
const fresh = (timestamp, limit = 180_000) => {
  const age = Date.now() - Date.parse(timestamp);
  return age >= 0 && age < limit;
};

async function verifyExecution(env, github) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '')
    && env.GITHUB_RUN_ATTEMPT === '1' && isSha(env.GITHUB_SHA)
    && git(process.cwd(), ['rev-parse', 'HEAD']) === env.GITHUB_SHA, 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_HOSTED_RUNNER_REQUIRED');
  const { user, repo } = await github.identity();
  check(owner(user) && repo.id === original.repoId && repo.default_branch === 'main' && repo.permissions?.admin === true,
    'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_OWNER_REQUIRED');
  const writer = { runId: Number(env.GITHUB_RUN_ID), runAttempt: 1, source: env.GITHUB_SHA };
  const [{ run }, branch, pointer, enabled, workflowRuns, gate] = await Promise.all([
    verifyStaffPaymentClosureWriter(github, writer, { running: true }),
    github.read(repository + '/branches/main'),
    github.read(repository + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
    github.read(repository + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
    github.read(`${repository}/actions/workflows/${workflow.split('/').at(-1)}/runs?event=workflow_dispatch&per_page=100`),
    github.read(`${repository}/environments/${environment}`),
  ]);
  check(branch.protected === true && branch.commit.sha === writer.source && pointer.value === String(original.activePointer)
    && enabled.value === 'true' && workflowRuns.total_count === workflowRuns.workflow_runs?.length && workflowRuns.total_count < 100
    && workflowRuns.workflow_runs.some(row => row.id === run.id), 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_EXECUTION_IDENTITY_MISMATCH');
  const rule = gate.protection_rules?.find(item => item.type === 'required_reviewers');
  check(gate.id === original.environmentId && gate.name === environment && gate.can_admins_bypass === false
    && rule?.reviewers?.some(item => owner(item.reviewer)), 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_NATIVE_APPROVAL_REQUIRED');
  const active = await Promise.all(['queued', 'in_progress', 'waiting', 'requested', 'pending'].map(status =>
    github.read(`${repository}/actions/runs?status=${status}&per_page=100`)));
  check(active.every(page => page.total_count === page.workflow_runs?.length && page.total_count < 100
    && page.workflow_runs.every(row => row.id === run.id)), 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_COMPETING_RUN');
  return { writer, earlierRuns: workflowRuns.workflow_runs.filter(row => row.id !== run.id) };
}

async function assertNoEarlierAppend(github, earlierRuns) {
  for (const run of earlierRuns) {
    check(run.status === 'completed' && run.run_attempt === 1, 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_APPEND_OUTCOME_UNCERTAIN');
    const { jobs, total_count } = await github.read(`${repository}/actions/runs/${run.id}/attempts/1/jobs?per_page=100`);
    const job = jobs?.[0];
    check(total_count === 1 && jobs.length === 1 && job.name === closureJob && job.status === 'completed'
      && job.steps?.find(step => step.name === appendStep)?.conclusion === 'skipped', 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_APPEND_OUTCOME_UNCERTAIN');
  }
}

async function readSalesforce(env, history) {
  const cwd = join(process.cwd(), 'original-application');
  check(git(cwd, ['rev-parse', 'HEAD']) === original.candidate && !git(cwd, ['status', '--porcelain']),
    'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_APPLICATION_CHANGED');
  const locator = history.manifest.prerequisites.plan;
  const reviewed = loadReviewedSalesforcePlan({ cwd, policy, manifestPath: locator.salesforceManifestPath,
    reviewPath: locator.salesforceReviewPath });
  check(reviewed.fingerprint === original.salesforceFingerprint && reviewed.binding.sourceTreeHash === original.sourceTreeHash
    && !history.manifest.selection.database, 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_SCOPE_CHANGED');

  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'staff-payment-bootstrap-closure-salesforce-'));
  try {
    const commandEnvironment = authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory }, requireMirrorCredential: false });
    const provider = cliSalesforceProvider({ cwd, policy, commandEnvironment });
    const { reportFactsSha256, inventory } = await verifyStaffPaymentDeveeBootstrap({ history, reviewed, provider });
    const formulaReport = await verifyStaffPaymentFormulaJob(provider);
    const evidence = { formulaReport, deveeReport: reportFactsSha256, deveeInventory: inventory.evidenceSha256,
      deveeObservedInventory: inventory.observedNativeInventoryHash };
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
  const handover = await github.read(`${repository}/deployments/${original.activePointer}`);
  check(handover.id === original.activePointer && owner(handover.creator), 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_CONTROLLER_CHANGED');
  await verifyNativeHandoverDatabase(db, assertPermanentHandover(handover, manifest, original.ownerId));
  const provider = vercelProvider({ manifest, env });
  const [schema, configuration] = await Promise.all([db.query(SCHEMA_FINGERPRINT_SQL), provider.nativeConfiguration()]);
  const deployment = await provider.rawDeployment(stage.id);
  const live = await provider.currentProduction();
  const previous = manifest.previous;
  check(live.id === previous.deploymentId && live.sha === previous.sha && live.state === 'READY'
    && digest(configuration) === previous.configurationDigest && schema.rows[0]?.digest === previous.schemaDigest,
  'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_PRODUCTION_PREIMAGE_CHANGED');
  const version = await fetch(new URL('/app-version.json', manifest.targets.origin),
    { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) });
  check(version.ok && (await version.json()).commit === previous.sha, 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_PRODUCTION_PREIMAGE_CHANGED');
  check(stage.id === original.stagedDeployment && deployment.id === stage.id && deployment.projectId === targets().projectId
    && deployment.ownerId === targets().teamId && deployment.target === 'production' && deployment.readyState === 'READY'
    && deployment.aliasAssigned === false && deployment.meta?.githubCommitSha === stage.sha
    && deployment.meta.fcosRapidBuildId === stage.buildId && deployment.meta.fcosRapidArtifactDigest === stage.artifactDigest
    && deployment.meta.fcosRapidManifestHash === original.manifestHash && deployment.meta.fcosRapidOperationId === stage.operationId
    && `https://${deployment.url}` === stage.url, 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_STAGE_CHANGED');
  assertTradeFxRuntimeDeployment(manifest, {
    tradeFxRuntimeDigest: deployment.meta.fcosRapidTradeFxRuntimeDigest,
    tradeFxReporterDigest: deployment.meta.fcosRapidTradeFxReporterDigest,
  });
  return digest(previous);
}

async function main(env) {
  const github = githubClient({ token: env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN, candidateSha: original.candidate, actions: false });
  const { writer, earlierRuns } = await verifyExecution(env, github);
  const history = await readStaffPaymentBootstrapHistory(github, { executingWriter: writer });
  const summary = { originalRunId: original.runId, originalRunAttempt: original.attempt,
    salesforceMetadataWrites: 0, paymentWrites: 0 };
  if (history.receipt) return { ...summary, receiptId: history.receipt.id };
  const stamp = { writer, originalHead: original.chainHead };
  const stampPath = join(env.RUNNER_TEMP, `staff-payment-bootstrap-closure-${writer.runId}-1.json`);
  if (env.FCOS_CLOSURE_PHASE === 'preflight') {
    await assertNoEarlierAppend(github, earlierRuns);
    const preflight = await readSalesforce(env, history);
    writeFileSync(stampPath, JSON.stringify({ stamp, ...preflight, finishedAt: new Date().toISOString() }), { flag: 'wx', mode: 0o600 });
    return { ...summary, preflightVerified: true };
  }
  check(env.FCOS_CLOSURE_PHASE === 'append', 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_PHASE_REQUIRED');
  const saved = JSON.parse(readFileSync(stampPath, 'utf8'));
  check(digest(saved.stamp) === digest(stamp) && fresh(saved.finishedAt)
    && ['formulaReport', 'deveeReport', 'deveeInventory', 'deveeObservedInventory', 'qatInventory', 'productionInventory']
      .every(key => isDigest(saved.evidence?.[key])), 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_PREFLIGHT_REQUIRED');
  const dbEnv = { FCOS_RAPID_DATABASE_URL: env.FCOS_RAPID_DATABASE_URL, FCOS_RAPID_DATABASE_CA: env.FCOS_RAPID_DATABASE_CA };
  const receiptId = await withPinnedReadOnlyDatabase({ env: dbEnv }, async db => {
    await lockStagingTransition(db);
    const alias = await verifyNativeBaseline(env, db, github, history);
    await verifyExecution(env, github);
    const current = await readStaffPaymentBootstrapHistory(github, { executingWriter: writer });
    if (current.receipt) return current.receipt.id;
    check(fresh(saved.finishedAt) && ['devee', 'qat', 'production'].every(name => fresh(saved.inventoryReadAt?.[name], 300_000)),
      'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_PREFLIGHT_STALE');
    const result = staffPaymentBootstrapClosure({ ...saved.evidence, alias, observedAt: new Date().toISOString() }, writer);
    const journal = new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.manifestHash,
      actorIds: [original.ownerId, original.botId] });
    try {
      await journal.append('prerequisites.result', result, { expectedPreviousHash: original.chainHead });
    } catch {
      // Resolve a lost acknowledgement by reading this exact append.
    }
    const { receipt } = await readStaffPaymentBootstrapHistory(github, { executingWriter: writer });
    check(receipt && digest(receipt.payload.data) === digest(result), 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_APPEND_OUTCOME_UNCERTAIN');
    return receipt.id;
  });
  return { ...summary, receiptId };
}

main(process.env).then(result => console.log(JSON.stringify(result))).catch(error => {
  const code = error?.code || error?.message;
  console.error(/^(?:STAFF_PAYMENT_BOOTSTRAP|JOURNAL|GITHUB|SALESFORCE|VERCEL|DEPLOYMENT|DISPATCHER|FROZEN|NATIVE|CURRENT|PINNED|HANDOVER|RAPID)_[A-Z_]+$/u.test(code)
    ? code : 'STAFF_PAYMENT_BOOTSTRAP_CLOSURE_READBACK_FAILED');
  process.exitCode = 1;
});
