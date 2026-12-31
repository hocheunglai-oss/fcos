import { DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ID } from './dispute-handoff-release-scope.mjs';
import { routineReporterScope } from './routine-reporter-scope.mjs';
import { createHash } from 'node:crypto';
import { requiresDashboardExpectedProfitSmoke, ROUTINE_APP_HANDOVER_QUALIFICATION_ID, REVIEWED_ROSTER_QUALIFICATION_ID, isReviewedRosterContinuation, FIXED_EXTRA_COST_QUALIFICATION_ID, isFixedExtraCostContinuation, DIRECT_FILING_QUALIFICATION_ID, isDirectFilingContinuation, WEEKLY_CUTOFF_QUALIFICATION_ID, isWeeklyCutoffContinuation, BUYER_SCOPE_QUALIFICATION_ID, isBuyerScopeContinuation, WEEKLY_COVERAGE_QUALIFICATION_ID, isWeeklyCoverageContinuation, DASHBOARD_CLEAR_QUALIFICATION_ID, isDashboardClearContinuation, validateTradeFxRuntimeProfile, usesTradeFxSignedRuntime, usesTradeFxRuntimeContinuation, activatesStaffPaymentReporter } from './trade-fx-runtime-profile.mjs';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_MODULE_INVENTORY, normalizeModuleInventory } from './modules.mjs';
import { FCOS_CONNECTION_POLICY, fcosConnectionIdentifier } from '../../../config/fcosConnections.js';
import { isStaffPaymentStageRecovery, staffPaymentStageRecovery, isStaffPaymentBootstrapLocator, isStaffPaymentBootstrapSuccessor, staffPaymentBootstrapPin } from './staff-payment-cutover-policy.mjs';

export const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
export const digest = value => createHash('sha256').update(Buffer.isBuffer(value) || typeof value === 'string' ? value : canonical(value)).digest('hex');
export const isSha = value => /^[a-f0-9]{40}$/.test(value || '');
export const isDigest = value => /^[a-f0-9]{64}$/.test(value || '');
export function requireCondition(value, code) { if (!value) throw Object.assign(new Error(code), { code }); }
export function targets() {
  return { repository: fcosConnectionIdentifier('github', 'Repository'),
    account: fcosConnectionIdentifier('github', 'Required account'),
    projectId: fcosConnectionIdentifier('vercel', 'Project ID'), teamId: fcosConnectionIdentifier('vercel', 'Team ID'),
    vercelAccount: fcosConnectionIdentifier('vercel', 'Account'), team: fcosConnectionIdentifier('vercel', 'Team'),
    origin: new URL(FCOS_CONNECTION_POLICY.attestation.endpoint).origin,
    supabaseProject: fcosConnectionIdentifier('supabase', 'Project ref') };
}
const generated = new Set(['public/app-version.json', 'api/_runtime-build-receipt.json']);
const privatePath = path => path.split('/').some(part => /^\.env(?:\.|$)/i.test(part)
  || /^(?:\.npmrc|\.netrc|credentials(?:\.json)?|id_(?:rsa|ed25519)|.*\.(?:pem|key|p12|pfx))$/i.test(part)
  || ['.fcos-cli', '.sf', '.sfdx', '.aws', '.ssh', '.vercel'].includes(part));
export const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
export function sourceSnapshot(directory) {
  requireCondition([`https://github.com/${targets().repository}`, `https://github.com/${targets().repository}.git`, `git@github.com:${targets().repository}.git`].includes(git(directory, ['remote', 'get-url', 'origin'])), 'SOURCE_REPOSITORY_MISMATCH');
  const sha = git(directory, ['rev-parse', 'HEAD']);
  requireCondition(isSha(sha), 'SOURCE_SHA_INVALID');
  const files = [];
  for (const entry of git(directory, ['ls-tree', '-r', '-z', 'HEAD']).split('\0').filter(Boolean)) {
    const [metadata, path] = entry.split('\t'); const [mode, type, oid] = metadata.split(' ');
    requireCondition(type === 'blob' && ['100644', '100755'].includes(mode) && !privatePath(path), 'SOURCE_PRIVATE_OR_NONREGULAR');
    if (generated.has(path)) continue;
    const absolute = join(directory, path), stat = lstatSync(absolute), bytes = readFileSync(absolute);
    requireCondition(stat.isFile() && !stat.isSymbolicLink() && (stat.mode & 0o111 ? '100755' : '100644') === mode
      && createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex') === oid, 'SOURCE_BYTES_CHANGED');
    files.push({ path, mode, sha256: digest(bytes) });
  }
  requireCondition(!git(directory, ['status', '--porcelain', '--untracked-files=normal', '--', '.', ':!public/app-version.json', ':!api/_runtime-build-receipt.json']), 'SOURCE_NOT_CLEAN');
  return { sha, sourceDigest: digest(files), lockDigest: digest(readFileSync(join(directory, 'package-lock.json'))), files };
}
export function changedPaths(directory, baselineSha) {
  requireCondition(isSha(baselineSha), 'BASELINE_SHA_INVALID');
  return git(directory, ['diff', '--name-only', '-z', baselineSha, 'HEAD']).split('\0').filter(path => path && !generated.has(path));
}
const modulePaths = {
  dashboard: ['src/components/dashboard/', 'src/lib/dashboard', 'src/pages/Dashboard'], markets: ['src/components/markets/', 'src/hedge/views/Market', 'src/pages/Markets'],
  buyer_invoices: ['src/components/invoices/', 'src/pages/PaymentCollections'], xero_portal: ['src/components/xero/', 'src/pages/XeroPortal'],
  email_router: ['src/components/email/', 'src/pages/EmailRouter'], settings: ['src/pages/Settings'],
  admin: ['src/pages/AdminControl', 'src/pages/SettingsWorkspace'], review: ['src/pages/ReviewQueue', 'src/components/review/'],
  disputes: ['src/pages/DisputeWorkflow', 'src/components/disputes/'], unofficial_compensation: ['src/pages/UnofficialCompensation'],
  incoming_payments: ['src/pages/PaymentCollections'], cashflow_forecast: ['src/pages/CashflowForecast'], pnl: ['src/pages/StemPnlReport'],
  brokers: ['src/pages/BrokerWorkspace'], buyers_administrator: ['src/pages/AccountManagers'], master_contracts: ['src/pages/MasterContracts'],
  terms_management: ['src/pages/TermsManagement','src/components/terms/','api/_terms'],
  special_terms: ['src/pages/SpecialTerms', 'src/pages/SpecialTermEditor'], hedge_desk: ['src/pages/HedgeDesk', 'src/hedge/'],
};
export function selectChecks(paths, moduleInventory = DEFAULT_MODULE_INVENTORY, { runtimeProfile, releaseId } = {}) {
  const modules = new Set(), reasons = new Set();
  let broad = usesTradeFxRuntimeContinuation({ runtimeProfile });
  if (broad) reasons.add('trade_fx_runtime');
  for (const path of paths) {
    if (/^(?:force-app\/|manifest\/)/.test(path)) { reasons.add('salesforce'); broad = true; continue; }
    if (/^supabase\/migrations\//.test(path)) { reasons.add('database'); broad = true; continue; }
    if (/^(?:docs\/|README\.md$|AGENTS\.md$)/.test(path)) continue;
    if (/^(?:api\/|shared\/|config\/|\.github\/|\.codex\/|scripts\/|package(?:-lock)?\.json$|.*config\.[^/]+$|src\/lib\/|src\/api\/|src\/App\.|src\/pages\/(?:AdminControl|SettingsWorkspace))/.test(path)) { broad = true; reasons.add('shared_or_security'); }
    else {
      const matching = Object.entries(modulePaths).filter(([, prefixes]) => prefixes.some(prefix => path.startsWith(prefix)));
      if (!matching.length && !path.startsWith('tests/') && !path.startsWith('e2e/')) { broad = true; reasons.add('unclassified'); }
      matching.forEach(([module]) => modules.add(module));
    }
  }
  // All test/harness edits are broad: an edited test is not evidence for skipping a product regression.
  if (paths.some(path => /^(?:tests|e2e)\//.test(path))) { broad = true; reasons.add('test_contract'); }
  if (releaseId === DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ID) {
    requireCondition(moduleInventory.some(module => module.id === 'terms_management' && module.path === '/terms-management'),
      'DISPUTE_HANDOFF_QUALIFICATION_TERMS_ROUTE_REQUIRED');
    modules.add('terms_management');
  }
  if (broad) normalizeModuleInventory(moduleInventory).forEach(module => modules.add(module.id));
  return { broad, modules: [...modules].sort(), reasons: [...reasons].sort(),
    salesforce: reasons.has('salesforce'), database: reasons.has('database'),
    checks: ['controls', 'lint', 'typecheck', broad ? 'product_tests' : 'affected_tests', 'migration_integrity', 'compatibility', 'graph_only',
      ...(broad ? ['fcuno_contract'] : []), 'build', 'performance', 'authenticated_smoke', 'restricted_access'],
    normalRole: broad || [...modules].some(module => !['dashboard','markets'].includes(module)) };
}
export const PUBLIC_BUILD_KEYS = Object.freeze(['VITE_FCOS_ENABLE_FCUNO_OIDC', 'FCOS_ENABLE_FCUNO_FEDERATION', 'FCUNO_IDENTITY_ISSUER',
  'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY']);
export function publicBuildEnvironment(values) {
  requireCondition(values && Object.getPrototypeOf(values) === Object.prototype, 'PUBLIC_BUILD_ENVIRONMENT_REQUIRED');
  for (const [key, value] of Object.entries(values)) requireCondition(PUBLIC_BUILD_KEYS.includes(key) && typeof value === 'string'
    && value.length <= 8192 && !/[\r\n\0]/.test(value), 'PRIVATE_BUILD_ENVIRONMENT_FORBIDDEN');
  requireCondition(values.VITE_SUPABASE_URL === `https://${targets().supabaseProject}.supabase.co`
    && Boolean(values.VITE_SUPABASE_PUBLISHABLE_KEY || values.VITE_SUPABASE_ANON_KEY), 'PUBLIC_BUILD_TARGET_MISMATCH');
  if (values.VITE_SUPABASE_PUBLISHABLE_KEY !== undefined) requireCondition(/^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(values.VITE_SUPABASE_PUBLISHABLE_KEY), 'PUBLIC_SUPABASE_KEY_REQUIRED');
  if (values.VITE_SUPABASE_ANON_KEY !== undefined && !/^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(values.VITE_SUPABASE_ANON_KEY)) {
    let payload;
    try {
      requireCondition(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(values.VITE_SUPABASE_ANON_KEY), 'PUBLIC_SUPABASE_KEY_REQUIRED');
      payload = JSON.parse(Buffer.from(values.VITE_SUPABASE_ANON_KEY.split('.')[1], 'base64url').toString('utf8'));
    } catch { throw Object.assign(new Error('PUBLIC_SUPABASE_KEY_REQUIRED'), { code: 'PUBLIC_SUPABASE_KEY_REQUIRED' }); }
    requireCondition(payload?.role === 'anon' && payload.ref === targets().supabaseProject && payload.iss === 'supabase'
      && Number.isSafeInteger(payload.exp) && payload.exp * 1000 > Date.now(), 'PUBLIC_SUPABASE_KEY_REQUIRED');
  }
  return Object.freeze({ ...values, VITE_SUPABASE_ANON_KEY: values.VITE_SUPABASE_ANON_KEY || values.VITE_SUPABASE_PUBLISHABLE_KEY });
}
export function requiresCompanyFxHistorySmoke(manifest) {
  return manifest.prerequisites?.adapter === 'company-fx-history' && manifest.prerequisites.plan?.historySmoke === true;
}

export function requiresSupplierBucketSmoke(manifest) {
  return manifest.prerequisites?.adapter === 'supplier-bucket-migrations';
}

export function requiresGroupedPetroleumSmoke(manifest) {
  return manifest.prerequisites?.adapter === 'grouped-petroleum-migration';
}

export function requiresExistingDraftSmoke(manifest) {
  return manifest.prerequisites?.adapter === 'existing-draft-migrations';
}

export function requiresTradingFxSmoke(manifest) {
  return manifest.prerequisites?.adapter === 'trading-fx-prerequisites';
}

function assertStaffPaymentBootstrapManifest(manifest) {
  const original = staffPaymentBootstrapPin;
  if (manifest.releaseId === original.releaseId) {
    requireCondition(digest(manifest) === original.manifestHash, 'STAFF_PAYMENT_BOOTSTRAP_ORIGINAL_MANIFEST_CHANGED');
    return;
  }
  const prerequisites = manifest.prerequisites;
  if (isStaffPaymentStageRecovery(manifest)) {
    const pin = staffPaymentStageRecovery;
    const { staffPaymentPrerequisitesAdoptionReceiptId: closure, staffPaymentOption1, ...plan } = prerequisites?.plan ?? {};
    const activation = staffPaymentOption1?.activation;
    const observed = Date.parse(manifest.previous.observedAt);
    const created = Date.parse(manifest.createdAt);
    requireCondition(Number.isSafeInteger(closure) && closure > 0
      && activation?.dispatcherSha === manifest.controllerSha && manifest.controllerSha !== pin.originalController
      && prerequisites.adapterDigest !== pin.originalAdapter && plan.deferSchemaDependentSmoke === false
      && !Object.hasOwn(plan, 'deferredModules') && observed > Date.parse(pin.originalObservedAt) && created >= observed
      && manifest.previous.observedAt === new Date(observed).toISOString() && manifest.createdAt === new Date(created).toISOString(),
    'STAFF_PAYMENT_STAGE_RECOVERY_SCOPE_CHANGED');
    const originalManifest = { ...manifest, releaseId: original.successorReleaseId, controllerSha: pin.originalController,
      createdAt: pin.originalCreatedAt, previous: { ...manifest.previous, observedAt: pin.originalObservedAt },
      prerequisites: { ...prerequisites, adapterDigest: pin.originalAdapter, plan: { ...plan, deferSchemaDependentSmoke: true,
        deferredModules: ['cashflow_forecast'], staffPaymentOption1: { ...staffPaymentOption1,
          activation: { ...activation, dispatcherSha: pin.originalController } } } } };
    requireCondition(digest(originalManifest) === pin.originalManifest, 'STAFF_PAYMENT_STAGE_RECOVERY_SCOPE_CHANGED');
    return;
  }
  if (!isStaffPaymentBootstrapSuccessor(manifest)) {
    requireCondition(manifest.candidate.sha !== original.candidate || !prerequisites?.plan.staffPaymentOption1,
      'STAFF_PAYMENT_BOOTSTRAP_SUCCESSOR_SCOPE_CHANGED');
    return;
  }

  const { deveeBootstrapAdoption, staffPaymentOption1, ...plan } = prerequisites?.plan ?? {};
  const observedAt = Date.parse(manifest.previous.observedAt);
  const createdAt = Date.parse(manifest.createdAt);
  const activation = staffPaymentOption1?.activation;
  requireCondition(isStaffPaymentBootstrapLocator(deveeBootstrapAdoption)
    && manifest.controllerSha !== original.controller && prerequisites.adapterDigest !== original.archivedAdapter
    && isSha(activation?.dispatcherSha) && activation.dispatcherSha !== original.dispatcher
    && observedAt > Date.parse(original.previousObservedAt) && createdAt >= observedAt
    && manifest.previous.observedAt === new Date(observedAt).toISOString()
    && manifest.createdAt === new Date(createdAt).toISOString(), 'STAFF_PAYMENT_BOOTSTRAP_SUCCESSOR_SCOPE_CHANGED');
  // Reset only the successor-specific bindings before comparing all archived inputs.
  const archived = { ...manifest, releaseId: original.releaseId, controllerSha: original.controller, createdAt: original.createdAt,
    previous: { ...manifest.previous, observedAt: original.previousObservedAt },
    prerequisites: { ...prerequisites, adapterDigest: original.archivedAdapter,
      plan: { ...plan, staffPaymentOption1: { ...staffPaymentOption1, activation: { ...activation, dispatcherSha: original.dispatcher } } } } };
  requireCondition(digest(archived) === original.manifestHash, 'STAFF_PAYMENT_BOOTSTRAP_SUCCESSOR_SCOPE_CHANGED');
}

export function createManifest({ candidate, controllerSha, previous, paths, publicEnvironment, releaseId, prerequisites = null, moduleInventory = DEFAULT_MODULE_INVENTORY, runtimeProfile, reportingActorHash, reporterConfigDigest, reviewedRateCases, staffAccessDigest, now = new Date().toISOString() }, { sourcePublicationOnly = false } = {}) {
  requireCondition(isSha(controllerSha) && isSha(candidate?.sha) && isDigest(candidate.sourceDigest) && isDigest(candidate.lockDigest), 'MANIFEST_SOURCE_INVALID');
  requireCondition(/^dpl_[A-Za-z0-9]+$/.test(previous?.deploymentId || '') && isSha(previous.sha)
    && isDigest(previous.configurationDigest) && isDigest(previous.schemaDigest), 'BASELINE_EVIDENCE_REQUIRED');
  requireCondition(/^[a-z0-9][a-z0-9-]{7,95}$/.test(releaseId || ''), 'RELEASE_ID_INVALID');
  const buildEnvironment = publicBuildEnvironment(publicEnvironment), modules = normalizeModuleInventory(moduleInventory), selection = selectChecks(paths, modules, { runtimeProfile, releaseId });
  if (prerequisites !== null) requireCondition((selection.salesforce || selection.database)
    && /^[a-z][a-z0-9-]{3,64}$/.test(prerequisites.adapter || '') && isDigest(prerequisites.adapterDigest)
    && prerequisites.plan && Object.getPrototypeOf(prerequisites.plan) === Object.prototype, 'PREREQUISITE_DESCRIPTOR_INVALID');
  // A terms component path selects smoke coverage even if the route is missing.
  if (['bimco-prefill', 'bimco-priority'].includes(routineReporterScope(paths))) {
    requireCondition(modules.some(m => m.id === 'terms_management' && m.path === '/terms-management'),
      'BIMCO_PREFILL_REGISTRY_INVALID');
  }
  // A Dashboard source path adds its ID to selection even if the registry
  // omits its route. Check the registry itself for both sides of this handover.
  if (requiresDashboardExpectedProfitSmoke({ releaseId, runtimeProfile, candidate, paths })
    || releaseId === ROUTINE_APP_HANDOVER_QUALIFICATION_ID
    || releaseId === REVIEWED_ROSTER_QUALIFICATION_ID
    || isReviewedRosterContinuation({ releaseId, runtimeProfile, candidate, previous })
    || releaseId === FIXED_EXTRA_COST_QUALIFICATION_ID
    || isFixedExtraCostContinuation({ releaseId, runtimeProfile, candidate, previous })
    || releaseId === DIRECT_FILING_QUALIFICATION_ID
    || isDirectFilingContinuation({ releaseId, runtimeProfile, candidate, previous })
    || releaseId === WEEKLY_CUTOFF_QUALIFICATION_ID
    || isWeeklyCutoffContinuation({ releaseId, runtimeProfile, candidate, previous })
    || releaseId === BUYER_SCOPE_QUALIFICATION_ID
    || isBuyerScopeContinuation({ releaseId, runtimeProfile, candidate, previous })
    || releaseId === WEEKLY_COVERAGE_QUALIFICATION_ID
    || isWeeklyCoverageContinuation({ releaseId, runtimeProfile, candidate, previous })
    || releaseId === DASHBOARD_CLEAR_QUALIFICATION_ID
    || isDashboardClearContinuation({ releaseId, runtimeProfile, candidate, previous })) {
    const expected = normalizeModuleInventory(DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'xero_portal'));
    requireCondition(canonical(modules) === canonical(expected), 'DASHBOARD_CLEAR_REGISTRY_INVALID');
  }
  validateTradeFxRuntimeProfile(runtimeProfile, { candidate, previous, selection, moduleInventory: modules, prerequisites, reportingActorHash, reporterConfigDigest, reviewedRateCases, staffAccessDigest, releaseId, paths });
  if (requiresTradingFxSmoke({ prerequisites })) {
    const { xeroQualificationDeploymentId, xeroQualificationDigest } = prerequisites.plan;
    const pendingQualification = sourcePublicationOnly
      && xeroQualificationDeploymentId === undefined && xeroQualificationDigest === undefined;
    const verifiedLocator = Number.isSafeInteger(xeroQualificationDeploymentId)
      && xeroQualificationDeploymentId > 0 && isDigest(xeroQualificationDigest);
    requireCondition(selection.salesforce && selection.database && (pendingQualification || verifiedLocator),
      'TRADING_FX_XERO_QUALIFICATION_LOCATOR_REQUIRED');
  }
  const buildId = digest({ sha: candidate.sha, sourceDigest: candidate.sourceDigest, lockDigest: candidate.lockDigest,
    node: process.version, publicEnvironment: buildEnvironment });
  const manifest = { schemaVersion: 1, contract: 'fcos-rapid-release/v1', releaseId, createdAt: now, targets: targets(),
    candidate: { sha: candidate.sha, sourceDigest: candidate.sourceDigest, lockDigest: candidate.lockDigest }, controllerSha,
    previous, paths, moduleInventory: modules, selection, prerequisites,
    ...(runtimeProfile === undefined ? {} : { runtimeProfile }),
    ...(reportingActorHash === undefined ? {} : { reportingActorHash }),
    ...(reporterConfigDigest === undefined ? {} : { reporterConfigDigest }),
    ...(staffAccessDigest === undefined ? {} : { staffAccessDigest }),
    ...(reviewedRateCases === undefined ? {} : { reviewedRateCases }), build: { buildId, node: process.version, publicEnvironment: buildEnvironment },
    authorization: { actions: ['prerequisites', 'promote', 'verify', 'compatible_rollback',
      ...(usesTradeFxSignedRuntime({runtimeProfile}) ? ['assign_reviewed_trade_fx_staff','enable_trade_fx_v2_entry'] : []),
      ...(activatesStaffPaymentReporter({runtimeProfile, prerequisites}) ? ['schedule_staff_payment_reconciliation', 'enable_staff_payment_fx'] : [])], lifetimeSeconds: 86400, financialAuthority: false } };
  assertStaffPaymentBootstrapManifest(manifest);
  return manifest;
}
export function validateManifest(manifest, options) {
  requireCondition(manifest?.contract === 'fcos-rapid-release/v1' && manifest.schemaVersion === 1 && canonical(manifest.targets) === canonical(targets()), 'MANIFEST_TARGET_INVALID');
  const recreated = createManifest({ candidate: manifest.candidate, controllerSha: manifest.controllerSha, previous: manifest.previous,
    paths: manifest.paths, publicEnvironment: manifest.build?.publicEnvironment, releaseId: manifest.releaseId, prerequisites: manifest.prerequisites, moduleInventory: manifest.moduleInventory, runtimeProfile: manifest.runtimeProfile, reportingActorHash: manifest.reportingActorHash, reporterConfigDigest: manifest.reporterConfigDigest, reviewedRateCases: manifest.reviewedRateCases, staffAccessDigest: manifest.staffAccessDigest, now: manifest.createdAt }, options);
  requireCondition(canonical(recreated) === canonical(manifest), 'MANIFEST_CHANGED');
  return digest(manifest);
}
export function approvalWindowOpen(startedAt, now = Date.now()) {
  const time = Date.parse(startedAt);
  return Number.isFinite(time) && time <= now && now - time <= 86400000;
}
export function assertAuthorization(receipt, manifest, staged, now = Date.now()) {
  const manifestHash = validateManifest(manifest);
  requireCondition(receipt?.manifestHash === manifestHash && receipt.candidateSha === manifest.candidate.sha
    && receipt.buildId === manifest.build.buildId && receipt.deploymentId === staged.id
    && receipt.previousDeploymentId === manifest.previous.deploymentId && receipt.environment === 'fcos-production-release'
    && receipt.reviewer === targets().account && receipt.nativeReviewVerified === true
    && Number.isSafeInteger(receipt.runId) && receipt.runId > 0 && approvalWindowOpen(receipt.approvedAt, now), 'EXACT_PRODUCTION_AUTHORIZATION_REQUIRED');
  return receipt;
}
