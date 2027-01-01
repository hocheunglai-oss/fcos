import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './compatibility.mjs';
import { digest, git, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { createDeveeRollbackNative } from './outlook-devee-rollback-native.mjs';
import { revisionFixtureHashes } from './outlook-devee-wire.mjs';
import { lockOutlookDeveePilot, verifyOutlookDeveePilotCredentials } from './outlook-devee-pilot-owner.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { nomBForwardCandidateSha, nomBForwardLive } from './outlook-nom-b-forward-stage-pin.mjs';
import { deveeRollbackPrincipal } from './outlook-nom-b-pilot-jwt-transport.mjs';
import { withOutlookFixtureOperator } from './outlook-nom-b-fixture-operator.mjs';
import { createDeveeOutlookFixtureOperatorProvider } from './outlook-nom-b-fixture-operator-native.mjs';
import { inspectOutlookRollbackRunnerArtifact } from './outlook-nom-b-fixture-runner-admission.mjs';
import { isolatedNomBHostPlan, provisionIsolatedNomBHost, rollbackHostKind } from './outlook-nom-b-isolated-host-provision.mjs';
import { isolatedNomBDeploymentArgs } from './outlook-nom-b-isolated-vercel-command.mjs';
import { createIsolatedNomBVercelProvider } from './outlook-nom-b-isolated-vercel-provider.mjs';
import { bindNomBForwardHostedCases } from './outlook-nom-b-forward-hosted-client.mjs';
import { createNomBForwardCaptureReader } from './outlook-nom-b-forward-capture.mjs';
import { createNomBRollbackEnrollmentCli } from './outlook-nom-b-live-enrollment-cli.mjs';
import { createNomBRollbackEnrollmentApex, enrollNomBRollbackFixtures, forwardDeveeFixtureWindowMs,
  planNomBRollbackEnrollment } from './outlook-nom-b-live-fixture-enrollment.mjs';
import { createNomBDeveeFixtureCli } from './outlook-nom-b-live-fixture-cli.mjs';
import { createNomBLiveRehearsalAdapter } from './outlook-nom-b-live-rehearsal-adapter.mjs';
import { produceNomBDeveeHostedQualification } from './outlook-nom-b-live-rehearsal.mjs';
import { nomBForwardStaging, readNomBForwardStagingNative } from './outlook-nom-b-forward-staging-proof.mjs';
import { verifyNomBRevisionHandoverExecution } from './outlook-nom-b-revision-devee-owner.mjs';
import { verifyNomBRevisionStageEvidence } from './outlook-nom-b-revision-stage-evidence.mjs';
import { assertPermanentHandover } from './providers.mjs';
import { isExpiredRevisionPilotResidue, readRollbackPilotAccess, revokeExpiredRevisionPilotAccess } from './outlook-devee-rollback-native-access.mjs';
import { closeExactExpiredDeveeEnrollment, isOriginalNomBForwardDeveePendingChain, originalNomBDeveeEnrollment,
  originalNomBForwardDeveeClosure } from './outlook-nom-b-forward-devee-closure-scope.mjs';

const repo = '/repos/' + targets().repository;
const accountId = 265701760;
const refused = 'NOM_B_FORWARD_DEVEE_OWNER_CHANGED';
const checkout = fileURLToPath(new URL('../../../', import.meta.url));

async function readActiveHandover({ github, controllerSha, handoverId, db }) {
  const [enabled, pointer, branch, receipt] = await Promise.all([
    github.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
    github.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
    github.read(repo + '/branches/main'),
    github.read(repo + '/deployments/' + handoverId),
  ]);
  check(enabled.value === 'true' && pointer.value === String(handoverId) && branch.protected === true
    && isSha(branch.commit?.sha) && receipt.id === handoverId && receipt.creator?.id === accountId, refused);
  const handover = assertPermanentHandover(receipt, { controllerSha }, accountId);
  check(handover.plan.candidateSha === nomBForwardLive.sha
    && handover.plan.previousProductionId === nomBForwardLive.deploymentId, refused);
  const database = await verifyNativeHandoverDatabase(db, handover);
  return { handover, database, main: branch.commit.sha };
}

export function readNomBForwardDeveeReadiness(input) {
  return withNomBForwardDeveeAdmission(input, ({ evidence }) =>
    ({ state: 'nom_b_forward_devee_read_only_ready', ...evidence, digest: digest(evidence), providerWrites: 0 }));
}

async function withNomBForwardDeveeAdmission({ github, vercel, verifyFilingOff, controllerSha, handoverId, env }, execute) {
  verifyOutlookDeveePilotCredentials(env);
  check(isSha(controllerSha) && Number.isSafeInteger(handoverId) && handoverId > 0, refused);
  const { user, repo: repository } = await github.identity();
  check(user?.login === targets().account && user.id === accountId && repository?.id === 1278654816
    && repository.full_name === targets().repository, refused);
  return withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    await lockOutlookDeveePilot(db);
    const binding = { github, controllerSha, handoverId, db };
    const first = await readActiveHandover(binding);
    await verifyNomBRevisionHandoverExecution({ github, handover: first.handover });
    const { manifest, proof: stage } = await readNomBForwardStagingNative({ github, vercel, verifyFilingOff });
    const originalRehearsal = await verifyNomBRevisionStageEvidence({ github, controllerSha, forwardManifest: manifest,
      execution: { phase: 'stage', handover: first.handover, handoverDeploymentId: handoverId } });
    const assertCurrent = async () => {
      const last = await readActiveHandover(binding);
      check(last.main === first.main && last.handover.planHash === first.handover.planHash
        && last.database.evidenceDigest === first.database.evidenceDigest, refused);
    };
    await assertCurrent();
    const evidence = { controllerSha, handoverId, databaseReceiptId: first.database.databaseReceiptId,
      protectedMain: first.main, stage, originalRehearsal };
    return execute({ evidence, handover: first.handover, assertCurrent });
  });
}

export function nomBForwardDeveeHandoverId(hostPlan) {
  check(hostPlan?.kind === rollbackHostKind && hostPlan.salesforceEnvironment === 'devee', refused);
  const reviewedScope = { hostPlanHash: isolatedNomBHostPlan(hostPlan).planHash, actor: deveeRollbackPrincipal.actor,
    stageReceipt: nomBForwardStaging.stageReceipt, pdfHashes: revisionFixtureHashes };
  return 'nom-b-forward-devee-' + digest(reviewedScope).slice(0, 24);
}

export const nomBForwardDeveeCleanupHandoverId = 'nom-b-forward-devee-close-8999643053';

export async function closeNomBForwardDeveeAbsentEnrollment(input, { plan: suppliedPlan, config, request, runtime, command, cliEnv }) {
  const { github, controllerSha } = input;
  const pin = originalNomBDeveeEnrollment;
  const refused = 'NOM_B_FORWARD_DEVEE_ENROLLMENT_CLOSURE_REFUSED';
  check(git(checkout, ['rev-parse', 'HEAD']) === controllerSha
    && !git(checkout, ['status', '--porcelain', '--untracked-files=no']), refused);
  const plan = planNomBRollbackEnrollment(suppliedPlan);
  const { runId, ...reviewedRequest } = request;
  check(plan.environment === 'devee' && plan.actor === deveeRollbackPrincipal.actor
    && plan.reviewDigest === request.reviewDigest && plan.expiresAt === pin.expiresAt
    && config.mode === 'revision-rollback-only' && config.expiresAt === pin.expiresAt
    && digest(config) === request.deveeAccessPlanDigest && runId === pin.runId
    && digest({ request: reviewedRequest, runtime }) === pin.manifestHash
    && Date.now() >= Date.parse(pin.expiresAt), refused);

  return withNomBForwardDeveeAdmission(input, async ({ handover, assertCurrent }) => {
    check(handover.handoverId === pin.handoverId, refused);
    const prior = await github.read(repo + '/deployments/' + pin.ownerReceipt);
    const original = assertPermanentHandover(prior, { controllerSha: pin.controllerSha }, accountId);
    check(original.nativeReview.runId === pin.runId && original.handoverId === pin.releaseId, refused);
    await verifyNomBRevisionHandoverExecution({ github, handover: original });
    const journal = new DeploymentJournal({ github: { ...github, candidateSha: pin.candidateSha },
      releaseId: pin.releaseId, manifestHash: pin.manifestHash, actorIds: [accountId], otherReleaseActorIds: [accountId, 41898282] });
    await journal.assertNoUnresolvedOtherRelease();
    const native = createDeveeRollbackNative({ command, env: cliEnv, cwd: checkout, planHash: digest(plan) });
    const enrollment = createNomBRollbackEnrollmentCli({ plan, owner: { assertExclusive: assertCurrent },
      journal, command, env: cliEnv, cwd: checkout, readPilotAccess: () => readRollbackPilotAccess(native, config) });
    const fixtureBinding = { operationId: plan.operation, planHash: digest(plan), org: plan.org, actor: plan.actor,
      operator: plan.operator, apexDigest: digest(Buffer.from(createNomBRollbackEnrollmentApex(plan))) };
    const result = await closeExactExpiredDeveeEnrollment({ journal, assertCurrent, async readClosedPreimage(intent) {
      check(intent.configDigest === digest(config) && intent.reviewDigest === request.reviewDigest
        && intent.controllerReceipt === pin.ownerReceipt && digest({
          runId, reviewDigest: request.reviewDigest, controllerReceipt: pin.ownerReceipt, configDigest: digest(config), phase: 'enroll',
        }) === intent.operationId, refused);
      const state = await readRollbackPilotAccess(native, config);
      check(!state.active && !state.assignments.length && !state.licenses.length && !state.sessions.length, refused);
      const identity = await enrollment.verifyClosedDeveeActor();
      check(identity.actorInactive && identity.scopeClosed && identity.sessionsClosed && identity.noPriorOperatorGrant, refused);
      const fixture = await enrollment.readOriginal(fixtureBinding);
      check(fixture.state === 'absent' && fixture.operationId === plan.operation, refused);
      return digest(state);
    } });
    await input.verifyFilingOff(nomBForwardLive.sha);
    return { ...result, filingOff: true, previewsProtected: 2 };
  });
}

// Close only the original, expired DEVEE fixture with an absent native
// postimage. The exact enrollment journal remains the authority for revoke.
export async function closeNomBForwardDeveeAbsentFixture(input, { plan: suppliedPlan, config, request, runtime,
  originalEnrollment, command, cliEnv }) {
  const { github, controllerSha } = input;
  const pin = originalNomBForwardDeveeClosure;
  const refusal = 'NOM_B_FORWARD_DEVEE_NO_EFFECT_CLOSURE_REFUSED';
  check(git(checkout, ['rev-parse', 'HEAD']) === controllerSha
    && !git(checkout, ['status', '--porcelain', '--untracked-files=no']), refusal);
  const plan = planNomBRollbackEnrollment(suppliedPlan);
  const { runId, ...reviewedRequest } = request;
  check(plan.environment === 'devee' && plan.actor === deveeRollbackPrincipal.actor
    && plan.operation === pin.fixtureOperationId && digest(plan) === pin.fixturePlanHash
    && plan.reviewDigest === request.reviewDigest && config.mode === 'revision-rollback-only'
    && digest(config) === request.deveeAccessPlanDigest && runId === pin.runId
    && digest({ request: reviewedRequest, runtime }) === pin.manifestHash
    && Date.now() >= Math.max(Date.parse(plan.expiresAt), Date.parse(config.expiresAt)), refusal);

  return withNomBForwardDeveeAdmission(input, async ({ handover, assertCurrent }) => {
    check(handover.handoverId === nomBForwardDeveeCleanupHandoverId, refusal);
    const prior = await github.read(repo + '/deployments/' + pin.ownerReceipt);
    const original = assertPermanentHandover(prior, { controllerSha: pin.controllerSha }, accountId);
    check(original.nativeReview.runId === pin.runId && original.handoverId === pin.releaseId, refusal);
    await verifyNomBRevisionHandoverExecution({ github, handover: original });
    const journal = new DeploymentJournal({ github: { ...github, candidateSha: pin.candidateSha },
      releaseId: pin.releaseId, manifestHash: pin.manifestHash, actorIds: [accountId], otherReleaseActorIds: [accountId, 41898282] });
    await journal.assertNoUnresolvedOtherRelease();
    const scope = { runId, reviewDigest: request.reviewDigest, controllerReceipt: pin.ownerReceipt };
    const revokeBinding = { ...scope, configDigest: digest(config), phase: 'revoke' };
    const revokeId = digest(revokeBinding);
    const native = createDeveeRollbackNative({ command, env: cliEnv, cwd: checkout, planHash: digest(plan) });
    const readPilot = () => readRollbackPilotAccess(native, config);
    const enrollment = createNomBRollbackEnrollmentCli({ plan, owner: { assertExclusive: assertCurrent },
      journal, command, env: cliEnv, cwd: checkout, readPilotAccess: readPilot });
    const fixtureBinding = { operationId: plan.operation, planHash: digest(plan), org: plan.org, actor: plan.actor,
      operator: plan.operator, apexDigest: digest(Buffer.from(createNomBRollbackEnrollmentApex(plan))) };
    const readAbsence = async () => {
      const observed = await enrollment.readOriginal(fixtureBinding);
      check(observed.state === 'absent' && observed.operationId === plan.operation && observed.planHash === digest(plan)
        && observed.actor === plan.actor && observed.operator === plan.operator && observed.org === plan.org, refusal);
      return digest(observed);
    };
    const chain = await journal.read();
    check(isOriginalNomBForwardDeveePendingChain(chain.slice(0, 7)), refusal);
    check(digest(originalEnrollment) === chain[1].payload.data.stateDigest, refusal);
    const evidence = { operationId: plan.operation, planHash: digest(plan), apexDigest: fixtureBinding.apexDigest,
      originalIntent: pin.fixtureIntent, outcome: 'not_applied', reason: 'expired_devee_fixture_absent',
      absenceDigest: await readAbsence() };
    const originalIntent = chain.find(row => row.id === pin.fixtureIntent);
    check(originalIntent?.payload.data.apexDigest === fixtureBinding.apexDigest, refusal);
    const suffix = chain.slice(7);
    const allowed = ['outlook_nom_b_production_fixture.result', 'outlook_nom_b_devee_pilot_access.intent',
      'outlook_nom_b_devee_pilot_access.result', 'release.terminated'];
    const isRevokeForOriginal = data => data.operationId === revokeId && isDigest(data.stateDigest)
      && Object.entries(revokeBinding).every(([key, value]) => data[key] === value);
    check(suffix.length <= allowed.length && suffix.every(({ payload }, index) => payload.event === allowed[index]
      && (index === 0 ? digest(payload.data) === digest(evidence)
        : index === 3 ? payload.data.operationId === plan.operation && payload.data.outcome === 'not_applied'
          : isRevokeForOriginal(payload.data))), refusal);
    if (!suffix.length) {
      const state = await readPilot();
      check(isExpiredRevisionPilotResidue(state, config, originalEnrollment), refusal);
      check(await readAbsence() === evidence.absenceDigest, refusal);
      await assertCurrent();
      await journal.append(allowed[0], evidence, { expectedPreviousHash: pin.tailHash });
    }
    const isClosed = state => !state.active && !state.assignments.length && !state.licenses.length && !state.sessions.length;
    if (suffix.length < 3) {
      let state = await readPilot();
      if (!suffix[1]) {
        check(isExpiredRevisionPilotResidue(state, config, originalEnrollment) && await readAbsence() === evidence.absenceDigest, refusal);
        const beforeRevoke = await journal.read();
        check(!pendingOperations(beforeRevoke).length, refusal);
        await assertCurrent();
        await journal.append(allowed[1], { ...revokeBinding, operationId: revokeId, stateDigest: digest(state) },
          { expectedPreviousHash: beforeRevoke.at(-1).payload.recordHash });
        await assertCurrent();
        try { await revokeExpiredRevisionPilotAccess({ native, config, original: originalEnrollment, expected: state }); }
        catch { /* An uncertain acknowledgement is resolved by the original read below. */ }
        state = await readPilot();
      }
      check(isClosed(state), refusal);
      const afterRevoke = await journal.read();
      check(pendingOperations(afterRevoke).length === 1 && pendingOperations(afterRevoke)[0].data.operationId === revokeId, refusal);
      await assertCurrent();
      await journal.append(allowed[2], { ...revokeBinding, operationId: revokeId, stateDigest: digest(state) },
        { expectedPreviousHash: afterRevoke.at(-1).payload.recordHash });
    }
    const restored = await enrollment.verifyClosedDeveeActor();
    check(restored.actorInactive && restored.scopeClosed && restored.sessionsClosed && restored.noPriorOperatorGrant, refusal);
    const final = await journal.read();
    const revokeResult = final[9]?.payload;
    const finalPilot = await readPilot();
    check(revokeResult?.event === allowed[2] && isRevokeForOriginal(revokeResult.data)
      && isClosed(finalPilot) && digest(finalPilot) === revokeResult.data.stateDigest
      && pendingOperations(final).length === 0 && await readAbsence() === evidence.absenceDigest, refusal);
    const result = { state: 'devee_fixture_absence_closed_and_pilot_restored', operationId: plan.operation,
      originalIntent: pin.fixtureIntent, outcome: 'not_applied', pilotPreimageDigest: restored.stateDigest,
      signedFilingAccepted: false, filingOff: true, previewsProtected: 2 };
    await assertCurrent();
    await input.verifyFilingOff(nomBForwardLive.sha);
    if (final.at(-1)?.payload.event === 'release.terminated') check(digest(final.at(-1).payload.data) === digest(result), refusal);
    else await journal.append('release.terminated', result, { expectedPreviousHash: final.at(-1).payload.recordHash });
    return result;
  });
}

function deveeHostInput({ controllerSha, hostPlan, directory, signerPublicKey }) {
  check(hostPlan?.kind === rollbackHostKind && hostPlan.salesforceEnvironment === 'devee'
    && hostPlan.controller === controllerSha && hostPlan.liveApp === nomBForwardLive.sha
    && hostPlan.liveDeployment === nomBForwardLive.deploymentId, refused);
  const { planHash, storeName } = isolatedNomBHostPlan(hostPlan);
  const operationId = digest({ action: 'protected-host', planHash });
  // Verify the bytes and deployment-scoped public key without invoking Vercel.
  isolatedNomBDeploymentArgs({ directory, plan: hostPlan, store: hostPlan.claimStore,
    operationId, signerPublicKey, nominationPrefix: hostPlan.nominationPrefix });
  const releaseId = nomBForwardDeveeHandoverId(hostPlan);
  return { planHash, storeName, operationId, releaseId };
}

function verifyHostBaseline(baseline, store, hostPlan, storeName) {
  check(baseline.project === hostPlan.project && baseline.team === hostPlan.team
    && baseline.liveApp === hostPlan.liveApp && baseline.liveDeployment === hostPlan.liveDeployment
    && baseline.protection === 'all_except_custom_domains' && baseline.autoAssignCustomDomains === false
    && baseline.filingOff === true && baseline.originalPreviewsProtected === 2 && baseline.productionCredentialCount === 4
    && baseline.previewCredentialCount === 0 && baseline.deveeRuntimeSecretCount === 0
    && store?.id === hostPlan.claimStore && store.name === storeName && store.project === hostPlan.project
    && store.team === hostPlan.team && store.private === true && store.oidc === true && store.staticToken === false
    && store.environments?.length === 1 && store.environments[0] === 'production', refused);
}

export async function prepareNomBForwardDeveeHost(input, { hostPlan, directory, signerPublicKey, vercelEnv,
  executeVercel, qualification, provision = false }) {
  const { github, controllerSha, env } = input;
  check(env.GITHUB_ACTIONS !== 'true' && typeof provision === 'boolean', refused);
  const binding = deveeHostInput({ controllerSha, hostPlan, directory, signerPublicKey });
  return withNomBForwardDeveeAdmission(input, async ({ handover, assertCurrent }) => {
    const assertExclusive = async scope => {
      check(provision && handover.handoverId === binding.releaseId && scope?.planHash === binding.planHash
        && scope.phase === 'isolated-host-provision' && git(checkout, ['rev-parse', 'HEAD']) === controllerSha
        && !git(checkout, ['status', '--porcelain', '--untracked-files=no']), refused);
      await assertCurrent();
    };
    const owner = {
      assertExclusive,
      async assertReviewedRollbackHost(review) {
        check(review?.reviewDigest === hostPlan.rollbackReviewDigest && review.installedReceipt === hostPlan.rollbackInstalledReceipt
          && review.store === hostPlan.claimStore, refused);
        await assertExclusive({ ...review, phase: 'isolated-host-provision' });
      },
    };
    const provider = createIsolatedNomBVercelProvider({ plan: hostPlan, owner, env: vercelEnv, directory,
      signerPublicKey, nominationPrefix: hostPlan.nominationPrefix, execute: executeVercel });
    const [baseline, store] = await Promise.all([provider.readBaseline(),
      provider.readClaimStore({ operationId: digest({ action: 'claim-store', planHash: binding.planHash }), name: binding.storeName })]);
    verifyHostBaseline(baseline, store, hostPlan, binding.storeName);
    await assertCurrent();
    if (!provision) {
      const original = await provider.readDeployment({ operationId: binding.operationId, planHash: binding.planHash });
      return { state: 'nom_b_forward_devee_host_preflight', ...binding, existingDeployment: original?.id ?? null,
        storeVerified: true, filingOff: true, previewsProtected: 2, providerWrites: 0 };
    }
    await assertExclusive({ planHash: binding.planHash, phase: 'isolated-host-provision' });
    await inspectOutlookRollbackRunnerArtifact({ ...qualification, github, directory, hostPlan });
    const journal = new DeploymentJournal({
      github: { ...github, candidateSha: nomBForwardCandidateSha }, releaseId: binding.releaseId + '-host',
      manifestHash: binding.planHash, actorIds: [accountId], otherReleaseActorIds: [accountId, 41898282],
    });
    await journal.assertNoUnresolvedOtherRelease();
    return provisionIsolatedNomBHost({ owner, journal, provider, plan: hostPlan });
  });
}

// The new local runner needs its own native handover, bound to the reviewed
// rehearsal rather than to the earlier application stage. Keep the two locks
// through filing and cleanup, with the Keychain credential kept on this Mac.
export async function runProtectedNomBForwardDevee(input, { request, runtime, connect,
  hostPlan, directory, signerPublicKey, vercelEnv, executeVercel, diagnose }) {
  const { controllerSha, handoverId, github, verifyFilingOff, env } = input;
  check(env.GITHUB_ACTIONS !== 'true' && typeof connect === 'function' && isDigest(request?.reviewDigest)
    && request.controllerSha === controllerSha && request.actor === deveeRollbackPrincipal.actor
    && request.fixtureDigest === undefined && runtime?.salesforceEnvironment === 'devee'
    && git(checkout, ['rev-parse', 'HEAD']) === controllerSha
    && !git(checkout, ['status', '--porcelain', '--untracked-files=no']), refused);
  const { runId, ...reviewedRequest } = request;
  const commitment = digest({ request: reviewedRequest, runtime });
  const binding = deveeHostInput({ controllerSha, hostPlan, directory, signerPublicKey });
  const { releaseId } = binding;
  check(hostPlan.artifactDigest === runtime.workerArtifactDigest && hostPlan.rollbackReviewDigest === request.reviewDigest, refused);

  return withNomBForwardDeveeAdmission(input, async ({ evidence, handover, assertCurrent }) => {
    check(handover.handoverId === releaseId && handover.nativeReview.runId === runId, refused);
    const hostJournal = new DeploymentJournal({
      github: { ...github, candidateSha: nomBForwardCandidateSha }, releaseId: releaseId + '-host',
      manifestHash: binding.planHash, actorIds: [accountId],
    });
    const hostRecords = await hostJournal.read();
    const hostResult = hostRecords.filter(({ payload }) => payload.event === 'outlook_nom_b_isolated_host.result'
      && payload.data.operationId === binding.operationId && payload.data.planHash === binding.planHash
      && payload.data.action === 'protected-host');
    check(hostResult.length === 1 && pendingOperations(hostRecords).length === 0, refused);
    const provider = createIsolatedNomBVercelProvider({ plan: hostPlan, owner: null, env: vercelEnv, directory,
      signerPublicKey, nominationPrefix: hostPlan.nominationPrefix, execute: executeVercel });
    const host = await provider.readDeployment({ planHash: binding.planHash, operationId: binding.operationId });
    check(host?.id === runtime.deployment && host.state === 'READY' && host.productionAlias === false
      && host.protectionVerified === true && host.switchedOff === true && host.rollbackEnvironment === 'devee'
      && host.artifactDigest === runtime.workerArtifactDigest && host.rollbackReviewDigest === request.reviewDigest
      && hostResult[0].payload.data.proofHash === digest({ id: host.id, hostname: host.hostname }), refused);
    const journal = new DeploymentJournal({
      github: { ...github, candidateSha: nomBForwardCandidateSha }, releaseId, manifestHash: commitment,
      actorIds: [accountId], otherReleaseActorIds: [accountId, 41898282],
    });
    await journal.assertNoUnresolvedOtherRelease();
    const identity = { deployment: runtime.deployment, reviewDigest: request.reviewDigest, controllerReceipt: handoverId };
    const assertExclusive = async scope => {
      check(scope?.reviewDigest === identity.reviewDigest
        && (scope.deployment === undefined || scope.deployment === identity.deployment)
        && (scope.controllerReceipt === undefined || scope.controllerReceipt === handoverId)
        && (scope.runId === undefined || scope.runId === request.runId), refused);
      check(git(checkout, ['rev-parse', 'HEAD']) === controllerSha
        && !git(checkout, ['status', '--porcelain', '--untracked-files=no']), refused);
      await assertCurrent();
    };
    const verifyGuardrails = async scope => {
      await assertExclusive(scope);
      await verifyFilingOff(nomBForwardLive.sha);
    };
    const verifyAdmission = async ({ request: reviewed, runtime: observed, stage, accessDeadline }) => {
      const { runId: observedRun, fixtureDigest, ...observedRequest } = reviewed;
      check((fixtureDigest === undefined || isDigest(fixtureDigest)) && observedRun === runId
        && digest({ request: observedRequest, runtime: observed }) === commitment
        && digest(stage) === digest(evidence.stage) && Number.isFinite(Date.parse(accessDeadline)), refused);
      await verifyGuardrails(identity);
    };
    const readTerminal = async () => {
      const chain = await journal.read();
      const terminal = chain.filter(({ payload }) => payload.event === 'release.complete'
        || payload.event === 'release.terminated' && payload.data.state === 'devee_enrollment_not_applied');
      check(terminal.length <= 1 && (!terminal.length || terminal[0] === chain.at(-1)
        && pendingOperations(chain).length === 0), refused);
      return { chain, terminal: terminal[0] };
    };
    const prior = await readTerminal();
    if (prior.terminal) return prior.terminal.payload.data;
    await verifyGuardrails(identity);
    const transport = await connect({ evidence, journal, assertExclusive });
    const expected = { stagedDeployment: runtime.deployment, controllerReceipt: handoverId,
      manifestHash: request.reviewDigest, org: runtime.org, actor: request.actor,
      username: deveeRollbackPrincipal.username };
    const { plan: suppliedPlan, command, env: cliEnv, idsReceipt, operator } = transport.fixture;
    const plan = planNomBRollbackEnrollment(suppliedPlan);
    const pilotDeadline = Date.parse(transport.access.config.expiresAt);
    const cleanupDeadline = Date.parse(operator?.expiresAt);
    check(plan.environment === 'devee' && plan.org === expected.org && plan.actor === expected.actor
      && plan.reviewDigest === request.reviewDigest && isAbsolute(idsReceipt) && operator?.id === plan.operator
      && cleanupDeadline === pilotDeadline + 120_000
      && cleanupDeadline - Date.parse(plan.issuedAt) <= 600_000
      && Date.parse(plan.expiresAt) === pilotDeadline
      && pilotDeadline - Date.parse(plan.issuedAt) === forwardDeveeFixtureWindowMs, refused);
    const planHash = digest(plan);
    const enrollmentEvent = 'outlook_nom_b_production_fixture';
    const readEnrollmentChain = async () => (await journal.read())
      .filter(({ payload }) => payload.data.operationId === plan.operation);
    const fixtureOwner = {
      async assertExclusive(scope) {
        const removal = ['native-removal-prepare', 'native-removal-submit'].includes(scope?.phase);
        check(removal ? scope.deployment === identity.deployment && scope.reviewDigest === identity.reviewDigest
          && scope.controllerReceipt === identity.controllerReceipt
          && scope.operationId === digest({ ...identity, operation: 'cleanup' })
          : scope?.org === plan.org && scope.actor === plan.actor && scope.operator === plan.operator
          && scope.planHash === planHash && scope.operationId === plan.operation, refused);
        await assertExclusive(identity);
      },
    };
    const config = transport.access.config;
    const readPilotAccess = () => enrollment.readDeveePilotAccess(config);
    const enrollment = createNomBRollbackEnrollmentCli({ plan, owner: fixtureOwner, journal,
      command, env: cliEnv, cwd: checkout, readPilotAccess, diagnose });
    const access = { config, native: createDeveeRollbackNative({ command, env: cliEnv, cwd: checkout, planHash }) };
    const operatorProvider = createDeveeOutlookFixtureOperatorProvider({ command, env: cliEnv, cwd: checkout,
      operator, assertOwner: () => assertExclusive(identity) });
    const operatorOwner = {
      async assertExclusive(scope) {
        check(scope?.planHash === planHash && scope.phase === 'fixture-bind', refused);
        await assertExclusive(identity);
      },
      async assertInstalledFixturePackage() {
        await assertExclusive(identity);
      },
    };
    const withFixtureOperator = async (deveePhase, bind) => (await withOutlookFixtureOperator({
      owner: operatorOwner, journal, provider: operatorProvider, planHash, operator, expiresAt: operator.expiresAt,
      deveePhase, bind,
    })).result;
    const readCapture = createNomBForwardCaptureReader({ ...transport.captureConnection,
      github, controllerSha, assertExclusive });
    let capture;
    const reviews = ['email_body', 'pdf_attachment'].map((source, index) => ({ source, pdfDigest: revisionFixtureHashes[index] }));

    async function bindFixtures({ recoveryOnly }) {
      const original = await readEnrollmentChain();
      const readOrEnroll = () => enrollNomBRollbackFixtures({ owner: fixtureOwner, journal, plan, provider: enrollment, diagnose });
      const pending = pendingOperations(await journal.read());
      const operatorGrantPending = phase => pending.some(event =>
        event.event === 'outlook_nom_b_fixture_operator.grant.intent' && event.data.deveePhase === phase
        && event.data.planHash === planHash);
      // Reconcile the operator's original grant even if the fixture transaction
      // never started. Recovery cannot create the missing fixture.
      if (operatorGrantPending('enroll')) {
        await withFixtureOperator('enroll', () => original.length ? readOrEnroll() : undefined);
      }
      if (recoveryOnly && operatorGrantPending('cleanup')) {
        await withFixtureOperator('cleanup', () => undefined);
      }
      if (recoveryOnly && original.length === 2
        && original[1].payload.event === enrollmentEvent + '.result'
        && original[1].payload.data.planHash === planHash
        && original[1].payload.data.outcome === 'not_applied'
        && original[1].payload.data.reason === 'devee_fixture_time_budget') return undefined;
      if (recoveryOnly && original.length === 0) return undefined;
      let retained;
      try {
        const stat = lstatSync(idsReceipt);
        check(stat.isFile() && stat.uid === process.getuid() && stat.nlink === 1
          && (stat.mode & 0o077) === 0 && stat.size <= 4096, refused);
        retained = JSON.parse(readFileSync(idsReceipt, 'utf8'));
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (!retained) {
        const { ids } = original.length > 0 ? await readOrEnroll() : await withFixtureOperator('enroll', readOrEnroll);
        retained = { planHash, ids };
        writeFileSync(idsReceipt, JSON.stringify(retained) + '\n', { mode: 0o600, flag: 'wx' });
      }
      const rows = await readEnrollmentChain();
      check(rows.length === 2 && rows[0].payload.event === enrollmentEvent + '.intent'
        && rows[1].payload.event === enrollmentEvent + '.result' && retained.planHash === planHash
        && rows.every(row => row.payload.data.planHash === planHash) && rows[1].payload.data.outcome === 'verified'
        && digest(retained.ids) === rows[1].payload.data.idsDigest, refused);
      const { ids } = retained;
      const cases = reviews.map((review, index) => ({ review, nominationId: ids.nominations[index],
        signedCapture: { ...review, mailboxVerified: true, synthetic: true } }));
      const fixtureDigest = digest(cases.map(item => [item.nominationId, item.review.pdfDigest]));
      const fixtureCli = createNomBDeveeFixtureCli({
        plan: { ...plan, controllerReceipt: handoverId, receiptEvidence: 'installed-wrapper' }, ids, command,
        env: cliEnv, cwd: checkout, github, assertExclusive: () => assertExclusive(identity),
      });
      await fixtureCli.verifyFixtureReader(identity);
      const bound = await bindNomBForwardHostedCases({ ...transport.hostAccess, expected, identity, cases,
        fixtureCli, plan, readPilotAccess, fixtureDigest, captureDigest: request.captureDigest, journal, assertExclusive,
        readHost: () => provider.readDeployment({ planHash: binding.planHash, operationId: binding.operationId }),
        recoveryOnly });
      const lifecycle = {
        readDenialProof: bound.readDenialProof, verifyMailboxRetryDenied: bound.verifyMailboxRetryDenied,
        readWindow: bound.readWindow, open: bound.open, verifyClosedPreimage: bound.verifyClosedPreimage,
        async readRollbackCapability() {
          return { ...await bound.readRollbackCapability(), environmentDigest: runtime.environmentDigest,
            workerArtifactDigest: runtime.workerArtifactDigest };
        },
        readSignedCapture: readSignedReview,
        async cleanupExact(cleanup, proof) {
          return withFixtureOperator('cleanup', () => enrollment.cleanupExact(cleanup, proof));
        },
      };
      const adapter = createNomBLiveRehearsalAdapter({ ...bound, lifecycle, fixtureCli, owner: { assertExclusive },
        expected, identity, reviewedCases: cases, fixtureDigest,
        readApprovedPdf(source) {
          check(capture?.receipt.captureDigest === request.captureDigest, refused);
          return capture.readApprovedPdf(source);
        },
      });
      return { adapter, cases };
    }

    async function readSignedReview(scope) {
      capture = await readCapture(scope);
      return capture.receipt;
    }

    const owner = {
      assertExclusive, verifyGuardrails, assertDeveeRollbackAdmission: verifyAdmission,
      async verifyPilotWindowClosed(scope) {
        await verifyGuardrails(scope);
        const native = await readPilotAccess();
        const revoke = digest({ ...scope, phase: 'revoke' });
        return native.scopeClosed === true && native.sessionClosed === true
          && pendingOperations(await journal.read()).every(({ event, data }) =>
            event === 'outlook_nom_b_devee_pilot_access.intent' && data.operationId === revoke);
      },
    };
    const result = await produceNomBDeveeHostedQualification({ owner, journal, access, diagnose,
      evidence: { controllerReceipt: handoverId, forwardStage: evidence.stage,
        reviewedPairDigest: digest(revisionFixtureHashes) }, runtime, request, reviews,
      async readCapture(scope) {
        const before = await enrollment.verifyClosedDeveeActor();
        check(before.fixtureOperatorPermission === operator.permissionSetId
          && before.rollbackPermission === transport.access.config.sets[0].id, refused);
        return readSignedReview(scope);
      },
      bindFixtures,
    });
    await verifyGuardrails(identity);
    const final = await readTerminal();
    check(!final.terminal && pendingOperations(final.chain).length === 0, refused);
    if (result.state === 'nom_b_devee_hosted_rehearsal_verified') {
      await journal.append('release.complete', result, {
        expectedPreviousHash: final.chain.at(-1)?.payload.recordHash ?? null,
      });
    } else if (result.state === 'devee_enrollment_not_applied') {
      await journal.append('release.terminated', result, {
        expectedPreviousHash: final.chain.at(-1)?.payload.recordHash ?? null,
      });
    }
    return result;
  });
}
