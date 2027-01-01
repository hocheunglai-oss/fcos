import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, isSha, requireCondition as check } from './contract.mjs';
import { pendingOperations } from './journal.mjs';
import { readNomBRevisionCaseProof } from './outlook-nom-b-revision-case-proof.mjs';
import { assertNomBPilotRuntime } from './outlook-nom-b-production-window.mjs';
import { assertNomBRollbackActorRestoration, withNomBRollbackActorAccess } from './outlook-nom-b-rollback-actor-access.mjs';
import { nomBForwardCandidateSha, nomBForwardLive } from './outlook-nom-b-forward-stage-pin.mjs';
import { nomBForwardStaging } from './outlook-nom-b-forward-staging-proof.mjs';
import { withNomBDeveePilotAccess } from './outlook-nom-b-devee-pilot-window.mjs';
import { deveeRollbackPrincipal } from './outlook-nom-b-pilot-jwt-transport.mjs';
import { createNomBRollbackActorNative } from './outlook-nom-b-rollback-actor-native.mjs';

const mailbox = 'fcos-outlook-pilot@cosulich.com.hk';
const sourceKinds = ['email_body', 'pdf_attachment'];
const nativeId = /^[A-Za-z0-9]{18}$/u;
const prefix = 'outlook_nom_b_live_rehearsal';
const rollbackResource = '/services/apexrest/fcos/nom-b-live-rollback/v1';
const unavailable = 'NOM_B_LIVE_ROLLBACK_ADAPTER_NOT_VERIFIED';
const windowInvalid = 'NOM_B_LIVE_REHEARSAL_WINDOW_CHANGED';
const unfinished = 'NOM_B_LIVE_REHEARSAL_ORIGINAL_REQUIRES_READBACK';

export function assertNomBLiveRollbackAdapter({ capability, runtime, request, evidence }) {
  const production = fcosSalesforceEnvironment('production');
  // A JWT/receipt-only worker or the regular committing route cannot satisfy
  // this contract. The native proof must be checked before opening any grant.
  check(capability?.org === production.orgId && capability.productionBridgeReceipt === 8964015990
    && capability.deployment === runtime.deployment && capability.environmentDigest === runtime.environmentDigest
    && capability.controllerReceipt === evidence.controllerReceipt && capability.reviewDigest === request.reviewDigest
    && capability.resource === rollbackResource && capability.rollbackOnly === true && capability.serverSavepointVerified === true
    && capability.directBridgePostDenied === true && capability.actorHasAccountAccess === false
    && capability.actor === request.actor && capability.nativeProofDigest === request.rollbackAdapterDigest
    && isDigest(capability.nativeProofDigest), unavailable);
}

function assertDeveeRehearsalRuntime({ evidence, runtime, request }) {
  const stage = evidence.forwardStage;
  const devee = fcosSalesforceEnvironment('devee');
  check(request.actor === deveeRollbackPrincipal.actor && runtime.org === devee.orgId && runtime.salesforceEnvironment === 'devee'
    && runtime.application === nomBForwardCandidateSha && runtime.liveDeployment === nomBForwardLive.deploymentId
    && runtime.productionAlias === false && runtime.protectionVerified === true && runtime.zeroGrantsProven === true
    && runtime.rollbackCompatible === true && isDigest(runtime.environmentDigest) && isDigest(runtime.workerArtifactDigest)
    && /^dpl_[A-Za-z0-9]+$/u.test(runtime.deployment ?? '') && ![nomBForwardStaging.deploymentId, runtime.liveDeployment].includes(runtime.deployment)
    && stage?.state === 'verified_stage_only' && stage.runId === nomBForwardStaging.runId
    && stage.candidate === runtime.application && isDigest(stage.buildId)
    && stage.buildId === runtime.buildId && stage.deploymentId === nomBForwardStaging.deploymentId
    && stage.originalStageReceipt === nomBForwardStaging.stageReceipt && stage.originalSmokeReceipt === nomBForwardStaging.smokeReceipt
    && stage.manifestHash === nomBForwardStaging.manifestHash && stage.moduleCount === 18 && stage.businessWrites === 0
    && stage.applicationPromotionAuthorized === false && stage.productionFilingOff === true && stage.previewsProtected === 2
    && Number.isSafeInteger(evidence.controllerReceipt) && evidence.controllerReceipt > 0
    && runtime.smokeReceipt === nomBForwardStaging.smokeReceipt, windowInvalid);
}

function assertDeveeRollbackAdapter({ capability, runtime, request, evidence }) {
  check(capability?.org === runtime.org && capability.salesforceEnvironment === 'devee'
    && capability.resource === rollbackResource && capability.rollbackOnly === true && capability.serverSavepointVerified === true
    && capability.directBridgePostDenied === true && capability.actorHasAccountAccess === false
    && capability.actor === request.actor && capability.deployment === runtime.deployment
    && capability.environmentDigest === runtime.environmentDigest && capability.workerArtifactDigest === runtime.workerArtifactDigest
    && capability.controllerReceipt === evidence.controllerReceipt && capability.reviewDigest === request.reviewDigest
    && capability.nativeProofDigest === request.rollbackAdapterDigest, unavailable);
}

function validateRehearsalScope({ evidence, runtime, request, cases }, devee = false) {
  if (devee) assertDeveeRehearsalRuntime({ evidence, runtime, request });
  else assertNomBPilotRuntime({ evidence, runtime });
  check(request?.mailbox === mailbox && /^005[A-Za-z0-9]{15}$/u.test(request.actor ?? '')
    && Number.isSafeInteger(request.runId) && request.runId > 0 && isSha(request.controllerSha)
    && isDigest(request.reviewDigest) && isDigest(request.rollbackAdapterDigest)
    && isDigest(request.captureDigest) && isDigest(request.fixtureDigest), windowInvalid);
  check(Array.isArray(cases) && cases.length === sourceKinds.length
    && sourceKinds.every((source,index) => cases[index]?.review?.source === source)
    && cases.every(item => nativeId.test(item.nominationId ?? '') && isDigest(item.review.pdfDigest)
      && item.signedCapture?.source === item.review.source && item.signedCapture.pdfDigest === item.review.pdfDigest
      && item.signedCapture.mailboxVerified === true && item.signedCapture.synthetic === true)
    && new Set(cases.map(item => item.nominationId.slice(0,15))).size === cases.length
    && new Set(cases.map(item => item.review.pdfDigest)).size === cases.length
    && digest(cases.map(item => item.review.pdfDigest)) === evidence.reviewedPairDigest
    && digest(cases.map(item => [item.nominationId,item.review.pdfDigest])) === request.fixtureDigest, windowInvalid);
}

async function readVerifiedCapture({ adapter, identity, request, cases, now }) {
  const capture = await adapter.readSignedCapture(identity);
  return assertVerifiedCapture({ capture, identity, request, reviews: cases.map(item => item.review), now });
}

function assertVerifiedCapture({ capture, identity, request, reviews, now }) {
  const expiresAt = Date.parse(capture?.expiresAt);
  check(capture?.deployment === identity.deployment && capture.mailbox === mailbox && capture.mailboxVerified === true
    && capture.synthetic === true && capture.captureDigest === request.captureDigest
    && Number.isFinite(expiresAt) && now() < expiresAt
    && digest(capture.cases ?? null) === digest(reviews), windowInvalid);
  return expiresAt;
}

export function runNomBLiveRehearsal(input) {
  return runRehearsal(input, false);
}

// A DEVEE-only run can prove the hosted transaction and switch-off. It
// cannot emit the terminal state that the Production acceptance reader uses.
export function runNomBDeveeHostedRehearsal(input) {
  return runRehearsal(input, true);
}

// The sandbox owner has already matched this access plan to the exact native
// preimage. Only the outer protected run may call this producer.
export async function produceNomBDeveeHostedQualification({
  owner, journal, request, evidence, runtime, access, reviews, readCapture, bindFixtures, now = Date.now, diagnose,
}) {
  assertDeveeRehearsalRuntime({ evidence, runtime, request });
  check(Array.isArray(reviews) && reviews.length === sourceKinds.length
    && reviews.every((review, index) => review?.source === sourceKinds[index] && isDigest(review.pdfDigest))
    && digest(reviews.map(review => review.pdfDigest)) === evidence.reviewedPairDigest
    && typeof readCapture === 'function' && typeof bindFixtures === 'function'
    && access?.config?.mode === 'revision-rollback-only' && isDigest(request.deveeAccessPlanDigest)
    && digest(access.config) === request.deveeAccessPlanDigest && typeof owner.assertDeveeRollbackAdmission === 'function', unavailable);
  await owner.assertDeveeRollbackAdmission({ request, runtime, stage: evidence.forwardStage, accessDeadline: access.config.expiresAt });
  const scope = { runId: request.runId, reviewDigest: request.reviewDigest, controllerReceipt: evidence.controllerReceipt };
  const identity = { deployment: runtime.deployment, reviewDigest: request.reviewDigest, controllerReceipt: evidence.controllerReceipt };
  async function advance({ accessDeadline }, recoveryOnly) {
    const settled = await bindFixtures({ identity, reviews, recoveryOnly });
    if (!settled && recoveryOnly) return undefined;
    check(settled?.adapter && Array.isArray(settled.cases)
      && digest(settled.cases.map(item => item.review)) === digest(reviews), windowInvalid);
    const fixtureDigest = digest(settled.cases.map(item => [item.nominationId, item.review.pdfDigest]));
    return runNomBDeveeHostedRehearsal({ owner, journal, evidence, runtime, now, accessDeadline, recoveryOnly,
      request: { ...request, fixtureDigest }, cases: settled.cases, adapter: settled.adapter });
  }
  const accessResult = await withNomBDeveePilotAccess({ owner, journal, native: access.native, config: access.config, scope, now, diagnose,
    async beforeEnroll() {
      const capture = await readCapture(identity);
      const captureExpiresAt = assertVerifiedCapture({ capture, identity, request, reviews, now });
      check(Date.parse(access.config.expiresAt) <= captureExpiresAt, windowInvalid);
    },
    rehearse: state => advance(state, false),
    recover: state => advance(state, true),
  });
  check(!pendingOperations(await journal.read()).length, unfinished);
  if (accessResult.state === 'devee_enrollment_not_applied') {
    return { state: accessResult.state, operationId: accessResult.enrollment.operationId,
      pilotPreimageDigest: accessResult.enrollment.stateDigest, outcome: 'not_applied', signedFilingAccepted: false };
  }
  if (!accessResult.result) return { state: 'devee_access_restored_without_rehearsal_acceptance', restoration: accessResult.restoration };
  check(accessResult.result.state === 'nom_b_devee_hosted_rehearsal_verified', unfinished);
  return { ...accessResult.result, accessRestoration: accessResult.restoration };
}

async function runRehearsal({ owner, adapter, journal, evidence, runtime, request, cases, now = Date.now, accessDeadline, recoveryOnly = false }, devee) {
  validateRehearsalScope({ evidence, runtime, request, cases }, devee);
  if (devee) {
    check(typeof owner.assertDeveeRollbackAdmission === 'function' && Number.isFinite(Date.parse(accessDeadline)), unavailable);
    await owner.assertDeveeRollbackAdmission({ request, runtime, stage: evidence.forwardStage, accessDeadline });
  }
  const identity = { deployment:runtime.deployment, reviewDigest:request.reviewDigest, controllerReceipt:evidence.controllerReceipt };
  const scope = phase => ({ ...identity, runId:request.runId, phase });
  const native = (operation, args = {}) => ({ ...identity, operationId:digest({ ...identity, operation }), ...args });
  const owned = phase => owner.assertExclusive(scope(phase));
  const lease = native('window');
  const closed = native('switch-off');
  const cleanup = native('cleanup');
  const original = async input => {
    const rows = (await journal.read()).filter(({payload}) => payload.data.operationId === input.operationId);
    check(rows.length <= 2 && rows.every((row,index) => row.payload.event === prefix + (index ? '.result' : '.intent')
      && row.payload.data.deployment === identity.deployment && row.payload.data.reviewDigest === identity.reviewDigest
      && row.payload.data.controllerReceipt === identity.controllerReceipt), unfinished);
    return rows;
  };
  const append = async (suffix,data) => {
    const chain = await journal.read();
    return journal.append(prefix + '.' + suffix, data, { expectedPreviousHash:chain.at(-1)?.payload.recordHash ?? null });
  };
  async function effect(input, phase, submit, readBack, verify) {
    await owned(phase);
    const rows = await original(input);
    if (rows.length === 2) return verify(rows[1].payload.data.proof, true);
    if (rows.length === 0) {
      await append('intent', { ...identity, operationId:input.operationId });
      try { await submit(input); } catch { /* the original provider operation is the only recovery path */ }
    }
    const observed = await readBack(input);
    check(observed?.operationId === input.operationId && observed.terminal === true, unfinished);
    const proof = verify(observed.proof);
    await owned(phase);
    await append('result', { ...identity, operationId:input.operationId, proof });
    return proof;
  }

  const verifyLease = value => {
    const a = Date.parse(value?.openedAt), b = Date.parse(value?.expiresAt);
    check(value?.captureDigest === request.captureDigest && value.fixtureDigest === request.fixtureDigest
      && value.mailbox === mailbox && Number.isFinite(a) && Number.isFinite(b) && a < b && b-a <= 600_000
      && (!accessDeadline || b <= Date.parse(accessDeadline)), windowInvalid);
    return { openedAt:value.openedAt, expiresAt:value.expiresAt, captureDigest:value.captureDigest,
      fixtureDigest:value.fixtureDigest, mailbox:value.mailbox };
  };
  const verifyClosed = value => {
    check(value?.mailboxRetryDenied === true && value.deployment === runtime.deployment && Number.isFinite(Date.parse(value.closedAt))
      && value.newRequestsRejected === true && value.lateEnrollmentDenied === true, 'NOM_B_LIVE_REHEARSAL_SWITCH_OFF_UNVERIFIED');
    return { deployment:value.deployment, closedAt:value.closedAt, mailboxRetryDenied:true, newRequestsRejected:true, lateEnrollmentDenied:true };
  };
  const verifyCleanup = value => {
    check(value?.fixtureDigest === request.fixtureDigest && value.activeGrants === 0 && value.activeSessions === 0
      && value.residualFixtureRecords === 0 && value.residualFiles === 0 && value.snapshotsRestored === true
      && isDigest(value.snapshotProofDigest)
      && Number.isFinite(Date.parse(value.observedAt)), 'NOM_B_LIVE_REHEARSAL_CLEANUP_UNVERIFIED');
    return { fixtureDigest:value.fixtureDigest, activeGrants:0, activeSessions:0, residualFixtureRecords:0,
      residualFiles:0, snapshotsRestored:true, snapshotProofDigest:value.snapshotProofDigest, observedAt:value.observedAt };
  };

  await owned('preflight');
  const leaseRows = await original(lease);
  let opened, resultsObservedAt, captureExpiresAt;
  const verified = [];
  let failure;
  const open = () => effect(lease, 'open', adapter.open, adapter.readWindow, verifyLease);
  try {
    // DEVEE already has enrolled fixtures at this point. Record their local
    // window before rechecking the capture so an expiry can still reach
    // verified switch-off and teardown without any filing.
    if (devee) opened = await open();
    if (!leaseRows.length && !recoveryOnly) {
      check(!(await original(closed)).length, windowInvalid);
      const capability = await adapter.readRollbackCapability(identity);
      if (devee) assertDeveeRollbackAdapter({ capability, runtime, request, evidence });
      else assertNomBLiveRollbackAdapter({ capability, runtime, request, evidence });
      await owner.verifyGuardrails(scope('preflight'));
      captureExpiresAt = await readVerifiedCapture({ adapter, identity, request, cases, now });
      await adapter.verifyClosedPreimage({ ...identity, fixtureDigest:request.fixtureDigest });
    }
    if (!devee) opened = await open();
    for (const entry of cases) {
      const source = entry.review.source;
      const operation = native(source, { entry, lease:opened });
      const rows = await original(operation);
      if (!rows.length) {
        if (recoveryOnly) continue;
        check(!leaseRows.length && !(await original(closed)).length
          && now() >= Date.parse(opened.openedAt) && now() < Date.parse(opened.expiresAt)
          && Date.parse(opened.expiresAt) <= captureExpiresAt, windowInvalid);
        await owner.verifyGuardrails(scope(source));
      }
      const result = await effect(operation,source,adapter.runRollback,adapter.readRollback,(value, fromJournal)=>{
        check(value?.receiptObservedAt && Number.isFinite(Date.parse(value.receiptObservedAt))
          && Date.parse(value.receiptObservedAt) >= Date.parse(opened.openedAt)
          && Date.parse(value.receiptObservedAt) <= Date.parse(opened.expiresAt), windowInvalid);
        if (value.outcome === 'rejected') return { outcome:'rejected', receiptObservedAt:value.receiptObservedAt };
        if (fromJournal && value.outcome === 'verified' && value.case) {
          check(value.case.source === source && value.case.nominationDigest === digest(entry.nominationId)
            && value.case.pdfDigest === entry.review.pdfDigest && value.case.rolledBack === true, windowInvalid);
          return value; // already normalized and stored by the exact journal
        }
        check(value.outcome === 'received' && value.unrelatedRecordDenied === true && value.swappedSourceDenied === true
          && value.sessionRevoked === true && value.serverSavepointVerified === true, windowInvalid);
        const proof = readNomBRevisionCaseProof({ ...entry, result:value.result });
        return { outcome:'verified', receiptObservedAt:value.receiptObservedAt, case:proof };
      });
      check(result.outcome === 'verified', 'NOM_B_LIVE_REHEARSAL_SIGNED_CASE_FAILED');
      verified.push(result.case);
      if (!resultsObservedAt || Date.parse(result.receiptObservedAt) > Date.parse(resultsObservedAt)) {
        resultsObservedAt = result.receiptObservedAt;
      }
    }
  } catch (error) {
    failure = error;
  }
  if (!(await original(lease)).length) throw failure;
  const stop = await effect(closed,'switch-off',adapter.switchOff,adapter.readSwitchOff,verifyClosed);
  // Switch off first. Do not remove exact fixtures while a Salesforce request
  // can still be running or when an acknowledgement remains unresolved.
  check(pendingOperations(await journal.read()).every(item => item.data.operationId === cleanup.operationId), unfinished);
  const after = await effect(cleanup,'cleanup',adapter.cleanup,adapter.readCleanup,verifyCleanup);
  await owner.verifyGuardrails(scope('verified-closed'));
  if (failure) throw failure;
  if (recoveryOnly && (verified.length !== 2 || Date.parse(stop.closedAt) > Date.parse(opened.expiresAt))) return undefined;
  check(verified.length === 2 && Date.parse(resultsObservedAt) <= Date.parse(stop.closedAt)
    && Date.parse(after.observedAt) >= Date.parse(stop.closedAt)
    && Date.parse(stop.closedAt) <= Date.parse(opened.expiresAt), windowInvalid);

  return {
    state:devee ? 'nom_b_devee_hosted_rehearsal_verified' : 'nom_b_live_pilot_rehearsal_verified',
    runId:request.runId,controllerSha:request.controllerSha,
    ...(devee ? { salesforceEnvironment: 'devee', workerArtifactDigest: runtime.workerArtifactDigest }
      : { productionBridgeReceipt:8964015990, hostedJwtReceipt:evidence.hostedJwtReceipt }),
    originalStageReceipt:devee ? evidence.forwardStage.originalStageReceipt : evidence.originalStageReceipt,
    controllerReceipt:evidence.controllerReceipt,
    runtime:{
      application:runtime.application,buildId:runtime.buildId,deployment:runtime.deployment,liveDeployment:runtime.liveDeployment,
      protectionVerified:true,productionAlias:false,target:'production',zeroGrantsProven:true,rollbackCompatible:true,
      environmentDigest:runtime.environmentDigest,smokeReceipt:runtime.smokeReceipt,
    },
    acceptance:{
      controllerReceipt:evidence.controllerReceipt,deployment:runtime.deployment,application:runtime.application,
      buildId:runtime.buildId,environmentDigest:runtime.environmentDigest,mailbox,
      unrelatedRecordDenied:true,swappedSourceDenied:true,productionFilingOff:true,previewsProtected:2,
      openedAt:opened.openedAt,resultsObservedAt,closedAt:stop.closedAt,cases:verified,
      switchOff:{...stop,...after},
    },
  };
}

// Called under the protected fixture owner's lock. A terminal record can be
// read back after an uncertain acknowledgement without replaying provider work.
export async function produceNomBLivePilotAcceptance(input, { createAccessProvider = createNomBRollbackActorNative } = {}) {
  const { owner, journal, request, runtime, evidence, access } = input;
  validateRehearsalScope(input);
  check(access?.plan && isDigest(request.rollbackAccessPlanDigest)
    && digest(access.plan) === request.rollbackAccessPlanDigest,
  'NOM_B_LIVE_ROLLBACK_ACCESS_REQUIRED');
  const rehearsalIdentity = { deployment: runtime.deployment, reviewDigest: request.reviewDigest,
    controllerReceipt: evidence.controllerReceipt };
  const identity = { ...rehearsalIdentity, actor: request.actor, runId: request.runId };
  if (!(await journal.read()).some(row => row.payload.event === 'outlook_nom_b_rollback_actor_access.intent')) {
    check(typeof input.adapter.verifyFixtureReader === 'function', 'NOM_B_ROLLBACK_NATIVE_FIXTURE_READER_REQUIRED');
    await owner.assertExclusive({ ...identity, phase: 'fixture-reader-preflight' });
    await input.adapter.verifyFixtureReader(identity);
    const verifiedUntil = await readVerifiedCapture({ ...input, identity: rehearsalIdentity, now: input.now ?? Date.now });
    check(Date.parse(access.plan.expiresAt) <= verifiedUntil, 'NOM_B_LIVE_ROLLBACK_ACCESS_REQUIRED');
  }
  const rehearse = () => runNomBLiveRehearsal({ ...input, accessDeadline: access.plan.expiresAt });
  const provider = createAccessProvider({ ...access, now: input.now,
    assertOwner: () => owner.assertRollbackAccessTransition({ ...identity, phase: 'salesforce-access', accessPlanDigest: request.rollbackAccessPlanDigest }) });
  const accessResult = await withNomBRollbackActorAccess({ owner, journal, provider, plan: access.plan,
    identity, rehearse, now: input.now, async reconcileExpired() {
      const leaseId = digest({ ...rehearsalIdentity, operation: 'window' });
      const originalWindow = (await journal.read()).some(row => row.payload.event === prefix + '.intent'
        && row.payload.data.operationId === leaseId);
      check(originalWindow, 'NOM_B_ROLLBACK_ACCESS_LEASE_INVALID');
      return rehearse(); // Existing lease admission permits only original readback and closure.
    }, async replayClosed() {
      const rows = await journal.read();
      const completed = ['window', ...sourceKinds, 'switch-off', 'cleanup'].every(operation => {
        const operationId = digest({ ...rehearsalIdentity, operation });
        return rows.some(row => row.payload.event === prefix + '.result' && row.payload.data.operationId === operationId);
      });
      check(completed, unfinished);
      return rehearse(); // All writes are resolved, so this only replays recorded evidence.
    } });
  const result = { ...accessResult.result, accessRestoration: accessResult.accessRestoration };
  await owner.assertExclusive({ deployment:runtime.deployment,reviewDigest:request.reviewDigest,
    controllerReceipt:evidence.controllerReceipt,runId:request.runId,phase:'record-acceptance' });
  const rows = await journal.read();
  check(!pendingOperations(rows).length, unfinished);
  assertNomBRollbackActorRestoration(rows, result);
  const terminal = rows.filter(row => row.payload.event === 'release.complete');
  if (terminal.length) {
    check(terminal.length === 1 && terminal[0] === rows.at(-1)
      && digest(terminal[0].payload.data) === digest(result), unfinished);
    return terminal[0];
  }
  return journal.append('release.complete', result, {
    expectedPreviousHash:rows.at(-1)?.payload.recordHash ?? null,idempotent:true,
  });
}
