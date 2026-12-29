import { digest, requireCondition as check } from './contract.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { reviewedNomBPilotFixtureScope } from '../salesforce-nom-b-fixture-scope.mjs';

export const nomBFixtureDeveeValidation = Object.freeze({
  releaseId: 'nom-b-protected-fixture-adopt-devee-20261229',
  liveAppSha: '163e32fb499a451e1360d289ac406d6e76b37d41',
  id: '0AfHF000007TCPx0AO',
  created: '2026-12-29T05:16:29.000Z',
  completed: '2026-12-29T05:16:50.000Z',
  creatorDigest: '6f7c8e2c61aafb78b47995d58c7230e8c9dd56a98c0edd1cf26f8172a7b9609a',
  nativeDigest: '59ab4a0df2d6ceca8e1c10078b7c5a887401e95bfff9711ba1669b2c479b0908',
  originalArchiveSha256: '4e4e8bd03622ad30d6d1520a27eadf805a7cceba0ae222999fe1d84ce89dfd58',
  packageSha256: '80bd3042e1b799e075e6de8400031b58b73c69ac965fdf153cfd8ae0e270cd7f',
  baseline: '9228fe8d0214dc3b1836f3cdc44280f50ba7c12a1dc802913a315b689d947748',
  postimage: '4cd72e0ebfee12d6a62c37c33b191cbf88b05c0d25e3ae2b4eaf36711f290cde',
  mirror: 'f63353577933506ae1d5b286d151e0bfb0fa8348',
});

export function verifyNomBFixtureAdoptionScope(scope, plan) {
  const pinned = nomBFixtureDeveeValidation;
  const fixture = reviewedNomBPilotFixtureScope(plan.manifest, plan.baselineInventory, plan.finalInventory, plan.binding.testPlan);
  if (!fixture && scope.releaseId !== pinned.releaseId) return false;
  check(fixture && scope.releaseId === pinned.releaseId && scope.liveAppSha === pinned.liveAppSha
    && scope.priorMirror.pullRequest === 9 && scope.priorMirror.commit === pinned.mirror
    && scope.priorMirror.ownedSourceSha256 === pinned.baseline && scope.ownedSourceSha256 === pinned.postimage
    && scope.convertedPackageSha256 === pinned.packageSha256
    && scope.reviewedFingerprint === plan.fingerprint, 'NOM_B_FIXTURE_ADOPTION_SCOPE_CHANGED');
  return true;
}

export function attestNomBFixtureNativeValidation({ environment, report, job, now }) {
  const pinned = nomBFixtureDeveeValidation;
  const org = fcosSalesforceEnvironment('devee');
  const completed = Date.parse(pinned.completed);
  check(environment.key === org.key && environment.orgId === org.orgId && environment.isSandbox === true
    && job?.Id === pinned.id && job.Status === 'Succeeded'
    && Date.parse(job.CreatedDate) === Date.parse(pinned.created)
    && typeof job.CreatedById === 'string' && digest(job.CreatedById) === pinned.creatorDigest
    && report?.id === pinned.id && report.done === true && report.success === true && report.status === 'Succeeded'
    && report.checkOnly === true && report.rollbackOnError === true && report.createdDate === pinned.created
    && report.completedDate === pinned.completed && Number(report.numberTestsCompleted) === 14
    && digest(report) === pinned.nativeDigest
    && completed <= now.getTime() && now.getTime() < completed + 10 * 86400000,
  'NOM_B_FIXTURE_ORIGINAL_DEVEE_VALIDATION_REFUSED');
  return { id: pinned.id, submittedAt: pinned.created, originalArchiveSha256: pinned.originalArchiveSha256,
    nativeReportDigest: pinned.nativeDigest, packageSha256: pinned.packageSha256 };
}
