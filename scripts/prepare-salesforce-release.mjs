#!/usr/bin/env node
import { stagePackage } from './lib/rapid-release/buyer-invoice-assignment.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { githubConfigDirectory } from './fcos-connections.mjs';
import { canonical, digest, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { readActiveHandover } from './lib/rapid-release/handover-adapter.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import {
  assertNomBBridgeJournal, assertNomBBridgeNativeOriginal, isNomBBridgeOriginal, isOriginalNomBBridgePendingChain,
  nomBBridgeRecovery, withNomBBridgeNativeReadback,
} from './lib/rapid-release/nom-b-bridge-devee-recovery.mjs';
import { assertInvoiceTriggerJournal, assertInvoiceTriggerNativeOriginal, invoiceTriggerRecovery, isInvoiceTriggerOriginal } from './lib/rapid-release/invoice-trigger-devee-recovery.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './lib/rapid-release/providers.mjs';
import { salesforceMetadataDecision, salesforceMetadataWorkflow, verifyRetiredSalesforceProduction } from './lib/rapid-release/salesforce-metadata-release-owner.mjs';
import { loadRoutineSalesforceMetadataCandidate, verifySalesforceMetadataReleasePlan } from './lib/rapid-release/salesforce-metadata-release-plan.mjs';

const repositoryId = 1278654816;
const botId = 41898282;
const productionGateId = 23178773471;
const publication = FCOS_CONNECTION_POLICY.providers.find(({ id }) => id === 'salesforce').publication;
const repo = '/repos/' + targets().repository;
const workflow = repo + '/actions/workflows/' + salesforceMetadataWorkflow.split('/').at(-1);
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const owner = user => user?.id === publication.requiredAccountId && user.login === targets().account;

function ownerGitHub() {
  const config = githubConfigDirectory();
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, GH_CONFIG_DIR: config, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1' };
  function api(args, body) {
    const output = execFileSync('gh', ['api', ...args], {
      env, input: body && JSON.stringify(body), encoding: 'utf8', timeout: 30000, maxBuffer: 20 << 20,
      stdio: [body ? 'pipe' : 'ignore', 'pipe', 'ignore'],
    });
    return output.trim() ? JSON.parse(output) : null;
  }
  const github = {
    read: path => api([path]),
    pages: path => api(['--paginate', '--slurp', path]).flat(),
    dispatch: inputs => api([workflow + '/dispatches', '--method', 'POST', '--input', '-'], {
      ref: 'main', return_run_details: true, inputs,
    }),
  };
  const user = github.read('/user'), repository = github.read(repo);
  check(owner(user) && repository.id === repositoryId && repository.full_name === targets().repository
    && repository.owner?.id === user.id && repository.default_branch === 'main' && repository.permissions?.push === true
    && !repository.archived, 'SALESFORCE_ROUTINE_GITHUB_IDENTITY_MISMATCH');
  return { github, intentDirectory: join(dirname(config), 'routine-salesforce-dispatches') };
}

export function exactRoutineRun(runs, decision) {
  const matches = runs.filter(run => run.display_title === decision.title);
  check(matches.length <= 1, 'SALESFORCE_ROUTINE_RUN_AMBIGUOUS');
  const run = matches[0];
  if (run) check(run.run_attempt === 1 && run.repository?.id === repositoryId && owner(run.actor) && owner(run.triggering_actor)
    && run.event === 'workflow_dispatch' && run.head_branch === 'main' && nativeWorkflowPath(run) === salesforceMetadataWorkflow,
  'SALESFORCE_ROUTINE_RUN_IDENTITY_MISMATCH');
  return run;
}

export function routineSandboxReceipt({ chain, scope }) {
  const head = chain.findLast(record => record.payload.event === 'release.waiting');
  if (!head) return null;
  const { data } = head.payload;
  check(data.state === 'salesforce_metadata_awaiting_production' && data.candidateSha === scope.candidateSha
    && data.fingerprint === scope.reviewedFingerprint && data.mirror?.pullRequest === scope.priorMirror.pullRequest
    && data.devee?.packageSha256 === stagePackage(scope, 'devee') && data.qat?.packageSha256 === stagePackage(scope, 'qat')
    && /^[a-f0-9]{40}$/u.test(data.mirror.commit) && data.mirror.commit !== scope.priorMirror.commit
    && [data.devee.deploymentJob, data.qat.deploymentJob].every(job => /^0Af[A-Za-z0-9]{15}$/u.test(job))
    && !pendingOperations(chain.slice(0, chain.indexOf(head) + 1)).length, 'SALESFORCE_ROUTINE_SANDBOX_RECEIPT_CHANGED');
  return head;
}

export function routineProductionGate({ run, jobs, deployments, reviews, decision }) {
  if (run.status !== 'waiting') return null;
  const expected = [['preflight', 'completed', 'success'], ['sandbox-evidence', 'completed', 'success'], ['production', 'waiting', null]];
  check(jobs.length === expected.length && expected.every(([name, status, conclusion]) => jobs.some(job =>
    job.name === name && job.status === status && job.conclusion === conclusion && job.run_id === run.id && job.run_attempt === 1))
    && jobs.some(job => job.name === 'sandbox-evidence' && job.steps?.some(step =>
      step.name === 'Verify live sandbox and mirror evidence' && step.conclusion === 'success'))
    && deployments.length === 1 && deployments[0].environment.id === productionGateId
    && deployments[0].environment.name === decision.environment && deployments[0].current_user_can_approve === true
    && reviews.length === 0, 'SALESFORCE_ROUTINE_PRODUCTION_GATE_CHANGED');
  return { status: 'ready_for_exact_approval', runId: run.id, attempt: 1, reviewComment: decision.comment };
}

function journal(github, scope) {
  return new DeploymentJournal({ github: { ...github, candidateSha: scope.candidateSha },
    releaseId: scope.releaseId, manifestHash: scope.manifestHash, actorIds: [botId] });
}

function currentRuns(github) {
  const pages = github.pages(workflow + '/runs?branch=main&event=workflow_dispatch&per_page=100');
  const runs = pages.flatMap(page => page.workflow_runs);
  check(pages.every(page => page.total_count === runs.length) && new Set(runs.map(run => run.id)).size === runs.length,
    'SALESFORCE_ROUTINE_WORKFLOW_HISTORY_INCOMPLETE');
  return runs;
}

// Only a terminal, unapproved evidence failure with a skipped apply may
// precede one replacement. The two native IDs remain linked across restarts.
export function verifyEvidenceReplacement({ runs, decision, jobs, reviews, pending, receipt, chain, saved }) {
  const matches = runs.filter(row => row.display_title === decision.title).sort((a, b) => a.id - b.id);
  check(matches.length === 2, 'SALESFORCE_ROUTINE_RUN_AMBIGUOUS');
  const [original, successor] = matches.map(row => exactRoutineRun([row], decision));
  const complete = (name, conclusion) => jobs.some(job => job.name === name && job.run_id === original.id
    && job.run_attempt === 1 && job.status === 'completed' && job.conclusion === conclusion);
  check(original.status === 'completed' && original.conclusion === 'failure'
    && original.id < successor.id && original.head_sha === successor.head_sha
    && Date.parse(original.updated_at) <= Date.parse(successor.created_at)
    && jobs.length === 3 && complete('preflight', 'success') && complete('sandbox-evidence', 'failure')
    && complete('production', 'skipped') && reviews.length === 0 && pending.length === 0
    && receipt && chain.includes(receipt), 'SALESFORCE_ROUTINE_REPLACEMENT_UNVERIFIED');
  const proof = { originalRunId: original.id, replacementRunId: successor.id, sandboxReceiptId: receipt.id };
  const index = chain.indexOf(receipt);
  const prefix = chain.slice(0, index + 1);
  check(!pendingOperations(prefix).length && !prefix.some(row => row.payload.data.stage === 'production'),
    'SALESFORCE_ROUTINE_REPLACEMENT_UNVERIFIED');
  if (saved !== undefined) {
    check(canonical(saved) === canonical(proof), 'SALESFORCE_ROUTINE_REPLACEMENT_CHANGED');
  }
  // Initial admission requires a pristine sandbox tip. Only a previously
  // linked successor may subsequently be followed across Production writes.
  if (index < chain.length - 1) {
    check(saved && ['in_progress', 'completed'].includes(successor.status)
      && chain.slice(index + 1).every(({ payload: { event, data } }) =>
        event === 'salesforce.checkpoint' && data.stage === 'production'
        && ['validation', 'deployment'].includes(data.operation) && data.productionRunId === successor.id
        && data.fingerprint === receipt.payload.data.fingerprint),
    'SALESFORCE_ROUTINE_REPLACEMENT_UNVERIFIED');
  }
  return proof;
}

async function productionRun({ github, runs, decision, receipt, chain, scope, directory, mode }) {
  const matches = runs.filter(row => row.display_title === decision.title).sort((a, b) => a.id - b.id);
  const file = join(directory, scope.manifestHash + '-replacement.json');
  if (matches.length <= 1 && !existsSync(file)) return exactRoutineRun(matches, decision);
  check(matches.length === 2, 'SALESFORCE_ROUTINE_RUN_AMBIGUOUS');
  const [original, successor] = matches;
  const path = repo + '/actions/runs/' + original.id;
  const saved = existsSync(file) ? readJson(file) : undefined;
  const proof = verifyEvidenceReplacement({ runs: matches, decision, receipt, chain, saved,
    jobs: github.read(path + '/attempts/1/jobs?per_page=100').jobs,
    reviews: github.read(path + '/approvals'), pending: github.read(path + '/pending_deployments') });
  await assertFrozenWorkflow({ github, controllerSha: scope.controllerSha, dispatcherSha: original.head_sha, path: salesforceMetadataWorkflow });
  if (saved === undefined && mode === 'prepare') {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(proof) + '\n', { flag: 'wx', mode: 0o600, flush: true });
  }
  return successor;
}

function savedIntent(directory, request) {
  const key = request.recoveryRunId ? 'sandbox-recovery' : request.phase;
  const file = join(directory, request.manifestHash + '-' + key + '.json');
  if (existsSync(file)) {
    const { submittedAt, ...saved } = readJson(file);
    check(canonical(saved) === canonical(request) && Number.isFinite(Date.parse(submittedAt)),
      'SALESFORCE_ROUTINE_DISPATCH_INTENT_CHANGED');
    return { submittedAt, file };
  }
  return { file };
}

async function verifyDispatch({ github, scope, receipt, active }) {
  const branch = github.read(repo + '/branches/main');
  const current = await readActiveHandover({ get: github.read });
  check(branch.protected === true && current?.deploymentId === active.deploymentId
    && current.controllerSha === (scope.executorControllerSha || scope.controllerSha), 'SALESFORCE_ROUTINE_CONTROLLER_CHANGED');
  await assertFrozenWorkflow({ github, controllerSha: current.controllerSha, dispatcherSha: branch.commit.sha, path: salesforceMetadataWorkflow });
  const ref = github.read(repo + '/git/ref/heads/codex/fcos-salesforce-review/' + scope.candidateSha);
  check(ref.ref === 'refs/heads/codex/fcos-salesforce-review/' + scope.candidateSha
    && ref.object?.type === 'commit' && ref.object.sha === scope.candidateSha, 'SALESFORCE_ROUTINE_REVIEW_REF_CHANGED');
  const mirrorRepo = '/repos/' + publication.repository;
  const mirror = github.read(mirrorRepo + '/pulls/' + scope.priorMirror.pullRequest);
  check(mirror.base.repo.id === publication.repositoryId && mirror.head.repo.id === publication.repositoryId
    && mirror.draft && mirror.state === 'open' && mirror.head.sha === (receipt?.payload.data.mirror.commit ?? scope.priorMirror.commit),
  'SALESFORCE_ROUTINE_MIRROR_CHANGED');
  const live = await fetch(targets().origin + '/app-version.json', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) });
  check(live.ok && (await live.json()).commit === scope.liveAppSha, 'SALESFORCE_ROUTINE_LIVE_APP_CHANGED');
}

async function prepare({ mode, manifest, candidate }) {
  const { github, intentDirectory } = ownerGitHub();
  const active = await readActiveHandover({ get: github.read });
  const manifestHash = digest(manifest);
  const original = { ...manifest, manifestHash };
  const isNomBBridge = isNomBBridgeOriginal(original);
  check(manifest.releaseId !== nomBBridgeRecovery.releaseId || isNomBBridge, 'SALESFORCE_NOM_B_BRIDGE_ORIGINAL_MANIFEST_CHANGED');
  check(!isNomBBridge || active?.controllerSha && active.controllerSha !== manifest.controllerSha,
    'SALESFORCE_NOM_B_BRIDGE_RECOVERY_CONTROLLER_REQUIRED');
  const recovery = isNomBBridge ? {
    anchor: nomBBridgeRecovery, assertJournal: assertNomBBridgeJournal, assertNative: assertNomBBridgeNativeOriginal,
  } : isInvoiceTriggerOriginal(original) && active?.controllerSha && active.controllerSha !== manifest.controllerSha ? {
    anchor: invoiceTriggerRecovery, assertJournal: assertInvoiceTriggerJournal, assertNative: assertInvoiceTriggerNativeOriginal,
  } : null;
  const scope = { ...verifySalesforceMetadataReleasePlan({ manifest, manifestHash,
    activeController: recovery ? manifest.controllerSha : active?.controllerSha, candidateSha: manifest.candidateSha }),
    ...(recovery && { executorControllerSha: active.controllerSha }) };
  const reviewed = loadRoutineSalesforceMetadataCandidate({ cwd: candidate, binding: scope });
  if (isNomBBridge) withNomBBridgeNativeReadback(reviewed, scope);
  check(!scope.sandboxPreflightOnly, 'SALESFORCE_ROUTINE_SANDBOX_PREFLIGHT_REQUIRES_EXPLICIT_NATIVE_DISPATCH');
  check(!scope.nomBSchemaSandbox, 'SALESFORCE_NOM_B_SCHEMA_REQUIRES_SANDBOX_DISPATCH');

  // The hosted Production evidence step rechecks each immutable sandbox job and
  // current inventory. This command only selects evidence and submits workflow runs.
  const sourceScope = scope.adoptedSandbox ? { ...scope, ...scope.adoptedSandbox } : scope;
  check(!sourceScope.failedProductionRunId || sourceScope.retiredProductionRunId, 'SALESFORCE_ROUTINE_SPECIALIZED_RECOVERY_REQUIRED');
  if (sourceScope.retiredProductionRunId) await verifyRetiredSalesforceProduction(github, sourceScope);
  const ownJournal = journal(github, scope);
  const sourceJournal = sourceScope === scope ? ownJournal : journal(github, sourceScope);
  const deadline = Date.now() + 30 * 60000;
  let priorProgress;
  while (true) {
    const chain = await ownJournal.read();
    const final = chain.at(-1);
    if (final?.payload.event === 'release.complete') {
      return { status: 'production_verified', runId: final.payload.data.runId, receiptId: final.id };
    }
    const original = sourceJournal === ownJournal ? chain : await sourceJournal.read();
    let receipt = routineSandboxReceipt({ chain: original, scope });
    const runs = currentRuns(github);
    if (scope.adoptedSandbox) {
      check(receipt?.id === scope.adoptedSandbox.sandboxReceiptId && receipt === original.at(-1),
        'SALESFORCE_ROUTINE_ORIGINAL_SANDBOX_REQUIRED');
      if (sourceScope.originalProductionCheckSince) {
        const originalDecision = salesforceMetadataDecision({ phase: 'production', manifestHash: sourceScope.manifestHash,
          sandboxReceiptId: sourceScope.sandboxReceiptId });
        check(receipt.payload.data.runId === sourceScope.sandboxRunId && !exactRoutineRun(runs, originalDecision),
          'SALESFORCE_METADATA_ORIGINAL_PRODUCTION_RUN_PRESENT_OR_UNVERIFIED');
      }
    }
    const sandboxDecision = salesforceMetadataDecision({ phase: 'sandbox', manifestHash: sourceScope.manifestHash, sandboxReceiptId: null });
    const eligibleRuns = recovery ? runs.filter(row => row.id !== recovery.anchor.runId) : runs;
    if (recovery) {
      recovery.assertJournal(chain, scope);
      const path = repo + '/actions/runs/' + recovery.anchor.runId;
      recovery.assertNative({ run: github.read(path), jobs: github.read(path + '/attempts/1/jobs?per_page=100').jobs,
        reviews: github.read(path + '/approvals'), pending: github.read(path + '/pending_deployments'),
        workflow: salesforceMetadataWorkflow, title: sandboxDecision.title });
      await assertFrozenWorkflow({ github, controllerSha: recovery.anchor.controllerSha,
        dispatcherSha: recovery.anchor.dispatcherSha, path: salesforceMetadataWorkflow });
    }
    const sandbox = exactRoutineRun(eligibleRuns, sandboxDecision);
    if (receipt) {
      check(sandbox?.id === receipt.payload.data.runId && receipt.payload.data.controllerSha === sourceScope.controllerSha,
        'SALESFORCE_ROUTINE_SANDBOX_RUN_IDENTITY_MISMATCH');
      if (sandbox.status !== 'completed' || sandbox.conclusion !== 'success') receipt = null;
    }
    const phase = receipt ? 'production' : 'sandbox';
    const sandboxReceiptId = receipt?.id ?? null;
    const decision = salesforceMetadataDecision({ phase, manifestHash, sandboxReceiptId });
    const run = receipt ? await productionRun({ github, runs, decision, receipt, chain, scope, directory: intentDirectory, mode })
      : sandbox;
    if (run) {
      await assertFrozenWorkflow({ github, controllerSha: scope.executorControllerSha || scope.controllerSha, dispatcherSha: run.head_sha, path: salesforceMetadataWorkflow });
      if (phase === 'production' && run.status === 'waiting') {
        const path = repo + '/actions/runs/' + run.id;
        return { ...routineProductionGate({ run, jobs: github.read(path + '/attempts/1/jobs?per_page=100').jobs,
          deployments: github.read(path + '/pending_deployments'), reviews: github.read(path + '/approvals'), decision }),
        manifestHash, sandboxReceiptId };
      }
      if (run.status === 'completed' && run.conclusion !== 'success') {
        return { status: 'original_run_requires_reconciliation', runId: run.id, phase, conclusion: run.conclusion };
      }
      const progress = { status: 'original_run_pending', runId: run.id, phase, nativeStatus: run.status };
      if (mode === 'status' || Date.now() >= deadline || run.status === 'waiting') return progress;
      if (canonical(progress) !== priorProgress) {
        priorProgress = canonical(progress);
        console.error(priorProgress);
      }
    } else {
      const recoveryDispatch = recovery && phase === 'sandbox';
      const request = { phase, manifestHash, candidateSha: scope.candidateSha, controllerSha: scope.controllerSha, sandboxReceiptId,
        ...(recoveryDispatch && { recoveryRunId: recovery.anchor.runId, executorControllerSha: scope.executorControllerSha }) };
      const intent = savedIntent(intentDirectory, request);
      if (intent.submittedAt) {
        if (mode === 'status' || Date.now() - Date.parse(intent.submittedAt) > 60000) {
          return { status: 'dispatch_pending_original_readback', ...request };
        }
        await delay(10000);
        continue;
      }
      check(receipt ? !pendingOperations(chain).length && !chain.some(row => row.payload.data.stage === 'production')
        : recoveryDispatch ? isNomBBridge ? isOriginalNomBBridgePendingChain(chain)
          : chain.at(-1)?.id === recovery.anchor.pendingId : chain.length === 0,
        'SALESFORCE_ROUTINE_ORIGINAL_RUN_REQUIRED');
      await verifyDispatch({ github, scope, receipt, active });
      if (mode === 'status') return { status: 'ready_to_prepare', ...request };
      const latestRuns = currentRuns(github).filter(row => !recoveryDispatch || row.id !== recovery.anchor.runId);
      if (exactRoutineRun(latestRuns, decision)) continue;

      mkdirSync(intentDirectory, { recursive: true, mode: 0o700 });
      writeFileSync(intent.file, JSON.stringify({ ...request, submittedAt: new Date().toISOString() }) + '\n',
        { flag: 'wx', mode: 0o600, flush: true });
      try {
        github.dispatch({ phase, manifest_hash: manifestHash, candidate_sha: scope.candidateSha,
          manifest_json: JSON.stringify(manifest), ...(receipt && { sandbox_receipt: String(receipt.id) }) });
      } catch {
        // A lost acknowledgement is resolved only through the original run.
      }
    }
    await delay(20000);
  }
}

async function main([mode, manifestFile, candidate, ...extra]) {
  check(['status', 'prepare'].includes(mode) && manifestFile && candidate && !extra.length,
    'Usage: node scripts/prepare-salesforce-release.mjs <status|prepare> <release-manifest.json> <clean-candidate-checkout>');
  const manifest = readJson(resolve(manifestFile));
  console.log(JSON.stringify(await prepare({ mode, manifest, candidate: resolve(candidate) })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.code && /^(?:SALESFORCE|HANDOVER|JOURNAL)_[A-Z0-9_]+$/u.test(error.code) ? error.code :
      error.code?.startsWith('Usage:') ? error.code : 'SALESFORCE_ROUTINE_PREPARE_STOPPED');
    process.exitCode = 1;
  });
}
