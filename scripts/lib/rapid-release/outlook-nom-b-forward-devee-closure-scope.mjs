import { digest } from './contract.mjs';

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
