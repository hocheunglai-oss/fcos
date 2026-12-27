import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './compatibility.mjs';
import { digest, git, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { DeploymentJournal } from './journal.mjs';
import { assertFrozenWorkflow, assertPermanentHandover } from './providers.mjs';
import { lockOutlookDeveePilot, verifyOutlookDeveePilotCredentials } from './outlook-devee-pilot-owner.mjs';
import { verifyProformaDateDeveeGithub } from './proforma-date-devee-owner.mjs';
import { advanceDeveeRollbackMetadata, deveeRollbackMetadata, originalDeveeRollbackInstall,
  originalDeveeQuickRemoval } from './outlook-devee-rollback-metadata.mjs';
import { verifyNomBProductionFilingOff } from './outlook-nom-b-production-pilot-proof.mjs';
import { pr542DeveeRehearsal, pr542DeveeRehearsalScopeHash, rollbackOwnerScope, rollbackScopeHash } from './outlook-devee-wire.mjs';
import { pr542DeveeRehearsalLive } from './outlook-devee-rehearsal-baseline.mjs';
export { pr542DeveeRehearsal, pr542DeveeRehearsalScopeHash, rollbackOwnerScope, rollbackScopeHash } from './outlook-devee-wire.mjs';
import { requestSalesforceJwtToken } from '../../../api/_salesforce.js';
import { runDeveeJwtRollback } from './outlook-devee-jwt-rollback-client.mjs';
import { pair, pairHandoverId, pairHash, assertPairParent, verifyPairHistory } from './outlook-devee-pair.mjs';
import { historicalDeveeFixture } from './outlook-devee-rollback-historical-fixture.mjs';

const ownerId = 265701760;
const botId = 41898282;
export const pr542DeveeRehearsalHandoverId = controllerSha =>
  'fcos-devee-nom-b-pr542-rehearsal-' + controllerSha.slice(0, 12);

export const rollbackHandoverId = controllerSha => 'fcos-devee-nom-b-rollback-' + controllerSha.slice(0, 12);
const eventRoot = 'outlook_devee_rollback_rehearsal';

export function assertPriorDeveeRehearsalClean(chain, prior = pr542DeveeRehearsal.priorRehearsal) {
  const removal = chain.at(-1);
  const start = chain.find(row => row.id === prior.startReceipt);
  const fixture = chain.find(row => row.id === prior.fixtureCleanupReceipt)?.payload;
  const clean = fixture?.data?.result;
  const jwt = chain.filter(row => row.payload.data.operationId === prior.scopeHash + ':scenario:jwt');
  const [intent, result] = jwt;
  check(start?.payload.event === eventRoot + '.started'
    && start.payload.data.applicationSha === pr542DeveeRehearsal.applicationSha
    && removal?.id === prior.metadataRemovalReceipt && removal.payload.recordHash === prior.metadataRemovalHash
    && removal.payload.event === 'outlook_devee_rollback_metadata.result'
    && removal.payload.data.operationId === prior.scopeHash + ':remove'
    && removal.payload.data.jobId === prior.metadataRemovalJob && removal.payload.data.outcome === 'verified'
    && fixture?.event === eventRoot + '.result' && fixture.data.operationId === prior.scopeHash + ':scenario:fixtures-cleanup'
    && clean?.exactFixtureIdsRemoved === true && clean.noResidualFiles === true && clean.noResidualScopes === true
    && clean.pilotInactive === true && clean.noResidualGrants === true && clean.noResidualLicenses === true
    && clean.noOpenSession === true
    && jwt.length === 2 && intent.id === prior.jwtIntentReceipt && intent.payload.event === eventRoot + '.intent'
    && result.id === prior.jwtResultReceipt && result.payload.recordHash === prior.jwtResultHash
    && result.payload.event === eventRoot + '.result' && result.payload.data.result?.passed === false
    && chain.indexOf(intent) > chain.indexOf(start) && chain.indexOf(result) < chain.findIndex(row => row.id === prior.fixtureCleanupReceipt),
  'DEVEE_PR542_PREVIOUS_REHEARSAL_CLEANUP_REQUIRED');
}

export async function withProtectedDeveeRollbackOwner({ env, cwd, github, run, pr542 = false, pr578 = false }) {
  check(!(pr542 && pr578), 'DEVEE_PAIR_MIXED_SCOPES');
  verifyOutlookDeveePilotCredentials(env);
  check(typeof run === 'function' && github.candidateSha === (pr578 ? pair.applicationSha : rollbackOwnerScope.candidateSha)
    && !git(cwd, ['status', '--porcelain', '--untracked-files=no']), 'DEVEE_ROLLBACK_CLEAN_OWNER_REQUIRED');
  const controllerSha = git(cwd, ['rev-parse', 'HEAD']);
  await verifyProformaDateDeveeGithub(github);
  const api = '/repos/' + targets().repository;
  const pointerRoute = api + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID';
  const original = await github.read(pointerRoute);
  const receiptId = Number(original.value);
  check(Number.isSafeInteger(receiptId) && receiptId > rollbackOwnerScope.reviewedPredecessor, 'DEVEE_ROLLBACK_HANDOVER_REQUIRED');
  if (pr542) {
    const cleanup = await github.read(api + '/deployments/' + pr542DeveeRehearsal.cleanupReceipt);
    check(cleanup.id === pr542DeveeRehearsal.cleanupReceipt && cleanup.sha === rollbackOwnerScope.candidateSha
      && cleanup.creator?.id === ownerId && cleanup.payload?.manifestHash === rollbackScopeHash
      && cleanup.payload.event === 'outlook_devee_rollback_metadata.result'
      && cleanup.payload.data?.operationId === rollbackScopeHash + ':remove'
      && cleanup.payload.data.outcome === 'verified'
      && cleanup.payload.data.jobId === originalDeveeQuickRemoval.jobId, 'DEVEE_PR542_PRIOR_CLEANUP_UNVERIFIED');
  }
  if (pr578) await verifyPairHistory(github);
  const scopeHash = pr578 ? pairHash : pr542 ? pr542DeveeRehearsalScopeHash : rollbackScopeHash;
  const live = pr578 ? pair.live : pr542 ? pr542DeveeRehearsalLive : { sha: rollbackOwnerScope.candidateSha, deploymentId: rollbackOwnerScope.liveDeployment };
  const expectedHandoverId = pr578 ? pairHandoverId(controllerSha) : pr542 ? pr542DeveeRehearsalHandoverId(controllerSha) : rollbackHandoverId(controllerSha);
  const journal = new DeploymentJournal({
    github, releaseId: 'outlook-devee-rollback-' + scopeHash.slice(0, 24),
    manifestHash: scopeHash, actorIds: [ownerId], otherReleaseActorIds: [ownerId, botId],
  });
  let verifiedParentDigest;
  return withPinnedReadOnlyDatabase({ env, lockStage: true }, async database => {
    await lockOutlookDeveePilot(database);
    const assertOwner = async ({ kind, planHash }) => {
      check(planHash === scopeHash && typeof kind === 'string', 'DEVEE_ROLLBACK_OWNER_SCOPE_MISMATCH');
      const [pointer, enabled, branch, record] = await Promise.all([
        github.read(pointerRoute), github.read(api + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
        github.read(api + '/branches/main'), github.read(api + '/deployments/' + receiptId),
      ]);
      check(pointer.value === String(receiptId) && enabled.value === 'true' && record.id === receiptId
        && record.creator.id === ownerId && branch.protected === true && isSha(branch.commit?.sha),
      'DEVEE_ROLLBACK_OWNER_CHANGED');
      const active = assertPermanentHandover(record, { controllerSha }, ownerId);
      const parent = active.plan.supersedes;
      check(active.plan.handoverId === expectedHandoverId
        && Number.isSafeInteger(parent?.deploymentId) && parent.deploymentId >= rollbackOwnerScope.reviewedPredecessor
        && parent.deploymentId < receiptId && isSha(parent.controllerSha) && isDigest(parent.planHash)
        && active.plan.candidateSha === live.sha
        && active.plan.previousProductionId === live.deploymentId,
      'DEVEE_ROLLBACK_HANDOVER_SCOPE_MISMATCH');
      if (pr542) {
        check(parent.controllerSha === pr542DeveeRehearsal.predecessorController
          && parent.deploymentId === pr542DeveeRehearsal.predecessorReceipt,
        'DEVEE_PR542_REHEARSAL_EXACT_PREDECESSOR_REQUIRED');
      }
      if (verifiedParentDigest !== digest(parent)) {
        async function verifyLinkedHandover(link) {
          const record = await github.read(api + '/deployments/' + link.deploymentId);
          const verified = assertPermanentHandover(record, { controllerSha: link.controllerSha }, ownerId);
          check(record.id === link.deploymentId && verified.planHash === link.planHash
            && verified.handoverId === link.handoverId && verified.databaseReceiptId === link.databaseReceiptId
            && verified.nativeCoordinatorReadbackDigest === link.nativeCoordinatorReadbackDigest,
          'DEVEE_ROLLBACK_NATIVE_PARENT_MISMATCH');
          return verified;
        }
        const previous = await verifyLinkedHandover(parent);
        if (pr578) assertPairParent(parent, previous);
        if (pr542) {
          check(previous.plan.candidateSha === live.sha && previous.plan.previousProductionId === live.deploymentId
            && previous.plan.supersedes?.deploymentId === pr542DeveeRehearsal.cleanupControllerReceipt
            && previous.plan.supersedes.controllerSha === pr542DeveeRehearsal.cleanupController,
          'DEVEE_PR542_CLEANUP_CONTROLLER_LINEAGE_REQUIRED');
        }
        verifiedParentDigest = digest(parent);
      }
      await Promise.all([
        verifyNativeHandoverDatabase(database, active),
        assertFrozenWorkflow({ github, controllerSha, dispatcherSha: branch.commit.sha,
          path: '.github/workflows/fcos-outlook-devee-pilot.yml' }),
      ]);
      const quickRemovalOwner = !pr542 && !pr578 && parent.deploymentId === originalDeveeQuickRemoval.ownerReceiptId
        && parent.controllerSha === originalDeveeQuickRemoval.controllerSha
        && parent.handoverId === rollbackHandoverId(originalDeveeQuickRemoval.controllerSha);
      return { receiptId, orgId: deveeRollbackMetadata.orgId, planHash: scopeHash,
        historicalCleanup: quickRemovalOwner || (!pr542 && !pr578 && parent.deploymentId === historicalDeveeFixture.controllerReceipt
          && parent.controllerSha === historicalDeveeFixture.controllerSha
          && parent.handoverId === rollbackHandoverId(historicalDeveeFixture.controllerSha)),
        adoptOriginalRemoval: kind === 'remove' && quickRemovalOwner,
        mode: kind === 'install' ? 'install' : 'cleanup',
        adoptOriginalInstall: !pr542 && kind === 'install' && parent.deploymentId === originalDeveeRollbackInstall.handoverReceiptId
          && parent.controllerSha === originalDeveeRollbackInstall.controllerSha
          && parent.handoverId === rollbackHandoverId(originalDeveeRollbackInstall.controllerSha) };
    };
    if (pr542) {
      const { scopeHash: originalScopeHash } = pr542DeveeRehearsal.priorRehearsal;
      const originalJournal = new DeploymentJournal({
        github, releaseId: 'outlook-devee-rollback-' + originalScopeHash.slice(0, 24),
        manifestHash: originalScopeHash, actorIds: [ownerId],
      });
      assertPriorDeveeRehearsalClean(await originalJournal.read());
    }
    const admission = await assertOwner({ kind: 'admission', planHash: scopeHash });
    await journal.assertNoUnresolvedOtherRelease();
    return run({
      journal, assertOwner, scopeHash, pr542, pr578, historicalCleanup: admission.historicalCleanup,
      assertFilingOff: () => verifyNomBProductionFilingOff(live.sha),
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
  jwt = runDeveeJwtRollback, hosted, hostedRead, prepareDeadline = Infinity, filingDeadline = Infinity, diagnostics,
  capturePrepared,
}) {
  check(['rehearse', 'cleanup'].includes(mode) && typeof assertFilingOff === 'function',
    'DEVEE_ROLLBACK_BAD_MODE');
  check(!owner.historicalCleanup || mode === 'cleanup', 'DEVEE_ROLLBACK_HISTORICAL_CLEANUP_ONLY');
  check(capturePrepared === undefined || (owner.pr578 && mode === 'rehearse' && typeof capturePrepared === 'function'),
    'DEVEE_PAIR_CAPTURE_BINDING_INVALID');
  const isHosted = owner.pr542 || owner.pr578;
  check(!isHosted || mode === 'cleanup' || typeof hosted === 'function' || capturePrepared, 'DEVEE_PR542_PROTECTED_HOST_REQUIRED');
  const { journal, assertOwner } = owner;
  const planHash = owner.pr578 ? pairHash : owner.pr542 ? pr542DeveeRehearsalScopeHash : rollbackScopeHash;
  check(owner.scopeHash === undefined || owner.scopeHash === planHash, 'DEVEE_ROLLBACK_OWNER_SCOPE_MISMATCH');
  const assertBefore = deadline => check(now() < deadline, 'DEVEE_ROLLBACK_REHEARSAL_WINDOW_CLOSED');
  const operation = planHash + ':scenario';
  const assertScenarioOwner = () => assertOwner({ kind: 'scenario', planHash });
  const setStage = stage => diagnostics?.setStage(stage);
  let beforeEnrollment;
  setStage('owner-admission');
  await assertScenarioOwner();
  const phase = (kind, extras = {}) => advanceDeveeRollbackMetadata({
    kind, planHash, archives, journal, provider: metadata, assertOwner,
    ...(kind !== 'remove' && { beforeNewSubmission: () => assertBefore(prepareDeadline) }), ...extras,
  });
  const step = async (name, options = {}) => {
    const operationId = operation + ':' + name;
    const markFiling = stage => { if (name === 'jwt') setStage(stage); };
    markFiling('filing-intent-read');
    const events = await journal.read();
    const latest = events.at(-1)?.payload.recordHash ?? null;
    const intent = events.find(row => row.payload.event === eventRoot + '.intent' && row.payload.data.operationId === operationId);
    const result = events.find(row => row.payload.event === eventRoot + '.result' && row.payload.data.operationId === operationId);
    if (result) return result.payload.data.result;
    let submitted = events.find(row => row.payload.event === eventRoot + '.witness'
      && row.payload.data.operationId === operationId)?.payload.data.proof;
    let enrollmentFailure;
    if (!intent && !options.reconcileOnly) {
      markFiling('filing-owner-check');
      await assertScenarioOwner();
      markFiling('filing-deadline-check');
      if (name === 'enroll') {
        assertBefore(prepareDeadline);
        beforeEnrollment?.();
      }
      if (name === 'jwt') assertBefore(filingDeadline);
      markFiling('filing-intent-append');
      const sent = await journal.append(eventRoot + '.intent', { operationId, planHash, name },
        { expectedPreviousHash: latest, idempotent: true });
      markFiling('filing-submit');
      try {
        if (name === 'enroll') beforeEnrollment?.();
        submitted = await options.apply(sent);
      } catch (error) {
        if (name === 'jwt') diagnostics?.recordFailure(error);
        if (name === 'enroll') enrollmentFailure = error;
        // Reconcile the exact original intent below.
      }
      if (isHosted && name === 'jwt' && submitted) {
        const { actorId, orgId, rolledBack, unrelatedRefused, swappedRefused, cases, traceDigest, receiptDigest } = submitted;
        markFiling('filing-witness-append');
        await journal.append(eventRoot + '.witness', { operationId, proof: {
          actorId, orgId, rolledBack, unrelatedRefused, swappedRefused, traceDigest, receiptDigest,
          cases: cases.map(({ nominationId, sha256, receivedVerified, bytes }) => ({ nominationId, sha256, receivedVerified, bytes })),
        } }, { expectedPreviousHash: sent.payload.recordHash, idempotent: true });
      }
    }
    if (!intent && options.reconcileOnly) return null;
    if (isHosted && name === 'jwt' && !submitted && intent && options.recover) {
      try { submitted = await options.recover(intent); } catch { /* No verified hosted receipt yet. */ }
    }
    markFiling('filing-original-readback');
    const readback = await options.observe({ submitted, inRecovery: Boolean(intent) });
    if (!readback?.terminal) return null;
    const after = await journal.read();
    await journal.append(eventRoot + '.result', { operationId, planHash, name, result: readback.result },
      { expectedPreviousHash: after.at(-1)?.payload.recordHash ?? null, idempotent: true });
    if (enrollmentFailure) diagnostics?.recordFailure(enrollmentFailure);
    return readback.result;
  };

  setStage('resume-journal-read');
  const initialChain = await journal.read();
  const cleanupStarted = initialChain.some(row => row.payload.event === eventRoot + '.intent'
    && row.payload.data.operationId === operation + ':fixtures-cleanup');
  let jwtResult = null;
  if (mode === 'rehearse' && !cleanupStarted) {
    setStage('preservation-check');
    await assertFilingOff();
    setStage('metadata-install');
    const install = await phase('install');
    if (install.state !== 'verified') return install;
    setStage('removal-validation');
    const removalCheck = await phase('remove-validation');
    if (removalCheck.state !== 'verified') return removalCheck;
    if (capturePrepared) {
      setStage('capture-handoff');
      ({ files, hosted, hostedRead, filingDeadline, beforeEnrollment } = await capturePrepared());
      check(typeof hosted === 'function' && typeof beforeEnrollment === 'function',
        'DEVEE_PAIR_CAPTURE_BINDING_INVALID');
    }
    check(files?.length === 2 && files.every((file, index) => file.sha256 === rollbackOwnerScope.cases[index]),
      'DEVEE_ROLLBACK_REVIEWED_PDFS_REQUIRED');
    setStage('fixture-enrollment');
    const enrolled = await step('enroll', {
      apply: () => fixtures.enroll(),
      observe: args => fixtures.readEnrollment(args),
    });
    if (!enrolled) return { state: 'reconcile_enrollment' };
    if (enrolled.status === 'complete') {
      setStage('fixture-verify');
      verifyEnrollment(enrolled, { now: now() });
      setStage('filing-recovery-read');
      const alreadySubmitted = (await journal.read()).some(row => row.payload.event === eventRoot + '.intent'
        && row.payload.data.operationId === operation + ':jwt');
      if (Date.parse(enrolled.expiresAt) > now() || alreadySubmitted) {
        jwtResult = await step('jwt', {
          apply: sent => isHosted ? hosted({
            enrollment: enrolled, files, operationDigest: sent.payload.recordHash, deadline: filingDeadline,
          }) : jwt({
            signal: AbortSignal.timeout(Math.max(1, Math.min(60000, Date.parse(enrolled.expiresAt) - now(), filingDeadline - now()))),
            files: files.map((file, index) => ({ ...file, nominationId: enrolled.nominationIds[index] })),
            unrelatedNominationId: enrolled.unrelatedNominationId, clientId: jwtCredentials.clientId, privateKey: jwtCredentials.privateKey,
            requestSalesforceJwtToken: jwtRequester ?? requestSalesforceJwtToken,
          }),
          recover: sent => hostedRead?.({ enrollment: enrolled, operationDigest: sent.payload.recordHash }),
          observe: args => fixtures.readJwtOutcome(enrolled, {
            ...args, cleanupOnly: args.inRecovery && now() >= Date.parse(enrolled.expiresAt),
          }),
        });
        if (!jwtResult) return { state: 'reconcile_jwt' };
      }
    }
  }

  setStage('cleanup');
  // Recovery must reconcile previous requests before touching access or records.
  // In cleanup mode it never starts enrollment or sends an Outlook payload.
  if (mode === 'cleanup' || cleanupStarted) {
    const chain = await journal.read();
    const installed = chain.some(row => row.payload.event === 'outlook_devee_rollback_metadata.result'
      && row.payload.data.operationId === planHash + ':install' && row.payload.data.outcome === 'verified');
    if (!installed) {
      if (!isHosted) return { state: 'reconcile_install_before_cleanup' };
      const installIntent = chain.some(row => row.payload.event === 'outlook_devee_rollback_metadata.intent'
        && row.payload.data.operationId === planHash + ':install');
      if (!installIntent) {
        await metadata.assertInstalled(false);
        const clean = await fixtures.readCleanup();
        check(clean?.terminal && clean.result?.exactFixtureIdsRemoved && clean.result?.noResidualFiles
          && clean.result?.noResidualScopes && clean.result?.pilotInactive && clean.result?.noResidualGrants
          && clean.result?.noResidualLicenses && clean.result?.noOpenSession, 'DEVEE_ROLLBACK_CLEANUP_NOT_VERIFIED');
        await assertFilingOff();
        return { state: 'complete', liveJwtVerified: false, cleanupVerified: true, noInstallationSubmitted: true };
      }
      const installReadback = await phase('install');
      if (installReadback.state !== 'verified') return installReadback;
    }
    const exists = name => chain.some(row => row.payload.event === eventRoot + '.intent'
      && row.payload.data.operationId === operation + ':' + name);
    let enrolled;
    if (exists('enroll')) {
      try {
        enrolled = await step('enroll', { reconcileOnly: true, observe: args => fixtures.readEnrollment({ ...args, cleanupOnly: true }) });
      } catch (error) {
        if (isHosted && !exists('jwt') && error.message === 'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH') {
          await fixtures.revokeKnownAccess();
        }
        throw error;
      }
      if (!enrolled) return { state: 'reconcile_enrollment' };
    }
    if (exists('jwt')) {
      check(enrolled?.status === 'complete', 'DEVEE_ROLLBACK_EXACT_ENROLLMENT_REQUIRED');
      jwtResult = await step('jwt', { reconcileOnly: true,
        recover: sent => hostedRead?.({ enrollment: enrolled, operationDigest: sent.payload.recordHash }),
        observe: args => fixtures.readJwtOutcome(enrolled, { ...args, cleanupOnly: true }) });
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
  if (isHosted) {
    const validation = await phase('remove-validation', { beforeNewSubmission: undefined });
    if (validation.state !== 'verified') return validation;
  }
  const remove = await phase('remove', { assertCleanup: () => fixtures.assertCleanup(cleaned) });
  if (remove.state !== 'verified') return remove;
  await assertFilingOff();
  return { state: 'complete', liveJwtVerified: jwtResult?.passed === true, cleanupVerified: true,
    ...(isHosted && jwtResult?.passed === true ? { cases: jwtResult.cases } : {}) };
}
