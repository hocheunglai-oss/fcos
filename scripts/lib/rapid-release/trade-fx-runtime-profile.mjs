import { createHash } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { validateReviewedTradeFxRateDigests } from './trade-fx-reviewed-rates.mjs';
import { assertTradeFxStagedDenials, verifyActivationReadback } from './trade-fx-canonical-activation.mjs';
import { canonicalFcosE2eCandidateUrl } from '../../verify-e2e-candidate.mjs';

export const TRADE_FX_RUNTIME_PROFILE = 'eur-hkd-activation-v1';
export const TRADE_FX_SIGNED_RUNTIME_PROFILE = 'eur-hkd-signed-runtime-v1';
export const TRADE_FX_STEM_SUCCESSOR_RUNTIME_PROFILE = 'eur-hkd-stem-successor-v1';
const foundationSha = 'bd667b5bedad905101f31a7e2152ee15d1dd26a8';
const nativePdfSuccessor = Object.freeze({
  sha: '20e5035ca645e20eeffb08614baa32de7c004aaf',
  salesforceFingerprint: '48e3ca4e239df286ed2745775f698f44beb5e3d857fae5b1e1c0ce9353fac8fa',
  salesforceSourceTreeHash: '21a28e107a473a4ea6d0ef6e3deb01c12011127aeeea5a8d879ed2c7793ae11e',
});
const qatFixtureSuccessor = Object.freeze({
  sha: '16c0857eef558febed8b5db9b8b6dfb121e30cb2',
  salesforceFingerprint: '82c1f8002d39c35a9af353b0e79318bfbd17ea91d772e38c7d65a5574f1195d8',
  salesforceSourceTreeHash: '9f9bae5b0a61da268f2f5cd8b5d111873a5877c2b67ae4858823be1dca73028f',
});
export const tradeFxSignedPredecessor = Object.freeze({
  sha: qatFixtureSuccessor.sha,
  deploymentId: 'dpl_FgfV9VYHWeRgJTvmuZKaRc9dDZXH',
  buildId: '0882740cbb2750268db23c88be0dd495a0b69b48d6cedbb049a11c1e6726c1b3',
  releaseId: 'rapid-16c0857e-fx-uat-invoice-qat-fixture-recovery',
  manifestHash: '6f4ef6430f9e730b591bfebdfcd5ee327489fe4be5a0d3922eca3c7f5e4b6829',
  runId: 47178379837,
});
const candidateShas = Object.freeze({
  [TRADE_FX_RUNTIME_PROFILE]: Object.freeze(['8fc6311930ecab74dd700fe11055a808901cdf7c']),
  [TRADE_FX_SIGNED_RUNTIME_PROFILE]: Object.freeze([
    '4648286713f1b5fa1631dfe8c53ba73766737372',
    nativePdfSuccessor.sha,
    qatFixtureSuccessor.sha,
  ]),
});
const adapter = 'salesforce-reviewed-manifest';
const runtimeEnvironment = Object.freeze({
  FCOS_ENABLE_TRADE_CASH_COMPLETION_READ: 'true',
  FCOS_ENABLE_TRADE_FX_RANGES: 'true',
});
const signedEnvironment = Object.freeze({ ...runtimeEnvironment, FCOS_ENABLE_TRADE_FX_RUNTIME_PROOF:'true' });
const runtimeProfiles = Object.freeze({
  [TRADE_FX_RUNTIME_PROFILE]:runtimeEnvironment,
  [TRADE_FX_SIGNED_RUNTIME_PROFILE]:signedEnvironment,
  [TRADE_FX_STEM_SUCCESSOR_RUNTIME_PROFILE]:signedEnvironment,
});
const stemManifestPath = 'manifest/stem-line-inline-fx-layout.xml';
const stemReviewPath = 'manifest/stem-line-inline-fx-reviewed-release.json';
export const tradeFxStemSuccessor = Object.freeze({
  sha: 'cfc000d18e492c6cff095ea8afc177b56bdb098c',
  salesforceFingerprint: 'b9678e762c61ef61bed9fd3b61c34c5a529e2b42662cc4b1e190af2db8370127',
  salesforceSourceTreeHash: '48da55ee03628a6ef7bc44f357bf6cf964a525d4720c078c0ba3d4770c7dce45',
});
const stemPaths = new Set([
  stemManifestPath, stemReviewPath, 'manifest/stem-line-inline-fx-native.xml',
  'tests/salesforceTradeCurrencyFixtureEditor.test.js',
  ...['fcbEditStemLineItemModal', 'fcosTradeCurrencyEditor'].flatMap(bundle =>
    ['css', 'html', 'js'].map(extension => `force-app/main/default/lwc/${bundle}/${bundle}.${extension}`)),
]);
const stemPlanKeys = new Set(['salesforceManifestPath', 'salesforceReviewPath', 'salesforceFingerprint',
  'salesforceSourceTreeHash', 'backwardCompatible', 'mirrorPublication', 'deferSchemaDependentSmoke']);

export function usesTradeFxSignedRuntime(manifest) {
  return manifest.runtimeProfile === TRADE_FX_SIGNED_RUNTIME_PROFILE;
}

export function usesTradeFxStemSuccessorRuntime(manifest) {
  return manifest.runtimeProfile === TRADE_FX_STEM_SUCCESSOR_RUNTIME_PROFILE;
}

const runtimeHash = profile => createHash('sha256').update(JSON.stringify({ profile, environment:runtimeProfiles[profile] })).digest('hex');

function runtimeIdentity(manifest) {
  validateTradeFxRuntimeProfile(manifest.runtimeProfile, manifest);
  const profile = manifest.runtimeProfile;
  const environment = runtimeProfiles[profile];
  return { environment, runtimeDigest:runtimeHash(profile) };
}

function enforce(proof, code) {
  if (!proof) throw Object.assign(new Error(code), { code });
}

export function validateTradeFxRuntimeProfile(profile, { candidate, previous, paths, selection, prerequisites, reportingActorHash, reviewedRateCases, staffAccessDigest }) {
  enforce(profile === TRADE_FX_SIGNED_RUNTIME_PROFILE ? /^[a-f0-9]{64}$/u.test(reportingActorHash) : reportingActorHash === undefined,
    'TRADE_FX_REPORTING_ACTOR_BINDING_INVALID');
  enforce(profile === TRADE_FX_SIGNED_RUNTIME_PROFILE ? /^[a-f0-9]{64}$/u.test(staffAccessDigest) : staffAccessDigest === undefined,
    'TRADE_FX_STAFF_ACCESS_BINDING_INVALID');
  if (profile === TRADE_FX_SIGNED_RUNTIME_PROFILE) validateReviewedTradeFxRateDigests(reviewedRateCases);
  else enforce(reviewedRateCases === undefined,'TRADE_FX_REVIEWED_RATE_CASES_OUT_OF_SCOPE');
  if (profile === undefined) {
    enforce(candidate.sha !== tradeFxStemSuccessor.sha && previous.sha !== tradeFxStemSuccessor.sha,
      'TRADE_FX_STEM_SUCCESSOR_PROFILE_REQUIRED');
    return;
  }
  if (profile === TRADE_FX_STEM_SUCCESSOR_RUNTIME_PROFILE) {
    const plan = prerequisites?.plan;
    enforce(previous.deploymentId === tradeFxSignedPredecessor.deploymentId && previous.sha === tradeFxSignedPredecessor.sha
      && candidate.sha === tradeFxStemSuccessor.sha && Array.isArray(paths) && paths.length === stemPaths.size
      && new Set(paths).size === stemPaths.size && paths.every(path => stemPaths.has(path))
      && selection.salesforce && !selection.database && selection.normalRole && selection.modules.includes('markets')
      && prerequisites?.adapter === adapter && plan?.salesforceManifestPath === stemManifestPath && plan.salesforceReviewPath === stemReviewPath
      && plan.backwardCompatible === true && [undefined, false].includes(plan.deferSchemaDependentSmoke)
      && [undefined, 'local-collaborator'].includes(plan.mirrorPublication)
      && plan.salesforceFingerprint === tradeFxStemSuccessor.salesforceFingerprint
      && plan.salesforceSourceTreeHash === tradeFxStemSuccessor.salesforceSourceTreeHash
      && Object.keys(plan).every(key => stemPlanKeys.has(key)), 'TRADE_FX_STEM_SUCCESSOR_SCOPE_INVALID');
    return;
  }
  enforce(Object.hasOwn(candidateShas,profile) && candidateShas[profile].includes(candidate.sha) && previous.sha === foundationSha
    && selection.salesforce && !selection.database && selection.normalRole && selection.modules.includes('markets')
    && prerequisites?.adapter === adapter, 'TRADE_FX_RUNTIME_PROFILE_SCOPE_INVALID');
  const exact = [nativePdfSuccessor, qatFixtureSuccessor].find(pin => pin.sha === candidate.sha);
  if (exact) {
    enforce(prerequisites.plan?.salesforceFingerprint === exact.salesforceFingerprint
      && prerequisites.plan?.salesforceSourceTreeHash === exact.salesforceSourceTreeHash
      && (exact !== qatFixtureSuccessor || Number.isSafeInteger(prerequisites.plan.invoiceQatFixtureRecoveryReceiptId)
        && prerequisites.plan.invoiceQatFixtureRecoveryReceiptId > 0),
    'TRADE_FX_RUNTIME_PROFILE_SCOPE_INVALID');
  }
}

export function assertTradeFxSignedPredecessor(observed) {
  enforce(observed?.id === tradeFxSignedPredecessor.deploymentId && observed.sha === tradeFxSignedPredecessor.sha
    && observed.buildId === tradeFxSignedPredecessor.buildId && observed.manifestHash === tradeFxSignedPredecessor.manifestHash
    && observed.tradeFxRuntimeDigest === runtimeHash(TRADE_FX_SIGNED_RUNTIME_PROFILE), 'TRADE_FX_STEM_PREDECESSOR_CHANGED');
}

export function assertTradeFxStemHandoverDeployment(plan, staged) {
  if (plan.previousProductionId !== tradeFxSignedPredecessor.deploymentId) return;
  enforce(plan.candidateSha === tradeFxStemSuccessor.sha
    && staged?.meta?.fcosRapidTradeFxRuntimeDigest === runtimeHash(TRADE_FX_STEM_SUCCESSOR_RUNTIME_PROFILE),
  'TRADE_FX_STEM_HANDOVER_RUNTIME_REQUIRED');
}

/** These values belong to the staged deployment. No project environment write is required. */
export function tradeFxRuntimeProfileArgs(manifest) {
  if (manifest.runtimeProfile === undefined) return [];
  const { environment, runtimeDigest } = runtimeIdentity(manifest);
  return [
    ...Object.entries(environment).flatMap(([key,value]) => ['--env', key + '=' + value]),
    '--meta', 'fcosRapidTradeFxRuntimeDigest=' + runtimeDigest,
  ];
}

export function tradeFxRuntimeProfileBinding(manifest) {
  if (manifest.runtimeProfile === undefined) return {};
  return { tradeFxRuntimeDigest:runtimeIdentity(manifest).runtimeDigest };
}

export function assertTradeFxRuntimeDeployment(manifest, observed, manifestHash) {
  if (manifest.runtimeProfile === undefined) return;
  const { tradeFxRuntimeDigest } = tradeFxRuntimeProfileBinding(manifest);
  enforce(observed?.tradeFxRuntimeDigest === tradeFxRuntimeDigest, 'TRADE_FX_RUNTIME_DEPLOYMENT_BINDING_MISMATCH');
  if (usesTradeFxStemSuccessorRuntime(manifest)) {
    enforce((manifestHash === undefined || observed.manifestHash === manifestHash)
      && observed.sha === manifest.candidate.sha && observed.buildId === manifest.build.buildId,
    'TRADE_FX_RUNTIME_DEPLOYMENT_BINDING_MISMATCH');
  }
}

export async function requireTradeFxRuntimeAdmission({ manifest, manifestHash, phase, verify, staged }) {
  if (manifest.runtimeProfile === undefined || usesTradeFxStemSuccessorRuntime(manifest)) return;
  enforce(typeof verify === 'function', 'TRADE_FX_RUNTIME_ACTIVATION_NOT_ADMITTED');
  const proof = await verify({ manifest, manifestHash, phase, ...(staged ? { staged } : {}) });
  const { tradeFxRuntimeDigest } = tradeFxRuntimeProfileBinding(manifest);
  const observedAt = Date.parse(proof?.observedAt);
  const age = Date.now() - observedAt;
  enforce(manifestHash && proof?.manifestHash === manifestHash
    && Number.isFinite(observedAt) && age >= 0 && age <= 60_000
    && proof.phase === phase && proof.profile === manifest.runtimeProfile && proof.tradeFxRuntimeDigest === tradeFxRuntimeDigest
    && proof.candidateSha === manifest.candidate.sha && proof.buildId === manifest.build.buildId
    && proof.previousDeploymentId === manifest.previous.deploymentId && proof.businessWrites === 0,
  'TRADE_FX_RUNTIME_ACTIVATION_NOT_ADMITTED');
  if (phase !== 'reporting-readiness') return;
  const { query, settings } = proof;
  const orgId = fcosSalesforceEnvironment('production').orgId;
  const signed = usesTradeFxSignedRuntime(manifest);
  const reviewedActorHash = signed && typeof proof.runtimeActorId === 'string'
    ? createHash('sha256').update(proof.runtimeActorId.slice(0,15)).digest('hex') : null;
  const queryable = query?.orgId === orgId && query.actorId === proof.runtimeActorId
    && query.completeEmptyProjection === true && query.businessWrites === 0;
  enforce(staged?.id && proof.deploymentId === staged.id && /^005[a-zA-Z0-9]{15}$/u.test(proof.runtimeActorId)
    && (signed ? reviewedActorHash === manifest.reportingActorHash : queryable) && settings?.orgId === orgId && settings.valuationEnabled === false && settings.valuationEntryEnabled === false
    && settings.reportingGrantVerified === true && settings.reportingActorId === proof.runtimeActorId
    && settings.businessWrites === 0, 'TRADE_FX_REPORTING_READINESS_UNVERIFIED');
  return { deploymentId:staged.id, buildId:manifest.build.buildId, manifestHash, observedAt:proof.observedAt,
    ...(signed ? { reportingActorHash:reviewedActorHash } : { queryable:true }), businessEntryClosed:true, reportingGrantVerified:true, businessWrites:0 };
}

export async function requireSignedTradeFxLiveReadiness({ manifest, staged, manifestHash, reportingActorHash, collect }) {
  if (!usesTradeFxSignedRuntime(manifest)) return undefined;
  enforce(typeof collect === 'function', 'TRADE_FX_SIGNED_RUNTIME_READINESS_UNVERIFIED');
  enforce(reportingActorHash === manifest.reportingActorHash && /^[a-f0-9]{64}$/u.test(reportingActorHash), 'TRADE_FX_SIGNED_RUNTIME_READINESS_UNVERIFIED');
  const proof = await collect({ manifest, staged, reportingActorHash });
  enforce(proof?.actorHash === reportingActorHash && proof.deploymentId === staged.id && proof.buildId === manifest.build.buildId
    && proof.manifestHash === manifestHash && proof.completeEmptyProjection === true
    && proof.entryClosedDuringProbe === true && typeof proof.cashWitnessAbsent === 'boolean' && proof.businessWrites === 0,
  'TRADE_FX_SIGNED_RUNTIME_READINESS_UNVERIFIED');
  return { completeEmptyProjection:true, entryClosedDuringProbe:true, cashWitnessAbsent:proof.cashWitnessAbsent, businessWrites:0 };
}

export async function collectTradeFxStagedDenials({ manifest, staged, fetchImpl = fetch, bypass }) {
  if (manifest.runtimeProfile === undefined) return undefined;
  assertTradeFxRuntimeDeployment(manifest, staged);
  const origin = canonicalFcosE2eCandidateUrl(staged.url);
  enforce(new URL(origin).origin !== manifest.targets.origin && (!bypass || /^[a-zA-Z0-9]{32}$/.test(bypass)),
    'TRADE_FX_STAGE_DENIALS_UNVERIFIED');
  try {
    const probe = async (path, payload) => {
      const response = await fetchImpl(new URL(path, origin), {
        method:'POST', redirect:'error', cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(12_000),
        headers:{ 'content-type':'application/json', ...(bypass ? { 'x-vercel-protection-bypass':bypass } : {}) },
        body:JSON.stringify(payload),
      });
      return { status:response.status, code:(await response.json())?.code };
    };
    const callbackRequest = usesTradeFxSignedRuntime(manifest) || usesTradeFxStemSuccessorRuntime(manifest)
      ? { version:3, purpose:'reporting-readiness', deploymentId:staged.id, buildId:manifest.build.buildId, actorHash:'0'.repeat(64) }
      : { purpose:'preview' };
    const [callback, cashReport] = await Promise.all([
      probe('/api/salesforce/company-fx', callbackRequest),
      probe('/api/functions/tradeCashValuationReport', {}),
    ]);
    const denials = { callback, cashReport };
    assertTradeFxStagedDenials(denials);
    return denials;
  } catch {
    throw new Error('TRADE_FX_STAGE_DENIALS_UNVERIFIED');
  }
}

export function requireTradeFxStageDenials(manifest, proof) {
  if (manifest.runtimeProfile === undefined) return;
  try {
    assertTradeFxStagedDenials(proof?.tradeFxStagedDenials);
  } catch {
    throw new Error('TRADE_FX_STAGE_DENIALS_UNVERIFIED');
  }
}

export function verifyTradeFxCanonicalActivation(manifest, live, staged, manifestHash, stagedDenials) {
  if (manifest.runtimeProfile === undefined) return live;
  const { tradeFxCanonicalReadback, ...publicObservation } = live;
  const { tradeFxRuntimeDigest } = tradeFxRuntimeProfileBinding(manifest);
  const { evidence, binding } = tradeFxCanonicalReadback ?? {};
  const validBinding = binding?.manifestHash === manifestHash && binding?.tradeFxRuntimeDigest === tradeFxRuntimeDigest
    && evidence?.expected?.candidateSha === manifest.candidate.sha
    && evidence?.expected?.deploymentId === staged.id && evidence?.expected?.buildId === manifest.build.buildId;
  enforce(validBinding, 'TRADE_FX_CANONICAL_ACTIVATION_UNVERIFIED');
  let result;
  try {
    result = verifyActivationReadback({ ...evidence, stagedDenials });
  } catch {
    throw Object.assign(new Error('TRADE_FX_CANONICAL_ACTIVATION_UNVERIFIED'), { code:'TRADE_FX_CANONICAL_ACTIVATION_UNVERIFIED' });
  }
  return {
    ...publicObservation,
    tradeFxCanonical: {
      tradeFxRuntimeDigest,
      canonicalValuationCases:result.canonicalValuationCases,
      crossOwnerReportCases:result.crossOwnerReportCases,
      observedBeforeBusinessEntry:result.observedBeforeBusinessEntry,
      writesAuthorized:result.writesAuthorized,
    },
  };
}
