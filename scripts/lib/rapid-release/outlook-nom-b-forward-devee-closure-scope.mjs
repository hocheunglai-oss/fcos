import { digest, requireCondition as check } from './contract.mjs';

const receipts = [
  [8999620630, 'bf0de9df57a87cd1273ed545d5e1115ec74b6fcf2b3ba48826b1f55c4fde2e66'],
  [8999631892, '4d8fcb435610f6cef88c421662aad591f4e7cccda61f9e6f33aebc49ade80002'],
  [8999635070, '1c231225246eefd3691839883f42360279135c4b9ceae59ab49d2656719b5d9e'],
  [8999639483, '81062e564efc80074f194182bfbaddc33133440724678926c4368795713b3700'],
  [8999643053, '3f98dcaa16ede4fde083510e3a691b2b192fca4a1dc708b84f10170eeb3e47d8'],
  [8999652849, '372204c96b0d57e723fb85fda957b90e6417bf0f7983ccf7d773075fae54a8ef'],
  [8999656842, 'c66740f54abdc5afece465a96dd4f0a5572f0eedbb97aaf6996860b4ec9fd1bc'],
];

export const originalNomBForwardDeveeClosure = Object.freeze({
  releaseId: 'nom-b-forward-devee-877db8266e9570add289661f',
  manifestHash: 'ee5a2627bcbabc1fb330dad4c90f90f692d02db0b07991514096ea7c062dc860',
  candidateSha: 'f254afc46ba25cbaef0b10749c1532dd7f62ee9e',
  runId: 53088077454,
  controllerSha: '10d4f254a6b611c8602a2cde93c00e4aa17426bc',
  ownerReceipt: 8999377041,
  actorId: 265701760,
  startId: receipts[0][0],
  startHash: receipts[0][1],
  fixtureIntent: receipts[4][0],
  fixtureOperationId: '9991e6b8621d91bba611ee6a7520fffe4e529f34228ba5ea21d4357db0271a22',
  fixturePlanHash: '684dec4aadfc169fba0fde3e2b9cb1fafff6a41846e47fab45de215db194dd4f',
  tailId: receipts[6][0],
  tailHash: receipts[6][1],
});

export function isOriginalNomBForwardDeveePendingChain(chain) {
  const original = originalNomBForwardDeveeClosure;
  return Array.isArray(chain) && chain.length === receipts.length && receipts.every(([id, hash], sequence) => {
    const row = chain[sequence];
    const { recordHash, ...content } = row?.payload ?? {};
    return row?.id === id && row.sha === original.candidateSha && row.creator?.id === original.actorId
      && row.environment === 'fcos-release-journal-v1' && content.releaseId === original.releaseId
      && content.manifestHash === original.manifestHash && content.sequence === sequence
      && content.previousHash === (sequence === 0 ? null : receipts[sequence - 1][1])
      && recordHash === hash && digest(content) === hash;
  });
}

const qualificationPrefix = 'rapid-ac2093a7335d-nom-b-devee-closure-';
const successorSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value)
  && value !== originalNomBForwardDeveeClosure.controllerSha;

export function nomBForwardDeveeClosureQualificationId(controllerSha) {
  if (!successorSha(controllerSha)) throw new Error('NOM_B_DEVEE_CLOSURE_CONTROLLER_INVALID');
  return qualificationPrefix + controllerSha;
}

export function isNomBForwardDeveeClosureQualification(releaseId) {
  return typeof releaseId === 'string' && releaseId.startsWith(qualificationPrefix)
    && successorSha(releaseId.slice(qualificationPrefix.length));
}

export const originalNomBDeveeEnrollment = Object.freeze({
  releaseId: 'nom-b-forward-devee-576f6237a232c1205f10ef72',
  manifestHash: 'ee73b0fc13855a2e621276e0ecbdc5b6803c3ca759d1e09fc2825768193c584e',
  candidateSha: 'f254afc46ba25cbaef0b10749c1532dd7f62ee9e',
  controllerSha: '8fddff223ee0bd861d8f189ace1b07f43fbf57a9',
  runId: 53111205002,
  ownerReceipt: 9001918083,
  intentId: 9002095396,
  intentHash: '3801650cab833c0738baeeb72aed1b988c5018fb885f576491d5d75950e93728',
  expiresAt: '2027-01-01T08:42:29.000Z',
  handoverId: 'nom-b-forward-devee-enrollment-close-9002095396',
});

export function isOriginalNomBDeveeEnrollmentChain(chain) {
  if (!Array.isArray(chain) || chain.length !== 1) return false;
  const [row] = chain;
  const { recordHash, ...content } = row?.payload ?? {};
  const pin = originalNomBDeveeEnrollment;
  return row?.id === pin.intentId && row.sha === pin.candidateSha && row.creator?.id === originalNomBForwardDeveeClosure.actorId
    && row.environment === 'fcos-release-journal-v1' && content.event === 'outlook_nom_b_devee_pilot_access.intent'
    && content.releaseId === pin.releaseId && content.manifestHash === pin.manifestHash
    && content.sequence === 0 && content.previousHash === null && recordHash === pin.intentHash
    && digest(content) === recordHash;
}

const enrollmentPrefix = 'rapid-ac2093a7335d-nom-b-devee-enrollment-closure-';
const enrollmentSuccessor = sha => successorSha(sha) && sha !== originalNomBDeveeEnrollment.controllerSha;

export function nomBDeveeEnrollmentQualificationId(sha) {
  if (!enrollmentSuccessor(sha)) throw new Error('NOM_B_DEVEE_ENROLLMENT_CLOSURE_CONTROLLER_INVALID');
  return enrollmentPrefix + sha;
}

export function nomBDeveeClosureQualificationScope(releaseId) {
  if (isNomBForwardDeveeClosureQualification(releaseId)) return {
    releaseId: originalNomBForwardDeveeClosure.releaseId, qualificationId: nomBForwardDeveeClosureQualificationId,
    matches: isOriginalNomBForwardDeveePendingChain,
  };
  if (typeof releaseId === 'string' && releaseId.startsWith(enrollmentPrefix)
    && enrollmentSuccessor(releaseId.slice(enrollmentPrefix.length))) return {
    releaseId: originalNomBDeveeEnrollment.releaseId, qualificationId: nomBDeveeEnrollmentQualificationId,
    matches: isOriginalNomBDeveeEnrollmentChain,
  };
  return null;
}

export async function closeExactExpiredDeveeEnrollment({ journal, assertCurrent, readClosedPreimage, now = Date.now }) {
  const pin = originalNomBDeveeEnrollment;
  const refused = 'NOM_B_DEVEE_ENROLLMENT_CLOSURE_REFUSED';
  check(now() >= Date.parse(pin.expiresAt), refused);
  await assertCurrent();
  const chain = await journal.read();
  check(chain.length <= 3 && isOriginalNomBDeveeEnrollmentChain(chain.slice(0, 1)), refused);
  const intent = chain[0].payload;
  const result = { ...intent.data, originalIntent: pin.intentId, outcome: 'not_applied',
    reason: 'expired_devee_enrollment_closed_preimage' };
  const terminal = { originalIntent: pin.intentId, operationId: intent.data.operationId, outcome: 'not_applied',
    pilotPreimageDigest: intent.data.stateDigest, signedFilingAccepted: false, salesforceWrites: 0 };
  const matches = (entry, event, data) => entry?.payload.event === event && digest(entry.payload.data) === digest(data);
  const resultEvent = 'outlook_nom_b_devee_pilot_access.result';
  check((!chain[1] || matches(chain[1], resultEvent, result))
    && (!chain[2] || matches(chain[2], 'release.terminated', terminal)), refused);
  for (let observation = 0; observation < 2; observation += 1) {
    await assertCurrent();
    const before = await readClosedPreimage(intent.data);
    check(before === intent.data.stateDigest, refused);
  }
  if (!chain[1]) {
    await assertCurrent();
    await journal.append(resultEvent, result, { expectedPreviousHash: pin.intentHash, idempotent: true });
  }
  if (!chain[2]) {
    const after = await journal.read();
    check(after.length === 2 && isOriginalNomBDeveeEnrollmentChain(after.slice(0, 1))
      && matches(after[1], resultEvent, result), refused);
    await assertCurrent();
    await journal.append('release.terminated', terminal, { expectedPreviousHash: after[1].payload.recordHash, idempotent: true });
  }
  const settled = await journal.read();
  check(settled.length === 3 && isOriginalNomBDeveeEnrollmentChain(settled.slice(0, 1))
    && matches(settled[1], resultEvent, result) && matches(settled[2], 'release.terminated', terminal), refused);
  return { ...terminal, state: 'devee_enrollment_intent_closed', resultReceipt: settled[1].id, terminalReceipt: settled[2].id };
}
