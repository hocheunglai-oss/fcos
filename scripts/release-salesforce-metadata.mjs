import { stagePackage, stageMembers, checkBuyerApp, prepareBuyerPackages } from './lib/rapid-release/buyer-invoice-assignment.mjs';
import { isBuyerAssignment } from './lib/salesforce-invoice-app-placement.mjs';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FCOS_CONNECTION_POLICY, fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { assertReviewedInputsUnchanged, cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { assertReviewedJobReport, assertReviewedMirror, reviewedCheckpointInventory, verifyReviewedOrgInventory } from './lib/salesforce-reviewed-release.mjs';
import { assertSharedMirrorHead, executeSharedMirror, preflightSharedMirrorPublication } from './sync-salesforce-shared-repository.mjs';
import { applyExactReviewedMetadata, sameReviewedComponents } from './lib/rapid-release/exact-reviewed-metadata-operations.mjs';
import { attestNomBFixtureNativeValidation, nomBFixtureDeveeValidation, verifyNomBFixtureAdoptionScope } from './lib/rapid-release/nom-b-fixture-devee-adoption.mjs';
import { digest, git, isDigest, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { isOriginalNomBOAuthRelease, verifyOriginalNomBOAuthRun } from './lib/rapid-release/outlook-nom-b-oauth-journal-recovery.mjs';
import { isMayshenOriginal, assertMayshenOriginalRun } from './lib/rapid-release/mayshen-original-journal.mjs';
import { isNomBBridgeOriginal, nomBBridgeRecovery as nomBBridgeAnchor, verifyNomBBridgeOriginal, withNomBBridgeNativeReadback, refuseNomBBridgeDeveeResubmit } from './lib/rapid-release/nom-b-bridge-devee-recovery.mjs';
import { isInvoiceTriggerOriginal, verifyInvoiceTriggerOriginal, withInvoiceTriggerNativeReadback, refuseInvoiceTriggerDeveeResubmit } from './lib/rapid-release/invoice-trigger-devee-recovery.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { assertFrozenWorkflow, githubClient, nativeWorkflowPath } from './lib/rapid-release/providers.mjs';
import { githubRequestDiagnostic } from './lib/rapid-release/github-request-diagnostic.mjs';
import { verifyProformaDateDeveeGithub } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { publishSalesforceMetadataMirror } from './lib/rapid-release/salesforce-metadata-release-mirror.mjs';
import { readSalesforceMetadataEvidenceOwner, salesforceMetadataDecision, salesforceMetadataWorkflow, verifyRetiredSalesforceProduction, withSalesforceMetadataReleaseOwner } from
  './lib/rapid-release/salesforce-metadata-release-owner.mjs';
import { assertNomBSchemaSandboxPhase, assertOriginalSalesforceProductionAbsent, assertSalesforceSandboxAvailable, loadRoutineSalesforceMetadataCandidate, salesforceSandboxEvidenceProof, verifySalesforceMetadataReleasePlan } from
  './lib/rapid-release/salesforce-metadata-release-plan.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { admitNomBQatContinuationCheckpoint, executeNomBQatContinuation, readNomBQatOriginal } from './lib/rapid-release/outlook-nom-b-qat-continuation-hosted.mjs';
import { executeNomBSchemaSandboxHosted } from './lib/rapid-release/outlook-nom-b-schema-sandbox-hosted.mjs';
import { isOriginalNomBSchemaRelease, nomBRecoveryPredecessor, verifyNomBRecoveryPredecessor, verifyOriginalNomBSchemaRun } from './lib/rapid-release/outlook-nom-b-schema-recovery.mjs';
import { readNomBProductionPrerequisites, runNomBProductionHosted } from './lib/rapid-release/outlook-nom-b-production-hosted.mjs';
import { verifyNomBProductionFilingOff } from './lib/rapid-release/outlook-nom-b-production-pilot-proof.mjs';
import { nomBOAuthPortClearanceSource } from './lib/rapid-release/routine-reporter-scope.mjs';
import { NOM_B_REPAIRED_SCHEMA } from './lib/rapid-release/outlook-nom-b-schema-sandbox-plan.mjs';
import { matchesHistoricalRoutineSalesforceReport, normalizeRoutineSalesforceReport } from
  './lib/rapid-release/salesforce-native-report-proof.mjs';

const botId = 41898282;
const repo = '/repos/' + targets().repository;
const policy = FCOS_CONNECTION_POLICY.providers.find(provider => provider.id === 'salesforce');
const { publication } = policy;
const owner = user => user?.id === 265701760 && user.login === targets().account;
// Deliberately outside the signed report payload. GitHub records the whole
// apply step independently, including runner overhead and receipt readback.
function recordTiming(stage, operation, elapsedMs) {
  console.error(JSON.stringify({ event: 'salesforce.timing', stage, operation, elapsedMs: Math.round(elapsedMs) }));
}

const id = value => Number.isSafeInteger(value) && value > 0;
const jobId = value => /^0Af[A-Za-z0-9]{15}$/u.test(value || '');

function readInputs(env, cwd) {
  const { FCOS_METADATA_MANIFEST: raw, FCOS_METADATA_MANIFEST_HASH: manifestHash,
    FCOS_METADATA_PHASE: phase, FCOS_METADATA_CANDIDATE_SHA: candidateSha } = env;
  const receipt = env.FCOS_METADATA_SANDBOX_RECEIPT;
  const sandboxReceiptId = receipt ? Number(receipt) : null;
  check(typeof raw === 'string' && raw.length < 16384 && isSha(candidateSha)
    && (receipt === '' || receipt === undefined || String(sandboxReceiptId) === receipt), 'SALESFORCE_METADATA_RELEASE_INPUTS_REQUIRED');
  const manifest = JSON.parse(raw);
  const activeController = git(cwd, ['rev-parse', 'HEAD']);
  const original = { ...manifest, manifestHash, candidateSha };
  const nomBRecovery = isOriginalNomBSchemaRelease(original) && activeController !== manifest.controllerSha;
  const nomBOAuthRecovery = isOriginalNomBOAuthRelease(original) && activeController !== manifest.controllerSha;
  const invoiceTriggerRecovery = isInvoiceTriggerOriginal(original);
  check(!invoiceTriggerRecovery || activeController !== manifest.controllerSha, 'SALESFORCE_INVOICE_TRIGGER_RECOVERY_CONTROLLER_REQUIRED');
  const nomBBridgeRecovery = isNomBBridgeOriginal(original);
  check(manifest.releaseId !== nomBBridgeAnchor.releaseId || nomBBridgeRecovery, 'SALESFORCE_NOM_B_BRIDGE_ORIGINAL_MANIFEST_CHANGED');
  check(!nomBBridgeRecovery || activeController !== manifest.controllerSha, 'SALESFORCE_NOM_B_BRIDGE_RECOVERY_CONTROLLER_REQUIRED');
  const anchored = isMayshenOriginal(original) || nomBRecovery || nomBOAuthRecovery || invoiceTriggerRecovery || nomBBridgeRecovery;
  if (anchored && activeController !== manifest.controllerSha) {
    // Only a descendant of the frozen original may recover its journal.
    execFileSync('git', ['merge-base', '--is-ancestor', manifest.controllerSha, activeController], { cwd, stdio: 'ignore' });
  }
  const binding = verifySalesforceMetadataReleasePlan({ manifest, manifestHash,
    activeController: anchored ? manifest.controllerSha : activeController, candidateSha });
  check(!binding.adoptedSandbox || (phase === 'production' && sandboxReceiptId === binding.adoptedSandbox.sandboxReceiptId),
    'SALESFORCE_METADATA_RELEASE_RECOVERY_PHASE_CHANGED');
  check(!binding.sandboxPreflightOnly || (phase === 'sandbox' && sandboxReceiptId === null),
    'SALESFORCE_METADATA_SANDBOX_PREFLIGHT_SCOPE_REQUIRED');
  assertNomBSchemaSandboxPhase(binding, phase, sandboxReceiptId);
  const decision = salesforceMetadataDecision({ phase, manifestHash, sandboxReceiptId });
  return { ...binding, phase, sandboxReceiptId, decision, ...(nomBRecovery && { nomBRecovery }), ...(nomBOAuthRecovery && { nomBOAuthRecovery }),
    ...(anchored && activeController !== binding.controllerSha ? { executorControllerSha: activeController } : {}),
    ...(invoiceTriggerRecovery && { invoiceTriggerRecovery: true, recoveryRunId: Number(env.GITHUB_RUN_ID) }),
    ...(nomBBridgeRecovery && { nomBBridgeRecovery: true, recoveryRunId: Number(env.GITHUB_RUN_ID) }) };
}

function setupCandidate({ cwd, scope }) {
  const candidate = resolve(cwd, '../candidate');
  const reviewed = loadRoutineSalesforceMetadataCandidate({ cwd: candidate, binding: scope });
  if (scope.nomBBridgeRecovery) return { candidate, plan: withNomBBridgeNativeReadback(reviewed, scope) };
  return { candidate, plan: scope.invoiceTriggerRecovery ? withInvoiceTriggerNativeReadback(reviewed, scope) : reviewed };
}

async function assertCandidateRef(github, candidateSha) {
  const route = repo + '/git/ref/heads/codex/fcos-salesforce-review/' + candidateSha;
  const ref = await github.read(route);
  check(ref.ref === 'refs/heads/codex/fcos-salesforce-review/' + candidateSha && ref.object?.type === 'commit'
    && ref.object.sha === candidateSha, 'SALESFORCE_METADATA_RELEASE_REVIEW_REF_CHANGED');
}

async function assertLive(scope) {
  // The closed OAuth checkpoint retains the original manifest and native jobs.
  // Its successor must run against the exact approved Port Clearance baseline.
  if (scope.nomBOAuthRecovery) {
    return verifyNomBProductionFilingOff(nomBOAuthPortClearanceSource.sha);
  }
  const live = await fetch(targets().origin + '/app-version.json', {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000),
  });
  check(live.ok && (await live.json()).commit === scope.liveAppSha, 'SALESFORCE_METADATA_RELEASE_LIVE_BASELINE_CHANGED');
}

const journalFor = (github, scope) => new DeploymentJournal({ github, releaseId: scope.releaseId,
  manifestHash: scope.manifestHash, actorIds: [botId], otherReleaseActorIds: [265701760, botId] });

const repairedNomBSchema = scope => scope.nomBSchemaSandbox?.bridgeSourceSha === NOM_B_REPAIRED_SCHEMA.candidateSha;

async function readNomBRecoveryPredecessor(github) {
  const original = nomBRecoveryPredecessor.originalScope;
  const originalGithub = { candidateSha: original.candidateSha, read: github.read, pages: github.pages };
  const scope = { ...original, phase: 'sandbox', sandboxReceiptId: null,
    nomBSchemaSandbox: { convertedBootstrapSha256: original.packageSha256 } };
  const chain = await journalFor(originalGithub, scope).read();
  return verifyNomBRecoveryPredecessor({ github: originalGithub, scope, chain, workflow: salesforceMetadataWorkflow });
}

async function readSandbox(github, scope, chain, source) {
  const record = chain.find(row => row.id === scope.sandboxReceiptId);
  const { data, event } = record?.payload || {};
  check(event === 'release.waiting' && record.creator?.id === botId && record.sha === scope.candidateSha
    && record.environment === 'fcos-release-journal-v1' && data?.state === 'salesforce_metadata_awaiting_production'
    && data.fingerprint === scope.reviewedFingerprint && data.controllerSha === scope.controllerSha
    && data.candidateSha === scope.candidateSha && id(data.runId) && isDigest(data.ownerDigest)
    && data.mirror?.pullRequest === scope.priorMirror.pullRequest && isSha(data.mirror?.commit)
    && data.mirror.commit !== scope.priorMirror.commit && isSha(data.dispatcherSha),
  'SALESFORCE_METADATA_RELEASE_SANDBOX_RECEIPT_REQUIRED');
  const route = repo + '/actions/runs/' + data.runId;
  const [run, jobs, reviews] = await Promise.all([
    github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'), github.read(route + '/approvals'),
  ]);
  const decision = salesforceMetadataDecision({ phase: 'sandbox', manifestHash: scope.manifestHash, sandboxReceiptId: null });
  check(run.id === data.runId && run.repository?.id === 1278654816 && run.head_sha === data.dispatcherSha
    && run.head_branch === 'main' && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && nativeWorkflowPath(run) === salesforceMetadataWorkflow && run.display_title === decision.title
    && run.status === 'completed' && run.conclusion === 'success' && owner(run.actor) && owner(run.triggering_actor)
    && jobs.jobs.some(job => job.name === 'sandbox' && job.run_id === run.id && job.run_attempt === 1
      && job.status === 'completed' && job.conclusion === 'success'),
  'SALESFORCE_METADATA_RELEASE_SANDBOX_RUN_CHANGED');
  check(reviews.length === 0 && data.environment === decision.environment, 'SALESFORCE_METADATA_RELEASE_SANDBOX_REVIEW_CHANGED');
  if (scope.executorControllerSha) check(data.executorControllerSha === scope.executorControllerSha, 'SALESFORCE_METADATA_RELEASE_MAYSHEN_EXECUTOR_CHANGED');
  await assertFrozenWorkflow({ github, controllerSha: scope.executorControllerSha || scope.controllerSha, dispatcherSha: data.dispatcherSha, path: salesforceMetadataWorkflow });
  const operations = chain.slice(1, chain.indexOf(record)).map(row => row.payload);
  const stageOrder = {};
  for (const [stage, result] of [['devee', data.devee], ['qat', data.qat]]) {
    const after = reviewedCheckpointInventory(source.plan, { deployment: { status: 'Succeeded' } }, stage);
    check(jobId(result?.validationJob) && jobId(result.deploymentJob) && result.validationJob !== result.deploymentJob
      && result.inventoryDigest === after.inventoryHash && result.packageSha256 === stagePackage(scope, stage),
    'SALESFORCE_METADATA_RELEASE_SANDBOX_PROVIDER_JOBS_REQUIRED');
    const resolveJob = operation => operations.findLast(item => item.event === 'salesforce.checkpoint'
      && item.data.stage === stage && item.data.operation === operation);
    const validatedRow = resolveJob('validation'), deployedRow = resolveJob('deployment');
    const validated = validatedRow?.data, deployed = deployedRow?.data;
    stageOrder[stage] = { validation: validatedRow?.sequence, deployment: deployedRow?.sequence };
    check(validated?.outcome === 'resolved' && !validated.validationTerminal && validated.job?.id === result.validationJob
      && validated.job.packageSha256 === result.packageSha256
      && deployed?.outcome === 'resolved' && deployed.job?.id === result.deploymentJob
      && deployed.job.validationId === result.validationJob, 'SALESFORCE_METADATA_RELEASE_SANDBOX_JOURNAL_CHANGED');
  }
  const mirror = operations.findLast(item => item.event === 'salesforce.checkpoint'
    && item.data.stage === 'shared_mirror' && item.data.operation === 'publication');
  check(mirror?.data.outcome === 'resolved' && mirror.data.mirror?.commit === data.mirror.commit
    && mirror.data.mirror.pullRequest === data.mirror.pullRequest
    && stageOrder.devee.validation < stageOrder.devee.deployment
    && stageOrder.devee.deployment < mirror.sequence && mirror.sequence < stageOrder.qat.validation
    && stageOrder.qat.validation < stageOrder.qat.deployment
    && !pendingOperations(chain.slice(0, chain.indexOf(record) + 1)).length, 'SALESFORCE_METADATA_RELEASE_SANDBOX_MIRROR_CHANGED');
  return data;
}

async function readProductionSandbox(github, scope, chain, source) {
  const records = await github.pages(repo + '/deployments?environment=fcos-release-journal-v1&sha=' + scope.candidateSha + '&per_page=100');
  assertSalesforceSandboxAvailable(records, scope);
  const recovery = scope.adoptedSandbox;
  if (!recovery) return readSandbox(github, scope, chain, source);
  if (recovery.retiredProductionRunId) await verifyRetiredSalesforceProduction(github, recovery);
  const legacyScope = { ...scope, releaseId: recovery.releaseId, manifestHash: recovery.manifestHash,
    controllerSha: recovery.controllerSha };
  const originalJournal = journalFor(github, legacyScope);
  if (!recovery.failedProductionRunId) {
    const original = await originalJournal.read();
    check(original.at(-1)?.id === recovery.sandboxReceiptId && original.at(-1).payload.event === 'release.waiting'
      && !pendingOperations(original).length && original.every(row => row.payload.data.stage !== 'production'),
    'SALESFORCE_METADATA_RELEASE_RECOVERY_ORIGINAL_CHANGED');
    const sandbox = await readSandbox(github, legacyScope, original, source);
    if (recovery.originalProductionCheckSince) {
      check(sandbox.runId === recovery.sandboxRunId, 'SALESFORCE_METADATA_RELEASE_RECOVERY_ORIGINAL_CHANGED');
      const originalDecision = salesforceMetadataDecision({ phase: 'production', manifestHash: recovery.manifestHash,
        sandboxReceiptId: recovery.sandboxReceiptId });
      const query = new URLSearchParams({ branch: 'main', event: 'workflow_dispatch', per_page: '100',
        created: '>=' + recovery.originalProductionCheckSince });
      const workflow = salesforceMetadataWorkflow.split('/').at(-1);
      const history = await github.read(repo + '/actions/workflows/' + workflow + '/runs?' + query);
      assertOriginalSalesforceProductionAbsent(history, originalDecision.title);
    }
    return sandbox;
  }
  const [original, failedRun, reviews] = await Promise.all([
    originalJournal.read(), github.read(repo + '/actions/runs/' + recovery.failedProductionRunId),
    github.read(repo + '/actions/runs/' + recovery.failedProductionRunId + '/approvals'),
  ]);
  const previous = salesforceMetadataDecision({ phase: 'production', manifestHash: recovery.manifestHash,
    sandboxReceiptId: recovery.sandboxReceiptId });
  const sandboxRecord = original.at(-1);
  const accepted = reviews.filter(review => review.environments?.some(environment =>
    environment.id === 23178773471 && environment.name === previous.environment));
  check(sandboxRecord?.id === recovery.sandboxReceiptId && sandboxRecord.payload.event === 'release.waiting'
    && sandboxRecord.payload.data.runId === recovery.sandboxRunId && !pendingOperations(original).length
    && original.every(row => row.payload.data.stage !== 'production')
    && failedRun.id === recovery.failedProductionRunId && failedRun.repository?.id === 1278654816
    && failedRun.head_branch === 'main' && failedRun.event === 'workflow_dispatch' && failedRun.run_attempt === 1
    && failedRun.status === 'completed' && failedRun.conclusion === 'failure' && failedRun.display_title === previous.title
    && nativeWorkflowPath(failedRun) === salesforceMetadataWorkflow && owner(failedRun.actor) && owner(failedRun.triggering_actor)
    && accepted.length === 1 && accepted[0].state === 'approved' && owner(accepted[0].user)
    && accepted[0].comment === previous.comment,
  'SALESFORCE_METADATA_RELEASE_RECOVERY_ORIGINAL_CHANGED');
  await assertFrozenWorkflow({ github, controllerSha: recovery.controllerSha, dispatcherSha: failedRun.head_sha,
    path: salesforceMetadataWorkflow });
  return readSandbox(github, legacyScope, original, source);
}

async function assertRoutineExecutorRecovery({ github, scope, chain }) {
  if (!scope.executorControllerSha) return;
  const proof = { github, scope, chain, workflow: salesforceMetadataWorkflow };
  if (scope.nomBBridgeRecovery) {
    await verifyNomBBridgeOriginal({ ...proof, runId: scope.recoveryRunId });
  } else if (scope.invoiceTriggerRecovery) {
    await verifyInvoiceTriggerOriginal({ ...proof, runId: scope.recoveryRunId });
  } else if (scope.nomBOAuthRecovery) {
    await verifyOriginalNomBOAuthRun({ ...proof, requireClosure: true });
  } else {
    await assertMayshenOriginalRun({ ...proof, requireClosure: true });
  }
}

function reviewStageChain(journal, chain, scope) {
  const first = chain[0];
  if (first) check(first.payload.event === 'release.prepared' && first.payload.data.fingerprint === scope.reviewedFingerprint
    && first.payload.data.controllerSha === scope.controllerSha && first.payload.data.candidateSha === scope.candidateSha,
  'SALESFORCE_METADATA_RELEASE_JOURNAL_CHANGED');
  check(chain.every(({ payload: { event, data } }) =>
    event === 'release.prepared' || event === 'release.waiting' || event === 'release.complete'
    || event === 'salesforce.checkpoint' && data.fingerprint === scope.reviewedFingerprint
      && (['devee', 'qat', 'production'].includes(data.stage) && ['validation', 'deployment'].includes(data.operation)
        || data.stage === 'shared_mirror' && data.operation === 'publication')),
  'SALESFORCE_METADATA_RELEASE_JOURNAL_CHANGED');
  check(!chain.some(row => row.payload.event === 'release.complete'
    || scope.phase === 'sandbox' && (row.payload.event === 'release.waiting' || row.payload.data.stage === 'production')),
  'SALESFORCE_METADATA_RELEASE_ALREADY_COMPLETE');
  check(pendingOperations(chain).every(({ data }) => data.stage === 'shared_mirror' || data.job?.id),
    'SALESFORCE_METADATA_RELEASE_UNOBSERVED_SUBMISSION');
  return journal.assertNoUnresolvedOtherRelease();
}

async function appendReviewedResult(journal, event, data) {
  const observed = await journal.read();
  const result = records => records.find(row => row.payload.event === event && digest(row.payload.data) === digest(data));
  if (result(observed)) return result(observed);
  try {
    return await journal.append(event, data, { expectedPreviousHash: observed.at(-1)?.payload.recordHash || null });
  } catch (error) {
    const original = result(await journal.read());
    if (original) return original;
    throw error;
  }
}

function reviewedReleaseReadbacks({ provider, plan, candidate, scope }) {
  const unchanged = () => {
    check(git(candidate, ['rev-parse', 'HEAD']) === scope.candidateSha, 'SALESFORCE_METADATA_RELEASE_CANDIDATE_CHANGED');
    assertReviewedInputsUnchanged(plan, { cwd: candidate, policy });
  };
  const inventory = async (stage, installed) => {
    const environment = fcosSalesforceEnvironment(stage);
    // Native inventory verifies the pinned identity both before and after retrieval.
    const expected = reviewedCheckpointInventory(plan, installed ? { deployment: { status: 'Succeeded' } } : {}, stage);
    const inventory = await verifyReviewedOrgInventory({ provider, environment, plan, expected });
    await checkBuyerApp(provider, environment, plan, installed);
    return inventory;
  };
  const mirrorRoot = join(candidate, publication.sourceRoot);
  const proofResolver = deployment => actual => {
    check(actual.sourceTreeHash === scope.ownedSourceSha256, 'SALESFORCE_METADATA_RELEASE_MIRROR_SOURCE_CHANGED');
    return { sourceTreeHash: scope.ownedSourceSha256, releaseMode: plan.binding.releaseMode, deploymentJobId: deployment };
  };
  const checkMirror = (head, deployment) => assertReviewedMirror(executeSharedMirror({
    mode: 'check', metadataRoot: mirrorRoot, proofResolver: proofResolver(deployment), assertPublicationCurrent: unchanged,
    expectedHead: { commit: head, pullRequest: scope.priorMirror.pullRequest },
  }), plan, policy, deployment);
  return { unchanged, inventory, mirrorRoot, proofResolver, checkMirror };
}

// The Salesforce CLI provider is synchronous. Separate workers let the two
// independent org reads overlap without giving workers GitHub or database secrets.
async function readSandboxStage({ candidate, plan, stage, installed, receipt, historical, nomBSandbox }) {
  check(['devee', 'qat'].includes(stage), 'SALESFORCE_METADATA_RELEASE_READ_SCOPE_CHANGED');
  const environment = fcosSalesforceEnvironment(stage);
  const provider = cliSalesforceProvider({ cwd: candidate, policy, commandEnvironment: process.env });
  const expected = reviewedCheckpointInventory(plan, installed ? { deployment: { status: 'Succeeded' } } : {}, stage);
  await verifyReviewedOrgInventory({ provider, environment, plan, expected });
  await checkBuyerApp(provider, environment, plan, installed);
  if (nomBSandbox) {
    const proof = nomBSandbox[stage];
    const testPlan = stage === 'devee'
      ? { level: 'RunSpecifiedTests', tests: ['InvoiceControllerTest'], minimumTests: 15 }
      : plan.binding.testPlan;
    const expectedComponents = stage === 'devee' ? ['ApexClass:InvoiceControllerTest'] : plan.manifest;
    const validation = normalizeRoutineSalesforceReport(await provider.report(environment, proof.validation));
    const deployment = normalizeRoutineSalesforceReport(await provider.report(environment, proof.deployment));
    assertReviewedJobReport(validation, { environment, jobId: proof.validation, validation: true, testPlan, expectedComponents });
    assertReviewedJobReport(deployment, { environment, jobId: proof.deployment, testPlan, expectedComponents,
      quickValidation: { id: proof.validation, report: validation } });
    for (const report of [validation, deployment]) {
      const components = report.details.componentSuccesses.filter(entry =>
        !(entry.componentType === '' && entry.fullName === 'package.xml'));
      check(components.every(entry => entry.success && !entry.deleted)
        && sameReviewedComponents(components.map(entry => entry.componentType + ':' + entry.fullName), expectedComponents),
      'SALESFORCE_NOM_B_PRODUCTION_SANDBOX_JOB_SCOPE_CHANGED');
    }
  }
  if (receipt) {
    const { validationJob: validationId, deploymentJob: deploymentId } = receipt;
    const [validation, deployment] = await Promise.all([provider.report(environment, validationId), provider.report(environment, deploymentId)]);
    const members = stageMembers(plan, stage);
    const reportScope = report => report.details?.componentSuccesses?.filter(entry =>
      !(entry.componentType === '' && entry.fullName === 'package.xml' && entry.success === true))
      .map(entry => entry.success && !entry.deleted ? entry.componentType + ':' + entry.fullName : '');
    check(sameReviewedComponents(reportScope(validation), members)
      && sameReviewedComponents(reportScope(deployment), members), 'SALESFORCE_METADATA_RELEASE_SANDBOX_SCOPE_CHANGED');
    const scoped = { environment, testPlan: plan.binding.testPlan, expectedComponents: members };
    const validationReport = normalizeRoutineSalesforceReport(validation);
    const valid = assertReviewedJobReport(validationReport, { ...scoped, jobId: validationId, validation: true });
    const applied = assertReviewedJobReport(normalizeRoutineSalesforceReport(deployment),
      { ...scoped, jobId: deploymentId, quickValidation: { id: validationId, report: validationReport } });
    const sameReports = historical
      ? matchesHistoricalRoutineSalesforceReport(validation, receipt.validationReportDigest, { checkOnly: true, components: plan.manifest })
        && matchesHistoricalRoutineSalesforceReport(deployment, receipt.deploymentReportDigest, { checkOnly: false, components: plan.manifest })
      : (valid.reportSha256 === receipt.validationReportDigest || digest(JSON.stringify(validation)) === receipt.validationReportDigest)
        && (applied.reportSha256 === receipt.deploymentReportDigest || digest(JSON.stringify(deployment)) === receipt.deploymentReportDigest);
    check(sameReports, 'SALESFORCE_METADATA_RELEASE_SANDBOX_PROVIDER_RESULT_CHANGED');
  }
}

function sandboxWorker(data, auth) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: data, env: auth, execArgv: [] });
    let result;
    worker.once('message', message => { result = message; });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code === 0 && result === 'verified') resolve();
      else reject(Object.assign(new Error('Salesforce readback failed'), {
        code: result?.code || 'SALESFORCE_METADATA_READ_FAILED_' + data.stage.toUpperCase(),
      }));
    });
  });
}

async function verifyInParallel({ candidate, plan, auth, installed, reports, historical, prepare, nomBSandbox }) {
  const started = performance.now();
  const reads = ['devee', 'qat'].map(stage =>
    sandboxWorker({ candidate, plan, stage, installed, historical, receipt: reports?.[stage], nomBSandbox }, auth));
  // Always drain both reads before removing the short-lived login directory.
  const results = await Promise.allSettled([...reads, Promise.resolve().then(prepare)]);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  recordTiming('sandbox', reports ? 'evidence' : installed ? 'installed' : 'baseline', performance.now() - started);
  return results.at(-1).value;
}

async function verifySandboxForProduction({ env, scope, cwd, source }) {
  check(scope.phase === 'production', 'SALESFORCE_METADATA_RELEASE_EVIDENCE_PHASE_CHANGED');
  const ownership = await readSalesforceMetadataEvidenceOwner({ env, cwd, ...scope });
  const { github } = ownership;
  await Promise.all([assertCandidateRef(github, scope.candidateSha), assertLive(scope)]);
  const journal = journalFor(github, scope);
  const chain = await journal.read();
  if (scope.nomBProduction) return runNomBProductionHosted({ env, cwd, source, ownership, scope, journal,
    evidenceOnly: true, verifyInventories: verifyInParallel });
  await reviewStageChain(journal, chain, scope);
  await assertRoutineExecutorRecovery({ github, scope, chain });
  const sandbox = await readProductionSandbox(github, scope, chain, source);
  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-salesforce-evidence-'));
  try {
    const auth = authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory }, sandboxOnly: true });
    const { candidate, plan } = source;
    const provider = cliSalesforceProvider({ cwd: candidate, policy, commandEnvironment: auth });
    const readbacks = reviewedReleaseReadbacks({ provider, plan, candidate, scope });
    await verifyInParallel({ candidate, plan, auth, installed: true, reports: sandbox, historical: Boolean(scope.adoptedSandbox?.failedProductionRunId && !scope.adoptedSandbox.retiredProductionRunId),
      prepare: () => readbacks.checkMirror(sandbox.mirror.commit, sandbox.devee.deploymentJob) });
    readbacks.unchanged();
    await assertLive(scope);
    return { proof: salesforceSandboxEvidenceProof({ scope, sandbox, ownership }), candidate: scope.candidateSha,
      manifestHash: scope.manifestHash, sandboxReceiptId: scope.sandboxReceiptId, mirror: sandbox.mirror,
      devee: sandbox.devee.deploymentJob, qat: sandbox.qat.deploymentJob };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function executeRelease({ env, scope, cwd, source, ownership }) {
  const { github, runId, dispatcherSha, assertOwner } = ownership;
  const { plan, candidate } = source;
  const journal = journalFor(github, scope);
  await assertCandidateRef(github, scope.candidateSha);
  await assertLive(scope);
  const chain = await journal.read();
  if (scope.nomBProduction) return runNomBProductionHosted({ env, cwd, source, ownership, scope, journal,
    evidenceOnly: false, verifyInventories: verifyInParallel });
  if (scope.nomBQatContinuation) {
    await journal.assertNoUnresolvedOtherRelease();
    return executeNomBQatContinuation({ env, scope, cwd, source, ownership, journal, assertLive });
  }
  if (scope.nomBSchemaSandbox) {
    const predecessor = repairedNomBSchema(scope) ? await readNomBRecoveryPredecessor(github) : null;
    const originalBootstrap = scope.nomBRecovery
      ? await verifyOriginalNomBSchemaRun({ github, scope, chain, workflow: salesforceMetadataWorkflow })
      : null;
    check(originalBootstrap || chain.length === 0, 'SALESFORCE_NOM_B_SCHEMA_ORIGINAL_RUN_REQUIRED');
    await journal.assertNoUnresolvedOtherRelease();
    return executeNomBSchemaSandboxHosted({ env, scope, cwd, source, ownership, journal, assertLive, originalBootstrap, predecessor });
  }
  await reviewStageChain(journal, chain, scope);
  if (scope.sandboxPreflightOnly) {
    check(chain.length === 0, 'SALESFORCE_METADATA_SANDBOX_PREFLIGHT_ALREADY_JOURNALED');
    console.error('SALESFORCE_METADATA_SANDBOX_PREFLIGHT_OWNER_VERIFIED');
  }
  await assertRoutineExecutorRecovery({ github, scope, chain });
  const sandbox = scope.phase === 'production' ? await readProductionSandbox(github, scope, chain, source) : null;
  if (sandbox) check(env.FCOS_METADATA_SANDBOX_EVIDENCE === salesforceSandboxEvidenceProof({ scope, sandbox, ownership }),
    'SALESFORCE_METADATA_RELEASE_SANDBOX_EVIDENCE_CHANGED');
  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-salesforce-metadata-'));
  let prepared;
  try {
    const auth = authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory },
      sandboxOnly: scope.phase === 'sandbox' });
    if (scope.sandboxPreflightOnly) console.error('SALESFORCE_METADATA_SANDBOX_PREFLIGHT_JWT_VERIFIED');
    const provider = cliSalesforceProvider({ cwd: candidate, policy, commandEnvironment: auth });
    const { unchanged, inventory, mirrorRoot, proofResolver, checkMirror } = reviewedReleaseReadbacks({ provider, plan, candidate, scope });
    const fixtureAdoption = verifyNomBFixtureAdoptionScope(scope, plan);
    const own = async () => {
      unchanged();
      await assertLive(scope);
      return assertOwner();
    };
    // Scope and package digest were bound to this one reviewed plan at admission.
    // Reuse only inside this job. Resuming an existing job never needs conversion.
    const preparePackage = () => prepared ??= isBuyerAssignment(plan)
      ? prepareBuyerPackages(provider, plan, scope) : provider.routineValidationPackage(plan, scope.convertedPackageSha256);
    const executeStage = async (stage, mirror) => {
      const environment = fcosSalesforceEnvironment(stage);
      const adoptValidation = fixtureAdoption && stage === 'devee' ? async () => {
        const pinned = nomBFixtureDeveeValidation;
        const query = "SELECT Id,CreatedById,CreatedDate,Status FROM DeployRequest WHERE Id='" + pinned.id + "' LIMIT 2";
        const output = execFileSync('sf', ['data','query','--target-org',environment.alias,'--use-tooling-api',
          '--query',query,'--json'], { cwd,env:auth,encoding:'utf8',maxBuffer:1<<20,timeout:20000,stdio:['ignore','pipe','pipe'] });
        const records = JSON.parse(output);
        check(records.status === 0 && records.result?.done === true && records.result.totalSize === 1
          && records.result.records?.length === 1, 'NOM_B_FIXTURE_ORIGINAL_DEVEE_VALIDATION_REFUSED');
        const native = normalizeRoutineSalesforceReport(await provider.report(environment,pinned.id));
        return attestNomBFixtureNativeValidation({ environment,report:native,job:records.result.records[0],now:new Date() });
      } : undefined;
      const ownQuiet = async () => {
        const proof = await own();
        const output = execFileSync('sf', ['data', 'query', '--target-org', environment.alias, '--use-tooling-api',
          '--query', "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 2",
          '--json'], { cwd, env: auth, encoding: 'utf8', maxBuffer: 1 << 20, timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
        const result = JSON.parse(output);
        check(result.status === 0 && result.result?.done === true && result.result.totalSize === 0
          && Array.isArray(result.result.records) && result.result.records.length === 0,
        'SALESFORCE_METADATA_RELEASE_OTHER_DEPLOYMENT_ACTIVE');
        return proof;
      };
      const started = performance.now();
      const verified = await applyExactReviewedMetadata({ journal: {
        checkpoint: input => journal.checkpoint(stage === 'production' ? { ...input, productionRunId: runId } : input),
        readSalesforceCheckpoints: async fingerprint => (await journal.readSalesforceCheckpoints(fingerprint)).filter(row => row.stage === stage),
      }, adoptValidation, beforeQuickDeploy: stage === 'devee' ? undefined : () => {
        check(mirror?.pullRequest === scope.priorMirror.pullRequest && isSha(mirror.commit),
          'SALESFORCE_METADATA_RELEASE_MIRROR_TARGET_CHANGED');
        assertSharedMirrorHead({ pullRequest: mirror.pullRequest, commit: mirror.commit });
      }, provider: {
        ...provider,
        ...(scope.nomBBridgeRecovery && stage === 'devee' ? {
          prepareValidation: refuseNomBBridgeDeveeResubmit,
          validate: refuseNomBBridgeDeveeResubmit,
          deploy: refuseNomBBridgeDeveeResubmit,
        } : scope.invoiceTriggerRecovery && stage === 'devee' ? {
          prepareValidation: refuseInvoiceTriggerDeveeResubmit,
          deploy: refuseInvoiceTriggerDeveeResubmit,
        } : { prepareValidation: (target, reviewed) => preparePackage().forTarget(target, reviewed) }),
        async report(...args) {
          const report = normalizeRoutineSalesforceReport(await provider.report(...args));
          const duration = Date.parse(report.completedDate) - Date.parse(report.createdDate);
          if (duration >= 0) recordTiming(stage, report.checkOnly ? 'native-validation' : 'native-deploy', duration);
          return report;
        },
      }, environment, plan, fingerprint: scope.reviewedFingerprint, assertOwner: ownQuiet,
      readInventory: async phase => (await inventory(stage, phase === 'after')).inventoryHash,
      beforeDigest: reviewedCheckpointInventory(plan, {}, stage).inventoryHash,
      afterDigest: reviewedCheckpointInventory(plan, { deployment: { status: 'Succeeded' } }, stage).inventoryHash,
      packageSha256: stagePackage(scope, stage), expected: stageMembers(plan, stage), now: () => new Date(), reportTerminalValidation: true });
      recordTiming(stage, 'stage-with-readback', performance.now() - started);
      return verified;
    };
    const state = { candidateSha: scope.candidateSha, controllerSha: scope.controllerSha, fingerprint: scope.reviewedFingerprint,
      runId, dispatcherSha, environment: scope.decision.environment, ...(scope.executorControllerSha && { executorControllerSha: scope.executorControllerSha }) };
    if (sandbox) {
      // Job reports from the successful pre-approval job are immutable.
      // Sandbox inventory and the draft mirror head can change while waiting.
      await verifyInParallel({ candidate, plan, auth, installed: true, prepare() {
        checkMirror(sandbox.mirror.commit, sandbox.devee.deploymentJob);
        if (!chain.some(row => row.payload.data.stage === 'production')) preparePackage();
      } });
      if (scope.adoptedSandbox && chain.length === 0) {
        await journal.append('release.prepared', { ...state, ownerDigest: await own(),
          adoptedSandboxReceiptId: scope.adoptedSandbox.sandboxReceiptId,
          adoptedSandboxManifestHash: scope.adoptedSandbox.manifestHash,
          ...(scope.adoptedSandbox.retiredProductionRunId && {
            retiredProductionRunId: scope.adoptedSandbox.retiredProductionRunId,
          }),
          ...(scope.adoptedSandbox.failedProductionRunId && {
            reconciledProductionRunId: scope.adoptedSandbox.failedProductionRunId,
          }) },
        { expectedPreviousHash: null });
      }
      const production = await executeStage('production', sandbox.mirror);
      checkMirror(sandbox.mirror.commit, sandbox.devee.deploymentJob);
      await assertLive(scope);
      return appendReviewedResult(journal, 'release.complete', { ...state, state: 'salesforce_metadata_live', sandboxReceiptId: scope.sandboxReceiptId,
        mirror: sandbox.mirror, production, ownerDigest: await own() });
    }
    const nativeMirror = async () => {
      try {
        preflightSharedMirrorPublication();
      } catch {
        check(false, 'SALESFORCE_METADATA_MIRROR_PREFLIGHT_REFUSED');
      }
      const mirrorEnv = { PATH: env.PATH, HOME: directory, GH_HOST: 'github.com', GH_TOKEN: env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN };
      let pr;
      try {
        pr = JSON.parse(execFileSync('gh', ['pr', 'view', String(scope.priorMirror.pullRequest), '--repo',
          publication.repository, '--json', 'number,headRefName,headRefOid,state,isDraft,headRepository,headRepositoryOwner'],
        { cwd, env: mirrorEnv, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] }));
      } catch {
        check(false, 'SALESFORCE_METADATA_MIRROR_DRAFT_READ_REFUSED');
      }
      check(pr.headRepository?.nameWithOwner === publication.repository
        && pr.headRepositoryOwner?.login === publication.repository.split('/')[0], 'SALESFORCE_METADATA_RELEASE_MIRROR_TARGET_CHANGED');
      return { pullRequest: pr.number, branch: pr.headRefName, head: pr.headRefOid, state: pr.state, isDraft: pr.isDraft };
    };
    if (chain.length === 0) {
      const current = await verifyInParallel({ candidate, plan, auth, installed: false, prepare() {
        preparePackage();
        if (scope.sandboxPreflightOnly) console.error('SALESFORCE_METADATA_SANDBOX_PREFLIGHT_PACKAGE_VERIFIED');
        return nativeMirror();
      } });
      check(current.head === scope.priorMirror.commit && current.isDraft && current.state === 'OPEN',
        'SALESFORCE_METADATA_RELEASE_MIRROR_BASELINE_CHANGED');
      if (scope.sandboxPreflightOnly) {
        unchanged();
        await assertLive(scope);
        await own();
        return { state: 'salesforce_sandbox_preflight_verified', runId, candidateSha: scope.candidateSha,
          manifestHash: scope.manifestHash, mirrorHead: current.head, providerWrites: 0 };
      }
      await journal.append('release.prepared', { ...state, mirrorBranch: current.branch, ownerDigest: await own() },
        { expectedPreviousHash: null });
    }
    const intent = (await journal.read())[0].payload.data;
    const devee = await executeStage('devee');
    const baseline = join(directory, 'mirror-baseline');
    mkdirSync(baseline);
    const archive = execFileSync('git', ['archive', plan.binding.baselineCommit, publication.sourceRoot],
      { cwd: candidate, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
    execFileSync('tar', ['-xf', '-', '-C', baseline], { input: archive, timeout: 30_000, stdio: ['pipe', 'ignore', 'pipe'] });
    const published = await publishSalesforceMetadataMirror({ journal, fingerprint: scope.reviewedFingerprint,
      locator: { pullRequest: scope.priorMirror.pullRequest, branch: intent.mirrorBranch, parent: scope.priorMirror.commit },
      changedPaths: [...plan.changedFiles.map(file => publication.targetRoot + '/' + file), publication.manifestPath],
      metadataRoot: mirrorRoot, proofResolver: proofResolver(devee.deploymentJob),
      baselineMetadataRoot: join(baseline, publication.sourceRoot),
      baselineProofResolver: actual => {
        check(actual.sourceTreeHash === scope.priorMirror.ownedSourceSha256, 'SALESFORCE_METADATA_RELEASE_MIRROR_BASELINE_CHANGED');
        return { releaseMode: 'reviewed-prior-inventory-readback', sourceTreeHash: actual.sourceTreeHash, deploymentJobId: null };
      },
      assertOwner: own, assertPublicationCurrent: unchanged, transport: { readTarget: nativeMirror } });
    const qat = await executeStage('qat', published);
    checkMirror(published.commit, devee.deploymentJob);
    return appendReviewedResult(journal, 'release.waiting', { ...state, state: 'salesforce_metadata_awaiting_production',
      ownerDigest: await own(), devee, qat, mirror: { pullRequest: published.pullRequest, commit: published.commit } });
  } finally {
    try { prepared?.cleanup(); }
    finally { rmSync(directory, { recursive: true, force: true }); }
  }
}

async function main(args, env, cwd) {
  const scope = readInputs(env, cwd);
  const source = setupCandidate({ cwd, scope });
  if (args.length === 1 && args[0] === '--verify-sandbox-evidence') {
    return verifySandboxForProduction({ env, scope, cwd, source });
  }
  if (args.length === 1 && args[0] === '--preflight') {
    const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: scope.candidateSha, actions: true });
    await verifyProformaDateDeveeGithub(github, { actions: true });
    await assertCandidateRef(github, scope.candidateSha);
    await assertLive(scope);
    const journal = journalFor(github, scope);
    const chain = await journal.read();
    if (scope.nomBProduction) {
      check(chain.length === 0, 'SALESFORCE_NOM_B_PRODUCTION_ORIGINAL_RUN_EXISTS');
      await readNomBProductionPrerequisites({ github, scope, journal });
      return { phase: scope.phase, manifestHash: scope.manifestHash, candidateSha: scope.candidateSha, decision: scope.decision };
    }
    if (scope.nomBRecovery) {
      await verifyOriginalNomBSchemaRun({ github, scope, chain, workflow: salesforceMetadataWorkflow });
      await journal.assertNoUnresolvedOtherRelease();
    } else if (scope.nomBQatContinuation) {
      await admitNomBQatContinuationCheckpoint({ chain, scope, github, runId: Number(env.GITHUB_RUN_ID) });
      await readNomBQatOriginal(github);
      await journal.assertNoUnresolvedOtherRelease();
    } else if (repairedNomBSchema(scope)) {
      check(chain.length === 0, 'SALESFORCE_NOM_B_SCHEMA_ORIGINAL_RUN_REQUIRED');
      await readNomBRecoveryPredecessor(github);
      await journal.assertNoUnresolvedOtherRelease();
    } else {
      await reviewStageChain(journal, chain, scope);
      await assertRoutineExecutorRecovery({ github, scope, chain });
    }
    if (scope.phase === 'production') await readProductionSandbox(github, scope, chain, source);
    return { phase: scope.phase, manifestHash: scope.manifestHash, candidateSha: scope.candidateSha, decision: scope.decision };
  }
  check(args.length === 0, 'SALESFORCE_METADATA_RELEASE_COMMAND_REFUSED');
  const record = await withSalesforceMetadataReleaseOwner({ cwd, env, phase: scope.phase, manifestHash: scope.manifestHash,
    candidateSha: scope.candidateSha, sandboxReceiptId: scope.sandboxReceiptId,
    execute: ownership => executeRelease({ env, scope, cwd, source, ownership }) });
  if (scope.sandboxPreflightOnly) return record;
  return { receiptId: record.id, state: record.payload.data.state };
}

if (!isMainThread) {
  try {
    await readSandboxStage(workerData);
    parentPort.postMessage('verified');
  } catch (error) {
    parentPort.postMessage({ code: error.code });
  }
} else main(process.argv.slice(2), process.env, process.cwd()).then(result => console.log(JSON.stringify(result))).catch(error => {
  const ownershipCodes = new Set([
    'EARLIER_RELEASE_OUTCOME_UNRESOLVED',
    'CURRENT_PERMANENT_HANDOVER_RECEIPT_REQUIRED',
    'PERMANENT_HANDOVER_ATTESTATION_REQUIRED',
    'PINNED_READONLY_DATABASE_CONNECTION_REFUSED',
    'PINNED_READONLY_DATABASE_IDENTITY_REQUIRED',
    'PINNED_READONLY_DATABASE_CA_REQUIRED',
    'PINNED_READONLY_DATABASE_URL_REQUIRED',
    'RAPID_STAGING_HANDOVER_OVERLAP',
    'NATIVE_COMPATIBILITY_CONNECTION_REQUIRED',
  ]);
  const owned = error.code || error.message;
  const github = githubRequestDiagnostic(error);
  const code = ownershipCodes.has(owned)
    || /^(?:SALESFORCE|MIRROR|JOURNAL|PROFORMA_PDF|HANDOVER)_[A-Z0-9_]+$/u.test(error.code || '')
    || github ? owned : 'SALESFORCE_METADATA_RELEASE_REFUSED';
  console.error(JSON.stringify({ state: 'checkpoint_preserved', code, ...(github ? { github } : {}) }));
  process.exitCode = 1;
});
