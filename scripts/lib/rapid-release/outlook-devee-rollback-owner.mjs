import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './compatibility.mjs';
import { digest, git, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { DeploymentJournal } from './journal.mjs';
import { assertFrozenWorkflow, assertPermanentHandover } from './providers.mjs';
import { lockOutlookDeveePilot, verifyOutlookDeveePilotCredentials } from './outlook-devee-pilot-owner.mjs';
import { verifyProformaDateDeveeGithub } from './proforma-date-devee-owner.mjs';
import { advanceDeveeRollbackMetadata, deveeRollbackMetadata, originalDeveeRollbackInstall,
  originalDeveeQuickRemoval } from './outlook-devee-rollback-metadata.mjs';
import { verifyNomBProductionFilingOff } from './outlook-nom-b-production-pilot-proof.mjs';
import { NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE } from './trade-fx-runtime-profile.mjs';
import { requestSalesforceJwtToken } from '../../../api/_salesforce.js';
import { runDeveeJwtRollback } from './outlook-devee-jwt-rollback-client.mjs';
import { historicalDeveeFixture } from './outlook-devee-rollback-historical-fixture.mjs';

const ownerId = 265701760;
const botId = 41898282;
export const rollbackOwnerScope = Object.freeze({
  reviewedScope: '6bc454a5a90ba8848748888334923b8db2c37d3a9da3bb80fca2c7dcbafd86d1',
  candidateSha: NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE.sha,
  liveDeployment: NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE.deploymentId,
  reviewedPredecessor: 8751188271,
  actorId: '005HF000006agBlYAI',
  cases: Object.freeze([
    '09699b78814238ed457859edd937e000ae4e5aa1d945466cfab612bb9bb74adf',
    '93739d082cacc9e4e82354188ea4dc0f276555e5da9d364297a8825b46f3fc2f',
  ]),
});
export const rollbackScopeHash = digest({ scope: rollbackOwnerScope, metadata: deveeRollbackMetadata });
export const rollbackHandoverId = controllerSha => 'fcos-devee-nom-b-rollback-' + controllerSha.slice(0, 12);
const eventRoot = 'outlook_devee_rollback_rehearsal';

export async function withProtectedDeveeRollbackOwner({ env, cwd, github, run }) {
  verifyOutlookDeveePilotCredentials(env);
  check(typeof run === 'function' && github.candidateSha === rollbackOwnerScope.candidateSha
    && !git(cwd, ['status', '--porcelain', '--untracked-files=no']), 'DEVEE_ROLLBACK_CLEAN_OWNER_REQUIRED');
  const controllerSha = git(cwd, ['rev-parse', 'HEAD']);
  await verifyProformaDateDeveeGithub(github);
  const api = '/repos/' + targets().repository;
  const pointerRoute = api + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID';
  const original = await github.read(pointerRoute);
  const receiptId = Number(original.value);
  check(Number.isSafeInteger(receiptId) && receiptId > rollbackOwnerScope.reviewedPredecessor, 'DEVEE_ROLLBACK_HANDOVER_REQUIRED');
  const journal = new DeploymentJournal({
    github, releaseId: 'outlook-devee-rollback-' + rollbackScopeHash.slice(0, 24),
    manifestHash: rollbackScopeHash, actorIds: [ownerId], otherReleaseActorIds: [ownerId, botId],
  });
  let verifiedParentDigest;
  return withPinnedReadOnlyDatabase({ env, lockStage: true }, async database => {
    await lockOutlookDeveePilot(database);
    const assertOwner = async ({ kind, planHash }) => {
      check(planHash === rollbackScopeHash && typeof kind === 'string', 'DEVEE_ROLLBACK_OWNER_SCOPE_MISMATCH');
      const [pointer, enabled, branch, record] = await Promise.all([
        github.read(pointerRoute), github.read(api + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
        github.read(api + '/branches/main'), github.read(api + '/deployments/' + receiptId),
      ]);
      check(pointer.value === String(receiptId) && enabled.value === 'true' && record.id === receiptId
        && record.creator.id === ownerId && branch.protected === true && isSha(branch.commit?.sha),
      'DEVEE_ROLLBACK_OWNER_CHANGED');
      const active = assertPermanentHandover(record, { controllerSha }, ownerId);
      const parent = active.plan.supersedes;
      check(active.plan.handoverId === rollbackHandoverId(controllerSha)
        && Number.isSafeInteger(parent?.deploymentId) && parent.deploymentId >= rollbackOwnerScope.reviewedPredecessor
        && parent.deploymentId < receiptId && isSha(parent.controllerSha) && isDigest(parent.planHash)
        && active.plan.candidateSha === rollbackOwnerScope.candidateSha
        && active.plan.previousProductionId === rollbackOwnerScope.liveDeployment,
      'DEVEE_ROLLBACK_HANDOVER_SCOPE_MISMATCH');
      if (verifiedParentDigest !== digest(parent)) {
        const parentRecord = await github.read(api + '/deployments/' + parent.deploymentId);
        const previous = assertPermanentHandover(parentRecord, { controllerSha: parent.controllerSha }, ownerId);
        check(parentRecord.id === parent.deploymentId && previous.planHash === parent.planHash
          && previous.handoverId === parent.handoverId && previous.databaseReceiptId === parent.databaseReceiptId
          && previous.nativeCoordinatorReadbackDigest === parent.nativeCoordinatorReadbackDigest,
        'DEVEE_ROLLBACK_NATIVE_PARENT_MISMATCH');
        verifiedParentDigest = digest(parent);
      }
      await Promise.all([
        verifyNativeHandoverDatabase(database, active),
        assertFrozenWorkflow({ github, controllerSha, dispatcherSha: branch.commit.sha,
          path: '.github/workflows/fcos-outlook-devee-pilot.yml' }),
      ]);
      const quickRemovalOwner = parent.deploymentId === originalDeveeQuickRemoval.ownerReceiptId
        && parent.controllerSha === originalDeveeQuickRemoval.controllerSha
        && parent.handoverId === rollbackHandoverId(originalDeveeQuickRemoval.controllerSha);
      return { receiptId, orgId: deveeRollbackMetadata.orgId, planHash: rollbackScopeHash,
        historicalCleanup: quickRemovalOwner || (parent.deploymentId === historicalDeveeFixture.controllerReceipt
          && parent.controllerSha === historicalDeveeFixture.controllerSha
          && parent.handoverId === rollbackHandoverId(historicalDeveeFixture.controllerSha)),
        adoptOriginalRemoval: kind === 'remove' && quickRemovalOwner,
        mode: kind === 'install' ? 'install' : 'cleanup',
        adoptOriginalInstall: kind === 'install' && parent.deploymentId === originalDeveeRollbackInstall.handoverReceiptId
          && parent.controllerSha === originalDeveeRollbackInstall.controllerSha
          && parent.handoverId === rollbackHandoverId(originalDeveeRollbackInstall.controllerSha) };
    };
    const admission = await assertOwner({ kind: 'admission', planHash: rollbackScopeHash });
    await journal.assertNoUnresolvedOtherRelease();
    return run({
      journal, assertOwner, historicalCleanup: admission.historicalCleanup,
      assertFilingOff: () => verifyNomBProductionFilingOff(rollbackOwnerScope.candidateSha),
    });
  });
}

const idPattern = /^[A-Za-z0-9]{18}$/u;

function verifyEnrollment(enrollment, { now }) {
  const ids = [...(enrollment?.nominationIds ?? []), enrollment?.unrelatedNominationId];
  check(enrollment?.status === 'complete' && enrollment.actorId === rollbackOwnerScope.actorId
    && enrollment.orgId === deveeRollbackMetadata.orgId && enrollment.noAccountAccess === true
    && ids.length === 3 && new Set(ids).size === 3 && ids.every(id => idPattern.test(id ?? ''))
    && Number.isFinite(Date.parse(enrollment.expiresAt)) && Date.parse(enrollment.expiresAt) <= now + 15 * 60000,
  'DEVEE_ROLLBACK_EXACT_ENROLLMENT_REQUIRED');
}

export async function advanceProtectedDeveeRollback({
  mode, owner, metadata, fixtures, archives, files, jwtCredentials, jwtRequester, assertFilingOff = owner?.assertFilingOff, now = Date.now,
  jwt = runDeveeJwtRollback,
}) {
  check(['rehearse', 'cleanup'].includes(mode) && typeof assertFilingOff === 'function',
    'DEVEE_ROLLBACK_BAD_MODE');
  check(!owner.historicalCleanup || mode === 'cleanup', 'DEVEE_ROLLBACK_HISTORICAL_CLEANUP_ONLY');
  const { journal, assertOwner } = owner;
  const planHash = rollbackScopeHash;
  const operation = planHash + ':scenario';
  const assertScenarioOwner = () => assertOwner({ kind: 'scenario', planHash });
  await assertScenarioOwner();
  const phase = (kind, extras = {}) => advanceDeveeRollbackMetadata({
    kind, planHash, archives, journal, provider: metadata, assertOwner, ...extras,
  });
  const step = async (name, options = {}) => {
    const operationId = operation + ':' + name;
    const events = await journal.read();
    const latest = events.at(-1)?.payload.recordHash ?? null;
    const intent = events.find(row => row.payload.event === eventRoot + '.intent' && row.payload.data.operationId === operationId);
    const result = events.find(row => row.payload.event === eventRoot + '.result' && row.payload.data.operationId === operationId);
    if (result) return result.payload.data.result;
    let submitted;
    if (!intent && !options.reconcileOnly) {
      await assertScenarioOwner();
      await journal.append(eventRoot + '.intent', { operationId, planHash, name }, { expectedPreviousHash: latest, idempotent: true });
      try { submitted = await options.apply(); } catch { /* Reconcile the exact original intent below. */ }
    }
    if (!intent && options.reconcileOnly) return null;
    const readback = await options.observe({ submitted, inRecovery: Boolean(intent) });
    if (!readback?.terminal) return null;
    const after = await journal.read();
    await journal.append(eventRoot + '.result', { operationId, planHash, name, result: readback.result },
      { expectedPreviousHash: after.at(-1)?.payload.recordHash ?? null, idempotent: true });
    return readback.result;
  };

  const initialChain = await journal.read();
  const cleanupStarted = initialChain.some(row => row.payload.event === eventRoot + '.intent'
    && row.payload.data.operationId === operation + ':fixtures-cleanup');
  let jwtResult = null;
  if (mode === 'rehearse' && !cleanupStarted) {
    await assertFilingOff();
    const install = await phase('install');
    if (install.state !== 'verified') return install;
    const removalCheck = await phase('remove-validation');
    if (removalCheck.state !== 'verified') return removalCheck;
    check(files?.length === 2 && files.every((file, index) => file.sha256 === rollbackOwnerScope.cases[index]),
      'DEVEE_ROLLBACK_REVIEWED_PDFS_REQUIRED');
    const enrolled = await step('enroll', {
      apply: () => fixtures.enroll(),
      observe: args => fixtures.readEnrollment(args),
    });
    if (!enrolled) return { state: 'reconcile_enrollment' };
    if (enrolled.status === 'complete') {
      verifyEnrollment(enrolled, { now: now() });
      const alreadySubmitted = (await journal.read()).some(row => row.payload.event === eventRoot + '.intent'
        && row.payload.data.operationId === operation + ':jwt');
      if (Date.parse(enrolled.expiresAt) > now() || alreadySubmitted) {
        jwtResult = await step('jwt', {
          apply: () => jwt({
            files: files.map((file, index) => ({ ...file, nominationId: enrolled.nominationIds[index] })),
            unrelatedNominationId: enrolled.unrelatedNominationId, clientId: jwtCredentials.clientId, privateKey: jwtCredentials.privateKey,
            requestSalesforceJwtToken: jwtRequester ?? requestSalesforceJwtToken,
          }),
          observe: args => fixtures.readJwtOutcome(enrolled, {
            ...args, cleanupOnly: args.inRecovery && now() >= Date.parse(enrolled.expiresAt),
          }),
        });
        if (!jwtResult) return { state: 'reconcile_jwt' };
      }
    }
  }

  // Recovery must reconcile previous requests before touching access or records.
  // In cleanup mode it never starts enrollment or sends an Outlook payload.
  if (mode === 'cleanup' || cleanupStarted) {
    const chain = await journal.read();
    const installed = chain.some(row => row.payload.event === 'outlook_devee_rollback_metadata.result'
      && row.payload.data.operationId === planHash + ':install' && row.payload.data.outcome === 'verified');
    if (!installed) return { state: 'reconcile_install_before_cleanup' };
    const exists = name => chain.some(row => row.payload.event === eventRoot + '.intent'
      && row.payload.data.operationId === operation + ':' + name);
    let enrolled;
    if (exists('enroll')) {
      enrolled = await step('enroll', { reconcileOnly: true, observe: args => fixtures.readEnrollment({ ...args, cleanupOnly: true }) });
      if (!enrolled) return { state: 'reconcile_enrollment' };
    }
    if (exists('jwt')) {
      check(enrolled?.status === 'complete', 'DEVEE_ROLLBACK_EXACT_ENROLLMENT_REQUIRED');
      jwtResult = await step('jwt', { reconcileOnly: true, observe: args => fixtures.readJwtOutcome(enrolled, { ...args, cleanupOnly: true }) });
      if (!jwtResult) return { state: 'reconcile_jwt' };
    }
  }

  const cleaned = await step('fixtures-cleanup', {
    apply: () => fixtures.cleanup(),
    async observe(args) {
      if (args.inRecovery && typeof fixtures.resumeCleanup === 'function') await fixtures.resumeCleanup();
      return fixtures.readCleanup(args);
    },
  });
  if (!cleaned) return { state: 'reconcile_fixture_cleanup' };
  check(cleaned.exactFixtureIdsRemoved === true && cleaned.noResidualFiles === true
    && cleaned.noResidualScopes === true && cleaned.pilotInactive === true
    && cleaned.noResidualGrants === true && cleaned.noResidualLicenses === true
    && cleaned.noOpenSession === true, 'DEVEE_ROLLBACK_CLEANUP_NOT_VERIFIED');
  const remove = await phase('remove', { assertCleanup: () => fixtures.assertCleanup(cleaned) });
  if (remove.state !== 'verified') return remove;
  await assertFilingOff();
  return { state: 'complete', liveJwtVerified: jwtResult?.passed === true, cleanupVerified: true };
}
