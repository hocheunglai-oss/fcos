import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { privateNomBSandbox as revision } from './private-nom-b-sandbox-plan.mjs';
import { originalNomBStore } from './outlook-nom-b-oidc-recovery.mjs';

const production = fcosSalesforceEnvironment('production');
const expectedSandboxReceipt = 8954653606;
const expectedStageReceipt = 8950792671;
const expectedStagedDeployment = 'dpl_2cxvDnViGJ6fTKjWh6p7aJiRmXKU';

export function nomBRevisionReadinessBinding(scope) {
  check(scope?.kind === 'fcos-outlook-nom-b-revision-production-readiness/v1'
    && scope.application === revision.application && scope.sandboxReceipt === expectedSandboxReceipt
    && scope.stageReceipt === expectedStageReceipt && scope.stagedDeployment === expectedStagedDeployment
    && scope.org === production.orgId && /^005[A-Za-z0-9]{15}$/u.test(scope.actor ?? '')
    && /^dpl_[A-Za-z0-9]+$/u.test(scope.hostDeployment ?? '') && scope.hostDeployment !== scope.stagedDeployment
    && isDigest(scope.hostArtifactDigest) && isDigest(scope.signerDigest)
    && scope.claimStore === originalNomBStore.storeId && Number.isFinite(Date.parse(scope.identityExpiresAt)), 'NOM_B_REVISION_PRODUCTION_READINESS_SCOPE_CHANGED');
  return digest(scope);
}

async function assertClosedReadiness(scope, owner, manifestHash) {
  const state = await owner.readReadinessState(scope);
  check(state?.application === scope.application && state.sandboxReceipt === scope.sandboxReceipt
    && state.stageReceipt === scope.stageReceipt && state.deployment === scope.hostDeployment
    && state.org === scope.org && state.actor === scope.actor && state.dedicatedActor === true
    && state.artifactDigest === scope.hostArtifactDigest && state.manifestHash === manifestHash
    && state.filingOff === true && state.previewsProtected === 2 && state.hostProtected === true
    && state.productionAlias === false && state.actorSessions === 0 && state.activeGrants === 0,
  'NOM_B_REVISION_PRODUCTION_READINESS_NOT_CLOSED');
  return state;
}

// This owner is identity-only. The authorized caller supplies native admission
// and the one-shot isolated client. This function does not provision a host,
// create a fixture, issue a filing grant or change the Production alias.
export async function verifyNomBRevisionHostedReadiness({ scope, owner, hosted }) {
  const manifestHash = nomBRevisionReadinessBinding(scope);
  const expected = { manifestHash, stagedDeployment:scope.hostDeployment, org:scope.org, actor:scope.actor };
  await assertClosedReadiness(scope, owner, manifestHash);
  try {
    const proof = await hosted.readPreflight(expected);
    check(proof?.deployment === scope.hostDeployment && proof.manifestHash === manifestHash
      && proof.org === scope.org && proof.actor === scope.actor
      && proof.sourceKind === 'readiness' && proof.filingOff === true && proof.identityOnly === true
      && proof.identityExpiresAt === scope.identityExpiresAt
      && proof.oauthIdentityVerified === true && proof.protectionVerified === true
      && proof.sessionRevoked === true && proof.actorSessionsAfter === 0 && proof.businessWrites === 0,
    'NOM_B_REVISION_PRODUCTION_HOSTED_PROOF_CHANGED');
    return {
      application:scope.application, sandboxReceipt:scope.sandboxReceipt, stageReceipt:scope.stageReceipt,
      hostDeployment:scope.hostDeployment, manifestHash, org:scope.org, actor:scope.actor,
      hostedJwtVerified:true, sessionRevoked:true, filingOff:true, previewsProtected:2, businessWrites:0,
    };
  } finally {
    await assertClosedReadiness(scope, owner, manifestHash);
  }
}


// An acknowledged-lost identity attempt is read from its original host claim.
// Existing DeploymentJournal events preserve intent before the JWT exchange.
export async function runNomBRevisionHostedReadiness({ scope, owner, hosted, journal }) {
  const manifestHash = nomBRevisionReadinessBinding(scope);
  const operationId = digest({ action:'identity-readiness', manifestHash });
  const action = 'identity-readiness';
  const fence = () => owner.assertExclusive({ manifestHash, phase:'hosted-identity-readiness' });
  await fence();
  const chain = await journal.read();
  const records = name => chain.filter(row => row.payload.event === 'outlook_nom_b_isolated_host.' + name
    && row.payload.data.operationId === operationId);
  const intents = records('intent'), results = records('result');
  check(intents.length <= 1 && results.length <= intents.length && [...intents,...results].every(row =>
    row.payload.data.manifestHash === manifestHash && row.payload.data.action === action),
  'NOM_B_REVISION_IDENTITY_JOURNAL_CHANGED');
  if (results.length) {
    check(results[0].payload.data.terminalOutcome !== 'expired_without_exchange',
      'NOM_B_REVISION_IDENTITY_ORIGINAL_CLOSED_WITHOUT_EXCHANGE');
    const result = results[0].payload.data.proof;
    check(results[0].payload.data.proofHash === digest(result) && result.manifestHash === manifestHash
      && result.application === scope.application && result.hostDeployment === scope.hostDeployment
      && result.hostedJwtVerified === true && result.sessionRevoked === true,
    'NOM_B_REVISION_IDENTITY_JOURNAL_CHANGED');
    await assertClosedReadiness(scope, owner, manifestHash);
    return result;
  }
  const original = intents.length === 1;
  if (!original) {
    // Establish the native host and closed access state before writing the
    // provider intent. A local reader failure cannot create a pending claim.
    await assertClosedReadiness(scope, owner, manifestHash);
    await fence();
    await journal.append('outlook_nom_b_isolated_host.intent', { operationId, manifestHash, action },
      { expectedPreviousHash:chain.at(-1)?.payload.recordHash ?? null });
  }
  await fence();
  const readPreflight = original ? expected => hosted.readOriginalPreflight(expected)
    : expected => hosted.readPreflight(expected);
  const proof = await verifyNomBRevisionHostedReadiness({ scope, owner, hosted:{readPreflight} });
  await fence();
  await journal.append('outlook_nom_b_isolated_host.result',
    { operationId, manifestHash, action, proofHash:digest(proof), proof }, { idempotent:true });
  return proof;
}
