import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertAuthorization, digest, git, isDigest, requireCondition, requiresTradingFxSmoke, sourceSnapshot } from './contract.mjs';
import { assertSalesSupportRepairBinding, verifySalesSupportRepairSource } from './trading-fx-sales-support-source.mjs';
import { assertPaymentSalesSupportRepairBinding, verifyPaymentSalesSupportRepairSource } from './trading-fx-payment-profile-repair.mjs';
import { assertPreBootstrapProof } from './engine.mjs';
import { activatesStaffPaymentReporter } from './trade-fx-runtime-profile.mjs';
import { FCOS_CONNECTION_POLICY } from '../../../config/fcosConnections.js';

function signingConfigurationReader(provider) {
  if (!provider) return undefined;
  return {
    nativeConfiguration: () => provider.nativeConfiguration(),
    tradingFxSigningEnvironment: request => provider.tradingFxSigningEnvironment(request),
  };
}

export async function qualifiedAdapter({ manifest, controllerDirectory, load = url => import(url) }) {
  const descriptor = manifest.prerequisites;
  requireCondition(descriptor && /^[a-z][a-z0-9-]{3,64}$/.test(descriptor.adapter), 'REVIEWED_PREREQUISITE_PLAN_REQUIRED');
  const registry = JSON.parse(readFileSync(resolve(controllerDirectory, 'config/rapid-release-adapters.json'), 'utf8'));
  const entry = registry.adapters?.find(item => item.id === descriptor.adapter);
  requireCondition(registry.schemaVersion === 1 && entry && entry.status === 'qualified'
    && entry.sourceDigest === descriptor.adapterDigest && entry.salesforce === manifest.selection.salesforce
    && entry.database === manifest.selection.database, 'QUALIFIED_PREREQUISITE_ADAPTER_REQUIRED');
  const root = realpathSync(controllerDirectory), file = realpathSync(resolve(root, entry.path));
  requireCondition(relative(root, file).startsWith('scripts/') && !relative(root, file).startsWith('..')
    && digest(readFileSync(file)) === entry.sourceDigest && git(root, ['rev-parse', 'HEAD']) === manifest.controllerSha
    && !git(root, ['status', '--porcelain', '--untracked-files=no']), 'PREREQUISITE_CONTROLLER_BINDING_CHANGED');
  const adapter = await load(pathToFileURL(file).href);
  return { adapter, entry, root, descriptor };
}

function protectedSalesforceContext({ manifest, approval, staged, journal, provider, plan }) {
  const fingerprint = plan.salesforceFingerprint;
  requireCondition(isDigest(fingerprint) && typeof journal?.checkpoint === 'function' && typeof journal?.readSalesforceCheckpoints === 'function'
    && typeof provider?.assertOwnership === 'function' && typeof provider?.verifyApproval === 'function',
  'SALESFORCE_PROTECTED_OWNERSHIP_REQUIRED');
  const policy = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce');
  const hasCorrection = manifest.prerequisites.adapter === 'trading-fx-prerequisites'
    && Number.isSafeInteger(plan.tradingFxProductionBootstrapRecoveryReceiptId) && plan.tradingFxProductionBootstrapRecoveryReceiptId > 0;
  const legacyCorrection = hasCorrection ? assertSalesSupportRepairBinding(plan.salesSupportRepair) : undefined;
  if (plan.paymentRepair !== undefined) requireCondition(legacyCorrection?.viewAllFieldsCorrection === true
    && Number.isSafeInteger(plan.tradingFxFinalPosteffectClosureReceiptId) && plan.tradingFxFinalPosteffectClosureReceiptId > 0,
  'SALESFORCE_PROTECTED_OPERATION_MISMATCH');
  const correctionFingerprint = plan.paymentRepair
    ? assertPaymentSalesSupportRepairBinding(plan.paymentRepair).correctionFingerprint : legacyCorrection?.correctionFingerprint;
  const allowedOperation = /^(?:validation|deployment|bootstrap|sales-support-correction|shared-publication|permission:[A-Za-z][A-Za-z0-9_]*)$/;
  const buyerHistoryCorrection = Number.isSafeInteger(plan.koreaDeskBuyerHistoryReceiptId)
    && plan.koreaDeskBuyerHistoryReceiptId > 0 && manifest.prerequisites.adapter === 'salesforce-reviewed-manifest';
  const scoped = (scope, correction) => ({
    ownership: {
      async assert(binding) {
        const { stage, orgId, operation } = binding;
        requireCondition(binding.fingerprint === scope
          && (allowedOperation.test(operation || '') || buyerHistoryCorrection && !correction && operation === 'buyer-history-correction')
          && policy.environments.some(environment => environment.key === stage && environment.orgId === orgId)
          && (correction ? ['sales-support-correction', 'shared-publication'].includes(operation) : operation !== 'sales-support-correction')
          && (operation !== 'shared-publication' || stage === 'devee'), 'SALESFORCE_PROTECTED_OPERATION_MISMATCH');
        assertAuthorization(approval, manifest, staged);
        await provider.verifyApproval(approval, { manifest, staged });
        await journal.assertNoUnresolvedOtherRelease();
        await provider.assertOwnership({ phase: 'prerequisites' });
        assertAuthorization(approval, manifest, staged);
        const expiresAt = new Date(Math.min(Date.now() + 300_000, Date.parse(approval.approvedAt) + 86_400_000)).toISOString();
        const receiptId = digest({ manifestHash: approval.manifestHash, runId: approval.runId, fingerprint: scope, stage, orgId, operation });
        return { fingerprint: scope, stage, orgId, operation, receiptId, expiresAt };
      },
    },
    journal: {
      readCheckpoints() { return journal.readSalesforceCheckpoints(scope); },
      checkpoint(event) {
        requireCondition(event.fingerprint === scope && (!correction
          || event.operation === (event.stage === 'shared_mirror' ? 'publication' : 'sales-support-correction')),
        'SALESFORCE_PROTECTED_OPERATION_MISMATCH');
        return journal.checkpoint(event);
      },
    },
  });
  return { ...scoped(fingerprint, false), ...(correctionFingerprint ? { correction: scoped(correctionFingerprint, true) } : {}) };
}

function protectedDatabaseContext({ manifest, approval, staged, journal, provider }) {
  requireCondition(typeof provider?.verifyApproval === 'function' && typeof provider?.assertOwnership === 'function'
    && typeof provider?.currentProduction === 'function', 'DATABASE_PROTECTED_OWNERSHIP_REQUIRED');
  return {
    async assertAuthorized() {
      assertAuthorization(approval, manifest, staged);
      await provider.verifyApproval(approval, { manifest, staged });
      await journal.assertNoUnresolvedOtherRelease();
      await provider.assertOwnership({ phase: 'prerequisites', manifest, manifestHash: digest(manifest) });
      const current = await provider.currentProduction();
      requireCondition(current.id === manifest.previous.deploymentId && current.sha === manifest.previous.sha,
        'DATABASE_PRODUCTION_BASELINE_CHANGED');
      assertAuthorization(approval, manifest, staged);
    },
  };
}

// Only adapters reviewed into the trusted controller may receive provider credentials.
// Candidate files and provider responses are data, never executable repair adapters.
function verifiedCorrectionCandidate({ manifest, root, env }) {
  const repair = manifest.prerequisites?.plan?.salesSupportRepair;
  if (!repair) return undefined;
  requireCondition(env.FCOS_RAPID_SALESFORCE_CORRECTION_CANDIDATE, 'SALESFORCE_CORRECTION_SOURCE_REQUIRED');
  const cwd = realpathSync(env.FCOS_RAPID_SALESFORCE_CORRECTION_CANDIDATE);
  requireCondition(cwd !== root, 'SALESFORCE_CORRECTION_SOURCE_REQUIRED');
  const paymentRepair = manifest.prerequisites.plan.paymentRepair;
  if (paymentRepair) verifyPaymentSalesSupportRepairSource({ cwd, repair: paymentRepair });
  else verifySalesSupportRepairSource({ cwd, repair });
  return cwd;
}

function verifiedSalesforceCandidate({ manifest, root, env }) {
  if (!manifest.selection.salesforce) return undefined;
  requireCondition(env.FCOS_RAPID_SALESFORCE_CANDIDATE, 'SALESFORCE_CANDIDATE_SOURCE_REQUIRED');
  const directory = realpathSync(env.FCOS_RAPID_SALESFORCE_CANDIDATE);
  requireCondition(directory !== root, 'SALESFORCE_CANDIDATE_SOURCE_REQUIRED');
  const actual = sourceSnapshot(directory);
  requireCondition(actual.sha === manifest.candidate.sha && actual.sourceDigest === manifest.candidate.sourceDigest
    && actual.lockDigest === manifest.candidate.lockDigest, 'SALESFORCE_CANDIDATE_SOURCE_MISMATCH');
  return directory;
}

export async function runPrerequisites({ manifest, approval, staged, journal, provider, controllerDirectory,
  env = process.env, editorPreflight, load = url => import(url) }) {
  assertAuthorization(approval, manifest, staged);
  const needed = manifest.selection.salesforce || manifest.selection.database;
  if (!needed) return { passed: true, manifestHash: digest(manifest), backwardCompatible: true, providerCalls: 0 };
  const { adapter, entry, root, descriptor } = await qualifiedAdapter({ manifest, controllerDirectory, load });
  requireCondition(typeof adapter.applyReviewedPrerequisites === 'function', 'PREREQUISITE_ADAPTER_CONTRACT_REQUIRED');
  const salesforceCandidateDirectory = verifiedSalesforceCandidate({ manifest, root, env });
  const salesforce = manifest.selection.salesforce
    ? protectedSalesforceContext({ manifest, approval, staged, journal, provider, plan: descriptor.plan })
    : undefined;
  const databaseWriter = entry.databaseWrite === true
    ? protectedDatabaseContext({ manifest, approval, staged, journal, provider })
    : undefined;
  const result = await adapter.applyReviewedPrerequisites({ manifest, approval, journal, controllerDirectory: root, env,
    provider: signingConfigurationReader(provider), salesforce, salesforceCandidateDirectory, editorPreflight,
    correctionDirectory: verifiedCorrectionCandidate({ manifest, root, env }), databaseWriter,
    plan: descriptor.plan, authorization: { manifestHash: digest(manifest), nativeReview: approval } });
  requireCondition(result?.passed === true && result.manifestHash === digest(manifest)
    && result.backwardCompatible === true && Array.isArray(result.completedOperations)
    && result.completedOperations.every(operation => operation.verified === true && operation.intentRecorded === true)
    && (!manifest.selection.salesforce || result.salesforce?.order === 'devee-mirror-qat-production'
      && result.salesforce.mirrorVerified === true && result.salesforce.sourceTreeHash === descriptor.plan.salesforceSourceTreeHash
      && result.salesforce.fingerprint === descriptor.plan.salesforceFingerprint)
    && (!manifest.selection.database || result.database?.destructiveRollback === false && result.database.readbackVerified === true)
    && (!databaseWriter || isDigest(result.database?.schemaDigest)), 'PREREQUISITE_VERIFICATION_REQUIRED');
  const repair = descriptor.plan.paymentRepair ?? descriptor.plan.salesSupportRepair;
  if (descriptor.plan.koreaDeskBuyerHistoryReceiptId !== undefined) {
    const required = ['devee', 'qat', 'production'].map(stage => 'salesforce:' + stage + ':buyer-history-correction');
    requireCondition(required.every(operationId => result.completedOperations.filter(row => row.operationId === operationId).length === 1),
      'KOREA_BUYER_HISTORY_COMPLETION_REQUIRED');
  }
  if (repair) {
    const correction = result.salesforce?.correction;
    const required = ['devee', 'shared_mirror', 'qat', 'production'].map(stage => 'salesforce:' + stage + ':sales-support-correction');
    requireCondition(correction?.fingerprint === repair.correctionFingerprint && correction.sourceTreeHash === repair.sourceTreeHash
      && correction.order === 'devee-mirror-qat-production'
      && required.every(operationId => result.completedOperations.filter(row => row.operationId === operationId).length === 1),
    'SALESFORCE_CORRECTION_COMPLETION_REQUIRED');
  }
  // Private adapter evidence stays in its private store; publish only typed checkpoint metadata.
  const operations = result.completedOperations.map(operation => {
    requireCondition(/^[A-Za-z0-9][A-Za-z0-9_.:-]{1,119}$/.test(operation.operationId || '')
      && /^[a-f0-9]{64}$/.test(operation.evidenceDigest || ''), 'PREREQUISITE_OPERATION_RECEIPT_REQUIRED');
    return { operationId: operation.operationId, evidenceDigest: operation.evidenceDigest, verified: true, intentRecorded: true };
  });
  return { passed: true, manifestHash: digest(manifest), backwardCompatible: true, completedOperations: operations,
    ...(result.salesforce ? { salesforce: { order: result.salesforce.order, mirrorVerified: true, sourceTreeHash: result.salesforce.sourceTreeHash,
      ...(activatesStaffPaymentReporter(manifest) ? { fingerprint: result.salesforce.fingerprint } : {}),
      ...(repair ? { correction: result.salesforce.correction } : {}) } } : {}),
    ...(result.database ? { database: { destructiveRollback: false, readbackVerified: true,
      ...(databaseWriter ? { schemaDigest: result.database.schemaDigest } : {}) } } : {}) };
}

// An explicit, qualified schema adapter may defer only the schema-dependent
// checks until the one authorization permits bootstrap. This is NOT full smoke.
export async function verifyBeforeBootstrap({ manifest, staged, controllerDirectory, env = process.env, load, provider }) {
  const { adapter, entry, root, descriptor } = await qualifiedAdapter({ manifest, controllerDirectory, load });
  requireCondition(descriptor.plan.deferSchemaDependentSmoke === true && /^[a-f0-9]{64}$/.test(descriptor.plan.bootstrapFingerprint || '')
    && (entry.supportsDeferredStage === true || entry.deferredStageScope === 'staff-payment-option1' && activatesStaffPaymentReporter(manifest))
    && typeof adapter.verifyPreBootstrapStage === 'function', 'QUALIFIED_PREBOOTSTRAP_VERIFIER_REQUIRED');
  const salesforceCandidateDirectory = verifiedSalesforceCandidate({ manifest, root, env });
  const proof = await adapter.verifyPreBootstrapStage({ manifest, staged, plan: descriptor.plan, controllerDirectory: root,
    salesforceCandidateDirectory, correctionDirectory: verifiedCorrectionCandidate({ manifest, root, env }), env, provider: signingConfigurationReader(provider) });
  assertPreBootstrapProof(proof, manifest, staged);
  requireCondition(proof.completedChecks.every(check => /^[a-z][a-z0-9_]{1,80}$/.test(check)), 'PREBOOTSTRAP_STAGE_PROOF_REQUIRED');
  return { passed: true, mode: 'pre_bootstrap', deploymentId: proof.deploymentId, buildId: proof.buildId,
    manifestHash: proof.manifestHash, isolationVerified: true, businessWrites: 0,
    completedChecks: proof.completedChecks, completedModules: proof.completedModules, deferredChecks: proof.deferredChecks,
    bootstrapFingerprint: descriptor.plan.bootstrapFingerprint, ...(proof.normalRole === true ? { normalRole: true } : {}),
    ...(proof.tradeFxStagedDenials ? { tradeFxStagedDenials: proof.tradeFxStagedDenials } : {}),
    ...(requiresTradingFxSmoke(manifest) ? { tradingFx: { restrictedVerified: true, normalVerified: true, desktopVerified: true } } : {}) };
}
