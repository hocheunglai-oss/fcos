import { nomBRevisionRetry } from './outlook-nom-b-revision-retry.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { isDigest, isSha, requireCondition as check } from './contract.mjs';
import { pendingOperations } from './journal.mjs';
import { nomBRevisionDeveeAdmission as scope } from './outlook-nom-b-revision-devee-admission.mjs';
import { advanceNomBRevisionDeveeMetadata, nomBRevisionDeveePlanHash as planHash } from './outlook-nom-b-revision-devee-metadata.mjs';
import { assertSignedNomBRevisionCases } from './outlook-nom-b-revision-stage-evidence.mjs';

const event = 'outlook_devee_rollback_rehearsal';
const failure = 'NOM_B_REVISION_DEVEE_REHEARSAL_UNVERIFIED';
const operationId = planHash + ':signed-rehearsal';
const cleanupOperation = planHash + ':pilot-cleanup';
const cleanupFlags = ['exactFixtureIdsRemoved','noOpenSession','noResidualFiles','noResidualGrants','noResidualScopes','pilotHostRetired'];
const lastHash = chain => chain.at(-1)?.payload.recordHash ?? null;

function verifyHostedResult(result, captureDigest) {
  check(result?.captureDigest === captureDigest && result.applicationSha === scope.applicationSha
    && result.salesforceSha === scope.salesforceSha && result.unrelatedRecordDenied === true && result.swappedSourceDenied === true, failure);
  assertSignedNomBRevisionCases(result.cases);
}

function verifyCleanup(cleanup) {
  check(cleanup?.applicationSha === scope.applicationSha && cleanupFlags.every(flag => cleanup[flag] === true)
    && isDigest(cleanup.closeoutDigest),
  'NOM_B_REVISION_DEVEE_PILOT_CLEANUP_REQUIRED');
}

// The protected owner supplies native I/O. Its pilot adapter must bind the
// reviewed wrapper to the signed capture and reconcile the original execution
// claim. Local invocation of this module cannot grant sandbox authority.
export async function advanceNomBRevisionDeveeRehearsal({
  mode, owner, journal, provider, pilot, readAdmission, restoreArchive, now = Date.now,
}) {
  check(['rehearse','cleanup'].includes(mode) && typeof owner?.assertExclusive === 'function'
    && typeof owner.assertFilingOff === 'function' && Number.isSafeInteger(owner.runId) && owner.runId > 0
    && isSha(owner.controllerSha) && Number.isSafeInteger(owner.receiptId) && owner.receiptId > nomBRevisionRetry.predecessorReceipt, failure);
  const assertOwner = async ({ phase }) => {
    const result = await owner.assertExclusive({ phase, planHash });
    check(result?.orgId === fcosSalesforceEnvironment('devee').orgId && result.receiptId === owner.receiptId
      && result.planHash === planHash, failure);
    return result;
  };
  await assertOwner({phase:'rehearsal'});
  await owner.assertFilingOff();
  let chain = await journal.read();
  const complete = chain.at(-1);
  if (complete?.payload.event === 'release.complete') {
    const data = complete.payload.data;
    check(data.state === 'nom_b_revision_devee_rehearsal_verified' && data.controllerSha === owner.controllerSha
      && data.ownerReceiptId === owner.receiptId && data.runId === owner.runId && data.applicationSha === scope.applicationSha, failure);
    return { state:'verified', receiptId:complete.id };
  }
  const advance = (phase,options={}) => advanceNomBRevisionDeveeMetadata({
    phase,journal,provider,readAdmission,restoreArchive,assertOwner,ownerReceiptId:owner.receiptId,now,...options,
  });

  const installStarted = chain.some(row => row.payload.event === 'outlook_devee_rollback_metadata.intent'
    && row.payload.data.operationId === planHash + ':install');
  if (!installStarted && mode === 'cleanup') return {state:'no_install_to_clean'};
  const signedStarted = chain.some(row => row.payload.event === event+'.intent' && row.payload.data.operationId === operationId);
  const freshCapture = capture => capture?.applicationSha === scope.applicationSha && capture.signedMailboxVerified === true
    && capture.synthetic === true && isDigest(capture.captureDigest)
    && Number.isSafeInteger(capture.expiresAt) && capture.expiresAt - now() >= 5 * 60_000;
  const capture = mode === 'rehearse' && !signedStarted ? await pilot.readPreparedCapture({planHash}) : null;
  if (!installStarted && !freshCapture(capture)) return {state:'awaiting_signed_capture',phase:'install'};
  const restoreStarted = chain.some(row => row.payload.event === 'outlook_devee_rollback_metadata.intent'
    && row.payload.data.operationId === planHash + ':remove');
  function savedMetadata(phase) {
    const matched = chain.filter(row => row.payload.event === 'outlook_devee_rollback_metadata.result'
      && row.payload.data.operationId === planHash + ':' + phase && row.payload.data.outcome === 'verified');
    check(matched.length === 1 && matched[0].payload.data.ownerReceiptId === owner.receiptId, failure);
    return {state:'verified',jobId:matched[0].payload.data.jobId};
  }
  // Once the restore was submitted, native inventory may already be back at
  // the preimage. Reconcile that job against the recorded upstream receipts.
  const install = restoreStarted ? savedMetadata('install') : await advance('install');
  if (install.state !== 'verified') return { phase:'install', ...install };
  const validation = restoreStarted ? savedMetadata('remove-validation') : await advance('remove-validation');
  if (validation.state !== 'verified' && !(mode === 'cleanup' && validation.state === 'cleanup_recovery_required')) {
    return { phase:'remove-validation', ...validation };
  }

  chain = await journal.read();
  const signed = chain.filter(row => row.payload.data.operationId === operationId);
  check(signed.length <= 2 && signed.every((row,index) => row.payload.event === event+['.intent','.result'][index]
    && row.payload.data.planHash === planHash), failure);
  let intent = signed[0]?.payload.data;
  let result = signed[1]?.payload.data.result;
  let terminalWithoutAcceptance = signed[1]?.payload.data.outcome === 'terminal_no_acceptance';
  if (intent) {
    check(intent.installJob === install.jobId && intent.fullRestoreValidation === validation.jobId
      && isDigest(intent.captureDigest) && intent.ownerRunId === owner.runId, failure);
  }

  if (!intent && mode === 'rehearse' && !restoreStarted && freshCapture(capture)) {
    await assertOwner({phase:'signed-rehearsal'});
    const started = await journal.append(event+'.intent',{
      planHash,operationId,ownerRunId:owner.runId,captureDigest:capture.captureDigest,
      installJob:install.jobId,fullRestoreValidation:validation.jobId,
    },{expectedPreviousHash:lastHash(chain),idempotent:true});
    intent=started.payload.data;
    try { await pilot.submitOnce({intent,planHash,capture}); }
    catch { /* Native acknowledgement is reconciled by exact capture readback only. */ }
  }

  if (intent && !result && !terminalWithoutAcceptance) {
    const execution = await pilot.readOriginal({intent,planHash});
    if (execution?.state === 'verified') {
      verifyHostedResult(execution.result,intent.captureDigest);
      const chainAfterRead = await journal.read();
      await assertOwner({phase:'signed-rehearsal'});
      const saved = await journal.append(event+'.result',{planHash,operationId,result:execution.result},
        {expectedPreviousHash:lastHash(chainAfterRead),idempotent:true});
      result = saved.payload.data.result;
    } else if (execution?.state === 'terminal_no_acceptance' && execution.captureDigest === intent.captureDigest
      && isDigest(execution.terminalReadbackDigest)) {
      const chainAfterRead = await journal.read();
      await assertOwner({phase:'signed-rehearsal'});
      await journal.append(event+'.result',{
        planHash,operationId,outcome:'terminal_no_acceptance',terminalReadbackDigest:execution.terminalReadbackDigest,
      },{expectedPreviousHash:lastHash(chainAfterRead),idempotent:true});
      terminalWithoutAcceptance = true;
    } else if (mode !== 'cleanup') {
      if (execution?.state === 'native_claim_pending' && isDigest(execution.claimDigest)) {
        return {state:'reconcile_jwt',phase:'signed-rehearsal',claimDigest:execution.claimDigest};
      }
      return { state:'reconcile_original',phase:'signed-rehearsal',operationId };
    }
  }
  if (result) verifyHostedResult(result,intent.captureDigest);

  // An unverified signed execution never counts as success. Cleanup is still
  // allowed through an independently proved native access and fixture readback.
  chain = await journal.read();
  const cleanupRecords = chain.filter(row => row.payload.data.operationId === cleanupOperation);
  const witnessOnly = cleanupRecords.length === 1 && cleanupRecords[0].payload.event === event+'.witness';
  check(witnessOnly
    ? cleanupRecords[0].payload.data.planHash === planHash
    : cleanupRecords.length <= 2 && cleanupRecords.every((row,index) =>
      row.payload.event === event+['.intent','.result'][index] && row.payload.data.planHash === planHash), failure);
  const cleanupIntent = witnessOnly ? null : cleanupRecords[0]?.payload?.data;
  if (cleanupIntent) check(cleanupIntent.ownerRunId === owner.runId, failure);
  let current = await pilot.readCleanup({planHash,intent,cleanupIntent});
  if (current?.state === 'cleanup-ready' && !cleanupIntent) {
    await assertOwner({phase:'pilot-cleanup'});
    check(isDigest(current.closeoutDigest), 'NOM_B_REVISION_DEVEE_PILOT_CLEANUP_REQUIRED');
    const entry = await journal.append(event+'.intent',{
      planHash,operationId:cleanupOperation,ownerRunId:owner.runId,closeoutDigest:current.closeoutDigest,
    },{expectedPreviousHash:lastHash(chain),idempotent:true});
    try { await pilot.retireOnce({planHash,intent,cleanupIntent:entry.payload.data}); }
    catch { /* Reconcile the recorded cleanup operation without retrying it. */ }
    current = await pilot.readCleanup({planHash,intent,cleanupIntent:entry.payload.data});
  }
  if (current?.state === 'host_retired_fixture_pending' && cleanupIntent) {
    await assertOwner({phase:'pilot-cleanup'});
    check(typeof pilot.continueFixtureCleanup === 'function' && current.closeoutDigest === cleanupIntent.closeoutDigest,
      'NOM_B_REVISION_DEVEE_PILOT_CLEANUP_REQUIRED');
    await pilot.continueFixtureCleanup({planHash,intent,cleanupIntent});
    current = await pilot.readCleanup({planHash,intent,cleanupIntent});
  }
  if (current?.state !== 'verified') return {state:'cleanup_pending',phase:'pilot-cleanup'};
  verifyCleanup(current);
  const recent = await journal.read();
  const pending = recent.find(row => row.payload.event === event+'.intent' && row.payload.data.operationId === cleanupOperation);
  const witnessed = recent.find(row => [event+'.witness',event+'.result'].includes(row.payload.event)
    && row.payload.data.operationId === cleanupOperation);
  check((!pending || pending.payload.data.closeoutDigest === current.closeoutDigest)
    && (!witnessed || witnessed.payload.data.closeoutDigest === current.closeoutDigest), failure);
  if (!witnessed) {
    await assertOwner({phase:'pilot-cleanup'});
    await journal.append(event+(pending ? '.result' : '.witness'),{
      planHash,operationId:cleanupOperation,outcome:'verified',closeoutDigest:current.closeoutDigest,
    },{expectedPreviousHash:lastHash(recent),idempotent:true});
  }
  if (validation.state !== 'verified') return {state:'cleanup_recovery_required',phase:'remove-validation',jobId:validation.jobId};

  const restore = await advance('remove',{
    assertPilotCleared: async () => verifyCleanup(await pilot.readCleanup({planHash,intent})),
  });
  if (restore.state !== 'verified') return {phase:'remove',...restore};
  if (!result) return {state:'cleanup_verified_without_signed_acceptance',restoreJob:restore.jobId};
  await assertOwner({phase:'closeout'});
  await owner.assertFilingOff();
  chain = await journal.read();
  check(!pendingOperations(chain).length,failure);
  const receipt = await journal.append('release.complete',{
    state:'nom_b_revision_devee_rehearsal_verified',controllerSha:owner.controllerSha,execution:owner.execution ?? 'actions',ownerReceiptId:owner.receiptId,runId:owner.runId,
    applicationSha:scope.applicationSha,salesforceSha:scope.salesforceSha,orgId:fcosSalesforceEnvironment('devee').orgId,
    originalFixtureClosure:scope.closureReceipt,restoreArchive:scope.restoreArchive,
    previousFailedRehearsal:nomBRevisionRetry.failedReceipt,workerArtifact:nomBRevisionRetry.correctedArtifact,
    unrelatedRecordDenied:true,swappedSourceDenied:true,cases:result.cases,
    ...Object.fromEntries(cleanupFlags.map(flag=>[flag,true])),
    productionFilingOff:true,bothPreviewsProtected:true,temporaryWrapperRemoved:true,temporaryPermissionSetRemoved:true,installJob:install.jobId,fullRestoreValidation:validation.jobId,restoreJob:restore.jobId,
  },{expectedPreviousHash:lastHash(chain),idempotent:true});
  return {state:'verified',receiptId:receipt.id};
}
