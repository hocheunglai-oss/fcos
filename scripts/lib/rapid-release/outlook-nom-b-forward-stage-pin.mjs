// The protected stage carries the reviewed Outlook files onto the installed
// SC LEGACY release. It has no authority to enable or promote filing.
export const nomBForwardCandidateSha = 'f254afc46ba25cbaef0b10749c1532dd7f62ee9e';
export const nomBForwardReleaseId = 'rapid-f254afc46ba2-routine-app-v1';
export const nomBForwardQualificationId = 'rapid-ac2093a7335d-nom-b-forward-controller-qualification';
const qualificationPrefix = 'rapid-ac2093a7335d-nom-b-handover-';
export function nomBForwardControllerQualificationId(controllerSha) {
  if (!/^[a-f0-9]{40}$/u.test(controllerSha || '')) {
    throw new Error('NOM_B_FORWARD_QUALIFICATION_CONTROLLER_INVALID');
  }
  return qualificationPrefix + controllerSha;
}

export function isNomBForwardControllerQualification(releaseId) {
  return typeof releaseId === 'string' && releaseId.startsWith(qualificationPrefix)
    && /^[a-f0-9]{40}$/u.test(releaseId.slice(qualificationPrefix.length));
}

export const nomBForwardLive = Object.freeze({
  sha: 'ac2093a7335dccd1f93c8643c1c1e671893bd4d7',
  deploymentId: 'dpl_8ehWGncwxdmoVfZnE4tDnQQZ4yKq',
  schemaDigest: '23514163c1ec1702c2b51b1178ea17d4848e39e8314658648fdc6166f0897a1f',
  configurationDigest: '2b4f8c9c1a2ad739a54798c7ae8fba0d3f31a7d53a5c401019df66c9cd461b34',
  tradeFxRuntimeDigest: '62dddf7376b406f190d6949da2e1795467efd29815efd896cd41bb24743c9853',
  tradeFxReporterDigest: '1684bb98a1dbe7b4fd34895f575409da8b1b8a52bc1e21108863a0abe314e000',
});
export function touchesNomBForwardStage({ candidate, releaseId } = {}) {
  return candidate?.sha === nomBForwardCandidateSha || releaseId === nomBForwardReleaseId;
}
