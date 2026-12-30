#!/usr/bin/env node
import { verifyHostedTradingFxSalesSupportDenial } from './lib/rapid-release/trading-fx-sales-support-transport.mjs';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { readFileSync, writeFileSync, existsSync, mkdirSync, cpSync } from 'node:fs';
import { approvalWindowOpen, createManifest, changedPaths, digest, git, isDigest, requireCondition, sourceSnapshot, targets, validateManifest } from './lib/rapid-release/contract.mjs';
import { updatesRecoveryId } from './lib/rapid-release/routine-reporter-scope.mjs';
import { fxBuildAdoptionRunId, isFxBuildAdoption, verifyFxBuildAdoption } from './lib/rapid-release/fx-verified-build-adoption.mjs';
import { isStemProductionSuccessor, readStemProductionRecovery } from './lib/rapid-release/stem-production-resumption.mjs';
import { assertBuildArtifact, qualityAndBuild } from './lib/rapid-release/build.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { improvementSummary } from './lib/rapid-release/learning.mjs';
import { handleReleaseObstacle } from './lib/rapid-release/improvement-runtime.mjs';
import { stageRelease, promoteRelease, phaseResult } from './lib/rapid-release/engine.mjs';
import { githubClient, nativeApproval, verifyExecution, vercelProvider, freshApprovalDisposition, assertNativeQualityProducer, assertFrozenWorkflow } from './lib/rapid-release/providers.mjs';
import { runPrerequisites, verifyBeforeBootstrap, qualifiedAdapter } from './lib/rapid-release/prerequisites.mjs';
import { readCandidateModuleInventory } from './lib/rapid-release/modules.mjs';
import { nativeCompatibilityReader, verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { hasTradingFxSigningLocator, verifyTradingFxReleaseSigningConfig } from './lib/rapid-release/trading-fx-signing-config.mjs';
import { readEditorPreflightAttestation } from './lib/rapid-release/salesforce-editor-preflight-transport.mjs';
import { readOutlookStartupPilotEvidence } from './lib/rapid-release/outlook-startup-release.mjs';

import { checkApprovalReadiness, planReleaseRecovery } from './lib/rapid-release/recovery.mjs';
import { githubRequestDiagnostic } from './lib/rapid-release/github-request-diagnostic.mjs';
import { isSafeSmokeBrowserDiagnostic } from './lib/rapid-release/smoke-policy.mjs';
import { bindReviewedTradeFxRates } from './lib/rapid-release/trade-fx-reviewed-rates.mjs';
import { bindTradeFxStaffAccess } from './lib/rapid-release/trade-fx-staff-access.mjs';
import { TRADE_FX_SIGNED_RUNTIME_PROFILE, TRADE_FX_CONTINUATION_RUNTIME_PROFILE, TRADE_FX_DEDICATED_REPORTER_PROFILE,
  usesTradeFxSignedRuntime, usesTradeFxRuntimeContinuation, usesTradeFxDedicatedReporter, usesStaffPaymentReporterSuccessor, activatesStaffPaymentReporter, retainsStaffPaymentReporter, stemFixedPaymentLayoutReleaseId, STEM_FIXED_STAFF_PAYMENT_BASELINE, staffPaymentReleaseSuffix,
  tradeFxRuntimeProfileBinding, assertTradeFxRuntimeContinuity, assertTradeFxRuntimeDeployment, inheritsStemFixedReporter,
  appReporterReleaseForCandidate, dedicatedReporterSchemaDigest, isReleaseListReporterContinuation, isTermsPilot,
  isContractRegister, isPostInvoiceGmReasonContinuation,
  isOrdinaryAppReporterContinuation, isRoutineAppReporterContinuation, ordinaryAppReporterReleaseId } from './lib/rapid-release/trade-fx-runtime-profile.mjs';
import { withTradeFxNativeEntrySettings } from './lib/rapid-release/trade-fx-entry-settings.mjs';
import { withTradeFxNativeReportingGrant } from './lib/rapid-release/trade-fx-reporting-grant.mjs';
import { tradeFxReportingReadinessVerifier, collectTradeFxProductionEntrySettings } from './lib/rapid-release/trade-fx-reporting-readiness.mjs';
import { isStaffPaymentStageRecovery, staffPaymentStageRecovery, isStaffPaymentBootstrapSuccessor, staffPaymentBootstrapPin } from './lib/rapid-release/staff-payment-cutover-policy.mjs';
import { readStaffPaymentBootstrapAdoption } from './lib/rapid-release/staff-payment-bootstrap-adoption.mjs';
import { routineReporterReleaseId } from './lib/rapid-release/routine-reporter-scope.mjs';

const read = path => JSON.parse(readFileSync(resolve(path), 'utf8'));
const write = (path, value) => { mkdirSync(resolve(path, '..'), { recursive: true }); writeFileSync(resolve(path), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 }); };
function options(args) {
  const [command = 'status', ...rest] = args, opts = {};
  const allowed = new Set(['manifest', 'candidate', 'controller', 'baseline', 'public-environment', 'output', 'build', 'artifact-directory', 'incident', 'registry', 'approach', 'prerequisites', 'run-id', 'build-run-id', 'runtime-profile', 'reporting-actor-hash', 'reporter-config-digest', 'reviewed-fx-rate-cases', 'reviewed-fx-staff', 'ordinary-app', 'routine-app']);
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index]?.replace(/^--/, '');
    requireCondition(rest[index]?.startsWith('--') && allowed.has(key) && !opts[key] && rest[index + 1] && !rest[index + 1].startsWith('--'), 'CLI_OPTION_INVALID');
    opts[key] = rest[index + 1];
  }
  requireCondition(!(opts['runtime-profile'] || opts['reporting-actor-hash'] || opts['reporter-config-digest'] || opts['reviewed-fx-rate-cases'] || opts['reviewed-fx-staff']) || command === 'prepare', 'CLI_OPTION_INVALID');
  requireCondition(opts['ordinary-app'] === undefined || (command === 'prepare' && opts['ordinary-app'] === 'true'), 'CLI_OPTION_INVALID');
  return { command, opts };
}
async function context(manifest, env) {
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: manifest.candidate.sha });
  const identity = await github.identity();
  const operator = await github.read(`/repos/${targets().repository}`);
  requireCondition(operator.full_name === targets().repository, 'GITHUB_TARGET_MISMATCH');
  const actorIds = [identity.user.id];
  if (identity.user.login !== targets().account) {
    const run = await github.read(`/repos/${targets().repository}/actions/runs/${env.GITHUB_RUN_ID}`);
    requireCondition(run.actor?.login === targets().account, 'RELEASE_OPERATOR_MISMATCH'); actorIds.push(run.actor.id);
  }
  return { github, journal: new DeploymentJournal({ github, actorIds, releaseId: manifest.releaseId, manifestHash: digest(manifest) }) };
}
// A database submission marker permits only original-operation readback before
// the prerequisite result is known. The later promotion check requires its schema digest.
export function canReadBackReleaseListMigration({ manifest, manifestHash, phase, staged, current, records }) {
  if (phase !== 'pre-prerequisites' || (!isReleaseListReporterContinuation(manifest) && !isTermsPilot(manifest)
    && !isContractRegister(manifest) && !isPostInvoiceGmReasonContinuation(manifest))
    || manifestHash !== digest(manifest) || !staged?.id || staged.sha !== manifest.candidate.sha
    || staged.buildId !== manifest.build.buildId || current.currentDeploymentId !== manifest.previous.deploymentId
    || current.sha !== manifest.previous.sha || current.configurationDigest !== manifest.previous.configurationDigest) return false;
  const chain = records.map(({ payload }) => payload);
  const one = event => {
    const matches = chain.filter(record => record.event === event);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const approval = one('approval.accepted');
  const intent = one('prerequisites.intent');
  const submission = one('prerequisites.database_submitting');
  if (!approval || !intent || !submission || chain.some(record =>
    /^(?:prerequisites\.(?:result|passed)|promote\.|rollback\.|release\.(?:complete|terminated))/u.test(record.event))) return false;
  const operationId = `${manifest.releaseId}-prerequisites`;
  const request = { planDigest: digest(manifest.prerequisites), candidateSha: manifest.candidate.sha };
  const requestHash = digest(request);
  return [approval, intent, submission].every(record => record.releaseId === manifest.releaseId && record.manifestHash === manifestHash)
    && approval.sequence < intent.sequence && intent.sequence < submission.sequence
    && approval.data.nativeReviewVerified === true && approval.data.reviewer === targets().account
    && approval.data.environment === 'fcos-production-release' && approval.data.manifestHash === manifestHash
    && approval.data.candidateSha === staged.sha && approval.data.deploymentId === staged.id
    && approval.data.previousDeploymentId === current.currentDeploymentId && approval.data.buildId === staged.buildId
    && digest(intent.data) === digest({ operationId, requestHash, request })
    && digest(submission.data) === digest({ operationId, operationDigest: digest({ manifestHash, operationId, request }) });
}
async function rapidReleaseCommand(argv, env, runtime) {
  const { command, opts } = options(argv), controller = resolve(opts.controller || process.cwd());
  Object.assign(runtime, { phase: command, controllerDirectory: controller, opts });
  if (command === 'baseline') {
    requireCondition(opts.output, 'BASELINE_OUTPUT_REQUIRED');
    const provider = vercelProvider({ env });
    const current = await provider.currentProduction();
    const receipt = await nativeCompatibilityReader({ provider, env })({ manifest: {}, previous: { deploymentId: current.id } });
    write(opts.output, { deploymentId: current.id, sha: current.sha, configurationDigest: receipt.configurationDigest,
      schemaDigest: receipt.schemaDigest, observedAt: receipt.observedAt,
      tradeFxRuntimeDigest: receipt.tradeFxRuntimeDigest, tradeFxReporterDigest: receipt.tradeFxReporterDigest });
    return { state: 'baseline_collected', deploymentId: current.id, sha: current.sha, observedAt: receipt.observedAt };
  }
  if (command === 'reporter-shadow') {
    requireCondition(opts.manifest && opts.output, 'REPORTER_SHADOW_ARGUMENTS_REQUIRED');
    const github = githubClient({ token: env.GITHUB_TOKEN });
    const { user } = await github.identity();
    requireCondition(user.login === targets().account, 'RELEASE_OPERATOR_MISMATCH');
    const provider = vercelProvider({ env });
    const current = await provider.currentProduction();
    const observed = await nativeCompatibilityReader({ provider, env })({ manifest: {}, previous: { deploymentId: current.id } });
    const proposal = read(opts.manifest);
    const { readVerifiedReporterPredecessor } = await import('./lib/rapid-release/monthly-office-reporter-lineage.mjs');
    const predecessor = await readVerifiedReporterPredecessor({ github, manifest: proposal, current: observed });
    const receipt = { mode: 'shadow', releaseId: predecessor.releaseId, candidateSha: predecessor.candidate.sha,
      manifestHash: digest(predecessor), deploymentId: current.id, observedAt: observed.observedAt };
    write(opts.output, receipt);
    return receipt;
  }
  if (command === 'prepare') {
    requireCondition(opts.candidate && opts.baseline && opts['public-environment'] && opts.output, 'PREPARE_ARGUMENTS_REQUIRED');
    requireCondition([undefined, TRADE_FX_SIGNED_RUNTIME_PROFILE, TRADE_FX_CONTINUATION_RUNTIME_PROFILE, TRADE_FX_DEDICATED_REPORTER_PROFILE].includes(opts['runtime-profile']),
      'TRADE_FX_NEW_RELEASE_PROFILE_UNSUPPORTED');
    const candidate = resolve(opts.candidate), baseline = read(opts.baseline), snapshot = sourceSnapshot(candidate);
    const prerequisites = opts.prerequisites ? read(opts.prerequisites) : null;
    const appReporter = appReporterReleaseForCandidate(snapshot.sha);
    const ordinaryReporter = opts['ordinary-app'] === 'true', routineReporter = opts['routine-app'] === 'true';
    requireCondition(!(ordinaryReporter && routineReporter), 'APP_REPORTER_PREPARE_LANE_CONFLICT');
    if (ordinaryReporter || routineReporter) requireCondition(!appReporter && !prerequisites, 'ORDINARY_APP_REPORTER_SCOPE_INVALID');
    if (appReporter || ordinaryReporter || routineReporter) requireCondition(opts['runtime-profile'] === TRADE_FX_DEDICATED_REPORTER_PROFILE
      && isDigest(baseline.tradeFxRuntimeDigest) && isDigest(baseline.tradeFxReporterDigest), 'APP_REPORTER_BASELINE_REQUIRED');
    const staffPaymentReleaseId = prerequisites?.plan?.staffPaymentPrerequisitesAdoptionReceiptId
      ? staffPaymentStageRecovery.releaseId : prerequisites?.plan?.deveeBootstrapAdoption
      ? staffPaymentBootstrapPin.successorReleaseId : 'rapid-' + snapshot.sha.slice(0, 12) + staffPaymentReleaseSuffix;
    const manifest = createManifest({ candidate: snapshot, controllerSha: git(controller, ['rev-parse', 'HEAD']), previous: baseline,
      paths: changedPaths(candidate, baseline.sha), moduleInventory: readCandidateModuleInventory(candidate), publicEnvironment: read(opts['public-environment']), prerequisites,
      runtimeProfile: opts['runtime-profile'], reportingActorHash: opts['reporting-actor-hash'], reporterConfigDigest: opts['reporter-config-digest'],
      staffAccessDigest: opts['reviewed-fx-staff'] ? bindTradeFxStaffAccess(read(opts['reviewed-fx-staff'])) : undefined,
      reviewedRateCases:opts['reviewed-fx-rate-cases'] ? bindReviewedTradeFxRates(read(opts['reviewed-fx-rate-cases'])) : undefined,
      releaseId: routineReporter ? routineReporterReleaseId(snapshot.sha)
        : ordinaryReporter ? ordinaryAppReporterReleaseId(snapshot.sha) : appReporter ? appReporter.releaseId : opts['runtime-profile'] === TRADE_FX_CONTINUATION_RUNTIME_PROFILE
        ? 'rapid-61b883c04f0e-fx-runtime-continuation'
        : opts['runtime-profile'] === TRADE_FX_DEDICATED_REPORTER_PROFILE
          ? (prerequisites?.plan?.staffPaymentCarryForward === true ? STEM_FIXED_STAFF_PAYMENT_BASELINE.releaseId
            : prerequisites?.plan?.staffPaymentOption1 ? staffPaymentReleaseId : 'rapid-36a13b88687d-fx-dedicated-reporter') : `rapid-${snapshot.sha.slice(0,12)}-${Date.now().toString(36)}` });
    if (appReporter || ordinaryReporter || routineReporter) assertTradeFxRuntimeContinuity(manifest, baseline);
    write(opts.output, manifest); return { state: 'prepared', releaseId: manifest.releaseId, selection: manifest.selection, manifestHash: digest(manifest) };
  }
  if (command === 'handover-audit') {
    const pointer = env.FCOS_CANONICAL_RELEASE_STATE;
    requireCondition(pointer && existsSync(pointer), 'CANONICAL_RELEASE_STATE_REQUIRED');
    const state = read(pointer);
    return { state: 'handover_required', productionAuthority: false, currentNavigationDigest: digest(state),
      checkpointPath: state.implementationCheckpointPath, ownedCleanupOutstanding: state.currentOwnedCleanupOutstanding ?? null,
      required: ['fresh original-owner native coordinator readback', 'inventory and retirement of every old writer',
        'deployment-event subscriber review', 'exact controller hosted qualification', 'genuine protected final setup decision'],
      historicalUnknownsPreserved: true };
  }
  requireCondition(opts.manifest, 'MANIFEST_PATH_REQUIRED'); const manifest = read(opts.manifest); validateManifest(manifest);
  runtime.manifest = manifest;
  if (command === 'quality') {
    requireCondition(!isFxBuildAdoption(manifest), 'FX_BUILD_ADOPTION_REUSE_REQUIRED');
    requireCondition(opts.candidate && opts.output, 'QUALITY_ARGUMENTS_REQUIRED');
    const candidateDirectory = resolve(opts.candidate);
    if (manifest.selection.salesforce || manifest.selection.database) {
      const { adapter } = await qualifiedAdapter({ manifest, controllerDirectory: controller });
      if (usesStaffPaymentReporterSuccessor(manifest)) {
        requireCondition(typeof adapter.verifyStaffPaymentStagePlan === 'function', 'STAFF_PAYMENT_SALESFORCE_PLAN_REQUIRED');
        await adapter.verifyStaffPaymentStagePlan({ manifest, candidateDirectory });
      }
    }
    const result = qualityAndBuild({ manifest, controllerDirectory: controller, candidateDirectory, env });
    write(opts.output, result); return result;
  }
  const { github, journal } = await context(manifest, env);
  if (command === 'reuse-quality') {
    requireCondition(opts.build && opts['artifact-directory'] && opts.output && /^[1-9][0-9]*$/.test(env.FCOS_RAPID_BUILD_RUN_ID || ''), 'PRIOR_QUALITY_ARTIFACT_REQUIRED');
    const run = await github.read(`/repos/${targets().repository}/actions/runs/${env.FCOS_RAPID_BUILD_RUN_ID}`);
    const sourceManifest = read('resume-artifact/manifest.json');
    const crossManifest = digest(sourceManifest) !== digest(manifest);
    if (manifest.releaseId === updatesRecoveryId || manifest.releaseId === stemFixedPaymentLayoutReleaseId || isStaffPaymentStageRecovery(manifest)
      || isStemProductionSuccessor(manifest) || usesTradeFxRuntimeContinuation(manifest)) requireCondition(crossManifest && run.id === fxBuildAdoptionRunId(manifest),
      'PRIOR_QUALITY_MANIFEST_MISMATCH');
    const path = `/repos/${targets().repository}/actions/runs/${run.id}`;
    const jobs = await github.read(crossManifest ? path + '/attempts/1/jobs?per_page=100' : path + '/jobs?filter=all&per_page=100');
    const workflowProof = await assertFrozenWorkflow({ github, controllerSha: sourceManifest.controllerSha, dispatcherSha: run.head_sha });
    assertNativeQualityProducer(run, jobs, sourceManifest, workflowProof);
    const build = read(opts.build);
    if (crossManifest) {
      requireCondition(run.id === fxBuildAdoptionRunId(manifest), 'PRIOR_QUALITY_MANIFEST_MISMATCH');
      await verifyFxBuildAdoption({ github, sourceManifest, manifest, build, run, jobs, workflowProof, controller });
    }
    if (manifest.selection.salesforce || manifest.selection.database) await qualifiedAdapter({ manifest, controllerDirectory: controller });
    assertBuildArtifact(resolve(opts['artifact-directory']), build, manifest);
    const destination = resolve('candidate/.vercel'); mkdirSync(destination, { recursive: true });
    cpSync(join(resolve(opts['artifact-directory']), '.vercel/output'), join(destination, 'output'), { recursive: true, errorOnExist: true, force: false });
    write('manifest.json', manifest); write(opts.output, build);
    return { state: 'quality_reused', originalRunId: run.id, buildId: build.buildId, artifactDigest: build.artifactDigest, providerWrites: 0 };
  }
  runtime.journal = journal;
  if (['approval-check', 'recovery-plan'].includes(command)) {
    requireCondition(env.GITHUB_ACTIONS !== 'true' && /^[1-9][0-9]*$/.test(opts['run-id'] || ''), 'RECOVERY_OPERATOR_RUN_REQUIRED');
    // The read-only operator checks must never append recovery events.
    runtime.journal = undefined;
    const identity = await github.identity();
    const bot = await github.read('/users/github-actions%5Bbot%5D');
    requireCondition(bot.login === 'github-actions[bot]' && Number.isSafeInteger(bot.id), 'JOURNAL_ACTOR_MISMATCH');
    const recoveryJournal = new DeploymentJournal({ github, actorIds: [identity.user.id, bot.id],
      releaseId: manifest.releaseId, manifestHash: digest(manifest) });
    const input = { github, manifest, journal: recoveryJournal, runId: Number(opts['run-id']) };
    let result;
    if (command === 'approval-check') result = await checkApprovalReadiness(input);
    else {
      requireCondition(/^[1-9][0-9]*$/.test(opts['build-run-id'] || ''), 'PRIOR_QUALITY_ARTIFACT_REQUIRED');
      const provider = vercelProvider({ manifest, env });
      result = await planReleaseRecovery({ ...input, provider, readCompatibility: nativeCompatibilityReader({ provider, env }),
        buildRunId: Number(opts['build-run-id']) });
    }
    if (opts.output) write(opts.output, result);
    return result;
  }
  if (command === 'status') {
    const records = await journal.read(); return { releaseId: manifest.releaseId, events: records.length,
      pending: pendingOperations(records), latest: records.at(-1)?.payload.event || 'not_started', improvements: improvementSummary(records) };
  }
  if (command === 'repair') {
    requireCondition(opts.incident, 'OBSTACLE_FILE_REQUIRED');
    const incident = read(opts.incident);
    runtime.phase = incident.phase;
    runtime.provider = vercelProvider({ manifest, github, env });
    return handleReleaseObstacle({ ...runtime,
      error: { code: incident.code, smokeModule: incident.inputs?.smokeModule, smokeSurface: incident.inputs?.smokeSurface },
      registry: read(opts.registry || join(controller, 'config/rapid-release-learning.json')) });
  }
  requireCondition(['stage', 'promote', 'resume'].includes(command), 'CLI_COMMAND_INVALID');
  const execution = await verifyExecution({ github, manifest, env, phase: command });
  await readOutlookStartupPilotEvidence(github, manifest);
  const provider = vercelProvider({ manifest, github, env, outputDirectory: opts['artifact-directory'] && resolve(opts['artifact-directory']) });
  runtime.provider = provider;
  const { runStagedSmoke, observeLive } = await import('./lib/rapid-release/smoke.mjs');
  const smoke = values => runStagedSmoke({ ...values, env });
  const records = await journal.read(), staged = phaseResult(records, 'stage')?.result;
  requireCondition(!records.some(record => record.payload.event === 'release.terminated'), 'RELEASE_TERMINATED');
  const readCompatibility = nativeCompatibilityReader({ provider, env });
  const compatibility = await readCompatibility({ manifest });
  assertTradeFxRuntimeContinuity(manifest, compatibility);
  requireCondition(compatibility.currentDeploymentId === manifest.previous.deploymentId || staged?.id === compatibility.currentDeploymentId,
    'PRODUCTION_BASELINE_CHANGED');
  const priorPrerequisite = phaseResult(records, 'prerequisites')?.result;
  const postSchema = priorPrerequisite?.database?.schemaDigest;
  const hasPrerequisiteIntent = records.some(record => ['prerequisites.intent', 'prerequisites.passed'].includes(record.payload.event));
  requireCondition(compatibility.configurationDigest === manifest.previous.configurationDigest
    && (postSchema ? compatibility.schemaDigest === postSchema
      : hasPrerequisiteIntent || compatibility.schemaDigest === manifest.previous.schemaDigest), 'BASELINE_NATIVE_FINGERPRINT_CHANGED');
  const verifyContinuation = usesTradeFxRuntimeContinuation(manifest)
    ? async ({ phase, staged }) => {
      const { verifyTradeFxRuntimeContinuation } = await import('./lib/rapid-release/trade-fx-runtime-continuation-evidence.mjs');
      return verifyTradeFxRuntimeContinuation({ manifest, github, provider, env, cwd:controller, phase, staged });
    } : undefined;
  const dedicatedReporter = usesTradeFxDedicatedReporter(manifest);
  const verifyDedicatedAdmission = dedicatedReporter ? async ({ phase, manifestHash, staged: target }) => {
    if (isOrdinaryAppReporterContinuation(manifest) || isRoutineAppReporterContinuation(manifest)) {
      const { verifyOrdinaryReporterSource } = await import('./lib/rapid-release/ordinary-reporter-source.mjs');
      await verifyOrdinaryReporterSource({ github, manifest, execution });
    }
    if (retainsStaffPaymentReporter(manifest)) {
      requireCondition(execution.run.head_sha === manifest.controllerSha && env.GITHUB_SHA === manifest.controllerSha,
        'STEM_FIXED_STAFF_PAYMENT_DISPATCHER_MISMATCH');
    }
    const [reporter, lineage] = await Promise.all([
      import('./lib/rapid-release/trade-fx-dedicated-reporter-read.mjs'),
      import('./lib/rapid-release/trade-fx-dedicated-permission-lineage.mjs'),
    ]);
    const config = await provider.dedicatedTradeFxReporterConfiguration();
    requireCondition(reporter.bindDedicatedReporterConfig(config) === manifest.reporterConfigDigest,
      'TRADE_FX_DEDICATED_REPORTER_CONFIG_CHANGED');
    const current = await readCompatibility({ manifest });
    assertTradeFxRuntimeContinuity(manifest, current);
    if (isRoutineAppReporterContinuation(manifest)) assertTradeFxRuntimeDeployment(manifest, current);
    const previous = current.currentDeploymentId === manifest.previous.deploymentId && current.sha === manifest.previous.sha;
    const admissionRecords = await journal.read();
    const promoted = phase !== 'stage' && target?.id === current.currentDeploymentId && current.sha === manifest.candidate.sha
      && admissionRecords.some(row => row.payload.event === 'promote.intent');
    const expectedSchema = dedicatedReporterSchemaDigest(manifest, phase, manifestHash, phaseResult(admissionRecords, 'prerequisites'));
    const canReconcileOriginalMigration = current.schemaDigest !== expectedSchema
      && canReadBackReleaseListMigration({ manifest, manifestHash, phase, staged: target, current, records: admissionRecords });
    requireCondition((previous || promoted) && current.configurationDigest === manifest.previous.configurationDigest
      && (current.schemaDigest === expectedSchema || canReconcileOriginalMigration), 'TRADE_FX_DEDICATED_REPORTER_BASELINE_CHANGED');
    const productionManifest = inheritsStemFixedReporter(manifest)
      ? await (await import('./lib/rapid-release/monthly-office-reporter-lineage.mjs')).readStemFixedReporterPredecessor({ github, manifest })
      : manifest;
    const base = { github, productionManifest };
    const proof = phase === 'stage' ? await lineage.verifyDedicatedReporterPermissionHistory(base)
      : await lineage.verifyDedicatedReporterPermissionLineage({ ...base,
        readCurrentPermissionScope: () => reporter.readDedicatedReporterPermissionScope({ manifest, env, cwd: controller }) });
    return { phase, manifestHash, profile: manifest.runtimeProfile, ...tradeFxRuntimeProfileBinding(manifest),
      candidateSha: manifest.candidate.sha, previousDeploymentId: manifest.previous.deploymentId,
      buildId: manifest.build.buildId, observedAt: new Date().toISOString(), businessWrites: 0,
      ...(proof.scopeDigest ? { permissionScopeDigest: proof.scopeDigest } : {}) };
  } : undefined;
  const verifyTradeFxRuntimeAdmission = usesTradeFxSignedRuntime(manifest)
    ? tradeFxReportingReadinessVerifier({
      provider, reviewedActorId:env.FCOS_TRADE_FX_REPORTING_ACTOR_ID,
      readSettings:values => collectTradeFxProductionEntrySettings({ ...values, env, cwd:controller }),
      verifyReleaseAdmission:async ({ phase, manifestHash }) => {
        const age = Date.now() - Date.parse(compatibility.observedAt);
        const observed = age >= 0 && age < 30000 ? compatibility : await readCompatibility({ manifest });
        const verifiedPrevious = observed.currentDeploymentId === manifest.previous.deploymentId && observed.sha === manifest.previous.sha;
        const verifiedResume = phase === 'promote' && staged?.id === observed.currentDeploymentId
          && observed.sha === manifest.candidate.sha && records.some(x => x.payload.event === 'promote.intent');
        requireCondition((verifiedPrevious || verifiedResume) && observed.configurationDigest === manifest.previous.configurationDigest
          && (postSchema ? observed.schemaDigest === postSchema : hasPrerequisiteIntent || observed.schemaDigest === manifest.previous.schemaDigest),
        'TRADE_FX_RUNTIME_BASELINE_CHANGED');
        return { phase, manifestHash, observedAt:observed.observedAt, profile:manifest.runtimeProfile,
          ...tradeFxRuntimeProfileBinding(manifest), candidateSha:manifest.candidate.sha, buildId:manifest.build.buildId,
          previousDeploymentId:manifest.previous.deploymentId, businessWrites:0 };
      },
    }) : verifyDedicatedAdmission ?? verifyContinuation;
  let result;
  if (command === 'stage' || command === 'resume' && !staged) {
    runtime.phase = 'stage';
    requireCondition(opts.build && opts['artifact-directory'], 'STAGE_ARTIFACT_REQUIRED');
    const build = read(opts.build); assertBuildArtifact(resolve(opts['artifact-directory']), build, manifest);
    const jobs = await github.read(`/repos/${targets().repository}/actions/runs/${env.GITHUB_RUN_ID}/jobs?filter=all&per_page=100`);
    requireCondition(jobs.jobs?.some(job => job.name === 'quality' && job.conclusion === 'success'), 'NATIVE_QUALITY_JOB_REQUIRED');
    if (manifest.selection.salesforce || manifest.selection.database) {
      const { adapter } = await qualifiedAdapter({ manifest, controllerDirectory: controller });
      if (isStaffPaymentBootstrapSuccessor(manifest) || isStaffPaymentStageRecovery(manifest)) {
        const candidate = env.FCOS_RAPID_SALESFORCE_CANDIDATE;
        requireCondition(candidate && typeof adapter.verifyStaffPaymentStagePlan === 'function', 'STAFF_PAYMENT_SALESFORCE_PLAN_REQUIRED');
        await adapter.verifyStaffPaymentStagePlan({ manifest, candidateDirectory: resolve(candidate), env, github, dispatcherSha: execution.run.head_sha });
        if (isStaffPaymentBootstrapSuccessor(manifest)) await readStaffPaymentBootstrapAdoption({ github, manifest, dispatcherSha: execution.run.head_sha });
      }
    }
    const withStageOwnership = async work => withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
      await verifyNativeHandoverDatabase(db, execution.handover);
      return work();
    });
    runtime.stageOwnership = withStageOwnership;
    const verifyStageBaseline = async () => {
      await journal.assertNoUnresolvedOtherRelease();
      const confirmed = await readCompatibility({ manifest });
      assertTradeFxRuntimeContinuity(manifest, confirmed);
      requireCondition(confirmed.currentDeploymentId === manifest.previous.deploymentId
        && confirmed.sha === manifest.previous.sha && confirmed.configurationDigest === manifest.previous.configurationDigest
        && confirmed.schemaDigest === manifest.previous.schemaDigest, 'STAGING_BASELINE_CHANGED');
      if (retainsStaffPaymentReporter(manifest)) {
        const { verifyStemFixedPreparation } = await import('./lib/rapid-release/stem-fixed-preparation-receipt.mjs');
        const proof = await verifyStemFixedPreparation({ github, manifest, handoverId: execution.handoverDeploymentId });
        const plan = manifest.prerequisites.plan;
        requireCondition(plan.stemFixedMirrorReceiptId === proof.mirrorReceiptId
          && plan.salesforceSourceTreeHash === proof.sourceTreeHash, 'STEM_FIXED_PREPARATION_MANIFEST_MISMATCH');
      }
      await readEditorPreflightAttestation({ manifest, github });
    };
    result = await stageRelease({ manifest, journal, provider, build, smoke, verifyStageBaseline, withStageOwnership, verifyTradeFxRuntimeAdmission,
      ...(isStemProductionSuccessor(manifest) ? { readStemStageAdoption: () => readStemProductionRecovery({ github, manifest }) } : {}),
      beforeBootstrap: values => verifyBeforeBootstrap({ ...values, controllerDirectory: controller, env, provider }) });
    // Keep successful stage receipts on a retry, but stop before GitHub offers
    // a first-time approval that the frozen controller cannot accept.
    if (!result.waiting && (!usesStaffPaymentReporterSuccessor(manifest) || activatesStaffPaymentReporter(manifest))) {
      const saved = records.find(record => record.payload.event === 'approval.accepted')?.payload.data;
      const disposition = freshApprovalDisposition({ run: execution.run, manifest, saved });
      requireCondition(disposition === 'reuse_original_approval'
        || disposition === 'fresh' && approvalWindowOpen(execution.run.created_at), 'FRESH_NATIVE_APPROVAL_REQUIRED');
    }
  } else {
    requireCondition(staged, 'STAGED_DEPLOYMENT_REQUIRED');
    const approval = await nativeApproval({ github, manifest, staged, env });
    const editorPreflight = await readEditorPreflightAttestation({ manifest, github, approvalAt: approval.approvedAt });
    const { releaseLabelPublisher } = await import('./lib/rapid-release/release-label-publication.mjs');
    const labelEnabled = manifest.prerequisites?.adapter === 'release-labels'
      || env.FCOS_RAPID_RELEASE_LABELS_ENABLED === 'true';
    const publishReleaseLabel = labelEnabled
      ? releaseLabelPublisher({ manifest, approval, staged, journal, provider, controllerDirectory: controller, env })
      : undefined;
    const verifySignedTradeFxLiveReadiness = usesTradeFxSignedRuntime(manifest)
      ? async values => {
        const { collectSignedRuntimeReadiness } = await import('./lib/rapid-release/trade-fx-signed-runtime-readiness.mjs');
        return collectSignedRuntimeReadiness({ ...values, provider, env });
      } : undefined;
    const withTradeFxReportingGrant = usesTradeFxSignedRuntime(manifest)
      ? work => withTradeFxNativeReportingGrant({ manifest, reviewedActorId:env.FCOS_TRADE_FX_REPORTING_ACTOR_ID, env, cwd:controller }, work)
      : undefined;
    const verifyApprovedTradeFxRates = usesTradeFxSignedRuntime(manifest)
      ? async values => {
        const { collectCanonicalValuation } = await import('./lib/rapid-release/trade-fx-canonical-valuation-probe.mjs');
        return collectCanonicalValuation({ ...values, provider, env });
      } : undefined;
    const withTradeFxEntrySettings = usesTradeFxSignedRuntime(manifest)
      ? work => withTradeFxNativeEntrySettings({ env, cwd:controller },work) : undefined;
    const verifyTradeFxCashWitness = usesTradeFxSignedRuntime(manifest)
      ? async values => {
        const { collectCashWitness } = await import('./lib/rapid-release/trade-fx-cash-witness.mjs');
        return collectCashWitness({ ...values, provider, env });
      } : undefined;
    const staffPaymentActivation = activatesStaffPaymentReporter(manifest) ? manifest.prerequisites.plan.staffPaymentOption1.activation : undefined;
    const withStaffPayment = staffPaymentActivation ? async work => {
      requireCondition(execution.run.head_sha === staffPaymentActivation.dispatcherSha && env.GITHUB_SHA === staffPaymentActivation.dispatcherSha,
        'STAFF_PAYMENT_DISPATCHER_SHA_MISMATCH');
      const { withStaffPaymentCutoverNative } = await import('./lib/rapid-release/staff-payment-cutover-native.mjs');
      return withStaffPaymentCutoverNative({ activation: staffPaymentActivation, env, cwd: controller }, work);
    } : undefined;
    result = await promoteRelease({ manifest, journal, provider, approval, smoke, publishReleaseLabel,
      preflightStaffPaymentCutover: withStaffPayment && (() => withStaffPayment(native => native.verifyActor())),
      verifyStaffPaymentCutover: withStaffPayment && (({ staged }) => withStaffPayment(async native => {
        const { ensureStaffPaymentCutover } = await import('./lib/rapid-release/staff-payment-cutover.mjs');
        return ensureStaffPaymentCutover({ manifest, approval, staged, journal, provider, native, env });
      })),
      verifyTradeFxRuntimeAdmission, verifySignedTradeFxLiveReadiness, withTradeFxReportingGrant, verifyApprovedTradeFxRates, withTradeFxEntrySettings, verifyTradeFxCashWitness, observe: async values => {
        if (verifyDedicatedAdmission) {
          const observation = await observeLive({ ...values, env });
          const admission = await verifyDedicatedAdmission({ phase: 'live', manifestHash: digest(manifest), staged: values.staged });
          const { verifyDedicatedReporterLive } = await import('./lib/rapid-release/trade-fx-dedicated-reporter-read.mjs');
          const tradeFxDedicatedReporter = await verifyDedicatedReporterLive({ manifest, staged: values.staged, provider, env,
            permissionScopeDigest: admission.permissionScopeDigest });
          return { ...observation, tradeFxDedicatedReporter };
        }
        if (verifyContinuation) {
          const tradeFxRuntimeContinuation = await verifyContinuation({ phase:'live', staged:values.staged });
          return { ...await observeLive({ ...values, env }), tradeFxRuntimeContinuation };
        }
        if (hasTradingFxSigningLocator(manifest.prerequisites?.plan)) {
          await verifyTradingFxReleaseSigningConfig({ manifest, github, ownerId: execution.run.actor.id, provider });
          const { verifyTradingFxCanonicalSigning } = await import('./lib/rapid-release/trading-fx-signing-probe.mjs');
          const signing = await verifyTradingFxCanonicalSigning({ ...values, provider, env, expectedRateDigest: values.signingRateDigest });
          return { ...await observeLive({ ...values, env }), signing };
        }
        return observeLive({ ...values, env });
      },
      reverifyPrerequisites: () => verifyHostedTradingFxSalesSupportDenial({ cwd: controller, env,
        repair: manifest.prerequisites?.plan?.salesSupportRepair,
        finalPackageApplied: Boolean(manifest.prerequisites?.plan?.paymentRepair),
        paymentAdjustmentCorrection: Boolean(manifest.prerequisites?.plan?.paymentRepair) }),
      prerequisites: values => runPrerequisites({ ...values, staged, journal, provider, controllerDirectory: controller, env, editorPreflight }) });
  }
  if (opts.output) write(opts.output, result);
  return result;
}
export async function rapidReleaseMain(argv, env = process.env) {
  const runtime = {}, started = Date.now();
  const recordObstacle = async (phase, error) => {
    const registry = read(join(runtime.controllerDirectory, 'config/rapid-release-learning.json'));
    const input = { ...runtime, phase, error, elapsedMs: Date.now() - started, registry };
    if (phase !== 'stage') return handleReleaseObstacle(input);
    // Keep stage diagnostics out of the shared journal when a handover already
    // owns the coordinator, while preserving the original provider intent.
    if (runtime.stageOwnership) {
      try { return await runtime.stageOwnership(() => handleReleaseObstacle(input)); }
      catch { /* A fenced stage can retain only local diagnostic evidence. */ }
    }
    return handleReleaseObstacle({ ...input, journal: undefined, provider: undefined });
  };
  try {
    const result = await rapidReleaseCommand(argv, env, runtime);
    if (result.waiting && !['TRADE_FX_FIRST_CASH_WITNESS_PENDING','TRADE_FX_FINANCE_APPROVAL_PENDING'].includes(result.code)
      && runtime.manifest) result.improvement = await recordObstacle(
      result.operationId?.endsWith('-stage') ? 'stage' : runtime.phase, { code: result.code });
    if (['quality', 'stage'].includes(runtime.phase) && Date.now() - started > 900000 && runtime.manifest)
      result.performanceReview = await recordObstacle(runtime.phase, { code: 'PHASE_PERFORMANCE_BUDGET_EXCEEDED' });
    return result;
  } catch (error) {
    if (['approval-check', 'recovery-plan'].includes(runtime.phase)) throw error;
    if (runtime.phase === 'stage' && runtime.opts?.output
      && (error.code === 'FRESH_NATIVE_APPROVAL_REQUIRED' || isSafeSmokeBrowserDiagnostic(error.smokeBrowserDiagnostic))) {
      const approvalIneligible = error.code === 'FRESH_NATIVE_APPROVAL_REQUIRED';
      try {
        write(runtime.opts.output, { state: 'checkpoint_preserved', passed: false,
          code: approvalIneligible ? 'FRESH_NATIVE_APPROVAL_REQUIRED' : 'STAGED_BROWSER_FAILURE',
          ...(approvalIneligible ? { recovery: 'fresh_attempt_one_required' } : { browser: error.smokeBrowserDiagnostic }) });
      } catch { /* Preserve the original error when runner storage is unavailable. */ }
    }
    if (runtime.manifest) {
      try {
        const improvement = await recordObstacle(runtime.phase, error);
        const github = githubRequestDiagnostic(error);
        return { state: 'checkpoint_preserved', waiting: true, code: improvement.incident.code, improvement, ...(github ? { github } : {}) };
      } catch { /* Capture failure must preserve the original error and checkpoint. */ }
    }
    throw error;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  rapidReleaseMain(process.argv.slice(2)).then(result => {
    console.log(JSON.stringify(result, null, 2));
    if (['intervention_required', 'rolled_back'].includes(result.state) || result.waiting) process.exitCode = 1;
  }).catch(error => {
    // Provider text is untrusted and may contain private data. Emit only owned error codes.
    const code = /^[A-Z][A-Z0-9_]{0,120}$/.test(error.code || error.message) ? error.code || error.message : 'RAPID_RELEASE_FAILED';
    const github = githubRequestDiagnostic(error);
    console.error(JSON.stringify({ state: 'checkpoint_preserved', code, ...(github ? { github } : {}) })); process.exitCode = 1;
  });
}
