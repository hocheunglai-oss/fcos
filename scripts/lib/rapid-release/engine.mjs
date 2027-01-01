import { touchesNomBForwardStage } from './outlook-nom-b-forward-stage-pin.mjs';
import { githubRequestDiagnostic } from './github-request-diagnostic.mjs';
import { assertDashboardSelectedYearDesktopReceipt } from './dashboard-selected-year-smoke.mjs';
import { assertDashboardGpAxisDesktopReceipt } from './dashboard-gp-axis-smoke.mjs';
import { assertDashboardExpectedProfitDesktopReceipt } from './dashboard-expected-profit-smoke.mjs';
import { assertFixedExtraCostDesktopReceipt } from './fixed-extra-cost-smoke.mjs';
import { assertDashboardGrossProfitChartReceipt } from './dashboard-gross-profit-smoke.mjs';
import { isStaffPaymentStageRecovery, staffPaymentStageRecovery } from './staff-payment-cutover-policy.mjs';
import { assertStemProductionStageReceipt, isFxBuildAdoption, sameRecoveredFxBuild, stemProductionStageReceipt } from './fx-verified-build-adoption.mjs';
import { isStemProductionSuccessor, stemProductionOriginal } from './stem-production-resumption.mjs';
import { TRADE_FX_REPORTING_PERMISSION } from './trade-fx-reporting-grant.mjs';
import { assertAiModelAccessProof } from './ai-model-access-proof.mjs';
import { assertOutlookStartupSmoke } from './outlook-startup-release.mjs';
import { usesContractRegister, carriesTermsPilot, isTermsPilot, isAiModelCatalogContinuation, requiresWorkNotificationsSmoke, requiresDashboardExpectedProfitSmoke, requiresDashboardGpAxisSmoke, requiresDashboardSelectedYearSmoke, isNomBWeeklyActivationContinuation, requiresWeeklyOutcomeSmoke, verifyTradeFxCanonicalActivation, assertTradeFxRuntimeDeployment, requireSignedTradeFxLiveReadiness, requireTradeFxRuntimeAdmission, requireTradeFxStageDenials, requiresDedicatedReporterPrerequisiteReadback, tradeFxRuntimeProfileBinding, requiresStaffPaymentStageBinding, usesTradeFxSignedRuntime, usesTradeFxRuntimeContinuation, usesTradeFxDedicatedReporter, usesStaffPaymentReporterSuccessor, activatesStaffPaymentReporter, requiresMonthlyOfficeWorkbookSmoke, requiresReleaseListSmoke, isDashboardReporterContinuation, isNomBWeeklyReporterContinuation, isReleaseListReporterContinuation, isReleaseListControllerQualification, isFixedExtraCostContinuation } from './trade-fx-runtime-profile.mjs';
import { requiresCompanyFxHistorySmoke, requiresSupplierBucketSmoke, requiresGroupedPetroleumSmoke, requiresTradingFxSmoke,
  requiresExistingDraftSmoke, assertAuthorization, digest, isDigest, requireCondition, validateManifest } from './contract.mjs';
import { hasTradingFxSigningLocator } from './trading-fx-signing-config.mjs';
import { requiresDeveeDesktopCheckpoint } from './salesforce-devee-desktop-checkpoint.mjs';

const events = records => records.map(record => record.payload);
export function phaseResult(records, phase) { return events(records).filter(event => event.event === `${phase}.result`).at(-1)?.data; }
export async function executeOperation({ phase, manifest, journal, provider, request, submit }) {
  requireCondition(phase !== 'stage' || !isStemProductionSuccessor(manifest), 'STEM_PRODUCTION_STAGE_ADOPTION_REQUIRED');
  const manifestHash = validateManifest(manifest), records = events(await journal.read());
  requireCondition(!records.some(event => event.event === 'release.terminated'), 'RELEASE_TERMINATED');
  const result = records.filter(event => event.event === `${phase}.result`).at(-1)?.data;
  if (result) {
    requireCondition(result.outcome === 'applied', 'PRIOR_OPERATION_FAILED');
    return result.result;
  }
  const saved = records.filter(event => event.event === `${phase}.intent`).at(-1)?.data;
  const operationId = `${manifest.releaseId}-${phase}`, requestHash = digest(request);
  if (saved) {
    requireCondition(saved.operationId === operationId && saved.requestHash === requestHash, 'OPERATION_REQUEST_CHANGED');
    const observed = await provider.discover({ phase, operationId, manifestHash, request });
    if (observed?.outcome !== 'applied') return { waiting: true, code: 'ORIGINAL_OPERATION_READBACK_REQUIRED', operationId };
    await journal.append(`${phase}.result`, { operationId, outcome: 'applied', result: observed.result });
    return observed.result;
  }
  await journal.assertNoUnresolvedOtherRelease();
  // These checks run immediately before the durable intent and callback. Never retry inside the callback.
  await provider.assertOwnership({ phase, manifest, manifestHash });
  if (phase === 'stage' && isFxBuildAdoption(manifest)) await provider.assertStageOperationAbsent(operationId);
  await journal.append(`${phase}.intent`, { operationId, requestHash, request });
  let applied;
  try { applied = await submit({ operationId, manifestHash, request }); }
  catch {
    await journal.append('release.waiting', { code: 'PROVIDER_OUTCOME_UNCERTAIN', phase, operationId });
    return { waiting: true, code: 'ORIGINAL_OPERATION_READBACK_REQUIRED', operationId };
  }
  requireCondition(applied && typeof applied === 'object', 'PROVIDER_ACKNOWLEDGEMENT_MISSING');
  await journal.append(`${phase}.result`, { operationId, outcome: 'applied', result: applied }); return applied;
}
export function assertBuildReceipt(receipt, manifest) {
  requireCondition(receipt?.schemaVersion === 1 && receipt.buildId === manifest.build.buildId
    && receipt.candidateSha === manifest.candidate.sha && receipt.sourceDigest === manifest.candidate.sourceDigest
    && receipt.lockDigest === manifest.candidate.lockDigest && /^[a-f0-9]{64}$/.test(receipt.artifactDigest || '')
    && (isFxBuildAdoption(manifest) ? sameRecoveredFxBuild(receipt, manifest) : receipt.controllerSha === manifest.controllerSha)
    && receipt.qualityPassed === true
    && receipt.performancePassed === true && receipt.node === manifest.build.node, 'BUILD_RECEIPT_MISMATCH');
}
function supplierBucketSmokeVerified(proof, manifest) {
  return !requiresSupplierBucketSmoke(manifest)
    || proof?.supplierBucket?.restrictedVerified === true && proof.supplierBucket.normalVerified === true;
}
function groupedPetroleumSmokeVerified(proof, manifest) {
  return !requiresGroupedPetroleumSmoke(manifest)
    || proof?.groupedPetroleum?.restrictedVerified === true && proof.groupedPetroleum.normalVerified === true
      && proof.groupedPetroleum.desktopVerified === true;
}
function tradingFxSmokeVerified(proof, manifest) {
  return !requiresTradingFxSmoke(manifest)
    || proof?.tradingFx?.restrictedVerified === true && proof.tradingFx.normalVerified === true
      && proof.tradingFx.desktopVerified === true;
}
function existingDraftSmokeVerified(proof, manifest) {
  return !requiresExistingDraftSmoke(manifest)
    || proof?.existingDraft?.desktopHeldVerified === true
      && proof.existingDraft.normalVerified === true && proof.existingDraft.restrictedVerified === true;
}
function releaseListPassed(proof) {
  return proof?.releaseList?.administratorReadVerified === true && proof.releaseList.seedHoldVerified === true
    && proof.releaseList.desktopVerified === true;
}

export function assertSmokeProof(proof, manifest, staged, { afterPrerequisites = false } = {}) {
  assertOutlookStartupSmoke(proof, manifest);
  requireTradeFxStageDenials(manifest, proof);
  if (manifest.paths?.includes('api/release-label.js')) {
    requireCondition(proof?.restrictedEvidence?.releaseLabelStagingVerified === true
      && proof.restrictedEvidence.releaseLabelSurface === 'settings-denied'
      && proof.normalRoleEvidence?.releaseLabelStagingVerified === true
      && proof.normalRoleEvidence.releaseLabelSurface === 'settings-button', 'SMOKE_RELEASE_LABEL_ROLE_REQUIRED');
  }
  if (requiresWeeklyOutcomeSmoke(manifest)) {
    requireCondition(proof?.releaseList?.administratorReadVerified === true && proof.releaseList.releasedEvidenceVerified === true
      && proof.releaseList.desktopVerified === true && proof.weeklyOutcome?.desktopVerified === true
      && proof.weeklyOutcome.unpublishedVerified === true, 'SMOKE_WEEKLY_OUTCOME_UNVERIFIED');
  } else if (isFixedExtraCostContinuation(manifest) || requiresDashboardExpectedProfitSmoke(manifest)) {
    requireCondition(proof?.releaseList?.administratorReadVerified === true && proof.releaseList.releasedEvidenceVerified === true
      && proof.releaseList.desktopVerified === true, 'SMOKE_RELEASED_INVOICE_EVIDENCE_UNVERIFIED');
  } else if (requiresReleaseListSmoke(manifest, afterPrerequisites)) {
    requireCondition(releaseListPassed(proof), 'SMOKE_RELEASE_LIST_HOLD_UNVERIFIED');
  }
  if (isAiModelCatalogContinuation(manifest)) {
    assertAiModelAccessProof(proof?.normalRoleEvidence?.aiModelAccess, staged);
    const aiSettings = proof?.normalRoleEvidence?.aiSettingsDesktop;
    requireCondition(aiSettings?.route === '/settings?section=ai' && aiSettings.rendered === true,
      'SMOKE_AI_SETTINGS_DESKTOP_UNVERIFIED');
  }
  if (carriesTermsPilot(manifest)) {
    const evidence = proof?.normalRoleEvidence;
    const api = evidence?.reads?.filter(row => row.module === 'terms_management');
    const desktop = evidence?.desktopChecks?.filter(row => row.module === 'terms_management');
    requireCondition(api?.length === 1 && api[0].path === '/api/functions/termsReviewList'
      && api[0].authenticated === true && api[0].status === 200 && api[0].dataVerified === true
      && desktop?.length === 1 && desktop[0].route === '/terms-management'
      && desktop[0].rendered === true && desktop[0].businessSurface === true
      && (!usesContractRegister(manifest) || desktop[0].contractRegister === true)
      && desktop[0].dataSource === api[0].path, 'TERMS_PILOT_DESKTOP_EVIDENCE_REQUIRED');
  }
  if (requiresStaffPaymentStageBinding(manifest)) {
    requireCondition(proof?.staffPaymentBinding?.deploymentId === staged.id
      && proof.staffPaymentBinding.manifestHash === digest(manifest) && proof.staffPaymentBinding.httpStatus === 401,
    'STAFF_PAYMENT_STAGE_BINDING_UNVERIFIED');
    const forecast = proof?.normalRoleEvidence?.reads?.filter(row => row.module === 'cashflow_forecast');
    requireCondition(staged.id !== staffPaymentStageRecovery.originalDeployment && forecast?.length === 1
      && forecast[0].path === '/api/functions/cashflowForecast' && forecast[0].authenticated === true && forecast[0].status === 200 && forecast[0].dataVerified === true,
    'STAFF_PAYMENT_RECOVERY_FORECAST_REQUIRED');
  }
  requireCondition(proof?.passed === true && proof.deploymentId === staged.id && proof.buildId === manifest.build.buildId
    && proof.login === true && proof.restrictedAccess === true && proof.businessWrites === 0
    && manifest.selection.modules.every(module => proof.modules?.includes(module))
    && (!manifest.selection.normalRole || proof.normalRole === true), 'STAGED_SMOKE_INCOMPLETE');
  requireCondition(supplierBucketSmokeVerified(proof, manifest), 'SMOKE_SUPPLIER_BUCKET_ROUTE_BOUNDARY_FAILED');
  requireCondition(groupedPetroleumSmokeVerified(proof, manifest), 'SMOKE_GROUPED_PETROLEUM_BOUNDARY_REQUIRED');
  requireCondition(tradingFxSmokeVerified(proof, manifest), 'SMOKE_TRADING_FX_BOUNDARY_REQUIRED');
  requireCondition(existingDraftSmokeVerified(proof, manifest), 'SMOKE_EXISTING_DRAFT_BOUNDARY_REQUIRED');
  if (requiresDashboardExpectedProfitSmoke(manifest)) assertDashboardExpectedProfitDesktopReceipt(proof?.dashboardExpectedProfit);
  if (requiresWorkNotificationsSmoke(manifest)) {
    requireCondition(proof?.workNotifications?.desktopVerified === true && proof.workNotifications.listReadVerified === true,
      'SMOKE_WORK_NOTIFICATIONS_DESKTOP_UNVERIFIED');
  }
  if (requiresDashboardGpAxisSmoke(manifest)) assertDashboardGpAxisDesktopReceipt(proof?.dashboardGpAxis);
  if (requiresDashboardSelectedYearSmoke(manifest)) assertDashboardSelectedYearDesktopReceipt(proof?.dashboardSelectedYear);
  if (isDashboardReporterContinuation(manifest)) assertDashboardGrossProfitChartReceipt(proof?.dashboardGrossProfit);
  if (isFixedExtraCostContinuation(manifest)) assertFixedExtraCostDesktopReceipt(proof?.fixedExtraCost);
  if (requiresMonthlyOfficeWorkbookSmoke(manifest)) {
    const report = proof?.monthlyOffice;
    requireCondition(report?.downloadVerified === true && report.tabsVerified === true && report.monthlyRowsVerified === true
      && report.hongKongCutoffVerified === true && report.outlinesVerified === true, 'SMOKE_MONTHLY_OFFICE_PROOF_REQUIRED');
  }
}
export function assertPreBootstrapProof(proof, manifest, staged) {
  requireTradeFxStageDenials(manifest, proof);
  const plan = manifest.prerequisites?.plan;
  const selected = manifest.selection.modules;
  const deferred = plan?.deferredModules;
  const completed = proof?.completedModules;
  const exactModules = (actual, expected) => Array.isArray(actual) && actual.length === expected.length
    && new Set(actual).size === actual.length && actual.every(module => expected.includes(module));
  requireCondition((manifest.selection.salesforce || manifest.selection.database) && plan?.deferSchemaDependentSmoke === true
    && Array.isArray(deferred) && deferred.length > 0 && new Set(deferred).size === deferred.length
    && deferred.every(module => selected.includes(module) && !['dashboard', 'markets'].includes(module))
    && proof?.passed === true && proof.mode === 'pre_bootstrap' && proof.manifestHash === digest(manifest)
    && proof.deploymentId === staged.id && proof.buildId === manifest.build.buildId && proof.isolationVerified === true
    && (!manifest.selection.normalRole || proof.normalRole === true)
    && proof.businessWrites === 0 && proof.bootstrapFingerprint === plan.bootstrapFingerprint
    && /^[a-f0-9]{64}$/.test(proof.bootstrapFingerprint || '') && exactModules(proof.deferredChecks, deferred)
    && exactModules(completed, selected.filter(module => !deferred.includes(module)))
    && Array.isArray(proof.completedChecks) && ['runtime_identity', 'authenticated_login', 'authentication_denials', 'request_isolation']
      .every(check => proof.completedChecks.includes(check)), 'PREBOOTSTRAP_STAGE_PROOF_REQUIRED');
  requireCondition(tradingFxSmokeVerified(proof, manifest), 'SMOKE_TRADING_FX_BOUNDARY_REQUIRED');
}
// A deferred Terms stage records only the checks possible before its schema exists.
// Both stage reentry and promotion must validate that same receipt.
export function assertRecordedStageProof(proof, manifest, staged, deferred, adoptedStemStage) {
  if (deferred) {
    assertPreBootstrapProof(proof, manifest, staged);
    if (isTermsPilot(manifest)) return;
  } else {
    requireTradeFxStageDenials(manifest, proof);
  }
  if (manifest.paths?.includes('api/release-label.js') || adoptedStemStage || requiresStaffPaymentStageBinding(manifest)
    || requiresSupplierBucketSmoke(manifest) || requiresGroupedPetroleumSmoke(manifest)
    || requiresExistingDraftSmoke(manifest) || !deferred && requiresTradingFxSmoke(manifest)) {
    assertSmokeProof(proof, manifest, staged);
  }
}
// The pinned Terms successor already has its verified schema. Run the entire
// desktop suite both before approval and again after migration readback.
export function needsDeferredSmoke(manifest) {
  return manifest.prerequisites?.plan?.deferSchemaDependentSmoke === true && !isTermsPilot(manifest);
}
export async function stageRelease({ manifest, journal, provider, build, smoke, beforeBootstrap, verifyStageBaseline,
  withStageOwnership = work => work(), verifyTradeFxRuntimeAdmission, readStemStageAdoption, handoverQualification = false }) {
  validateManifest(manifest); assertBuildReceipt(build, manifest);
  requireCondition(!isNomBWeeklyActivationContinuation(manifest),'NOM_B_WEEKLY_PROTECTED_WORKFLOW_REQUIRED');
  const phase = handoverQualification && isReleaseListControllerQualification(manifest) ? 'handover-qualification' : 'stage';
  await requireTradeFxRuntimeAdmission({ manifest, manifestHash:digest(manifest), phase, verify:verifyTradeFxRuntimeAdmission });
  requireCondition(typeof verifyStageBaseline === 'function', 'STAGE_BASELINE_VERIFIER_REQUIRED');
  const adoptStemStage = isStemProductionSuccessor(manifest);
  const staged = await withStageOwnership(async () => {
    await provider.assertOwnership({ phase: 'stage', manifest, manifestHash: digest(manifest) });
    const records = await journal.read();
    requireCondition(!events(records).some(event => event.event === 'release.terminated'), 'RELEASE_TERMINATED');
    if (!events(records).some(event => event.event === 'release.prepared')) await journal.append('release.prepared', { manifest });
    if (!events(records).some(event => event.event === 'build.passed')) await journal.append('build.passed', build);
    if (adoptStemStage) {
      requireCondition(typeof readStemStageAdoption === 'function'
        && !events(records).some(event => event.event === 'stage.intent'), 'STEM_PRODUCTION_STAGE_ADOPTION_REQUIRED');
      const recovery = await readStemStageAdoption();
      requireCondition(recovery?.receipt?.id === manifest.prerequisites.plan.stemProductionClosureId
        && digest(recovery.build) === digest(build) && digest(recovery.stage) === stemProductionOriginal.stagedResultDigest,
      'STEM_PRODUCTION_STAGE_ADOPTION_REQUIRED');
      await verifyStageBaseline();
      const ready = await provider.ready(recovery.stage.id);
      const adoption = stemProductionStageReceipt(manifest, ready);
      const chain = await journal.read();
      const saved = events(chain).filter(event => event.event === 'stage.result');
      requireCondition(saved.length <= 1 && (!saved[0] || digest(saved[0].data) === digest(adoption)),
        'STEM_PRODUCTION_STAGE_ADOPTION_REQUIRED');
      if (!saved.length) await journal.append('stage.result', adoption,
        { expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null });
      return ready;
    }
    const request = { buildId: build.buildId, artifactDigest: build.artifactDigest, candidateSha: manifest.candidate.sha,
      previousDeploymentId: manifest.previous.deploymentId, target: 'production', skipDomain: true, ...tradeFxRuntimeProfileBinding(manifest) };
    return executeOperation({ phase: 'stage', manifest, journal, provider, request,
      submit: context => provider.stage({ manifest, build, ...context }) });
  });
  if (staged.waiting) return staged;
  const ready = adoptStemStage ? staged : await provider.ready(staged.id);
  assertTradeFxRuntimeDeployment(manifest, ready);
  requireCondition(ready.id === staged.id && ready.state === 'READY' && ready.buildId === build.buildId
    && ready.artifactDigest === build.artifactDigest && ready.sha === manifest.candidate.sha && ready.target === 'production', 'STAGED_BUILD_NOT_READY');
  const records = await journal.read();
  const deferred = (manifest.selection.salesforce || manifest.selection.database) && needsDeferredSmoke(manifest);
  const acceptanceEvent = deferred ? 'stage.pre_bootstrap_passed' : 'smoke.passed';
  const existing = events(records).find(event => event.event === acceptanceEvent && event.data.deploymentId === ready.id);
  if (existing) assertRecordedStageProof(existing.data, manifest, ready, deferred, adoptStemStage);
  if (!existing) {
    const live = await provider.currentProduction();
    requireCondition(live.id !== ready.id && live.id === manifest.previous.deploymentId, 'PRODUCTION_BASELINE_CHANGED');
    const verifySmoke = deferred ? beforeBootstrap : smoke;
    requireCondition(typeof verifySmoke === 'function', 'QUALIFIED_PREBOOTSTRAP_VERIFIER_REQUIRED');
    const proof = await verifySmoke({ manifest, staged: ready });
    if (deferred) assertPreBootstrapProof(proof, manifest, ready);
    else assertSmokeProof(proof, manifest, ready);
    await withStageOwnership(async () => {
      await verifyStageBaseline();
      await journal.append(acceptanceEvent, proof);
    });
  } else await withStageOwnership(verifyStageBaseline);
  return { state: usesStaffPaymentReporterSuccessor(manifest) && !activatesStaffPaymentReporter(manifest) ? 'compatibility_staged'
    : deferred ? 'awaiting_authorized_bootstrap' : 'ready_for_decision', deferredChecks: deferred ? manifest.prerequisites.plan.deferredModules : [], manifestHash: digest(manifest), staged: ready,
    conditionalPrerequisites: manifest.selection.salesforce || manifest.selection.database };
}
// The publisher must be idempotent for this identity and resolve uncertain writes by readback.
export async function publishCompletedLabel({ manifest, journal, staged, publishReleaseLabel }) {
  const chain = events(await journal.read());
  const completion = chain.find(event => event.event === 'release.complete' && event.data.deploymentId === staged.id);
  const live = chain.find(event => event.event === 'live.passed' && event.data.passed === true
    && event.data.deploymentId === staged.id && event.data.buildId === manifest.build.buildId && event.data.observationMs >= 300000);
  const stamps = chain.filter(event => event.event === 'production.activated');
  requireCondition(completion && live && chain.indexOf(live) < chain.indexOf(completion) && stamps.length === 1, 'LABEL_COMPLETION_EVIDENCE_INVALID');
  const stamp = stamps[0].data;
  requireCondition(stamp.manifestHash === digest(manifest) && stamp.deploymentId === staged.id
    && stamp.buildId === manifest.build.buildId && Number.isFinite(Date.parse(stamp.activatedAt))
    && new Date(stamp.activatedAt).toISOString() === stamp.activatedAt
    && chain.indexOf(stamps[0]) < chain.indexOf(live), 'LABEL_ACTIVATION_EVIDENCE_INVALID');
  if (chain.some(event => event.event === 'label.published' && digest(event.data) === digest(stamp))) return { status: 'published' };
  try {
    const requests = chain.filter(event => event.event === 'label.publish_requested');
    requireCondition(requests.length <= 1 && requests.every(event => digest(event.data) === digest(stamp)
      && chain.indexOf(event) > chain.indexOf(completion)), 'LABEL_PUBLICATION_REQUEST_CHANGED');
    if (!requests.length) await journal.append('label.publish_requested', stamp);
    await publishReleaseLabel({ manifest, ...stamp });
    await journal.append('label.published', stamp);
    const verified = events(await journal.read()).some(event => event.event === 'label.published' && digest(event.data) === digest(stamp));
    requireCondition(verified, 'LABEL_PUBLICATION_JOURNAL_UNVERIFIED');
    return { status: 'published' };
  } catch (error) {
    const github = githubRequestDiagnostic(error);
    return { status: 'pending', code: 'RELEASE_LABEL_PUBLICATION_PENDING', ...(github ? { github } : {}) };
  }
}
export async function recordProductionActivation({ manifest, journal, provider, staged }) {
  const chain = events(await journal.read());
  const stamps = chain.filter(event => event.event === 'production.activated');
  requireCondition(stamps.length <= 1, 'LABEL_ACTIVATION_EVIDENCE_INVALID');
  if (stamps.length) {
    const stamp = stamps[0].data;
    requireCondition(stamp.manifestHash === digest(manifest) && stamp.deploymentId === staged.id
      && stamp.buildId === manifest.build.buildId && Number.isFinite(Date.parse(stamp.activatedAt))
      && new Date(stamp.activatedAt).toISOString() === stamp.activatedAt, 'LABEL_ACTIVATION_EVIDENCE_INVALID');
    return;
  }
  const live = await provider.currentProduction();
  requireCondition(live.id === staged.id && live.state === 'READY' && live.buildId === manifest.build.buildId
    && live.sha === manifest.candidate.sha && live.target === 'production' && live.artifactDigest === staged.artifactDigest,
  'LABEL_PRODUCTION_READBACK_INVALID');
  const stamp = { manifestHash: digest(manifest), deploymentId: staged.id, buildId: manifest.build.buildId, activatedAt: new Date().toISOString() };
  try { await journal.append('production.activated', stamp); }
  catch (error) {
    const saved = events(await journal.read()).filter(event => event.event === 'production.activated');
    if (saved.length !== 1 || digest(saved[0].data) !== digest(stamp)) throw error;
  }
}
export async function promoteRelease({ manifest, journal, provider, approval, prerequisites, reverifyPrerequisites, smoke, observe, publishReleaseLabel, verifyTradeFxRuntimeAdmission, verifySignedTradeFxLiveReadiness, withTradeFxReportingGrant, verifyApprovedTradeFxRates, withTradeFxEntrySettings, verifyTradeFxCashWitness, preflightStaffPaymentCutover, verifyStaffPaymentCutover }) {
  requireCondition(!touchesNomBForwardStage(manifest), 'NOM_B_FILING_CLIENT_STAGE_ONLY');
  const staffPayment = activatesStaffPaymentReporter(manifest);
  requireCondition(!usesStaffPaymentReporterSuccessor(manifest) || staffPayment, 'STAFF_PAYMENT_COMPATIBILITY_STAGE_ONLY');
  requireCondition(!staffPayment || typeof preflightStaffPaymentCutover === 'function' && typeof verifyStaffPaymentCutover === 'function',
    'STAFF_PAYMENT_PREALIAS_VERIFIER_REQUIRED');
  validateManifest(manifest);
  requireCondition(!isNomBWeeklyActivationContinuation(manifest),'NOM_B_WEEKLY_PROTECTED_WORKFLOW_REQUIRED');
  requireCondition(!isReleaseListControllerQualification(manifest), 'RELEASE_LIST_HANDOVER_QUALIFICATION_ONLY');
  const runtimeContinuation = usesTradeFxRuntimeContinuation(manifest);
  const dedicatedReporter = usesTradeFxDedicatedReporter(manifest);
  if (!runtimeContinuation && !dedicatedReporter) await requireTradeFxRuntimeAdmission({ manifest, manifestHash:digest(manifest), phase:'promote', verify:verifyTradeFxRuntimeAdmission });
  if (usesTradeFxSignedRuntime(manifest)) requireCondition(typeof verifySignedTradeFxLiveReadiness === 'function'
    && typeof withTradeFxReportingGrant === 'function' && typeof verifyApprovedTradeFxRates === 'function'
    && typeof withTradeFxEntrySettings === 'function' && typeof verifyTradeFxCashWitness === 'function',
  'TRADE_FX_SIGNED_RUNTIME_READINESS_UNVERIFIED');
  const records = await journal.read(), all = events(records), stage = phaseResult(records, 'stage');
  requireCondition(!all.some(event => event.event === 'release.terminated'), 'RELEASE_TERMINATED');
  const adoptedStemStage = isStemProductionSuccessor(manifest);
  const stagedReference = adoptedStemStage ? assertStemProductionStageReceipt(manifest, stage) : stage?.result;
  const preBootstrap = all.find(event => event.event === 'stage.pre_bootstrap_passed' && event.data.deploymentId === stagedReference?.id)?.data;
  const build = all.find(event => event.event === 'build.passed')?.data;
  const fullStage = all.find(event => event.event === 'smoke.passed' && event.data.deploymentId === stagedReference?.id);
  const deferred = needsDeferredSmoke(manifest);
  requireCondition(stagedReference && (deferred ? preBootstrap : fullStage), 'STAGED_ACCEPTANCE_REQUIRED');
  const acceptance = deferred ? preBootstrap : fullStage?.data;
  assertRecordedStageProof(acceptance, manifest, stagedReference, deferred, adoptedStemStage);
  assertBuildReceipt(build, manifest);
  if (!usesTradeFxSignedRuntime(manifest) && all.some(event => event.event === 'release.complete') && publishReleaseLabel) {
    const label = await publishCompletedLabel({ manifest, journal, staged: stagedReference, publishReleaseLabel });
    return { state: 'complete', deploymentId: stagedReference.id, reused: true, label };
  }
  const staged = await provider.ready(stagedReference.id);
  assertTradeFxRuntimeDeployment(manifest, staged);
  requireCondition(staged.id === stagedReference.id && staged.state === 'READY' && staged.buildId === manifest.build.buildId
    && staged.sha === manifest.candidate.sha && staged.target === 'production' && staged.artifactDigest === build.artifactDigest,
  'STAGED_ACCEPTANCE_CHANGED');
  if (adoptedStemStage) assertStemProductionStageReceipt(manifest, { ...stage, result: staged });
  assertAuthorization(approval, manifest, staged);
  await provider.verifyApproval(approval, { manifest, staged });
  if (runtimeContinuation || dedicatedReporter) await requireTradeFxRuntimeAdmission({ manifest, manifestHash:digest(manifest),
    phase: requiresDedicatedReporterPrerequisiteReadback(manifest) ? 'pre-prerequisites' : 'promote', staged,
    verify:verifyTradeFxRuntimeAdmission });
  const completeTradeFx = () => completeTradeFxCashWitness({
    manifest, approval, staged, journal, provider, verifyTradeFxCashWitness, publishReleaseLabel,
  });
  if (usesTradeFxSignedRuntime(manifest) && all.some(event => event.event === 'trade_fx.entry_activation.result')) {
    return completeTradeFx();
  }
  if (all.some(event => event.event === 'release.complete')) {
    requireCondition(!usesTradeFxSignedRuntime(manifest), 'TRADE_FX_CASH_ENTRY_RECEIPT_UNVERIFIED');
    return { state: 'complete', deploymentId: staged.id, reused: true };
  }
  if (usesTradeFxSignedRuntime(manifest) && !all.some(event => event.event === 'prerequisites.intent')) {
    await withTradeFxEntrySettings(({readStaffGrantPlan}) => readStaffGrantPlan(manifest));
  }
  if (requiresDeveeDesktopCheckpoint(manifest)) await recordDeveeDesktopApproval({ journal, approval });
  else if (!all.some(event => event.event === 'approval.accepted')) await journal.append('approval.accepted', approval);
  let signingRateDigest, reusedPrerequisites;
  if (manifest.selection.salesforce || manifest.selection.database) {
    if (staffPayment) await preflightStaffPaymentCutover();
    await journal.assertNoUnresolvedOtherRelease();
    await provider.assertOwnership({ phase: 'prerequisites', manifest, manifestHash: digest(manifest) });
    requireCondition(typeof prerequisites === 'function', 'APPROVED_PREREQUISITES_REQUIRED');
    const prior = phaseResult(records, 'prerequisites');
    requireCondition(!prior || prior.outcome === 'applied', 'PREREQUISITE_RELEASE_CLOSED');
    let prerequisite = all.find(event => event.event === 'prerequisites.passed')?.data || prior?.result;
    reusedPrerequisites = Boolean(prerequisite);
    if (!prerequisite) {
      const operationId = `${manifest.releaseId}-prerequisites`, request = { planDigest: digest(manifest.prerequisites), candidateSha: manifest.candidate.sha };
      const intent = all.find(event => event.event === 'prerequisites.intent')?.data;
      if (intent) requireCondition(intent.operationId === operationId && intent.requestHash === digest(request), 'PREREQUISITE_INTENT_CHANGED');
      else await journal.append('prerequisites.intent', { operationId, requestHash: digest(request), request });
      // Reentry resumes the qualified adapter's own per-operation journal/readback;
      // it must never resubmit an uncertain provider operation.
      const result = await prerequisites({ manifest, approval });
      requireCondition(result?.passed === true && result.manifestHash === digest(manifest) && result.backwardCompatible === true, 'PREREQUISITE_VERIFICATION_REQUIRED');
      await journal.append('prerequisites.result', { operationId, outcome: 'applied', result });
      await journal.append('prerequisites.passed', result);
      prerequisite = result;
    }
    const prerequisiteDigest = digest(prerequisite);
    const historyRequired = requiresCompanyFxHistorySmoke(manifest);
    const signingRateRequired = hasTradingFxSigningLocator(manifest.prerequisites?.plan);
    const savedSmoke = events(await journal.read()).find(event => event.event === 'prerequisites.smoke_passed'
      && event.data.prerequisiteDigest === prerequisiteDigest && event.data.deploymentId === staged.id
      && supplierBucketSmokeVerified(event.data, manifest)
      && groupedPetroleumSmokeVerified(event.data, manifest)
      && tradingFxSmokeVerified(event.data, manifest)
      && existingDraftSmokeVerified(event.data, manifest)
      && (!isReleaseListReporterContinuation(manifest) || releaseListPassed(event.data))
      && (!signingRateRequired || isDigest(event.data.signingRateDigest))
      && (!historyRequired || event.data.companyFxHistory?.readVerified === true && event.data.companyFxHistory?.writeDenied === true));
    if (savedSmoke && isTermsPilot(manifest)) {
      assertSmokeProof(savedSmoke.data, manifest, staged, { afterPrerequisites: true });
    }
    if (savedSmoke) signingRateDigest = savedSmoke.data.signingRateDigest;
    else {
      const currentStage = await provider.ready(staged.id);
      requireCondition(currentStage.id === staged.id && currentStage.state === 'READY' && currentStage.buildId === staged.buildId
        && currentStage.sha === staged.sha && currentStage.target === staged.target && currentStage.artifactDigest === staged.artifactDigest,
      'STAGED_ACCEPTANCE_CHANGED');
      const acceptance = await smoke({ manifest, staged: currentStage, afterPrerequisites: true });
      assertSmokeProof(acceptance, manifest, currentStage, { afterPrerequisites:true });
      requireCondition(!historyRequired || acceptance.companyFxHistory?.readVerified === true
        && acceptance.companyFxHistory?.writeDenied === true, 'SMOKE_COMPANY_FX_HISTORY_REQUIRED');
      requireCondition(!signingRateRequired || isDigest(acceptance.signingRateDigest), 'SMOKE_TRADING_FX_CURRENT_RATE_UNVERIFIED');
      signingRateDigest = acceptance.signingRateDigest;
      await journal.append('prerequisites.smoke_passed', { ...acceptance, prerequisiteDigest });
    }
  }
  const previousResult = phaseResult(await journal.read(), 'promote');
  const current = await provider.currentProduction();
  requireCondition(current.id === manifest.previous.deploymentId || previousResult?.result?.id === current.id
    || events(await journal.read()).some(event => event.event === 'promote.intent') && current.id === staged.id, 'PRODUCTION_BASELINE_CHANGED');
  if (reusedPrerequisites && current.id === manifest.previous.deploymentId && isStaffPaymentStageRecovery(manifest)) {
    const readback = await prerequisites({ manifest, approval });
    requireCondition(readback?.passed === true && readback.manifestHash === digest(manifest)
      && readback.backwardCompatible === true, 'STAFF_PAYMENT_RECOVERY_PREREQUISITES_CHANGED');
  }
  if (reusedPrerequisites && current.id === manifest.previous.deploymentId
    && manifest.prerequisites?.plan?.tradingFxProductionBootstrapRecoveryReceiptId !== undefined) {
    requireCondition(typeof reverifyPrerequisites === 'function', 'TRADING_FX_SALES_SUPPORT_READBACK_REQUIRED');
    await reverifyPrerequisites();
  }
  if (usesTradeFxSignedRuntime(manifest) && current.id === manifest.previous.deploymentId) {
    const staff = await withTradeFxEntrySettings(native => ensureTradeFxStaffGrants({
      manifest, approval, staged, journal, provider, ...native,
    }));
    if (staff.waiting) return staff;
    const grant = await withTradeFxReportingGrant(native => ensureTradeFxReportingGrant({
      manifest, approval, staged, journal, provider, ...native,
    }));
    if (grant.waiting) return grant;
  }
  let reportingReadiness;
  if (manifest.runtimeProfile !== undefined && !runtimeContinuation && !dedicatedReporter) {
    const chain = events(await journal.read());
    const firstSubmission = !chain.some(event => event.event === 'promote.intent');
    if (firstSubmission) {
      reportingReadiness = await requireTradeFxRuntimeAdmission({ manifest, manifestHash:digest(manifest),
        phase:'reporting-readiness', verify:verifyTradeFxRuntimeAdmission, staged });
      await journal.append('trade_fx.reporting_readiness', reportingReadiness);
    } else {
      const intentIndex = chain.findIndex(event => event.event === 'promote.intent');
      reportingReadiness = chain.slice(0,intentIndex).findLast(event => event.event === 'trade_fx.reporting_readiness'
        && event.data.deploymentId === staged.id && event.data.buildId === manifest.build.buildId
        && event.data.manifestHash === digest(manifest) && (usesTradeFxSignedRuntime(manifest)
          ? isDigest(event.data.reportingActorHash) : event.data.queryable === true)
        && event.data.businessEntryClosed === true && event.data.reportingGrantVerified === true && event.data.businessWrites === 0)?.data;
      requireCondition(reportingReadiness,'TRADE_FX_REPORTING_READINESS_UNVERIFIED');
    }
  }
  if (staffPayment) {
    const proof = await verifyStaffPaymentCutover({ staged });
    if (proof?.waiting) return proof;
    requireCondition(proof?.manifestHash === digest(manifest) && proof.deploymentId === staged.id && proof.buildId === staged.buildId
      && proof.hourlyJobVerified === true && proof.flagVerified === true && proof.reporterGetVerified === true
      && proof.reporterUnauthenticatedGetDenied === true && proof.businessWrites === 0, 'STAFF_PAYMENT_PREALIAS_READINESS_UNVERIFIED');
  }
  if (carriesTermsPilot(manifest) || isNomBWeeklyReporterContinuation(manifest) || requiresDedicatedReporterPrerequisiteReadback(manifest)) {
    await requireTradeFxRuntimeAdmission({ manifest, manifestHash: digest(manifest), phase: 'promote', staged,
      verify: verifyTradeFxRuntimeAdmission });
  }
  const promoted = await executeOperation({ phase: 'promote', manifest, journal, provider,
    request: { deploymentId: staged.id, previousDeploymentId: manifest.previous.deploymentId, buildId: manifest.build.buildId },
    submit: context => provider.promote({ manifest, staged, approval, ...context }) });
  if (promoted.waiting) return promoted;
  requireCondition(promoted.id === staged.id, 'PROMOTED_DEPLOYMENT_MISMATCH');
  if (publishReleaseLabel) await recordProductionActivation({ manifest, journal, provider, staged });
  const activateTradeFxEntry = async () => {
    const activation = await withTradeFxEntrySettings(native => ensureTradeFxEntryActivation({
      manifest,approval,staged,journal,provider,...native,
    }));
    if (activation.waiting) return activation;
    return completeTradeFx();
  };
  if (usesTradeFxSignedRuntime(manifest)) {
    const ready = events(await journal.read()).some(event => event.event === 'trade_fx.live_readiness');
    if (ready) return activateTradeFxEntry();
  }
  const financeCheckpoint = usesTradeFxSignedRuntime(manifest)
    ? events(await journal.read()).findLast(event=>event.event==='trade_fx.finance_wait')?.data : undefined;
  let tradeFxCanActivateEntry=false;
  try {
    const runtimeReadiness = await requireSignedTradeFxLiveReadiness({ manifest, staged, manifestHash:digest(manifest),
      reportingActorHash:reportingReadiness?.reportingActorHash, collect:verifySignedTradeFxLiveReadiness });
    let rates;
    if (usesTradeFxSignedRuntime(manifest)) {
      rates = await verifyApprovedTradeFxRates({ manifest, staged });
      const pending=rates?.pendingRangeCases??0;
      requireCondition(rates?.manifestHash === digest(manifest) && rates.deploymentId === staged.id
        && rates.buildId === manifest.build.buildId && Number.isInteger(pending) && pending>=0
        && pending<=manifest.reviewedRateCases.filter(item=>item.binding==='terms').length
        && rates.approvedRangeCases === 2-pending && rates.verifiedGapCases === 1
        && rates.businessWrites === 0,'TRADE_FX_APPROVED_RATE_VERIFICATION_REQUIRED');
    }
    const live=financeCheckpoint ? reuseTradeFxFinanceObservation({manifest,staged,checkpoint:financeCheckpoint})
      : await observe({ manifest, staged, durationMs: 300000, ...(signingRateDigest ? { signingRateDigest } : {}) });
    requireCondition(live?.passed === true && live.deploymentId === staged.id && live.buildId === manifest.build.buildId
      && live.observationMs >= 300000, 'LIVE_VERIFICATION_FAILED');
    if (usesTradeFxSignedRuntime(manifest)) {
      if (rates.pendingRangeCases>0) {
        return await recordTradeFxFinanceWait({manifest,staged,live,runtimeReadiness,rates,journal,provider,saved:financeCheckpoint});
      }
      await recordTradeFxLiveReadiness({ manifest, staged, live, runtimeReadiness, rates, journal, provider });
      tradeFxCanActivateEntry=true;
    } else {
      const safeObservation = verifyTradeFxCanonicalActivation(manifest, live, staged, digest(manifest), acceptance.tradeFxStagedDenials);
      await journal.append('live.passed', {
        ...safeObservation, ...(runtimeReadiness ? { tradeFxSignedRuntimeReadiness:runtimeReadiness } : {}),
      }); await journal.append('release.complete', { deploymentId: staged.id });
    }
  } catch (error) {
    const failure = error?.liveObservationFailure;
    const observationFailure = ['runtime_identity', 'static_identity', 'module_auth_boundary'].includes(failure?.probe)
      && ['transport', 'response', 'body', 'identity'].includes(failure.kind)
      && Number.isSafeInteger(failure.sample) && failure.sample > 0 && failure.sample === failure.completedSamples + 1
      && Number.isSafeInteger(failure.elapsedMs) && failure.elapsedMs >= 0
      ? { probe: failure.probe, kind: failure.kind, sample: failure.sample, completedSamples: failure.completedSamples,
        elapsedMs: failure.elapsedMs,
        ...(manifest.selection.modules.includes(failure.module) ? { module: failure.module } : {}),
        ...(Number.isSafeInteger(failure.httpStatus) && failure.httpStatus >= 100 && failure.httpStatus <= 599
          ? { httpStatus: failure.httpStatus } : {}) }
      : undefined;
    const stillCurrent = await provider.currentProduction();
    if (stillCurrent.id !== staged.id) return { state: 'intervention_required', code: 'NEWER_PRODUCTION_PRESERVED' };
    if (runtimeContinuation) return { state: 'intervention_required', code: 'TRADE_FX_RUNTIME_CONTINUATION_LIVE_UNVERIFIED', deploymentId: staged.id };
    if (staffPayment) return { state: 'intervention_required', code: 'STAFF_PAYMENT_LIVE_VERIFICATION_UNVERIFIED', deploymentId: staged.id };
    if (financeCheckpoint) return {state:'intervention_required', code:'TRADE_FX_FINANCE_RECHECK_REQUIRED', deploymentId:staged.id};
    const compatibility = await provider.rollbackCompatibility({ manifest, previous: manifest.previous });
    if (compatibility?.compatible !== true || compatibility.deploymentId !== manifest.previous.deploymentId)
      return { state: 'intervention_required', code: 'ROLLBACK_COMPATIBILITY_UNPROVEN' };
    const rolledBack = await executeOperation({ phase: 'rollback', manifest, journal, provider,
      request: { deploymentId: manifest.previous.deploymentId, currentDeploymentId: staged.id, compatibilityDigest: digest(compatibility) },
      submit: context => provider.rollback({ manifest, previous: manifest.previous, ...context }) });
    if (rolledBack.waiting) return rolledBack;
    await provider.verifyRollback({ manifest, previous: manifest.previous });
    return { state: 'rolled_back', deploymentId: manifest.previous.deploymentId,
      ...(observationFailure ? { observationFailure } : {}) };
  }
  if (tradeFxCanActivateEntry) return activateTradeFxEntry();
  if (publishReleaseLabel) {
    const label = await publishCompletedLabel({ manifest, journal, staged, publishReleaseLabel });
    return { state: 'complete', deploymentId: staged.id, label };
  }
  return { state: 'complete', deploymentId: staged.id };
}

async function recordDeveeDesktopApproval({ journal, approval }) {
  const trusted = row => row.creator?.id === 41898282 && row.creator.login === 'github-actions[bot]';
  const current = records => {
    const matching = records.filter(row => ['approval.accepted', 'approval.reconfirmed'].includes(row.payload.event)
      && row.payload.data.runId === approval.runId);
    requireCondition(matching.length <= 1 && (!matching.length || trusted(matching[0])
      && digest(matching[0].payload.data) === digest(approval)), 'DEVEE_DESKTOP_APPROVAL_JOURNAL_CONFLICT');
    return matching[0];
  };
  const chain = await journal.read();
  const initial = chain.filter(row => row.payload.event === 'approval.accepted');
  requireCondition(initial.length <= 1 && (!initial.length || trusted(initial[0]))
    && (initial.length === 1 || !chain.some(row => row.payload.event === 'approval.reconfirmed')),
  'DEVEE_DESKTOP_APPROVAL_JOURNAL_CONFLICT');
  if (current(chain)) return;
  const event = initial.length ? 'approval.reconfirmed' : 'approval.accepted';
  const previousHash = chain.at(-1)?.payload.recordHash ?? null;
  let saved;
  try {
    saved = await journal.append(event, approval, { expectedPreviousHash: previousHash });
  } catch (error) {
    // Resolve this exact append before prerequisite dispatch. The protected runner never reposts it.
    saved = current(await journal.read());
    if (!saved) throw error;
  }
  requireCondition(saved && trusted(saved) && saved.payload.event === event && saved.payload.sequence === chain.length
    && saved.payload.previousHash === previousHash && digest(saved.payload.data) === digest(approval), 'DEVEE_DESKTOP_APPROVAL_JOURNAL_CONFLICT');
}


// Salesforce does not provide an idempotency key for PermissionSetAssignment.
// An uncertain native create is always resolved by exact assignment readback.
export async function ensureTradeFxReportingGrant({ manifest, approval, staged, journal, provider, readGrant, assign }) {
  assertAuthorization(approval, manifest, staged);
  requireCondition(usesTradeFxSignedRuntime(manifest),'TRADE_FX_REPORTING_GRANT_NOT_IN_SCOPE');
  const chain = events(await journal.read());
  const prerequisite = chain.find(event => event.event === 'prerequisites.passed')?.data;
  requireCondition(prerequisite?.passed === true && prerequisite.manifestHash === digest(manifest)
    && prerequisite.salesforce?.order === 'devee-mirror-qat-production' && prerequisite.salesforce.mirrorVerified === true,
  'TRADE_FX_REPORTING_GRANT_PREREQUISITES_UNVERIFIED');
  const first = await readGrant();
  requireCondition(/^0PS[a-zA-Z0-9]{15}$/u.test(first.permissionSetId),'TRADE_FX_REPORTING_GRANT_NATIVE_SET_INVALID');
  const phase = 'trade_fx.reporting_grant';
  const saved = chain.find(event => event.event === phase+'.intent');
  if (first.assigned && !saved) return { assigned:true, reused:true };
  requireCondition(first.assigned || !chain.some(event => event.event === phase+'.result'),
    'TRADE_FX_REPORTING_GRANT_NO_LONGER_PRESENT');
  const request = { actorHash:manifest.reportingActorHash, permissionSet:TRADE_FX_REPORTING_PERMISSION,
    permissionSetId:first.permissionSetId, deploymentId:staged.id, previousDeploymentId:manifest.previous.deploymentId };
  if (saved) requireCondition(saved.data.requestHash === digest(request),'TRADE_FX_REPORTING_GRANT_NATIVE_SET_CHANGED');
  const same = state => state.permissionSetId === first.permissionSetId;
  return executeOperation({ phase, manifest, journal, request, provider:{
    async assertOwnership() {
      await provider.verifyApproval(approval,{ manifest, staged });
      await provider.assertOwnership({ phase:'prerequisites' });
      const current = await provider.currentProduction();
      requireCondition(current.id === manifest.previous.deploymentId && current.sha === manifest.previous.sha,
        'TRADE_FX_REPORTING_GRANT_BASELINE_CHANGED');
      assertAuthorization(approval,manifest,staged);
    },
    async discover() {
      const actual = await readGrant();
      return same(actual) && actual.assigned ? { outcome:'applied', result:{ assigned:true } } : { outcome:'unknown' };
    },
  }, async submit() {
    const before = await readGrant();
    requireCondition(same(before),'TRADE_FX_REPORTING_GRANT_NATIVE_SET_CHANGED');
    if (!before.assigned) {
      const current = await provider.currentProduction();
      requireCondition(current.id === manifest.previous.deploymentId && current.sha === manifest.previous.sha,
        'TRADE_FX_REPORTING_GRANT_BASELINE_CHANGED');
      assertAuthorization(approval,manifest,staged);
      await assign(before.permissionSetId);
    }
    const actual = await readGrant();
    requireCondition(same(actual) && actual.assigned,'TRADE_FX_REPORTING_GRANT_READBACK_REQUIRED');
    return { assigned:true };
  }});
}


// Both the Finance wait and completed readiness require the same verified, closed ledger.
async function verifiedTradeFxObservation({manifest,staged,live,runtimeReadiness,rates,provider}) {
  const manifestHash = validateManifest(manifest);
  requireCondition(usesTradeFxSignedRuntime(manifest) && runtimeReadiness?.completeEmptyProjection === true
    && runtimeReadiness.cashWitnessAbsent === true && runtimeReadiness.entryClosedDuringProbe === true
    && runtimeReadiness.businessWrites === 0 && live?.passed === true && live.deploymentId === staged.id
    && live.buildId === manifest.build.buildId && live.observationMs >= 300000 && live.businessWrites === 0
    && live.tradeFxCanonicalReadback === undefined
    && rates?.manifestHash === manifestHash && rates.deploymentId === staged.id && rates.buildId === manifest.build.buildId
    && rates.verifiedGapCases === 1 && rates.businessWrites === 0,
  'TRADE_FX_LIVE_READINESS_UNVERIFIED');
  const current = await provider.currentProduction();
  requireCondition(current.id === staged.id && current.buildId === manifest.build.buildId
    && current.sha === manifest.candidate.sha,'TRADE_FX_LIVE_READINESS_ALIAS_CHANGED');
  assertTradeFxRuntimeDeployment(manifest,current);
  return {manifestHash,deploymentId:staged.id,buildId:manifest.build.buildId,observationMs:live.observationMs,
    signedRuntimeVerified:true,confirmedGapCases:1,cashWitnessAbsent:true,entryClosedDuringProbe:true,businessWrites:0};
}

export function reuseTradeFxFinanceObservation({manifest,staged,checkpoint}) {
  requireCondition(checkpoint?.manifestHash===validateManifest(manifest) && checkpoint.deploymentId===staged.id
    && checkpoint.buildId===manifest.build.buildId && Number.isFinite(checkpoint.observationMs) && checkpoint.observationMs>=300000
    && checkpoint.signedRuntimeVerified===true && checkpoint.confirmedGapCases===1 && checkpoint.cashWitnessAbsent===true
    && checkpoint.entryClosedDuringProbe===true && checkpoint.businessWrites===0 &&
    Number.isInteger(checkpoint.pendingRangeCases) && checkpoint.pendingRangeCases>0
    && checkpoint.pendingRangeCases<=manifest.reviewedRateCases.filter(item=>item.binding==='terms').length,
  'TRADE_FX_FINANCE_WAIT_UNVERIFIED');
  return {passed:true,deploymentId:staged.id,buildId:manifest.build.buildId,observationMs:checkpoint.observationMs,businessWrites:0};
}

export async function recordTradeFxFinanceWait({manifest,staged,live,runtimeReadiness,rates,journal,provider,saved}) {
  const pending=rates.pendingRangeCases;
  const proof={...await verifiedTradeFxObservation({manifest,staged,live,runtimeReadiness,rates,provider}),pendingRangeCases:pending};
  requireCondition(rates.approvedRangeCases===2-pending,'TRADE_FX_FINANCE_WAIT_UNVERIFIED');
  reuseTradeFxFinanceObservation({manifest,staged,checkpoint:proof});
  if (saved) reuseTradeFxFinanceObservation({manifest,staged,checkpoint:saved});
  else await journal.append('trade_fx.finance_wait',proof);
  return {waiting:true,state:'awaiting_trade_fx_finance_approval',code:'TRADE_FX_FINANCE_APPROVAL_PENDING',
    deploymentId:staged.id,pendingRangeCases:pending,entryEnabled:false};
}

export async function recordTradeFxLiveReadiness({ manifest, staged, live, runtimeReadiness, rates, journal, provider }) {
  requireCondition(rates?.approvedRangeCases===2 && (rates.pendingRangeCases??0)===0,'TRADE_FX_LIVE_READINESS_UNVERIFIED');
  const proof={...await verifiedTradeFxObservation({manifest,staged,live,runtimeReadiness,rates,provider}),approvedRateCases:2};
  const previous = events(await journal.read()).findLast(event => event.event === 'trade_fx.live_readiness'
    && event.data.manifestHash === proof.manifestHash && event.data.deploymentId === staged.id
    && event.data.buildId === manifest.build.buildId)?.data;
  if (previous) return previous;
  await journal.append('trade_fx.live_readiness',proof);
  return proof;
}


async function requireTradeFxStaffAccess(manifest, readStaffAccess) {
  requireCondition(typeof readStaffAccess === 'function','TRADE_FX_STAFF_ACCESS_UNVERIFIED');
  const proof=await readStaffAccess(manifest.staffAccessDigest);
  requireCondition(proof?.staffAccessDigest===manifest.staffAccessDigest && proof.businessWrites===0
    && Number.isSafeInteger(proof.activeDirectGrants) && proof.activeDirectGrants>=2,'TRADE_FX_STAFF_ACCESS_UNVERIFIED');
}

export async function ensureTradeFxStaffGrants({manifest,approval,staged,journal,provider,readStaffGrantPlan,submitStaffGrants,readEntry}) {
  const manifestHash=validateManifest(manifest);
  assertAuthorization(approval,manifest,staged);
  requireCondition(usesTradeFxSignedRuntime(manifest) && manifest.authorization.actions.includes('assign_reviewed_trade_fx_staff'),
    'TRADE_FX_STAFF_GRANT_NOT_APPROVED');
  const chain=events(await journal.read());
  const prerequisite=chain.find(event=>event.event==='prerequisites.passed')?.data;
  requireCondition(prerequisite?.passed===true && prerequisite.manifestHash===manifestHash
    && prerequisite.salesforce?.order==='devee-mirror-qat-production' && prerequisite.salesforce.mirrorVerified===true,
  'TRADE_FX_STAFF_GRANT_PREREQUISITES_UNVERIFIED');
  const phase='trade_fx.staff_grants';
  const saved=chain.find(event=>event.event===phase+'.intent')?.data;
  const first=await readStaffGrantPlan(manifest);
  if (first.missingCount===0 && !saved) return { assigned:true,reused:true,businessWrites:0 };
  requireCondition(first.missingCount===0 || !chain.some(event=>event.event===phase+'.result'),'TRADE_FX_STAFF_GRANT_NO_LONGER_PRESENT');
  const plan=saved?.request.plan??first;
  requireCondition(isDigest(plan.setDigest) && isDigest(plan.missingDigest) && Number.isSafeInteger(plan.missingCount)
    && plan.missingCount>0 && plan.missingCount<=200 && first.setDigest===plan.setDigest,'TRADE_FX_STAFF_GRANT_NATIVE_SCOPE_CHANGED');
  const request={deploymentId:staged.id,previousDeploymentId:manifest.previous.deploymentId,staffAccessDigest:manifest.staffAccessDigest,plan};
  const result={assigned:true,grantsSubmitted:plan.missingCount,businessWrites:0};
  return executeOperation({phase,manifest,journal,request,provider:{
    async assertOwnership() {
      await provider.verifyApproval(approval,{manifest,staged});
      await provider.assertOwnership({phase:'prerequisites',manifest,manifestHash});
      await checkSafeAssignmentBoundary();
    },
    async discover() {
      return first.missingCount===0 ? {outcome:'applied',result} : {outcome:'unknown'};
    },
  },async submit(){
    await checkSafeAssignmentBoundary();
    const checked=await readStaffGrantPlan(manifest);
    requireCondition(digest(checked)===digest(plan),'TRADE_FX_STAFF_GRANT_PLAN_CHANGED');
    await submitStaffGrants(checked);
    const observed=await readStaffGrantPlan(manifest);
    requireCondition(observed.setDigest===plan.setDigest && observed.missingCount===0,'TRADE_FX_STAFF_GRANT_READBACK_REQUIRED');
    return result;
  }});

  async function checkSafeAssignmentBoundary() {
    const current=await provider.currentProduction();
    requireCondition(current.id===manifest.previous.deploymentId && current.sha===manifest.previous.sha,
      'TRADE_FX_STAFF_GRANT_ALIAS_CHANGED');
    const flags=await readEntry();
    requireCondition(flags.valuation===false && flags.entry===false && flags.legacyFx===false && flags.legacyCash===false,
      'TRADE_FX_STAFF_GRANT_ENTRY_MUST_BE_CLOSED');
    assertAuthorization(approval,manifest,staged);
  }
}

export async function ensureTradeFxEntryActivation({manifest,approval,staged,journal,provider,readEntry,activateEntry,readStaffAccess}) {
  const manifestHash=validateManifest(manifest);
  assertAuthorization(approval,manifest,staged);
  requireCondition(usesTradeFxSignedRuntime(manifest) && manifest.authorization.actions.includes('enable_trade_fx_v2_entry'),
    'TRADE_FX_ENTRY_ACTIVATION_NOT_APPROVED');
  const chain=events(await journal.read());
  const readiness=chain.findLast(event=>event.event==='trade_fx.live_readiness')?.data;
  requireCondition(readiness?.manifestHash===manifestHash && readiness.deploymentId===staged.id
    && readiness.buildId===manifest.build.buildId && readiness.observationMs>=300000
    && readiness.signedRuntimeVerified===true && readiness.approvedRateCases===2 && readiness.confirmedGapCases===1
    && readiness.cashWitnessAbsent===true && readiness.entryClosedDuringProbe===true && readiness.businessWrites===0,
  'TRADE_FX_LIVE_READINESS_UNVERIFIED');
  const checkAlias=async()=>{
    const current=await provider.currentProduction();
    requireCondition(current.id===staged.id&&current.sha===manifest.candidate.sha&&current.buildId===manifest.build.buildId,
      'TRADE_FX_ENTRY_ACTIVATION_ALIAS_CHANGED');
    assertTradeFxRuntimeDeployment(manifest,current);
  };
  await checkAlias();
  const phase='trade_fx.entry_activation';
  const saved=chain.find(event=>event.event===phase+'.intent');
  const observed=await readEntry();
  const before=saved?.data.request.before??observed;
  requireCondition(before.valuation===false&&before.entry===false
    && typeof before.legacyFx==='boolean' && typeof before.legacyCash==='boolean'
    && (before.recordId===null || /^[a-zA-Z0-9]{18}$/u.test(before.recordId)),'TRADE_FX_ENTRY_PREIMAGE_UNVERIFIED');
  const openedAt=saved?.data.request.openedAt??new Date().toISOString();
  const request={deploymentId:staged.id,buildId:manifest.build.buildId,readinessDigest:digest(readiness),
    staffAccessDigest:manifest.staffAccessDigest,before,openedAt};
  if (saved) requireCondition(saved.data.requestHash===digest(request),'TRADE_FX_ENTRY_ACTIVATION_INTENT_CHANGED');
  function active(value) {
    return value.valuation===true&&value.entry===true&&value.legacyFx===before.legacyFx&&value.legacyCash===before.legacyCash
      && /^[a-zA-Z0-9]{18}$/u.test(value.recordId)&&(before.recordId===null||value.recordId===before.recordId);
  }
  const result={entryEnabled:true,legacySettingsPreserved:true,businessWrites:0};
  if (chain.some(event=>event.event===phase+'.result'))
    requireCondition(active(observed),'TRADE_FX_ENTRY_ACTIVATION_READBACK_REQUIRED');
  return executeOperation({ phase,manifest,journal,request,provider:{
    async assertOwnership() {
      await provider.verifyApproval(approval,{manifest,staged});
      await provider.assertOwnership({phase:'prerequisites'});
      await checkAlias();
      assertAuthorization(approval,manifest,staged);
      await requireTradeFxStaffAccess(manifest,readStaffAccess);
    },
    async discover() {
      return active(observed)?{outcome:'applied',result}:{outcome:'unknown'};
    },
  }, async submit(){
    const current=await readEntry();
    requireCondition(digest(current)===digest(before),'TRADE_FX_ENTRY_PREIMAGE_CHANGED');
    await checkAlias();
    assertAuthorization(approval,manifest,staged);
    await activateEntry(before);
    requireCondition(active(await readEntry()),'TRADE_FX_ENTRY_ACTIVATION_READBACK_REQUIRED');
    return result;
  }});
}

export async function completeTradeFxCashWitness({ manifest, approval, staged, journal, provider, verifyTradeFxCashWitness, publishReleaseLabel }) {
  const manifestHash=validateManifest(manifest);
  assertAuthorization(approval,manifest,staged);
  requireCondition(usesTradeFxSignedRuntime(manifest), 'TRADE_FX_CASH_WITNESS_OUT_OF_SCOPE');
  const chain=events(await journal.read());
  const readiness=chain.findLast(event => event.event==='trade_fx.live_readiness')?.data;
  const intent=chain.findLast(event => event.event==='trade_fx.entry_activation.intent');
  const applied=chain.findLast(event => event.event==='trade_fx.entry_activation.result');
  const isExact=value=>value?.manifestHash===manifestHash && value?.deploymentId===staged.id
    && value?.buildId===manifest.build.buildId;
  const request=intent?.data.request;
  const openedAt=request?.openedAt;
  requireCondition(chain.some(event => event.event==='approval.accepted' && digest(event.data)===digest(approval))
    && isExact(readiness) && readiness.observationMs>=300000 && readiness.businessWrites===0
    && readiness.signedRuntimeVerified===true && readiness.entryClosedDuringProbe===true
    && readiness.cashWitnessAbsent===true && readiness.approvedRateCases===2 && readiness.confirmedGapCases===1
    && request?.deploymentId===staged.id && request.buildId===manifest.build.buildId && request.readinessDigest===digest(readiness)
    && request.staffAccessDigest===manifest.staffAccessDigest
    && typeof openedAt==='string' && Number.isFinite(Date.parse(openedAt)) && new Date(openedAt).toISOString()===openedAt
    && applied?.data.outcome==='applied' && applied.data.operationId===intent.data.operationId
    && digest(request)===intent.data.requestHash && chain.indexOf(intent)<chain.indexOf(applied)
    && applied.data.result?.entryEnabled===true && applied.data.result.legacySettingsPreserved===true
    && applied.data.result.businessWrites===0, 'TRADE_FX_CASH_ENTRY_RECEIPT_UNVERIFIED');
  const verifyAlias=async()=>{
    const live=await provider.currentProduction();
    requireCondition(live.id===staged.id && live.buildId===manifest.build.buildId && live.sha===manifest.candidate.sha,
      'TRADE_FX_CASH_WITNESS_ALIAS_CHANGED');
    assertTradeFxRuntimeDeployment(manifest,live);
  };
  const verifyProof=proof=>requireCondition(isExact(proof) && proof.actorHash===manifest.reportingActorHash
    && isDigest(proof.witnessDigest) && proof.cashReportVerified===true && proof.businessWrites===0,
  'TRADE_FX_CASH_WITNESS_UNVERIFIED');
  await verifyAlias();
  const saved=chain.find(event => event.event==='trade_fx.cash_witness_verified');
  const entryReceiptHash=digest(applied.data);
  const existing=chain.find(event => event.event==='live.passed');
  const completion=chain.find(event => event.event==='release.complete');
  requireCondition((!existing || saved && chain.indexOf(saved)<chain.indexOf(existing))
    && (!completion || existing && chain.indexOf(existing)<chain.indexOf(completion) && completion.data.deploymentId===staged.id),
  'TRADE_FX_CASH_WITNESS_UNVERIFIED');
  let proof=saved?.data;
  if (saved) {
    requireCondition(chain.indexOf(saved)>chain.indexOf(applied) && proof.entryReceiptHash===entryReceiptHash,
      'TRADE_FX_CASH_WITNESS_UNVERIFIED');
    verifyProof(proof);
  } else {
    const result=await verifyTradeFxCashWitness({ manifest,staged,openedAt });
    if (result?.pending===true) {
      return { waiting:true,state:'awaiting_trade_fx_cash_witness',code:'TRADE_FX_FIRST_CASH_WITNESS_PENDING',
        deploymentId:staged.id,entryEnabled:true };
    }
    verifyProof(result);
    await verifyAlias();
    proof={manifestHash,deploymentId:staged.id,buildId:manifest.build.buildId,actorHash:result.actorHash,
      entryReceiptHash,witnessDigest:result.witnessDigest,cashReportVerified:true,businessWrites:0};
    await journal.append('trade_fx.cash_witness_verified',proof);
  }
  if (existing) {
    requireCondition(existing.data.passed===true && existing.data.deploymentId===staged.id
      && existing.data.buildId===manifest.build.buildId && existing.data.observationMs===readiness.observationMs
      && existing.data.businessWrites===0 && existing.data.tradeFxCashWitness
      && digest(existing.data.tradeFxCashWitness)===digest(proof),
      'TRADE_FX_CASH_WITNESS_UNVERIFIED');
  } else {
    await journal.append('live.passed',{ passed:true,deploymentId:staged.id,buildId:manifest.build.buildId,
      observationMs:readiness.observationMs,businessWrites:0,tradeFxCashWitness:proof });
  }
  if (!completion) await journal.append('release.complete',{ deploymentId:staged.id });
  const label=publishReleaseLabel ? await publishCompletedLabel({ manifest,journal,staged,publishReleaseLabel }) : undefined;
  return { state:'complete',deploymentId:staged.id,...(label ? {label} : {}) };
}
