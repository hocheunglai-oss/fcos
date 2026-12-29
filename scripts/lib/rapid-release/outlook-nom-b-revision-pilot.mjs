import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { readNomBRevisionHostedResult, verifyNomBRevisionCapture } from './outlook-nom-b-revision-capture.mjs';
import { nomBRevisionDeveeAdmission as scope } from './outlook-nom-b-revision-devee-admission.mjs';
import { nomBRevisionDeveePlanHash } from './outlook-nom-b-revision-devee-metadata.mjs';

const org = fcosSalesforceEnvironment('devee');
const actorId = '005HF000006agBlYAI';
const categories = ['body', 'attachment'];
const sources = ['email_body', 'pdf_attachment'];
const stop = 'NOM_B_REVISION_PILOT_OPERATION_UNVERIFIED';
const executionBindingEvent = 'outlook_devee_rollback_rehearsal.witness';
const bindingId = nomBRevisionDeveePlanHash + ':execution-binding';

export function createNomBRevisionPilot({ journal, fixture, host, pins, now = Date.now }) {
  function boundExecution(intent, chain) {
    const found = chain.filter(row => row.payload.data.operationId === bindingId);
    if (found.length === 0) return null;
    const [row] = found;
    const { leaseDigest, captureDigest, ownerRunId, hostDeployment, hostOperation, planHash, received } = row.payload.data;
    check(found.length === 1 && row.payload.event === executionBindingEvent
      && planHash === intent.planHash && ownerRunId === intent.ownerRunId && captureDigest === intent.captureDigest
      && isDigest(leaseDigest) && /^dpl_[A-Za-z0-9]+$/u.test(hostDeployment ?? '') && typeof hostOperation === 'string'
      && Array.isArray(received) && received.length === 2
      && received.every((item,index) => item.source === sources[index] && item.pdfDigest === pins[categories[index]].sha256), stop);
    return row.payload.data;
  }
  async function finishFixtureCleanup() {
    const observed = await fixture.readEnrollment({cleanupOnly:true});
    if (!observed?.terminal) return;
    if (observed.result?.status === 'complete') {
      const settled = await fixture.readJwtOutcome(observed.result,{cleanupOnly:true});
      if (!settled?.terminal) return;
    }
    await fixture.cleanup();
  }
  return {
    async readPreparedCapture({ planHash }) {
      check(planHash === nomBRevisionDeveePlanHash, stop);
      const active = await host.readActive();
      if (!active) return null;
      const relay = await host.readCaptures(active);
      if (relay?.closed === false && Array.isArray(relay.captures) && relay.captures.length < 2) return null;
      return verifyNomBRevisionCapture({active,relay,pins,now:now()});
    },
    async submitOnce({ intent, planHash, capture }) {
      check(planHash === nomBRevisionDeveePlanHash && capture.captureDigest === intent.captureDigest, stop);
      let chain = await journal.read();
      check(!boundExecution(intent, chain), stop);
      const active = await host.readActive();
      const observed = verifyNomBRevisionCapture({active,relay:await host.readCaptures(active),pins,now:now()});
      check(observed.captureDigest === capture.captureDigest && active.expiresAt - now() >= 300_000, stop);
      const preclaim = await host.readStatus({ hostDeployment:active.deploymentId,hostOperation:active.operationId });
      check(preclaim.closed === false && preclaim.execution?.state === 'ready', stop);
      await fixture.enroll();
      const { terminal, result:enrollment } = await fixture.readEnrollment();
      check(terminal && enrollment?.status === 'complete' && enrollment.noAccountAccess === true
        && enrollment.orgId === org.orgId && enrollment.actorId === actorId, stop);
      const expiresAt = Math.min(Date.parse(enrollment.expiresAt), active.expiresAt);
      check(expiresAt - now() >= 75_000 && expiresAt - now() <= 300_000, stop);
      const authorization = await host.prepareExecution({ active,enrollment,expiresAt });
      check(isDigest(authorization.leaseDigest), stop);
      chain = await journal.read();
      const binding = {
        operationId:bindingId, planHash, ownerRunId:intent.ownerRunId,
        hostDeployment:active.deploymentId, hostOperation:active.operationId,
        leaseDigest:authorization.leaseDigest, captureDigest:intent.captureDigest, expiresAt,
        received:observed.received.map(({source,pdfDigest}) => ({source,pdfDigest})),
      };
      await journal.append(executionBindingEvent, binding, {
        expectedPreviousHash:chain.at(-1)?.payload.recordHash ?? null, idempotent:true,
      });
      // An uncertain response can only be reconciled by reading this claim.
      await host.submitExecution({ authorization,binding });
    },
    async readOriginal({ intent, planHash }) {
      check(planHash === nomBRevisionDeveePlanHash && intent.planHash === planHash, stop);
      const binding = boundExecution(intent,await journal.read());
      const closeout = await host.readCloseout({planHash,intent});
      if (closeout?.pilotHostRetired === true) {
        return closeout.originalNotAccepted === true && isDigest(closeout.closeoutDigest)
          ? {state:'terminal_no_acceptance',captureDigest:intent.captureDigest,terminalReadbackDigest:closeout.closeoutDigest}
          : {state:'pending_original'};
      }
      if (!binding) return {state:'not_submitted'};
      const observed = await host.readStatus(binding);
      const execution = observed?.execution;
      if (execution?.state === 'failed' && execution.leaseDigest === binding.leaseDigest) {
        return {state:'terminal_no_acceptance',captureDigest:binding.captureDigest,terminalReadbackDigest:digest(execution)};
      }
      if (execution?.state === 'claimed' && execution.leaseDigest === binding.leaseDigest) {
        return {state:'native_claim_pending',claimDigest:binding.leaseDigest};
      }
      if (execution?.state !== 'succeeded') return {state:'pending_original'};
      const capture = { applicationSha:scope.applicationSha,captureDigest:binding.captureDigest,
        signedMailboxVerified:true,received:binding.received };
      const result = readNomBRevisionHostedResult({capture,execution,expectedLeaseDigest:binding.leaseDigest,
        validHostedProof:host.validHostedProof});
      const { terminal, result:enrollment } = await fixture.readEnrollment();
      if (!terminal || enrollment?.status !== 'complete') return {state:'pending_original'};
      const native = await fixture.readJwtOutcome(enrollment,{submitted:{
        ...execution.proof, orgId:org.orgId, actorId,
        cases:execution.proof.cases.map((item,index) => ({ ...item, nominationId:enrollment.nominationIds[index] })),
      }});
      if (!native?.terminal || native.result?.passed !== true) return {state:'pending_original'};
      return {state:'verified',result};
    },
    async readCleanup({ planHash,intent,cleanupIntent }) {
      check(planHash === nomBRevisionDeveePlanHash, stop);
      const witness = await host.readCloseout({planHash, intent, cleanupIntent});
      if (!witness || !isDigest(witness.closeoutDigest)) return {state:'cleanup_pending'};
      if (witness.pilotHostRetired !== true) {
        return {state:witness.cleanupEligible === true ? 'cleanup-ready' : 'cleanup_pending',closeoutDigest:witness.closeoutDigest};
      }
      const native = await fixture.readCleanup();
      if (!native?.terminal) {
        return {state:cleanupIntent ? 'host_retired_fixture_pending' : 'cleanup-ready',closeoutDigest:witness.closeoutDigest};
      }
      return {state:'verified',applicationSha:scope.applicationSha,...native.result,
        pilotHostRetired:true,closeoutDigest:witness.closeoutDigest};
    },
    async retireOnce({ planHash,intent,cleanupIntent }) {
      check(planHash === nomBRevisionDeveePlanHash && cleanupIntent.planHash === planHash, stop);
      // The isolated host is retired before revoking and deleting native data.
      // Both actions have their own durable readback and report incomplete work.
      await host.retireAndVerify({planHash,intent,cleanupIntent});
      await finishFixtureCleanup();
    },
    async continueFixtureCleanup({planHash,intent,cleanupIntent}) {
      check(planHash === nomBRevisionDeveePlanHash && cleanupIntent.planHash === planHash, stop);
      const witness = await host.readCloseout({planHash,intent,cleanupIntent});
      check(witness?.pilotHostRetired === true && witness.closeoutDigest === cleanupIntent.closeoutDigest, stop);
      await finishFixtureCleanup();
    },
  };
}
