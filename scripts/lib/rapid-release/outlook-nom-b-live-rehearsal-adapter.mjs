import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check } from './contract.mjs';

const refused = 'NOM_B_PROTECTED_REHEARSAL_ADAPTER_SCOPE_CHANGED';
const sources = ['email_body', 'pdf_attachment'];

// The protected coordinator supplies native window enrollment and exact fixture
// teardown. This composes those effects with immutable hosted receipt reads.
export function createNomBLiveRehearsalAdapter({ owner, lifecycle, fixtureCli, hosted, expected, identity,
  fixtureDigest, rollbackScope, reviewedCases, readApprovedPdf }) {
  check(/^dpl_[A-Za-z0-9]+$/u.test(identity?.deployment ?? '') && isDigest(identity.reviewDigest)
    && Number.isSafeInteger(identity.controllerReceipt) && identity.controllerReceipt > 0
    && expected?.stagedDeployment === identity.deployment && expected.controllerReceipt === identity.controllerReceipt
    && expected.manifestHash === identity.reviewDigest && rollbackScope?.deployment === identity.deployment
    && rollbackScope.controllerReceipt === identity.controllerReceipt && rollbackScope.installedReceipt === 8975974812
    && isDigest(fixtureDigest) && Array.isArray(reviewedCases) && reviewedCases.length === sources.length
    && sources.every((source, index) => reviewedCases[index]?.review?.source === source
      && rollbackScope.cases?.[index]?.source === source
      && rollbackScope.cases[index].nominationId === reviewedCases[index].nominationId
      && rollbackScope.cases[index].pdfDigest === reviewedCases[index].review.pdfDigest)
    && digest(reviewedCases.map(item => [item.nominationId, item.review.pdfDigest])) === fixtureDigest, refused);

  const key = operation => digest({ ...identity, operation });
  const bound = (input, operation) => {
    check(input?.operationId === key(operation) && Object.entries(identity).every(([field, value]) => input[field] === value), refused);
    return input;
  };
  const scope = { ...identity, fixtureDigest, installedReceipt: rollbackScope.installedReceipt,
    ...(rollbackScope.org === fcosSalesforceEnvironment('devee').orgId ? { environment: 'devee' } : {}) };
  const owned = (phase, input) => owner.assertExclusive({ ...identity, phase, operationId: input.operationId });
  const original = ({ sourceKind, operationId }) => {
    check(sources.includes(sourceKind) && operationId === key(sourceKind), refused);
    return hosted.readRollback(expected, { sourceKind, operationId });
  };
  const settled = (input, proof) => ({ operationId: input.operationId, terminal: true, proof });

  async function readClosure(input) {
    bound(input, 'switch-off');
    await owned('switch-off-readback', input);
    const receipt = await hosted.readSwitchOff(expected);
    check(receipt?.switchedOff === true && receipt.pendingClaims === 0 && receipt.newRequestsRejected === true
      && receipt.lateEnrollmentDenied === true && receipt.deployment === identity.deployment
      && receipt.reviewDigest === identity.reviewDigest
      && await lifecycle.verifyMailboxRetryDenied({ ...input, receipt }) === true, refused);
    await owned('switch-off-readback', input);
    return { ...receipt, terminal: true, unresolvedRequests: 0, mailboxRetryDenied: true, fixtureDigest };
  }

  async function cleanupContext(input) {
    bound(input, 'cleanup');
    const windowInput = { ...identity, operationId: key('window') };
    const [window, closure] = await Promise.all([
      lifecycle.readWindow(windowInput),
      readClosure({ ...identity, operationId: key('switch-off') }),
    ]);
    check(window?.terminal === true && window.operationId === windowInput.operationId
      && window.proof?.fixtureDigest === fixtureDigest, refused);
    return { scope, closure, window: { ...window.proof, ...identity }, cases: reviewedCases, readOriginal: original };
  }

  return {
    readRollbackCapability: input => lifecycle.readRollbackCapability(input),
    readSignedCapture: input => lifecycle.readSignedCapture(input),
    verifyFixtureReader: input => fixtureCli.verifyFixtureReader(input),
    verifyClosedPreimage: input => lifecycle.verifyClosedPreimage(input),
    open: input => lifecycle.open(bound(input, 'window')),
    readWindow: input => lifecycle.readWindow(bound(input, 'window')),
    async runRollback(input) {
      const sourceKind = input.entry?.review?.source;
      check(sources.includes(sourceKind), refused);
      bound(input, sourceKind);
      const reviewed = reviewedCases.find(row => row.review.source === sourceKind);
      check(reviewed && digest(reviewed) === digest(input.entry), refused);
      await owned('rollback-submit', input);
      const bytes = await readApprovedPdf(sourceKind);
      check(Buffer.isBuffer(bytes) && digest(bytes) === reviewed.review.pdfDigest, refused);
      await hosted.runRollback(expected, { scope: rollbackScope, sourceKind, operationId: input.operationId, bytes });
    },
    async readRollback(input) {
      const sourceKind = input.entry?.review?.source;
      check(sources.includes(sourceKind), refused);
      bound(input, sourceKind);
      await owned('rollback-readback', input);
      const stored = await original({ sourceKind, operationId: input.operationId });
      const denials = await lifecycle.readDenialProof(input);
      check(stored?.terminal === true && stored.sourceKind === sourceKind && stored.operationId === input.operationId
        && stored.deployment === identity.deployment && stored.reviewDigest === identity.reviewDigest
        && stored.controllerReceipt === identity.controllerReceipt && stored.installedReceipt === scope.installedReceipt
        && denials?.operationId === input.operationId && denials.unrelatedRecordDenied === true
        && denials.swappedSourceDenied === true, refused);
      return settled(input, { ...stored, outcome: 'received', unrelatedRecordDenied: true, swappedSourceDenied: true });
    },
    async switchOff(input) {
      bound(input, 'switch-off');
      await owned('switch-off-submit', input);
      await hosted.switchOff(expected);
    },
    async readSwitchOff(input) {
      return settled(input, await readClosure(input));
    },
    async cleanup(input) {
      await owned('cleanup-submit', bound(input, 'cleanup'));
      const context = await cleanupContext(input);
      const wrapperWitness = await fixtureCli.prepareWrapperCleanup(context);
      await owned('cleanup-submit', input);
      await lifecycle.cleanupExact(input, { closure: { ...context.closure, cases: wrapperWitness.cases }, wrapperWitness });
    },
    async readCleanup(input) {
      await owned('cleanup-readback', bound(input, 'cleanup'));
      const proof = await fixtureCli.readWrapperCleanup(await cleanupContext(input));
      check(proof?.fixtureDigest === fixtureDigest && proof.snapshotsRestored === true
        && isDigest(proof.snapshotProofDigest), refused);
      return settled(input, proof);
    },
  };
}
