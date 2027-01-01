import { fileURLToPath } from 'node:url';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './compatibility.mjs';
import { digest, git, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { revisionFixtureHashes } from './outlook-devee-wire.mjs';
import { lockOutlookDeveePilot, verifyOutlookDeveePilotCredentials } from './outlook-devee-pilot-owner.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { nomBForwardCandidateSha, nomBForwardLive } from './outlook-nom-b-forward-stage-pin.mjs';
import { deveeRollbackPrincipal } from './outlook-nom-b-pilot-jwt-transport.mjs';
import { inspectOutlookRollbackRunnerArtifact } from './outlook-nom-b-fixture-runner-admission.mjs';
import { isolatedNomBHostPlan, provisionIsolatedNomBHost, rollbackHostKind } from './outlook-nom-b-isolated-host-provision.mjs';
import { isolatedNomBDeploymentArgs } from './outlook-nom-b-isolated-vercel-command.mjs';
import { createIsolatedNomBVercelProvider } from './outlook-nom-b-isolated-vercel-provider.mjs';
import { createNomBDeveeFixtureCli } from './outlook-nom-b-live-fixture-cli.mjs';
import { createNomBLiveRehearsalAdapter } from './outlook-nom-b-live-rehearsal-adapter.mjs';
import { produceNomBDeveeHostedQualification } from './outlook-nom-b-live-rehearsal.mjs';
import { nomBForwardStaging, readNomBForwardStagingNative } from './outlook-nom-b-forward-staging-proof.mjs';
import { verifyNomBRevisionHandoverExecution } from './outlook-nom-b-revision-devee-owner.mjs';
import { verifyNomBRevisionStageEvidence } from './outlook-nom-b-revision-stage-evidence.mjs';
import { assertPermanentHandover } from './providers.mjs';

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
export async function runProtectedNomBForwardDevee(input, { request, runtime, cases, connect,
  hostPlan, directory, signerPublicKey, vercelEnv, executeVercel }) {
  const { controllerSha, handoverId, github, verifyFilingOff, env } = input;
  check(env.GITHUB_ACTIONS !== 'true' && typeof connect === 'function' && isDigest(request?.reviewDigest)
    && request.controllerSha === controllerSha && request.actor === deveeRollbackPrincipal.actor
    && runtime?.salesforceEnvironment === 'devee' && cases?.length === revisionFixtureHashes.length
    && cases.every((item, index) => item?.review?.pdfDigest === revisionFixtureHashes[index]) && git(checkout, ['rev-parse', 'HEAD']) === controllerSha
    && !git(checkout, ['status', '--porcelain', '--untracked-files=no']), refused);
  const { runId, ...reviewedRequest } = request;
  const commitment = digest({ request: reviewedRequest, runtime, cases });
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
      const { runId: observedRun, ...observedRequest } = reviewed;
      check(observedRun === runId && digest({ request: observedRequest, runtime: observed, cases }) === commitment
        && digest(stage) === digest(evidence.stage) && Number.isFinite(Date.parse(accessDeadline)), refused);
      await verifyGuardrails(identity);
    };
    const readTerminal = async () => {
      const chain = await journal.read();
      const terminal = chain.filter(({ payload }) => payload.event === 'release.complete');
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
    const { plan, ids, command, env: cliEnv } = transport.fixture;
    check(plan?.environment === 'devee' && plan.org === expected.org && plan.actor === expected.actor
      && plan.controllerReceipt === handoverId && plan.reviewDigest === request.reviewDigest
      && digest(ids?.nominations ?? null) === digest(cases.map(item => item.nominationId)), refused);
    const fixtureCli = createNomBDeveeFixtureCli({ plan, ids, command, env: cliEnv, cwd: checkout, github,
      assertExclusive: () => assertExclusive(identity) });
    await fixtureCli.verifyFixtureReader(identity);
    const adapter = createNomBLiveRehearsalAdapter({ ...transport, fixtureCli, owner: { assertExclusive }, expected, identity,
      reviewedCases: cases, fixtureDigest: request.fixtureDigest });
    const owner = {
      assertExclusive, verifyGuardrails, assertDeveeRollbackAdmission: verifyAdmission,
      async verifyPilotWindowClosed(scope) {
        await verifyGuardrails(scope);
        return transport.verifyPilotWindowClosed(identity);
      },
    };
    const result = await produceNomBDeveeHostedQualification({ owner, journal, adapter, access: transport.access,
      evidence: { controllerReceipt: handoverId, forwardStage: evidence.stage,
        reviewedPairDigest: digest(cases.map(item => item.review.pdfDigest)) }, runtime, request, cases });
    await verifyGuardrails(identity);
    const final = await readTerminal();
    check(!final.terminal && pendingOperations(final.chain).length === 0, refused);
    if (result.state === 'nom_b_devee_hosted_rehearsal_verified') {
      await journal.append('release.complete', result, {
        expectedPreviousHash: final.chain.at(-1)?.payload.recordHash ?? null,
      });
    }
    return result;
  });
}
