import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA_FINGERPRINT_SQL, verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { digest, git, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, vercelProvider } from './lib/rapid-release/providers.mjs';
import { withStaffPaymentCutoverNative } from './lib/rapid-release/staff-payment-cutover-native.mjs';
import { lockStagingTransition } from './lib/rapid-release/staging-ownership.mjs';
import {
  assertTerminalActivationPrestate, assertTerminalClosureBaseline, failedTerminalClosureWriter, isFreshTerminalActivationRead,
  readFailedTerminalClosureLogDigest, readStaffPaymentTerminalHistory,
  staffPaymentClosureJournal, staffPaymentTerminalOriginal as original, terminalClosureEnvironment as environment,
  terminalClosureEvent, terminalClosureJob, terminalClosureOwner as owner, terminalClosureReceipt, terminalClosureStep,
  terminalClosureWorkflow, verifyFailedTerminalClosurePredecessor, verifyTerminalClosureWriter,
} from './lib/rapid-release/staff-payment-terminal-closure.mjs';

const repository = '/repos/' + targets().repository;
const nativeClosureRuns = `${repository}/actions/workflows/${terminalClosureWorkflow.split('/').at(-1)}/runs?event=workflow_dispatch&per_page=100`;

async function verifyExecution(env, github, { preflight }) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '')
    && env.GITHUB_RUN_ATTEMPT === '1' && isSha(env.GITHUB_SHA)
    && git(process.cwd(), ['rev-parse', 'HEAD']) === env.GITHUB_SHA, 'STAFF_PAYMENT_TERMINAL_HOSTED_RUNNER_REQUIRED');
  const { repo, user } = await github.identity();
  check(owner(user) && repo.id === original.repositoryId && repo.owner?.id === original.ownerId && repo.default_branch === 'main'
    && repo.permissions?.admin === true, 'STAFF_PAYMENT_TERMINAL_OWNER_REQUIRED');
  const writer = { runId: Number(env.GITHUB_RUN_ID), runAttempt: 1, source: env.GITHUB_SHA };
  const [{ run }, branch, pointer, enabled, gate, workflowRuns] = await Promise.all([
    verifyTerminalClosureWriter(github, writer, { running: true, preflight }), github.read(`${repository}/branches/main`),
    github.read(`${repository}/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID`),
    github.read(`${repository}/actions/variables/FCOS_RAPID_RELEASE_ENABLED`), github.read(`${repository}/environments/${environment}`),
    github.read(nativeClosureRuns),
  ]);
  check(branch.protected && branch.commit.sha === writer.source && pointer.value === String(original.handoverId)
    && enabled.value === 'true' && workflowRuns.total_count === workflowRuns.workflow_runs?.length
    && workflowRuns.total_count < 100 && workflowRuns.workflow_runs.some(row => row.id === run.id),
  'STAFF_PAYMENT_TERMINAL_EXECUTION_CHANGED');
  const rule = gate.protection_rules?.find(item => item.type === 'required_reviewers');
  check(gate.id === original.environmentId && gate.name === environment && gate.can_admins_bypass === false
    && rule?.reviewers?.some(item => owner(item.reviewer)), 'STAFF_PAYMENT_TERMINAL_NATIVE_APPROVAL_REQUIRED');
  return { writer, earlierRuns: workflowRuns.workflow_runs.filter(row => row.id !== run.id) };
}

async function assertNoEarlierAppend(github, earlierRuns, env) {
  await Promise.all(earlierRuns.map(async run => {
    check(run.status === 'completed' && run.run_attempt === 1, 'STAFF_PAYMENT_TERMINAL_APPEND_OUTCOME_UNCERTAIN');
    if (run.id === failedTerminalClosureWriter.runId) {
      await verifyFailedTerminalClosurePredecessor(github, jobId => readFailedTerminalClosureLogDigest(jobId, {
        PATH: env.PATH, HOME: env.HOME, GH_CONFIG_DIR: env.RUNNER_TEMP, GH_TOKEN: env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN,
      }));
      return;
    }
    const response = await github.read(`${repository}/actions/runs/${run.id}/attempts/1/jobs?per_page=100`);
    const job = response.jobs?.[0];
    check(response.total_count === 1 && response.jobs?.length === 1 && job.name === terminalClosureJob && job.status === 'completed'
      && (job.conclusion === 'skipped' || job.steps?.find(step => step.name === terminalClosureStep)?.conclusion === 'skipped'),
    'STAFF_PAYMENT_TERMINAL_APPEND_OUTCOME_UNCERTAIN');
  }));
}

async function assertNoCompetingRun(github, writer) {
  const active = await Promise.all(['queued', 'in_progress', 'waiting', 'requested', 'pending'].map(status =>
    github.read(`${repository}/actions/runs?status=${status}&per_page=100`)));
  check(active.every(page => page.total_count === page.workflow_runs?.length && page.total_count < 100
    && page.workflow_runs.every(row => row.id === writer.runId)), 'STAFF_PAYMENT_TERMINAL_COMPETING_RUN');
}

async function readNativeBaseline(env, db, github, { manifest, stage }) {
  const handover = await github.read(`${repository}/deployments/${original.handoverId}`);
  check(handover.id === original.handoverId && owner(handover.creator), 'STAFF_PAYMENT_TERMINAL_HANDOVER_CHANGED');
  await verifyNativeHandoverDatabase(db, assertPermanentHandover(handover, manifest, original.ownerId));
  const provider = vercelProvider({ manifest, env });
  const [schema, configuration] = await Promise.all([db.query(SCHEMA_FINGERPRINT_SQL), provider.nativeConfiguration()]);
  const live = await provider.currentProduction();
  const deployment = await provider.rawDeployment(stage.id);
  const version = await fetch(new URL('/app-version.json', manifest.targets.origin),
    { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12000) });
  check(version.ok, 'STAFF_PAYMENT_TERMINAL_PRODUCTION_BASELINE_CHANGED');
  return assertTerminalClosureBaseline({ previous: manifest.previous, stage, live, publicCommit: (await version.json()).commit,
    configurationDigest: digest(configuration), schemaDigest: schema.rows[0]?.digest, deployment, manifest });
}

async function main(env) {
  const preflight = env.FCOS_CLOSURE_PHASE === 'preflight';
  check(preflight || env.FCOS_CLOSURE_PHASE === 'append', 'STAFF_PAYMENT_TERMINAL_PHASE_REQUIRED');
  const github = githubClient({ token: env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN, candidateSha: original.candidate, actions: false });
  const { writer, earlierRuns } = await verifyExecution(env, github, { preflight });
  const history = await readStaffPaymentTerminalHistory(github, { executingWriter: writer });
  const summary = { originalRunId: original.runId, originalRunAttempt: original.attempt, providerWrites: 0, paymentWrites: 0 };
  if (history.receipt) return { ...summary, receiptId: history.receipt.id };
  await assertNoEarlierAppend(github, earlierRuns, env);
  const stamp = { writer, originalHead: original.chainHead };
  const stampPath = join(env.RUNNER_TEMP, `staff-payment-terminal-${writer.runId}-1.json`);
  if (preflight) {
    const activation = history.manifest.prerequisites.plan.staffPaymentOption1.activation;
    await withStaffPaymentCutoverNative({ activation, env }, async native => assertTerminalActivationPrestate(await native.read()));
    writeFileSync(stampPath, JSON.stringify({ stamp, observedAt: new Date().toISOString() }), { flag: 'wx', mode: 0o600 });
    return { ...summary, preflightVerified: true };
  }

  const saved = JSON.parse(readFileSync(stampPath, 'utf8'));
  check(digest(saved.stamp) === digest(stamp) && isFreshTerminalActivationRead(saved.observedAt), 'STAFF_PAYMENT_TERMINAL_PREFLIGHT_REQUIRED');
  const dbEnv = { FCOS_RAPID_DATABASE_URL: env.FCOS_RAPID_DATABASE_URL, FCOS_RAPID_DATABASE_CA: env.FCOS_RAPID_DATABASE_CA };
  const receiptId = await withPinnedReadOnlyDatabase({ env: dbEnv }, async db => {
    await lockStagingTransition(db);
    const journal = staffPaymentClosureJournal(github);
    await Promise.all([journal.assertNoUnresolvedOtherRelease(), assertNoCompetingRun(github, writer),
      assertFrozenWorkflow({ github, controllerSha: original.controller, dispatcherSha: writer.source })]);
    const current = await readStaffPaymentTerminalHistory(github, { executingWriter: writer });
    if (current.receipt) return current.receipt.id;
    const baseline = await readNativeBaseline(env, db, github, current);
    await verifyExecution(env, github, { preflight: false });
    const result = terminalClosureReceipt({ ...baseline, writer, activationObservedAt: saved.observedAt, observedAt: new Date().toISOString() });
    try {
      await journal.append(terminalClosureEvent, result, { expectedPreviousHash: original.chainHead });
    } catch {
      // Read back the exact append after an uncertain acknowledgement.
    }
    const { receipt } = await readStaffPaymentTerminalHistory(github, { executingWriter: writer });
    check(receipt && digest(receipt.payload.data) === digest(result), 'STAFF_PAYMENT_TERMINAL_APPEND_OUTCOME_UNCERTAIN');
    return receipt.id;
  });
  return { ...summary, receiptId };
}

main(process.env).then(result => console.log(JSON.stringify(result))).catch(error => {
  const code = error?.code || error?.message;
  console.error(/^(?:STAFF_PAYMENT|JOURNAL|GITHUB|SALESFORCE|VERCEL|DEPLOYMENT|DISPATCHER|FROZEN|NATIVE|CURRENT|PINNED|HANDOVER|RAPID)_[A-Z_]+$/u.test(code)
    ? code : 'STAFF_PAYMENT_TERMINAL_READBACK_FAILED');
  process.exitCode = 1;
});
